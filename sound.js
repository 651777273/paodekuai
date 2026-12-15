import coffeeHouseUrl from './audio/coffee-house.mp3?url';
import bgmLibrary from './audio/bgm/library.json';
import { createFoley } from './foley.js';
import {
  DEFAULT_TRACK_ID,
  SHUFFLE_TRACK_ID,
  buildTrackCatalog,
  MusicPlayer,
} from './music-player.js';

const bgmUrls = import.meta.glob('./audio/bgm/*.mp3', {
  eager: true,
  query: '?url',
  import: 'default',
});

const TRACK_CATALOG = buildTrackCatalog({
  defaultUrl: coffeeHouseUrl,
  bgmUrls,
  library: bgmLibrary,
});

export { DEFAULT_TRACK_ID, SHUFFLE_TRACK_ID };

const STORAGE_KEY = 'pdk_sound_mix_v1';
const LEGACY_KEY = 'pdk_sound';
const DEFAULT_MUSIC = 18;
const DEFAULT_EFFECTS = 80;
const RAMP_SEC = 0.035;
const DUCK_SEC = 0.05;
const SELECT_THROTTLE_MS = 45;

function clampInt(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function readPersistedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabled: parsed?.enabled !== false,
        music: clampInt(parsed?.music, DEFAULT_MUSIC),
        effects: clampInt(parsed?.effects, DEFAULT_EFFECTS),
        track: typeof parsed?.track === 'string' ? parsed.track : DEFAULT_TRACK_ID,
      };
    }
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy === '0' || legacy === 'false') {
      return { enabled: false, music: DEFAULT_MUSIC, effects: DEFAULT_EFFECTS, track: DEFAULT_TRACK_ID };
    }
  } catch {
    // ignore storage errors
  }
  return { enabled: true, music: DEFAULT_MUSIC, effects: DEFAULT_EFFECTS, track: DEFAULT_TRACK_ID };
}

export class SoundEngine {
  #enabled;
  #music;
  #effects;

  #ctx = null;
  #masterGain = null;
  #musicGain = null;
  #duckGain = null;
  #effectsGain = null;
  #limiter = null;

  #foley = null;
  #musicPlayer = null;
  #listeners = new Set();

  #unlocked = false;
  #duckTimer = null;
  #lastSelectAt = 0;
  #hiddenPaused = false;
  #destroyed = false;

  #boundUnlock = null;
  #boundVisibility = null;

  constructor() {
    const initial = readPersistedState();
    this.#enabled = initial.enabled;
    this.#music = initial.music;
    this.#effects = initial.effects;
    this.#musicPlayer = new MusicPlayer({
      tracks: TRACK_CATALOG,
      initialSelection: initial.track,
      onChange: () => {
        this.#notifyStateChange();
      },
    });

    this.#bindLifecycle();
  }

  get enabled() {
    return this.#enabled;
  }

  get music() {
    return this.#music;
  }

  get effects() {
    return this.#effects;
  }

  get tracks() {
    return this.#musicPlayer.tracks;
  }

  get track() {
    return this.#musicPlayer.selection;
  }

  get isShuffle() {
    return this.#musicPlayer.isShuffle;
  }

  get currentTrack() {
    return this.#musicPlayer.activeTrack;
  }

  get activeTrack() {
    return this.#musicPlayer.activeTrack;
  }

  onStateChange(listener) {
    if (typeof listener !== 'function') return () => {};
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #notifyStateChange() {
    if (this.#listeners.size === 0) return;
    const snapshot = {
      enabled: this.#enabled,
      music: this.#music,
      effects: this.#effects,
      track: this.#musicPlayer.selection,
      isShuffle: this.#musicPlayer.isShuffle,
      currentTrack: this.#musicPlayer.activeTrack,
    };
    for (const listener of this.#listeners) {
      try {
        listener(snapshot);
      } catch {
        // ignore listener errors
      }
    }
  }

  #persist() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          enabled: this.#enabled,
          music: this.#music,
          effects: this.#effects,
          track: this.#musicPlayer.selection,
        })
      );
      localStorage.setItem(LEGACY_KEY, this.#enabled ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }

  #bindLifecycle() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    this.#boundUnlock = () => {
      this.#unlockAndStart();
    };

    const opts = { capture: true, passive: true };
    window.addEventListener('pointerdown', this.#boundUnlock, opts);
    window.addEventListener('keydown', this.#boundUnlock, opts);
    window.addEventListener('touchend', this.#boundUnlock, opts);

    this.#boundVisibility = () => {
      this.#handleVisibilityChange();
    };
    document.addEventListener('visibilitychange', this.#boundVisibility);
  }

  #removeUnlockListeners() {
    if (!this.#boundUnlock || typeof window === 'undefined') return;
    const opts = { capture: true };
    window.removeEventListener('pointerdown', this.#boundUnlock, opts);
    window.removeEventListener('keydown', this.#boundUnlock, opts);
    window.removeEventListener('touchend', this.#boundUnlock, opts);
    this.#boundUnlock = null;
  }

  #ensureGraph() {
    if (this.#ctx) return true;
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      const ctx = new AudioCtx();
      const masterGain = ctx.createGain();
      const musicGain = ctx.createGain();
      const duckGain = ctx.createGain();
      const effectsGain = ctx.createGain();

      let finalNode = masterGain;
      if (typeof ctx.createDynamicsCompressor === 'function') {
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -2.5;
        limiter.knee.value = 3;
        limiter.ratio.value = 12;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.12;
        masterGain.connect(limiter);
        limiter.connect(ctx.destination);
        this.#limiter = limiter;
        finalNode = limiter;
      } else {
        masterGain.connect(ctx.destination);
      }

      musicGain.connect(duckGain);
      duckGain.connect(masterGain);
      effectsGain.connect(masterGain);

      const now = ctx.currentTime;
      masterGain.gain.setValueAtTime(this.#enabled ? 1 : 0, now);
      musicGain.gain.setValueAtTime(this.#music / 100, now);
      duckGain.gain.setValueAtTime(1, now);
      effectsGain.gain.setValueAtTime(this.#effects / 100, now);

      this.#ctx = ctx;
      this.#masterGain = masterGain;
      this.#musicGain = musicGain;
      this.#duckGain = duckGain;
      this.#effectsGain = effectsGain;
      this.#foley = createFoley(ctx, effectsGain);

      void finalNode;
      return true;
    } catch {
      return false;
    }
  }

  async #unlockAndStart() {
    if (this.#destroyed) return;
    if (!this.#ensureGraph()) return;

    try {
      if (this.#ctx.state === 'suspended') {
        await this.#ctx.resume();
      }
    } catch {
      return;
    }

    if (this.#ctx.state === 'running') {
      this.#unlocked = true;
      this.#removeUnlockListeners();
      this.#syncMusicPlayback();
    }
  }

  #isPageHidden() {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }

  #handleVisibilityChange() {
    if (!this.#ctx || this.#destroyed) return;

    if (this.#isPageHidden()) {
      if (this.#ctx.state === 'running') {
        this.#hiddenPaused = true;
        this.#ctx.suspend().catch(() => {});
      }
    } else if (this.#hiddenPaused) {
      this.#hiddenPaused = false;
      if (this.#unlocked) {
        this.#ctx
          .resume()
          .then(() => {
            this.#syncMusicPlayback();
          })
          .catch(() => {});
      }
    }
  }

  #rampGain(gainNode, target, duration = RAMP_SEC) {
    if (!this.#ctx || !gainNode) return;
    const now = this.#ctx.currentTime;
    const param = gainNode.gain;
    try {
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(target, now + Math.max(0.005, duration));
    } catch {
      param.value = target;
    }
  }

  async #syncMusicPlayback() {
    if (this.#destroyed || !this.#unlocked || !this.#ctx) return;
    if (!this.#enabled || this.#music <= 0) {
      if (this.#musicGain) {
        this.#rampGain(this.#musicGain, 0, RAMP_SEC);
      }
      return;
    }

    if (this.#isPageHidden()) return;

    if (this.#ctx.state === 'suspended') {
      try {
        await this.#ctx.resume();
      } catch {
        return;
      }
    }

    if (this.#destroyed || !this.#enabled || this.#music <= 0 || this.#isPageHidden()) return;

    if (this.#musicPlayer.isPlayingActiveTrack) {
      this.#rampGain(this.#musicGain, this.#music / 100, RAMP_SEC);
      return;
    }

    await this.#musicPlayer.sync({
      ctx: this.#ctx,
      gainNode: this.#musicGain,
      canPlay: () =>
        !this.#destroyed &&
        this.#unlocked &&
        this.#enabled &&
        this.#music > 0 &&
        !this.#isPageHidden() &&
        Boolean(this.#ctx) &&
        this.#ctx.state === 'running',
      getTargetGain: () => this.#music / 100,
    });
  }

  #duckMusic(depth = 0.42, holdMs = 850) {
    if (!this.#ctx || !this.#duckGain || !this.#enabled || this.#music <= 0) return;
    if (this.#duckTimer) {
      clearTimeout(this.#duckTimer);
      this.#duckTimer = null;
    }
    this.#rampGain(this.#duckGain, depth, DUCK_SEC);
    this.#duckTimer = setTimeout(() => {
      this.#duckTimer = null;
      this.#rampGain(this.#duckGain, 1, 0.35);
    }, holdMs);
  }

  #canPlayFoley() {
    if (this.#destroyed || !this.#enabled || this.#effects <= 0) return false;
    if (!this.#unlocked || !this.#ctx || !this.#foley) return false;
    if (this.#isPageHidden() || this.#ctx.state !== 'running') return false;
    return true;
  }

  #invokeFoley(method, args = []) {
    if (!this.#canPlayFoley()) return;
    const fn = this.#foley?.[method];
    if (typeof fn !== 'function') return;
    try {
      fn.apply(this.#foley, args);
    } catch {
      // swallow audio playback errors
    }
  }

  toggle() {
    this.#enabled = !this.#enabled;
    this.#persist();

    if (this.#ctx && this.#masterGain) {
      this.#rampGain(this.#masterGain, this.#enabled ? 1 : 0, RAMP_SEC);
    }

    if (this.#enabled) {
      this.#unlockAndStart().then(() => {
        if (this.#enabled && this.#effects > 0) {
          this.#invokeFoley('select');
        }
      });
    }

    this.#notifyStateChange();
    return this.#enabled;
  }

  setMusic(value) {
    const next = clampInt(value, this.#music);
    if (next === this.#music && this.#musicPlayer.isPlayingActiveTrack) return this.#music;
    this.#music = next;
    this.#persist();

    if (this.#ctx && this.#musicGain) {
      this.#rampGain(this.#musicGain, this.#music / 100, RAMP_SEC);
    }
    if (this.#enabled && this.#music > 0) {
      if (this.#unlocked) {
        this.#syncMusicPlayback();
      } else {
        this.#unlockAndStart();
      }
    }
    this.#notifyStateChange();
    return this.#music;
  }

  setEffects(value) {
    const next = clampInt(value, this.#effects);
    this.#effects = next;
    this.#persist();

    if (this.#ctx && this.#effectsGain) {
      this.#rampGain(this.#effectsGain, this.#effects / 100, RAMP_SEC);
    }
    this.#notifyStateChange();
    return this.#effects;
  }

  setTrack(trackId) {
    const next = this.#musicPlayer.setSelection(trackId);
    this.#persist();

    if (this.#enabled && this.#music > 0) {
      if (this.#unlocked) {
        this.#syncMusicPlayback();
      } else {
        this.#unlockAndStart();
      }
    }
    return next;
  }

  nextTrack() {
    if (!this.#musicPlayer.isShuffle) return null;
    const next = this.#musicPlayer.next();

    if (this.#enabled && this.#music > 0) {
      if (this.#unlocked) {
        this.#syncMusicPlayback();
      } else {
        this.#unlockAndStart();
      }
    }
    return next;
  }

  deal() {
    this.#invokeFoley('deal');
  }

  select() {
    if (!this.#canPlayFoley()) return;
    const now = performance.now();
    if (now - this.#lastSelectAt < SELECT_THROTTLE_MS) return;
    this.#lastSelectAt = now;
    this.#invokeFoley('select');
  }

  play(move, seat) {
    this.#invokeFoley('play', [move, seat]);
  }

  bomb() {
    if (!this.#canPlayFoley()) return;
    this.#duckMusic(0.38, 900);
    this.#invokeFoley('bomb');
  }

  pass() {
    this.#invokeFoley('pass');
  }

  myTurn() {
    this.#invokeFoley('myTurn');
  }

  trickClear(leader) {
    this.#invokeFoley('trickClear', [leader]);
  }

  win() {
    if (!this.#canPlayFoley()) return;
    this.#duckMusic(0.32, 1300);
    this.#invokeFoley('win');
  }

  lose() {
    if (!this.#canPlayFoley()) return;
    this.#duckMusic(0.35, 1100);
    this.#invokeFoley('lose');
  }

  quiz(ok) {
    this.#invokeFoley('quiz', [ok]);
  }
}
