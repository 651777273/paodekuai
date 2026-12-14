import musicUrl from './jade.mp3?url';
import { createFoley } from './foley.js';

const STORAGE_KEY = 'pdk_sound_mix_v1';
const LEGACY_KEY = 'pdk_sound';
const DEFAULT_MUSIC = 30;
const DEFAULT_EFFECTS = 75;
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
      };
    }
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy === '0' || legacy === 'false') {
      return { enabled: false, music: DEFAULT_MUSIC, effects: DEFAULT_EFFECTS };
    }
  } catch {
    // ignore storage errors
  }
  return { enabled: true, music: DEFAULT_MUSIC, effects: DEFAULT_EFFECTS };
}

function detectMp3PaddingFrames(buffer) {
  // Trim minor encoder delay / trailing silence (~576..2304 samples) for seamless Chrome MP3 loops
  const sampleRate = buffer.sampleRate;
  const maxProbe = Math.min(buffer.length, Math.round(sampleRate * 0.12));
  const threshold = 0.0008;
  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  let start = 0;
  outerStart: for (let i = 0; i < maxProbe; i++) {
    for (let c = 0; c < channels.length; c++) {
      if (Math.abs(channels[c][i]) > threshold) {
        start = i;
        break outerStart;
      }
    }
  }

  let end = buffer.length;
  const minEnd = Math.max(start + Math.round(sampleRate * 1.0), buffer.length - maxProbe);
  outerEnd: for (let i = buffer.length - 1; i >= minEnd; i--) {
    for (let c = 0; c < channels.length; c++) {
      if (Math.abs(channels[c][i]) > threshold) {
        end = i + 1;
        break outerEnd;
      }
    }
  }

  return {
    loopStart: start > 240 ? start / sampleRate : 0,
    loopEnd: end < buffer.length - 240 ? end / sampleRate : buffer.duration,
  };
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
  #musicBuffer = null;
  #musicSource = null;
  #musicLoopPoints = { loopStart: 0, loopEnd: 0 };
  #musicLoading = null;
  #musicStarted = false;
  #musicFadeDone = false;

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

  #persist() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          enabled: this.#enabled,
          music: this.#music,
          effects: this.#effects,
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

  async #loadMusicBuffer() {
    if (this.#musicBuffer) return this.#musicBuffer;
    if (this.#musicLoading) return this.#musicLoading;
    if (!this.#ensureGraph()) return null;

    this.#musicLoading = (async () => {
      try {
        const res = await fetch(musicUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arrayBuf = await res.arrayBuffer();
        const audioBuf = await this.#ctx.decodeAudioData(arrayBuf);
        this.#musicLoopPoints = detectMp3PaddingFrames(audioBuf);
        this.#musicBuffer = audioBuf;
        return audioBuf;
      } catch {
        return null;
      } finally {
        this.#musicLoading = null;
      }
    })();

    return this.#musicLoading;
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

    if (this.#musicSource && this.#musicStarted) {
      this.#rampGain(this.#musicGain, this.#music / 100, RAMP_SEC);
      return;
    }

    const buffer = await this.#loadMusicBuffer();
    if (!buffer || this.#destroyed || !this.#enabled || this.#music <= 0) return;
    if (this.#musicSource && this.#musicStarted) return;

    try {
      const source = this.#ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      if (this.#musicLoopPoints.loopEnd > this.#musicLoopPoints.loopStart) {
        source.loopStart = this.#musicLoopPoints.loopStart;
        source.loopEnd = this.#musicLoopPoints.loopEnd;
      }
      source.connect(this.#musicGain);

      const targetVol = this.#music / 100;
      const now = this.#ctx.currentTime;
      this.#musicGain.gain.cancelScheduledValues(now);
      if (!this.#musicFadeDone) {
        this.#musicGain.gain.setValueAtTime(0, now);
        this.#musicGain.gain.linearRampToValueAtTime(targetVol, now + 0.55);
        this.#musicFadeDone = true;
      } else {
        this.#musicGain.gain.setValueAtTime(targetVol, now);
      }

      source.onended = () => {
        if (this.#musicSource === source) {
          this.#musicSource = null;
          this.#musicStarted = false;
        }
      };

      source.start(now, this.#musicLoopPoints.loopStart || 0);
      this.#musicSource = source;
      this.#musicStarted = true;
    } catch {
      this.#musicSource = null;
      this.#musicStarted = false;
    }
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

    return this.#enabled;
  }

  setMusic(value) {
    const next = clampInt(value, this.#music);
    if (next === this.#music && this.#musicStarted) return this.#music;
    this.#music = next;
    this.#persist();

    if (this.#ctx && this.#musicGain) {
      this.#rampGain(this.#musicGain, this.#music / 100, RAMP_SEC);
    }
    if (this.#enabled && this.#music > 0 && this.#unlocked) {
      this.#syncMusicPlayback();
    }
    return this.#music;
  }

  setEffects(value) {
    const next = clampInt(value, this.#effects);
    this.#effects = next;
    this.#persist();

    if (this.#ctx && this.#effectsGain) {
      this.#rampGain(this.#effectsGain, this.#effects / 100, RAMP_SEC);
    }
    return this.#effects;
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
