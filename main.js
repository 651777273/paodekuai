import './style.css';
import {
  analyzeTable,
  renderInsightBar,
  buildInsightQuizzes,
  buildInsightQuizByTopic,
} from './insight.js';
import {
  deck,
  deal,
  rank,
  sortCards,
  analyze,
  beats,
  moves,
  choose,
  coach,
  settle,
  settleBomb,
} from './engine.js';
import { mountTable, avatar, cardFace, cardBack } from './art.js';
import {
  apiLogin,
  apiRegister,
  apiFetchMe,
  apiLogout,
  apiUploadAvatar,
  MultiplayerClient,
} from './multiplayer.js';

const DEFAULT_PLAYERS = [
  { seat: 0, name: '我', gender: '男', avatarUrl: '', type: 'human' },
  { seat: 1, name: '苏清澜', gender: '女', avatarUrl: '', type: 'bot' },
  { seat: 2, name: '陆沉舟', gender: '男', avatarUrl: '', type: 'bot' },
];

const PLAYERS = DEFAULT_PLAYERS.map((p) => ({ ...p }));

const RANKS_DESC = [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3];
const INITIAL_SCORE = 500;
const AI_DELAY_MS = 760;
const TRICK_RESET_DELAY_MS = 1050;
const SETTLE_DELAY_MS = 780;

const FULL_DECK = deck();
const DECK_TOTALS = Object.fromEntries(RANKS_DESC.map((r) => [r, 0]));
for (const card of FULL_DECK) {
  DECK_TOTALS[card.r] = (DECK_TOTALS[card.r] || 0) + 1;
}

const COIN_SVG = `
  <svg class="coin-icon" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <circle cx="9" cy="9" r="7.5" fill="url(#coin-grad-inline)" stroke="#a3772c" stroke-width="1.2" />
    <circle cx="9" cy="9" r="5.3" stroke="#f7e2a4" stroke-width="0.8" opacity="0.85" />
    <rect x="6.7" y="6.7" width="4.6" height="4.6" rx="0.5" fill="#7d5618" stroke="#f5dfa0" stroke-width="0.7" />
    <defs>
      <linearGradient id="coin-grad-inline" x1="2" y1="2" x2="16" y2="16" gradientUnits="userSpaceOnUse">
        <stop stop-color="#f7df96" />
        <stop offset="0.55" stop-color="#d7a74a" />
        <stop offset="1" stop-color="#a87624" />
      </linearGradient>
    </defs>
  </svg>
`;

function coinIconMarkup(uid) {
  return `
    <svg class="coin-icon" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="cg-${uid}" x1="2" y1="2" x2="16" y2="16" gradientUnits="userSpaceOnUse">
          <stop stop-color="#f7df96" />
          <stop offset="0.55" stop-color="#d7a74a" />
          <stop offset="1" stop-color="#a87624" />
        </linearGradient>
      </defs>
      <circle cx="9" cy="9" r="7.5" fill="url(#cg-${uid})" stroke="#9e7126" stroke-width="1.15" />
      <circle cx="9" cy="9" r="5.2" stroke="#faecc0" stroke-width="0.75" opacity="0.82" />
      <rect x="6.8" y="6.8" width="4.4" height="4.4" rx="0.45" fill="#6f4c14" stroke="#f8e6b2" stroke-width="0.65" />
    </svg>
  `;
}

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this.pendingDeal = false;
    this._activeNodes = new Set();
    this._noiseBuffer = null;
    this._unlockBound = false;
    this._onUnlock = this._handleUnlock.bind(this);
    try {
      const saved = localStorage.getItem('pdk_sound');
      if (saved === '0') this.enabled = false;
    } catch {
      // Ignore storage restrictions
    }
  }

  _bindUnlock() {
    if (this._unlockBound) return;
    this._unlockBound = true;
    try {
      window.addEventListener('pointerdown', this._onUnlock, { capture: true, passive: true });
      window.addEventListener('touchstart', this._onUnlock, { capture: true, passive: true });
      window.addEventListener('keydown', this._onUnlock, { capture: true, passive: true });
    } catch {
      this._unlockBound = false;
    }
  }

  _unbindUnlock() {
    if (!this._unlockBound) return;
    this._unlockBound = false;
    try {
      window.removeEventListener('pointerdown', this._onUnlock, { capture: true });
      window.removeEventListener('touchstart', this._onUnlock, { capture: true });
      window.removeEventListener('keydown', this._onUnlock, { capture: true });
    } catch {
      // Ignore listener removal errors
    }
  }

  _handleUnlock(event) {
    try {
      this._unbindUnlock();
      const target = event && event.target;
      const isSoundBtn = Boolean(
        target && typeof target.closest === 'function' && target.closest('#btn-sound')
      );
      if (isSoundBtn || !this.enabled) {
        this.pendingDeal = false;
        return;
      }
      if (this.pendingDeal) {
        this.pendingDeal = false;
        this._withReady((ctx) => this._playDeal(ctx, true));
      }
    } catch {
      this.pendingDeal = false;
    }
  }

  ensure() {
    if (!this.enabled) return null;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
        this.master = null;
        this._noiseBuffer = null;
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  _getMaster(ctx) {
    if (!this.master || this.master.context !== ctx) {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.92, ctx.currentTime);
      if (typeof ctx.createDynamicsCompressor === 'function') {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.setValueAtTime(-16, ctx.currentTime);
        comp.knee.setValueAtTime(18, ctx.currentTime);
        comp.ratio.setValueAtTime(4, ctx.currentTime);
        comp.attack.setValueAtTime(0.004, ctx.currentTime);
        comp.release.setValueAtTime(0.12, ctx.currentTime);
        gain.connect(comp);
        comp.connect(ctx.destination);
      } else {
        gain.connect(ctx.destination);
      }
      this.master = gain;
    }
    return this.master;
  }

  _getNoiseBuffer(ctx) {
    if (this._noiseBuffer && this._noiseBuffer.sampleRate === ctx.sampleRate) {
      return this._noiseBuffer;
    }
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * 0.6));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this._noiseBuffer = buffer;
    return buffer;
  }

  _track(node) {
    this._activeNodes.add(node);
    node.onended = () => {
      this._activeNodes.delete(node);
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };
  }

  stopAll() {
    try {
      if (this.master && this.ctx) {
        const now = this.ctx.currentTime;
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setValueAtTime(0, now);
        try {
          this.master.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
      this.master = null;
      for (const node of this._activeNodes) {
        try {
          node.onended = null;
          node.stop();
        } catch {
          // Ignore already-stopped nodes
        }
        try {
          node.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
      this._activeNodes.clear();
      if (this.ctx && this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    } catch {
      // Never block gameplay
    }
  }

  _withReady(fn) {
    if (!this.enabled) return;
    try {
      const ctx = this.ensure();
      if (!ctx) return;
      if (ctx.state === 'running') {
        fn(ctx);
        return;
      }
      const requestedAt = Date.now();
      if (typeof ctx.resume === 'function') {
        ctx.resume()
          .then(() => {
            if (!this.enabled || this.ctx !== ctx || ctx.state !== 'running') return;
            if (Date.now() - requestedAt > 200) return;
            try {
              fn(ctx);
            } catch {
              // Never block gameplay
            }
          })
          .catch(() => {});
      }
    } catch {
      // Never block gameplay
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    this.pendingDeal = false;
    this._unbindUnlock();
    try {
      localStorage.setItem('pdk_sound', this.enabled ? '1' : '0');
    } catch {
      // Ignore storage restrictions
    }
    if (!this.enabled) {
      this.stopAll();
    } else {
      this._withReady((ctx) => {
        this._toneOn(ctx, 587.33, 0.08, 'triangle', 0.036, 0, 620);
        this._toneOn(ctx, 880, 0.13, 'sine', 0.034, 0.055);
        this._noiseOn(ctx, 0.028, 2500, 0.022, 0, 1.8, 'bandpass', 3200);
      });
    }
    return this.enabled;
  }

  _toneOn(ctx, freq, duration, type = 'sine', gainPeak = 0.06, delay = 0, freqEnd = null) {
    const master = this._getMaster(ctx);
    const now = ctx.currentTime + Math.max(0, delay);
    const safeDur = Math.max(0.02, duration);
    const safeFreq = Math.min(16000, Math.max(40, freq));
    const safePeak = Math.max(0.0005, gainPeak);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(safeFreq, now);
    if (typeof freqEnd === 'number' && Number.isFinite(freqEnd)) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.min(16000, Math.max(40, freqEnd)),
        now + safeDur
      );
    }
    const attack = Math.min(0.012, safeDur * 0.28);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(safePeak, now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + safeDur);
    osc.connect(gain);
    gain.connect(master);
    this._track(osc);
    osc.start(now);
    osc.stop(now + safeDur + 0.02);
  }

  _noiseOn(
    ctx,
    duration,
    filterFreq,
    gainPeak = 0.05,
    delay = 0,
    q = 1.4,
    filterType = 'bandpass',
    freqEnd = null
  ) {
    const master = this._getMaster(ctx);
    const now = ctx.currentTime + Math.max(0, delay);
    const safeDur = Math.max(0.015, Math.min(0.5, duration));
    const safeFreq = Math.min(16000, Math.max(80, filterFreq));
    const safePeak = Math.max(0.0005, gainPeak);
    const buffer = this._getNoiseBuffer(ctx);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const maxOffset = Math.max(0, buffer.duration - safeDur - 0.01);
    const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(safeFreq, now);
    if (typeof freqEnd === 'number' && Number.isFinite(freqEnd)) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.min(16000, Math.max(80, freqEnd)),
        now + safeDur
      );
    }
    filter.Q.setValueAtTime(Math.max(0.2, q), now);

    const gain = ctx.createGain();
    const attack = Math.min(0.005, safeDur * 0.2);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(safePeak, now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + safeDur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    this._track(src);
    src.start(now, offset, safeDur + 0.01);
  }

  _cardSnap(ctx, delay = 0, intensity = 1, pitchScale = 1) {
    const v = Math.max(0.4, Math.min(1.5, intensity));
    const p = Math.max(0.75, Math.min(1.35, pitchScale));
    this._noiseOn(ctx, 0.048, 2250 * p, 0.052 * v, delay, 1.5, 'bandpass', 1150 * p);
    this._noiseOn(ctx, 0.024, 4200 * p, 0.022 * v, delay, 0.9, 'highpass');
    this._toneOn(ctx, 185 * p, 0.055, 'triangle', 0.044 * v, delay, 108 * p);
  }

  tone(freq, duration, type = 'sine', gainPeak = 0.06, delay = 0) {
    this._withReady((ctx) => this._toneOn(ctx, freq, duration, type, gainPeak, delay));
  }

  noise(duration, filterFreq, gainPeak = 0.05, delay = 0) {
    this._withReady((ctx) => this._noiseOn(ctx, duration, filterFreq, gainPeak, delay));
  }

  _playDeal(ctx, short = false) {
    const count = short ? 5 : 10;
    const step = short ? 0.036 : 0.038;
    for (let i = 0; i < count; i++) {
      const t = i * step;
      const ratio = i / Math.max(1, count - 1);
      const jitter = (Math.random() - 0.5) * 260;
      const freq = 2050 + ratio * 720 + jitter;
      const amp = (short ? 0.03 : 0.034) * (0.75 + 0.35 * Math.sin(ratio * Math.PI));
      this._noiseOn(ctx, 0.034, freq, amp, t, 1.7, 'bandpass', freq * 0.65);
      if (i % 2 === 0) {
        this._toneOn(ctx, 190 + ratio * 55, 0.028, 'sine', 0.012, t, 130);
      }
    }
    this._cardSnap(ctx, count * step + 0.012, short ? 0.52 : 0.65, 1.08);
  }

  deal(short = false) {
    if (!this.enabled) return;
    try {
      if (this.ctx && this.ctx.state === 'running') {
        this.pendingDeal = false;
        this._unbindUnlock();
        this._playDeal(this.ctx, short);
        return;
      }
      this.pendingDeal = true;
      this._bindUnlock();
    } catch {
      // Never block gameplay
    }
  }

  select() {
    this._withReady((ctx) => {
      this._noiseOn(ctx, 0.028, 2600, 0.028, 0, 1.9, 'bandpass', 3400);
      this._toneOn(ctx, 760, 0.04, 'triangle', 0.022, 0, 840);
    });
  }

  play(move = null, seat = 0) {
    try {
      const type = move && typeof move.type === 'string' ? move.type : '';
      if (type.includes('炸弹')) {
        this.bomb();
        return;
      }
      const len = move && Array.isArray(move.cards) ? move.cards.length : 1;
      const high = move && typeof move.high === 'number' ? move.high : 8;
      const isSelf = seat === 0;
      const seatVol = isSelf ? 1 : 0.84;
      const rankBoost = 0.92 + Math.min(12, Math.max(0, high - 3)) * 0.018;

      this._withReady((ctx) => {
        if (type.includes('飞机')) {
          const snaps = Math.min(6, Math.max(4, Math.ceil(len / 2)));
          for (let i = 0; i < snaps; i++) {
            this._cardSnap(ctx, i * 0.036, 0.82 * seatVol, 0.96 + i * 0.055);
          }
          this._noiseOn(ctx, 0.22, 1100, 0.038 * seatVol, 0.02, 1.1, 'bandpass', 2800);
          const chord = [392, 493.88, 587.33, 783.99];
          chord.forEach((f, idx) => {
            this._toneOn(ctx, f, 0.16, 'triangle', 0.028 * seatVol, 0.03 + idx * 0.042);
          });
          return;
        }

        if (type.includes('连对')) {
          const pairs = Math.min(4, Math.max(2, Math.floor(len / 2)));
          for (let i = 0; i < pairs; i++) {
            const base = i * 0.068;
            const p = 0.95 + i * 0.06;
            this._cardSnap(ctx, base, 0.78 * seatVol, p);
            this._cardSnap(ctx, base + 0.026, 0.62 * seatVol, p * 1.06);
            this._toneOn(ctx, 330 * Math.pow(1.12, i), 0.075, 'sine', 0.022 * seatVol, base + 0.01);
          }
          return;
        }

        if (type.includes('顺子')) {
          const steps = Math.min(6, Math.max(5, len));
          const scale = [392, 440, 493.88, 587.33, 659.25, 783.99];
          for (let i = 0; i < steps; i++) {
            const t = i * 0.032;
            this._noiseOn(ctx, 0.032, 2100 + i * 240, 0.038 * seatVol, t, 1.6, 'bandpass', 1350 + i * 160);
            this._toneOn(ctx, scale[i % scale.length], 0.085, 'sine', 0.022 * seatVol, t + 0.008);
          }
          this._cardSnap(ctx, steps * 0.032, 0.72 * seatVol, 1.12);
          return;
        }

        if (type.includes('三') || type.includes('四')) {
          this._cardSnap(ctx, 0, 0.95 * seatVol, 0.94 * rankBoost);
          this._cardSnap(ctx, 0.038, 0.85 * seatVol, 1.02 * rankBoost);
          if (len >= 4) {
            this._cardSnap(ctx, 0.076, 0.72 * seatVol, 1.1 * rankBoost);
          }
          this._toneOn(ctx, 246.94 * rankBoost, 0.11, 'triangle', 0.034 * seatVol, 0.01, 220 * rankBoost);
          this._toneOn(ctx, 369.99 * rankBoost, 0.1, 'sine', 0.024 * seatVol, 0.045);
          return;
        }

        if (type.includes('对')) {
          this._cardSnap(ctx, 0, 0.88 * seatVol, 0.98 * rankBoost);
          this._cardSnap(ctx, 0.044, 0.76 * seatVol, 1.08 * rankBoost);
          this._toneOn(ctx, 329.63 * rankBoost, 0.08, 'sine', 0.024 * seatVol, 0.015);
          return;
        }

        this._cardSnap(ctx, 0, 0.92 * seatVol, rankBoost);
        this._toneOn(ctx, 290 * rankBoost, 0.068, 'sine', 0.022 * seatVol, 0.012, 340 * rankBoost);
      });
    } catch {
      // Never block gameplay
    }
  }

  bomb() {
    this._withReady((ctx) => {
      this._noiseOn(ctx, 0.24, 520, 0.13, 0, 0.9, 'lowpass', 160);
      this._noiseOn(ctx, 0.09, 2400, 0.065, 0.008, 1.2, 'bandpass', 950);
      this._toneOn(ctx, 132, 0.28, 'triangle', 0.095, 0, 46);
      this._toneOn(ctx, 220, 0.2, 'sawtooth', 0.038, 0.015, 110);
      this._toneOn(ctx, 392, 0.18, 'triangle', 0.036, 0.055);
      this._toneOn(ctx, 523.25, 0.24, 'sine', 0.042, 0.085);
    });
  }

  pass() {
    this._withReady((ctx) => {
      this._noiseOn(ctx, 0.045, 950, 0.022, 0, 1.2, 'bandpass', 620);
      this._toneOn(ctx, 295, 0.075, 'sine', 0.03, 0, 248);
      this._toneOn(ctx, 228, 0.09, 'sine', 0.024, 0.048, 198);
    });
  }

  myTurn() {
    this._withReady((ctx) => {
      this._toneOn(ctx, 523.25, 0.085, 'sine', 0.026, 0);
      this._toneOn(ctx, 659.25, 0.12, 'triangle', 0.024, 0.062);
    });
  }

  trickClear(nextLeader = null) {
    this._withReady((ctx) => {
      this._noiseOn(ctx, 0.11, 1100, 0.026, 0, 1.3, 'bandpass', 2200);
      if (nextLeader === 0) {
        this._toneOn(ctx, 440, 0.09, 'sine', 0.026, 0.01);
        this._toneOn(ctx, 554.37, 0.1, 'sine', 0.028, 0.065);
        this._toneOn(ctx, 659.25, 0.14, 'triangle', 0.03, 0.12);
      } else {
        this._toneOn(ctx, 440, 0.085, 'sine', 0.022, 0.01);
        this._toneOn(ctx, 523.25, 0.11, 'sine', 0.022, 0.06);
      }
    });
  }

  win() {
    this._withReady((ctx) => {
      const notes = [523.25, 587.33, 659.25, 783.99, 1046.5];
      notes.forEach((n, idx) => {
        const t = idx * 0.072;
        this._toneOn(ctx, n, 0.24, 'triangle', 0.048, t);
        if (idx === notes.length - 1) {
          this._toneOn(ctx, 659.25, 0.3, 'sine', 0.026, t + 0.01);
          this._toneOn(ctx, 783.99, 0.3, 'sine', 0.024, t + 0.01);
        }
      });
    });
  }

  lose() {
    this._withReady((ctx) => {
      this._toneOn(ctx, 392, 0.17, 'sine', 0.04, 0, 378);
      this._toneOn(ctx, 349.23, 0.18, 'sine', 0.036, 0.12, 336);
      this._toneOn(ctx, 293.66, 0.26, 'triangle', 0.034, 0.24, 261.63);
    });
  }

  quiz(ok) {
    this._withReady((ctx) => {
      if (ok) {
        this._toneOn(ctx, 587.33, 0.1, 'triangle', 0.042, 0);
        this._toneOn(ctx, 739.99, 0.11, 'triangle', 0.042, 0.065);
        this._toneOn(ctx, 880, 0.16, 'sine', 0.044, 0.13);
      } else {
        this._toneOn(ctx, 250, 0.11, 'sine', 0.042, 0, 220);
        this._toneOn(ctx, 198, 0.15, 'sine', 0.038, 0.09, 182);
      }
    });
  }
}

const sfx = new SoundEngine();

const dom = {
  app: document.getElementById('app'),
  tableStage: document.getElementById('table-stage'),
  roundPill: document.getElementById('round-pill'),
  modeButtons: Array.from(document.querySelectorAll('.mode-btn')),
  diffSelect: document.getElementById('difficulty-select'),
  btnRestart: document.getElementById('btn-restart'),
  btnSound: document.getElementById('btn-sound'),
  btnRules: document.getElementById('btn-rules'),
  trainingBar: document.getElementById('training-bar'),
  cardCounter: document.getElementById('card-counter'),
  btnCoachToggle: document.getElementById('btn-coach-toggle'),
  btnQuiz: document.getElementById('btn-quiz'),
  seats: [0, 1, 2].map((i) => document.getElementById(`seat-${i}`)),
  names: [0, 1, 2].map((i) => document.getElementById(`name-${i}`)),
  avatars: [0, 1, 2].map((i) => document.getElementById(`avatar-${i}`)),
  scores: [0, 1, 2].map((i) => document.getElementById(`score-${i}`)),
  counts: [0, 1, 2].map((i) => document.getElementById(`count-${i}`)),
  turnTags: [0, 1, 2].map((i) => document.getElementById(`turn-tag-${i}`)),
  oppHands: {
    1: document.getElementById('opp-hand-1'),
    2: document.getElementById('opp-hand-2'),
  },
  playSlots: [0, 1, 2].map((i) => document.getElementById(`play-slot-${i}`)),
  turnBanner: document.getElementById('turn-banner'),
  coachPanel: document.getElementById('coach-panel'),
  coachMoveText: document.getElementById('coach-move-text'),
  coachReason: document.getElementById('coach-reason'),
  btnCoachApply: document.getElementById('btn-coach-apply'),
  selectionHint: document.getElementById('selection-hint'),
  btnPass: document.getElementById('btn-pass'),
  btnClear: document.getElementById('btn-clear'),
  btnHint: document.getElementById('btn-hint'),
  btnPlay: document.getElementById('btn-play'),
  playerHand: document.getElementById('player-hand'),
  toast: document.getElementById('toast'),
  modalBackdrop: document.getElementById('modal-backdrop'),
  modalRules: document.getElementById('modal-rules'),
  modalSettlement: document.getElementById('modal-settlement'),
  settlementTag: document.getElementById('settlement-tag'),
  settlementTitle: document.getElementById('settlement-title'),
  settlementBody: document.getElementById('settlement-body'),
  settlementFooter: document.getElementById('settlement-footer'),
  modalConfirm: document.getElementById('modal-confirm'),
  confirmMessage: document.getElementById('confirm-message'),
  btnConfirmRestart: document.getElementById('btn-confirm-restart'),
  modalQuiz: document.getElementById('modal-quiz'),
  quizStats: document.getElementById('quiz-stats'),
  quizQuestion: document.getElementById('quiz-question'),
  quizOptions: document.getElementById('quiz-options'),
  quizFeedback: document.getElementById('quiz-feedback'),
  btnQuizNext: document.getElementById('btn-quiz-next'),
  btnMultiplayer: document.getElementById('btn-multiplayer'),
  mpEntryDot: document.getElementById('mp-entry-dot'),
  mpEntryAvatar: document.getElementById('mp-entry-avatar'),
  mpEntryLabel: document.getElementById('mp-entry-label'),
  modalMultiplayer: document.getElementById('modal-multiplayer'),
  mpConnPill: document.getElementById('mp-conn-pill'),
  mpAuthView: document.getElementById('mp-auth-view'),
  mpAuthTabs: Array.from(document.querySelectorAll('.mp-auth-tab')),
  mpAuthError: document.getElementById('mp-auth-error'),
  mpLoginForm: document.getElementById('mp-login-form'),
  mpLoginPhone: document.getElementById('mp-login-phone'),
  mpLoginPassword: document.getElementById('mp-login-password'),
  mpRegisterForm: document.getElementById('mp-register-form'),
  mpRegPhone: document.getElementById('mp-reg-phone'),
  mpRegNickname: document.getElementById('mp-reg-nickname'),
  mpRegPassword: document.getElementById('mp-reg-password'),
  mpLobbyView: document.getElementById('mp-lobby-view'),
  mpProfileAvatar: document.getElementById('mp-profile-avatar'),
  mpProfileName: document.getElementById('mp-profile-name'),
  mpProfileGender: document.getElementById('mp-profile-gender'),
  mpProfilePhone: document.getElementById('mp-profile-phone'),
  mpProfileStats: document.getElementById('mp-profile-stats'),
  mpAvatarInput: document.getElementById('mp-avatar-input'),
  btnMpLogout: document.getElementById('btn-mp-logout'),
  mpDiffSelect: document.getElementById('mp-diff-select'),
  mpSeatsGrid: document.getElementById('mp-seats-grid'),
  mpLobbyHint: document.getElementById('mp-lobby-hint'),
  mpModalFooter: document.getElementById('mp-modal-footer'),
  btnMpOffline: document.getElementById('btn-mp-offline'),
  btnMpReturnLobby: document.getElementById('btn-mp-return-lobby'),
  btnMpResume: document.getElementById('btn-mp-resume'),
  btnMpStart: document.getElementById('btn-mp-start'),
};

const state = {
  networkMode: false,
  mode: 'normal',
  difficulty: 1,
  coachOpen: true,
  round: 1,
  scores: [INITIAL_SCORE, INITIAL_SCORE, INITIAL_SCORE],
  bombDelta: [0, 0, 0],
  hands: [[], [], []],
  seenCards: [],
  playHistory: [],
  turn: 0,
  lastMove: null,
  trickOwner: null,
  passCount: 0,
  trickSlots: [null, null, null],
  resolvingTrick: false,
  roundEnded: false,
  matchOver: false,
  selectedIds: new Set(),
  hintCandidates: [],
  hintIndex: -1,
  currentCoach: null,
  statusText: '',
  activeModal: null,
  timerToken: 0,
  pendingTimers: new Set(),
  toastTimer: null,
  stampCounter: 0,
  lastPlayerHandSignature: '',
  lastOppSignatures: { 1: '', 2: '' },
  lastAvatarSignatures: ['', '', ''],
  quiz: {
    correct: 0,
    total: 0,
    streak: 0,
    current: null,
    answered: false,
    lastKey: '',
  },
};

const dragState = {
  active: false,
  action: 'add',
  touched: new Set(),
  pointerId: null,
};

function cloneCards(cards) {
  return cards.map((c) => ({ id: c.id, r: c.r, s: c.s }));
}

function cloneMove(move) {
  if (!move) return null;
  return {
    type: move.type,
    high: move.high,
    cards: cloneCards(move.cards),
  };
}

function schedule(fn, delay) {
  if (!state._timerMeta) state._timerMeta = new Map();
  if (!state._pausedTimers) state._pausedTimers = [];
  const token = state.timerToken;
  const ms = Math.max(0, Number(delay) || 0);
  if (state._timersPaused || state.activeModal) {
    state._timersPaused = true;
    state._pausedTimers.push({ fn, token, remaining: ms });
    return null;
  }
  const endTime = Date.now() + ms;
  const id = window.setTimeout(() => {
    state.pendingTimers.delete(id);
    state._timerMeta.delete(id);
    if (token !== state.timerToken) return;
    fn();
  }, ms);
  state.pendingTimers.add(id);
  state._timerMeta.set(id, { fn, token, endTime });
  return id;
}

function pausePendingTimers() {
  if (!state._timerMeta) state._timerMeta = new Map();
  if (!state._pausedTimers) state._pausedTimers = [];
  state._timersPaused = true;
  const now = Date.now();
  for (const id of state.pendingTimers) {
    window.clearTimeout(id);
    const meta = state._timerMeta.get(id);
    if (meta && meta.token === state.timerToken) {
      state._pausedTimers.push({
        fn: meta.fn,
        token: meta.token,
        remaining: Math.max(0, meta.endTime - now),
      });
    }
  }
  state.pendingTimers.clear();
  state._timerMeta.clear();
}

function resumePendingTimers() {
  if (!state._timerMeta) state._timerMeta = new Map();
  if (!state._pausedTimers) state._pausedTimers = [];
  state._timersPaused = false;
  if (state.activeModal) return;
  const queued = state._pausedTimers;
  state._pausedTimers = [];
  for (const item of queued) {
    if (item.token !== state.timerToken) continue;
    schedule(item.fn, item.remaining);
  }
}

function cancelPendingTimers() {
  state.timerToken += 1;
  for (const id of state.pendingTimers) {
    window.clearTimeout(id);
  }
  state.pendingTimers.clear();
  if (state._timerMeta) state._timerMeta.clear();
  if (state._pausedTimers) state._pausedTimers.length = 0;
  if (!state.activeModal) state._timersPaused = false;
}

function showToast(text, duration = 2200) {
  if (state.toastTimer) window.clearTimeout(state.toastTimer);
  dom.toast.textContent = text;
  dom.toast.hidden = false;
  dom.toast.classList.remove('is-show');
  void dom.toast.offsetWidth;
  dom.toast.classList.add('is-show');
  state.toastTimer = window.setTimeout(() => {
    dom.toast.classList.remove('is-show');
    dom.toast.hidden = true;
  }, duration);
}

function formatCardsInline(cards) {
  return sortCards(cards)
    .map((c) => rank(c.r))
    .join(' ');
}

function formatMoveLabel(move) {
  if (!move) return '不出';
  if (move.type === '飞机') {
    const k = move.cards.length / 5;
    return `飞机 · ${rank(move.high - k + 1)}~${rank(move.high)} 带${k * 2}张`;
  }
  return `${move.type} · ${formatCardsInline(move.cards)}`;
}

function isBombMove(move) {
  return Boolean(move && typeof move.type === 'string' && move.type.includes('炸'));
}

function resetHints() {
  state.hintCandidates = [];
  state.hintIndex = -1;
}

function computeOutsideCounts() {
  const seenMap = Object.fromEntries(RANKS_DESC.map((r) => [r, 0]));
  const ownMap = Object.fromEntries(RANKS_DESC.map((r) => [r, 0]));
  for (const c of state.seenCards) {
    seenMap[c.r] = (seenMap[c.r] || 0) + 1;
  }
  for (const c of state.hands[0]) {
    ownMap[c.r] = (ownMap[c.r] || 0) + 1;
  }
  const outsideMap = {};
  for (const r of RANKS_DESC) {
    outsideMap[r] = Math.max(0, (DECK_TOTALS[r] || 0) - seenMap[r] - ownMap[r]);
  }
  return { seenMap, ownMap, outsideMap };
}

function startMatch() {
  cancelPendingTimers();
  closeModal();
  state.round = 1;
  state.scores = [INITIAL_SCORE, INITIAL_SCORE, INITIAL_SCORE];
  state.matchOver = false;
  startRound(0);
}

function startRound(starterSeat) {
  cancelPendingTimers();
  closeModal();
  state.bombDelta = [0, 0, 0];
  const dealt = deal(starterSeat);
  state.hands = dealt.map((h) => sortCards(cloneCards(h)));
  state.seenCards = [];
  state.playHistory = [];
  state.turn = starterSeat;
  state.lastMove = null;
  state.trickOwner = null;
  state.passCount = 0;
  state.trickSlots = [null, null, null];
  state.resolvingTrick = false;
  state.roundEnded = false;
  state.selectedIds.clear();
  resetHints();
  state.statusText =
    starterSeat === 0
      ? '新局开始，轮到你先手领出'
      : `第 ${state.round} 局开始，由 ${PLAYERS[starterSeat].name} 先手领出`;

  renderAll({ forceHands: true });
  sfx.deal();

  const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!reducedMotion) {
    const groups = [
      Array.from(document.querySelectorAll('.hand-card')),
      Array.from(document.querySelectorAll('#opp-hand-1 .opp-card')),
      Array.from(document.querySelectorAll('#opp-hand-2 .opp-card'))
    ];
    const start = Number.isInteger(state.turn) ? ((state.turn % 3) + 3) % 3 : 0;
    const order = [];
    const maxLen = Math.max(groups[0].length, groups[1].length, groups[2].length);
    for (let r = 0; r < maxLen; r++) {
      for (let o = 0; o < 3; o++) {
        const seat = (start + o) % 3;
        const el = groups[seat][r];
        if (el) order.push({ el, seat });
      }
    }
    const offsets = ['0 -12px', '-10px 0', '10px 0'];
    const duration = 160;
    const step = order.length > 1 ? Math.min(9, Math.floor(420 / (order.length - 1))) : 0;
    order.forEach(({ el, seat }, idx) => {
      if (typeof el.animate === 'function') {
        el.animate(
          [
            { opacity: 0, translate: offsets[seat] },
            { opacity: 1, translate: '0 0' }
          ],
          {
            duration,
            delay: idx * step,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'backwards'
          }
        );
      }
    });
  }

  if (state.turn !== 0) {
    queueAiTurn();
  }
}

function getSelectedCards() {
  return state.hands[0].filter((c) => state.selectedIds.has(c.id));
}

function evaluateHumanSelection() {
  const cards = getSelectedCards();
  if (cards.length === 0) {
    return { cards, move: null, canPlay: false, message: '' };
  }
  const move = analyze(cards);
  if (!move) {
    return { cards, move: null, canPlay: false, message: `已选 ${cards.length} 张 · 非合法牌型` };
  }
  const canTurn = state.turn === 0 && !state.resolvingTrick && !state.roundEnded;
  if (!state.lastMove) {
    return {
      cards,
      move,
      canPlay: canTurn,
      message: `${move.type} · ${canTurn ? '可以领出' : '等待你的回合'}`,
    };
  }
  const ok = beats(move, state.lastMove);
  return {
    cards,
    move,
    canPlay: canTurn && ok,
    message: ok
      ? `${move.type} · ${canTurn ? '可压过上家' : '等待你的回合'}`
      : `${move.type} · 压不过当前桌面牌`,
  };
}

function executePlay(seat, move) {
  const playIds = new Set(move.cards.map((c) => c.id));
  state.hands[seat] = sortCards(state.hands[seat].filter((c) => !playIds.has(c.id)));
  state.seenCards.push(...cloneCards(move.cards));
  state.playHistory.push({
    seat,
    action: 'play',
    move: cloneMove(move),
  });

  for (let i = 0; i < 3; i++) {
    if (i !== seat && state.trickSlots[i]?.kind === 'pass') {
      state.trickSlots[i] = null;
    }
  }
  state.trickSlots[seat] = {
    kind: 'play',
    move: cloneMove(move),
    stamp: ++state.stampCounter,
  };
  state.lastMove = cloneMove(move);
  state.trickOwner = seat;
  state.passCount = 0;

  if (seat === 0) {
    state.selectedIds.clear();
  }
  resetHints();

  if (isBombMove(move)) {
    sfx.bomb();
    triggerBombEffect();
  } else {
    sfx.play(move, seat);
  }

  if (state.hands[seat].length === 0) {
    state.roundEnded = true;
    state.statusText =
      seat === 0
        ? '你已出完所有手牌，本局获胜！'
        : `${PLAYERS[seat].name} 出完手牌，本局结束`;
    renderAll({ forceHands: true });
    schedule(() => handleRoundWin(seat), SETTLE_DELAY_MS);
    return;
  }

  const nextSeat = (seat + 1) % 3;
  state.turn = nextSeat;
  if (nextSeat === 0) sfx.myTurn();
  const actor = seat === 0 ? '你' : PLAYERS[seat].name;
  const nextLabel = nextSeat === 0 ? '轮到你跟牌' : `轮到 ${PLAYERS[nextSeat].name} 思考…`;
  state.statusText = `${actor}打出 ${move.type} · ${nextLabel}`;

  renderAll({ forceHands: true });

  if (state.turn !== 0) {
    queueAiTurn();
  }
}

function executePass(seat) {
  if (!state.lastMove) return;
  if (moves(state.hands[seat] || [], state.lastMove).length > 0) return;
  state.playHistory.push({
    seat,
    action: 'pass',
    move: null,
  });

  state.trickSlots[seat] = {
    kind: 'pass',
    stamp: ++state.stampCounter,
  };
  state.passCount += 1;
  if (seat === 0) {
    state.selectedIds.clear();
  }
  resetHints();
  sfx.pass();

  if (state.passCount >= 2) {
    const owner = state.trickOwner;
    state.resolvingTrick = true;
    const ownerText = owner === 0 ? '你' : PLAYERS[owner].name;
    state.statusText = `两家均无牌可管 · ${ownerText} 重新获得领出权`;
    renderAll({ forceHands: false });

    schedule(() => {
      finishTrickReset(owner);
    }, TRICK_RESET_DELAY_MS);
    return;
  }

  const nextSeat = (seat + 1) % 3;
  state.turn = nextSeat;
  if (nextSeat === 0) sfx.myTurn();
  const actor = seat === 0 ? '你' : PLAYERS[seat].name;
  const ownerName = state.trickOwner === 0 ? '你' : PLAYERS[state.trickOwner].name;
  state.statusText =
    nextSeat === 0
      ? `${actor}不出 · 轮到你应对 ${ownerName} 的 ${state.lastMove.type}`
      : `${actor}不出 · 轮到 ${PLAYERS[nextSeat].name} 思考…`;

  renderAll({ forceHands: false });

  if (state.turn !== 0) {
    queueAiTurn();
  }
}

function finishTrickReset(nextLeader) {
  let bombResult = null;
  if (
    !state.roundEnded &&
    !state.matchOver &&
    state.passCount === 2 &&
    state.lastMove &&
    isBombMove(state.lastMove) &&
    state.trickOwner === nextLeader
  ) {
    bombResult = settleBomb(state.scores, nextLeader);
    state.scores = [...bombResult.scores];
    for (let i = 0; i < 3; i++) {
      state.bombDelta[i] += bombResult.delta[i];
    }
    renderSeatHeaders();
    const lossText = [0, 1, 2]
      .filter((i) => i !== nextLeader)
      .map((i) => `${PLAYERS[i].name} ${bombResult.delta[i]}`)
      .join('，');
    showToast(`炸弹得分！${PLAYERS[nextLeader].name} +${bombResult.delta[nextLeader]}（${lossText}）`);
  }

  state.trickSlots = [null, null, null];
  state.lastMove = null;
  state.trickOwner = null;
  state.passCount = 0;
  state.resolvingTrick = false;
  state.turn = nextLeader;
  resetHints();

  if (bombResult && bombResult.over) {
    state.matchOver = true;
    state.roundEnded = true;
    state.statusText = '有玩家因炸弹积分归零，整场对局结束';
    renderAll({ forceHands: false });
    handleBombMatchOver(bombResult);
    return;
  }

  sfx.trickClear(nextLeader);

  state.statusText =
    nextLeader === 0
      ? '新一轮牌权归你，请自由领出'
      : `新一轮牌权归 ${PLAYERS[nextLeader].name}，等待领出…`;

  renderAll({ forceHands: false });

  if (state.turn !== 0) {
    queueAiTurn();
  }
}

function queueAiTurn() {
  const seat = state.turn;
  if (seat === 0 || state.roundEnded || state.resolvingTrick) return;

  const delay = AI_DELAY_MS + Math.floor(Math.random() * 240);
  schedule(() => {
    if (state.turn !== seat || state.roundEnded || state.resolvingTrick) return;
    const hand = state.hands[seat];
    const remaining = [
      state.hands[(seat + 1) % 3].length,
      state.hands[(seat + 2) % 3].length,
    ];
    let chosen = choose(hand, state.lastMove, state.difficulty, remaining);

    if (chosen && !validateMoveAgainstHand(chosen, hand, state.lastMove)) {
      chosen = null;
    }

    if (!chosen) {
      const legal = moves(hand, state.lastMove);
      if (legal.length > 0) {
        chosen = legal.find((m) => !isBombMove(m)) || legal[0];
      } else if (!state.lastMove && hand.length > 0) {
        chosen = analyze([hand[hand.length - 1]]);
      }
    }

    if (chosen) {
      executePlay(seat, chosen);
    } else {
      executePass(seat);
    }
  }, delay);
}

function validateMoveAgainstHand(move, hand, prev) {
  if (!move || !Array.isArray(move.cards) || move.cards.length === 0) return false;
  const handIds = new Set(hand.map((c) => c.id));
  if (!move.cards.every((c) => handIds.has(c.id))) return false;
  const checked = analyze(move.cards);
  if (!checked) return false;
  return beats(checked, prev);
}

function triggerBombEffect() {
  dom.app.classList.remove('is-bomb-flash');
  void dom.app.offsetWidth;
  dom.app.classList.add('is-bomb-flash');
  window.setTimeout(() => dom.app.classList.remove('is-bomb-flash'), 520);
}

function handleHumanPlay() {
  if (state.turn !== 0 || state.resolvingTrick || state.roundEnded) return;
  const evalRes = evaluateHumanSelection();
  if (!evalRes.canPlay || !evalRes.move) {
    if (evalRes.cards.length === 0) {
      showToast('请先选择要打出的手牌');
    } else {
      showToast(evalRes.message || '当前所选牌无法打出');
    }
    return;
  }
  if (state.networkMode) {
    mpClient.play(evalRes.move.cards.map((c) => c.id));
    return;
  }
  executePlay(0, evalRes.move);
}

function handleHumanPass() {
  if (state.turn !== 0 || state.resolvingTrick || state.roundEnded) return;
  if (!state.lastMove) {
    showToast('当前由你领出，必须出牌');
    return;
  }
  const legal = moves(state.hands[0] || [], state.lastMove);
  if (legal.length > 0) {
    const onlyBomb = legal.every(isBombMove);
    showToast(onlyBomb ? '仅剩炸弹可压，必须出炸弹' : '有牌可管必须出牌，不可不出');
    return;
  }
  if (state.networkMode) {
    mpClient.pass();
    return;
  }
  executePass(0);
}

function buildHintCandidates() {
  const hand = state.hands[0];
  const prev = state.lastMove;
  const remaining = [state.hands[1].length, state.hands[2].length];
  const coachRes = coach(hand, prev, remaining);
  const all = moves(hand, prev) || [];

  const list = [];
  const seenKeys = new Set();

  const pushUnique = (mv, dedupeByShape = false) => {
    if (!mv || !mv.cards || mv.cards.length === 0) return;
    if (!validateMoveAgainstHand(mv, hand, prev)) return;
    const idKey = mv.cards
      .map((c) => c.id)
      .sort()
      .join(',');
    const shapeKey = `${mv.type}|${mv.high}|${mv.cards.length}`;
    if (seenKeys.has(idKey) || (dedupeByShape && seenKeys.has(shapeKey))) return;
    seenKeys.add(idKey);
    seenKeys.add(shapeKey);
    list.push(mv);
  };

  if (coachRes?.move) {
    pushUnique(coachRes.move, false);
  }
  for (const mv of all) {
    pushUnique(mv, true);
    if (list.length >= 16) break;
  }
  return list;
}

function handleHumanHint() {
  if (state.turn !== 0 || state.resolvingTrick || state.roundEnded) return;
  if (state.hintCandidates.length === 0) {
    state.hintCandidates = buildHintCandidates();
    state.hintIndex = -1;
  }
  if (state.hintCandidates.length === 0) {
    state.selectedIds.clear();
    syncHandSelectionClasses();
    updateActionControls();
    showToast('没有能压过的牌，可点击「不出」');
    return;
  }
  state.hintIndex = (state.hintIndex + 1) % state.hintCandidates.length;
  const pick = state.hintCandidates[state.hintIndex];
  selectMoveCards(pick);
}

function selectMoveCards(move) {
  if (!move || !move.cards) return;
  state.selectedIds = new Set(move.cards.map((c) => c.id));
  sfx.select();
  syncHandSelectionClasses();
  updateActionControls();
}

function clearSelection() {
  if (state.selectedIds.size === 0) return;
  state.selectedIds.clear();
  sfx.select();
  syncHandSelectionClasses();
  updateActionControls();
}

function handleRoundWin(winner) {
  if (state.lastMove && isBombMove(state.lastMove) && state.trickOwner === winner) {
    const finalBombResult = settleBomb(state.scores, winner);
    state.scores = [...finalBombResult.scores];
    for (let i = 0; i < 3; i++) {
      state.bombDelta[i] += finalBombResult.delta[i];
    }
  }

  const counts = state.hands.map((h) => h.length);
  const handResult = settle(state.scores, counts, winner);
  const bombDelta = [...state.bombDelta];
  const handDelta = [...handResult.delta];
  const result = {
    ...handResult,
    delta: [0, 1, 2].map((i) => bombDelta[i] + handDelta[i]),
    bombDelta,
    handDelta,
  };
  state.scores = [...result.scores];
  state.matchOver = Boolean(result.over);

  if (winner === 0 || (result.over && result.leaders.includes(0))) {
    sfx.win();
  } else {
    sfx.lose();
  }

  renderSeatHeaders();
  openMatchSettlement(winner, counts, result);
}

function handleBombMatchOver(bombResult) {
  const counts = state.hands.map((h) => h.length);
  const bombDelta = [...state.bombDelta];
  const result = {
    ...bombResult,
    delta: [...bombDelta],
    bombDelta,
    handDelta: [0, 0, 0],
  };

  if (result.leaders.includes(0)) {
    sfx.win();
  } else {
    sfx.lose();
  }

  renderSeatHeaders();
  openMatchSettlement(null, counts, result);
}

function openMatchSettlement(winner, counts, result) {
  const { scores, delta, over, leaders } = result;
  const bombDelta = result.bombDelta ?? state.bombDelta;
  const handDelta = result.handDelta ?? (winner === null ? [0, 0, 0] : delta);
  const hasBombChange = bombDelta.some((v) => v !== 0);
  const fmtDelta = (v) => (v > 0 ? `+${v}` : `${v}`);
  const leaderNames = leaders.map((i) => PLAYERS[i].name).join('、');

  if (over) {
    dom.settlementTag.textContent = `全场比赛终局 · 共 ${state.round} 局`;
    dom.settlementTitle.textContent =
      leaders.length > 1
        ? `并列冠军：${leaderNames}`
        : leaders[0] === 0
          ? '恭喜夺得全场冠军'
          : `${leaderNames} 赢得全场胜利`;
  } else {
    dom.settlementTag.textContent = `第 ${state.round} 局结算`;
    dom.settlementTitle.textContent =
      winner === 0 ? '本局你率先出完，漂亮拿下！' : `${PLAYERS[winner].name} 赢得本局`;
  }

  const rowsHtml = [0, 1, 2]
    .map((seat) => {
      const rem = state.hands[seat];
      const d = delta[seat];
      const bDelta = bombDelta[seat];
      const hDelta = handDelta[seat];
      const deltaStr = fmtDelta(d);
      const deltaClass = d > 0 ? 'is-pos' : d < 0 ? 'is-neg' : '';
      const isChamp = over && leaders.includes(seat);
      const isRoundWinner = winner !== null && seat === winner;
      const miniCards =
        rem.length > 0
          ? rem.map((c) => `<span class="mini-card">${cardFace(c)}</span>`).join('')
          : isRoundWinner
            ? '<span class="cleared-pill">已出完</span>'
            : '';
      const baseSub =
        winner === null
          ? `剩 ${counts[seat]} 张（未计剩牌）`
          : counts[seat] === 0
            ? '本局赢家'
            : counts[seat] >= 16
              ? `剩 ${counts[seat]} 张（一张未出 · 加倍）`
              : counts[seat] <= 2
                ? `剩 ${counts[seat]} 张（免扣）`
                : `剩 ${counts[seat]} 张`;
      const subText = hasBombChange
        ? `${baseSub} · 炸弹 ${fmtDelta(bDelta)} / 剩牌 ${fmtDelta(hDelta)}`
        : baseSub;

      return `
        <div class="settle-row ${isRoundWinner ? 'is-winner' : ''} ${isChamp ? 'is-champion' : ''}" data-bomb-delta="${bDelta}" data-hand-delta="${hDelta}">
          <div class="settle-top">
            <div class="settle-player">
              <span class="settle-avatar">${renderPlayerAvatarHtml(PLAYERS[seat], seat)}</span>
              <div>
                <strong>${escapeHtml(PLAYERS[seat].name)}${isChamp ? ' · 冠军' : ''}</strong>
                <span class="settle-sub">${subText}</span>
              </div>
            </div>
            <div class="settle-score-box">
              <span class="settle-delta ${deltaClass}">${deltaStr}</span>
              <span class="settle-total">${coinIconMarkup(`st-${seat}`)}<span>${scores[seat]}</span></span>
            </div>
          </div>
          <div class="settle-cards">${miniCards}</div>
        </div>
      `;
    })
    .join('');

  const summaryNote = over
    ? winner === null
      ? `<p class="settlement-note">有玩家因炸弹积分归零，整场对局立即结束（不额外结算剩牌）。</p>`
      : `<p class="settlement-note">有玩家积分归零，整场对局结束。</p>`
    : `<p class="settlement-note">下局将由本局赢家 <strong>${PLAYERS[winner].name}</strong> 先手领出。</p>`;

  dom.settlementBody.innerHTML = `${summaryNote}<div class="settle-list">${rowsHtml}</div>`;

  if (state.networkMode) {
    if (over) {
      dom.settlementFooter.innerHTML = `
        <button class="act-btn act-secondary" type="button" data-action="mp-lobby">返回大厅</button>
        <button class="act-btn act-primary" type="button" data-action="mp-rematch">再来一场</button>
      `;
      dom.settlementFooter.querySelector('[data-action="mp-lobby"]')?.addEventListener('click', () => mpClient.returnToLobby());
      dom.settlementFooter.querySelector('[data-action="mp-rematch"]')?.addEventListener('click', () => mpClient.rematch());
    } else {
      dom.settlementFooter.innerHTML = `
        <button class="act-btn act-secondary" type="button" data-action="mp-lobby">返回大厅</button>
        <button class="act-btn act-primary" type="button" data-action="mp-next">开始下一局</button>
      `;
      dom.settlementFooter.querySelector('[data-action="mp-lobby"]')?.addEventListener('click', () => mpClient.returnToLobby());
      dom.settlementFooter.querySelector('[data-action="mp-next"]')?.addEventListener('click', () => mpClient.nextRound());
    }
  } else if (over) {
    dom.settlementFooter.innerHTML = `
      <button class="act-btn act-primary" type="button" data-action="new-match">再来一场</button>
    `;
    dom.settlementFooter.querySelector('[data-action="new-match"]')?.addEventListener('click', startMatch);
  } else {
    dom.settlementFooter.innerHTML = `
      <button class="act-btn act-secondary" type="button" data-action="new-match">重开整场</button>
      <button class="act-btn act-primary" type="button" data-action="next-round">开始下一局</button>
    `;
    dom.settlementFooter.querySelector('[data-action="new-match"]')?.addEventListener('click', startMatch);
    dom.settlementFooter.querySelector('[data-action="next-round"]')?.addEventListener('click', () => {
      state.round += 1;
      startRound(winner);
    });
  }

  openModal('settlement');
}

function setMode(nextMode) {
  if (state.networkMode) return;
  if (!['normal', 'training', 'god'].includes(nextMode)) return;
  state.mode = nextMode;
  dom.app.dataset.mode = nextMode;

  for (const btn of dom.modeButtons) {
    const active = btn.dataset.mode === nextMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }

  dom.trainingBar.hidden = nextMode !== 'training';
  renderOpponentHands(true);
  renderTrainingTools();
}

function renderAll({ forceHands = false } = {}) {
  dom.app.dataset.mode = state.mode;
  dom.trainingBar.hidden = state.mode !== 'training';

  dom.roundPill.textContent = `第 ${state.round} 局`;

  renderSeatHeaders();
  renderOpponentHands(forceHands);
  renderTrickSlots();
  renderTurnBanner();
  renderPlayerHand(forceHands);
  updateActionControls();
  renderTrainingTools();
}

function renderPlayerAvatarHtml(player, fallbackSeat = 0) {
  if (player && player.avatarUrl) {
    return `<img class="custom-avatar-img" src="${escapeHtml(player.avatarUrl)}" alt="${escapeHtml(player.name || player.nickname || '头像')}" />`;
  }
  if (player && player.gender === '女') {
    return avatar(1);
  }
  if (player && player.type === 'bot') {
    return avatar(fallbackSeat === 1 ? 1 : 2);
  }
  return avatar(fallbackSeat);
}

function renderSeatHeaders() {
  for (let i = 0; i < 3; i++) {
    const isTurn = state.turn === i && !state.roundEnded && !state.resolvingTrick;
    const count = state.hands[i].length;
    const p = PLAYERS[i];
    if (dom.names[i]) {
      dom.names[i].textContent = p.name;
    }
    const avSig = `${p.avatarUrl || ''}|${p.gender || ''}|${p.type || ''}|${i}`;
    if (state.lastAvatarSignatures[i] !== avSig) {
      state.lastAvatarSignatures[i] = avSig;
      dom.avatars[i].innerHTML = renderPlayerAvatarHtml(p, i);
    }
    dom.seats[i].classList.toggle('is-turn', isTurn);
    dom.seats[i].classList.toggle('is-low', count > 0 && count <= 2);
    dom.turnTags[i].hidden = !isTurn;
    dom.scores[i].innerHTML = `${coinIconMarkup(`hud-${i}`)}<span>${state.scores[i]}</span>`;
    dom.counts[i].textContent = count === 1 ? '报单 1张' : `${count}张`;
    dom.counts[i].classList.toggle('is-danger', count > 0 && count <= 2);
  }
}

const HISTORY_SEAT_ORDER = [2, 0, 1];
let lastRoundHistorySig = '';
let historyKeyBound = false;

function escapeHistoryHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isRedHistorySuit(suit) {
  return suit === '♥' || suit === '♦' || suit === '♡' || suit === '♢' || suit === 'H' || suit === 'D';
}

function getHistoryPlayerName(seat) {
  return (PLAYERS && PLAYERS[seat] && PLAYERS[seat].name) || (seat === 0 ? '我' : seat === 1 ? '苏清澜' : '陆沉舟');
}

function getPlayHistorySignature(history) {
  if (!Array.isArray(history) || history.length === 0) return 'empty';
  return history
    .map((entry, idx) => {
      const cards = entry && entry.move && Array.isArray(entry.move.cards)
        ? entry.move.cards.map((c) => (c.id != null ? c.id : `${c.r}${c.s}`)).join(',')
        : '';
      return `${idx}:${entry ? entry.seat : ''}:${entry ? entry.action : ''}:${entry && entry.move ? entry.move.type : ''}:${cards}`;
    })
    .join('|');
}

function renderHistoryCardBadge(card) {
  const suit = card && card.s != null ? String(card.s) : '';
  const text = card ? rank(card.r) : '';
  const colorClass = isRedHistorySuit(suit) ? 'is-red' : 'is-black';
  return `<span class="rh-card ${colorClass}"><span class="rh-rank">${escapeHistoryHtml(text)}</span><span class="rh-suit">${escapeHistoryHtml(suit)}</span></span>`;
}

function groupHistoryBySeat(history) {
  const grouped = { 0: [], 1: [], 2: [] };
  (history || []).forEach((entry, idx) => {
    if (!entry || entry.action !== 'play' || !entry.move || !Array.isArray(entry.move.cards) || entry.move.cards.length === 0) {
      return;
    }
    if (!grouped[entry.seat]) grouped[entry.seat] = [];
    grouped[entry.seat].push({
      step: idx + 1,
      move: entry.move,
    });
  });
  return grouped;
}

function getHistoryCounts(history) {
  let plays = 0;
  let passes = 0;
  (history || []).forEach((entry) => {
    if (!entry) return;
    if (entry.action === 'play') plays += 1;
    else if (entry.action === 'pass') passes += 1;
  });
  return { plays, passes };
}

function renderHistoryHandGroup(item, compact = false) {
  const move = item.move;
  const moveType = move && move.type ? String(move.type) : '';
  const isBomb = moveType.includes('炸');
  const cardsHtml = (move && Array.isArray(move.cards) ? move.cards : [])
    .map(renderHistoryCardBadge)
    .join('');
  const titleAttr = escapeHistoryHtml(`第${item.step}步 · ${moveType || '出牌'}`);
  const metaHtml = compact
    ? `<span class="rh-step">#${item.step}</span>`
    : `<span class="rh-step">#${item.step}</span>${moveType ? `<span class="rh-type${isBomb ? ' is-bomb' : ''}">${escapeHistoryHtml(moveType)}</span>` : ''}`;
  return `<span class="rh-hand-group${isBomb ? ' is-bomb' : ''}" title="${titleAttr}">${metaHtml}<span class="rh-cards">${cardsHtml}</span></span>`;
}

function renderHistoryReviewSectionsHtml(history) {
  const list = Array.isArray(history) ? history : [];
  if (list.length === 0) {
    return '<div class="hd-empty">本局暂无出牌记录</div>';
  }
  const grouped = groupHistoryBySeat(list);
  const seatsHtml = HISTORY_SEAT_ORDER.map((seat) => {
    const plays = grouped[seat] || [];
    const cardCount = plays.reduce((sum, item) => sum + item.move.cards.length, 0);
    const bodyHtml = plays.length > 0
      ? plays.map((item) => renderHistoryHandGroup(item, false)).join('')
      : '<span class="rh-empty">未出牌</span>';
    return `
      <div class="hd-seat-card${seat === 0 ? ' is-self' : ''}">
        <div class="hd-seat-head">
          <span class="hd-seat-name">${escapeHistoryHtml(getHistoryPlayerName(seat))}</span>
          <span class="hd-seat-stat">${plays.length}手 · ${cardCount}张</span>
        </div>
        <div class="hd-seat-hands">${bodyHtml}</div>
      </div>
    `;
  }).join('');

  const timelineHtml = list.map((entry, idx) => {
    const name = escapeHistoryHtml(getHistoryPlayerName(entry.seat));
    const stepNo = idx + 1;
    if (entry.action === 'pass') {
      return `
        <div class="hd-step-row is-pass${entry.seat === 0 ? ' is-self' : ''}">
          <span class="hd-step-no">#${stepNo}</span>
          <span class="hd-step-player">${name}</span>
          <span class="hd-step-badge is-pass">过牌</span>
        </div>
      `;
    }
    const moveType = entry.move && entry.move.type ? String(entry.move.type) : '出牌';
    const isBomb = moveType.includes('炸');
    const cardsHtml = (entry.move && Array.isArray(entry.move.cards) ? entry.move.cards : [])
      .map(renderHistoryCardBadge)
      .join('');
    return `
      <div class="hd-step-row${isBomb ? ' is-bomb' : ''}${entry.seat === 0 ? ' is-self' : ''}">
        <span class="hd-step-no">#${stepNo}</span>
        <span class="hd-step-player">${name}</span>
        <span class="hd-step-badge${isBomb ? ' is-bomb' : ''}">${escapeHistoryHtml(moveType)}</span>
        <span class="hd-step-cards">${cardsHtml}</span>
      </div>
    `;
  }).join('');

  return `
    <div class="hd-section">
      <div class="hd-section-title">按人分组（出牌记录）</div>
      <div class="hd-seats-grid">${seatsHtml}</div>
    </div>
    <div class="hd-section">
      <div class="hd-section-title">按时间顺序明细（含过牌）</div>
      <div class="hd-timeline">${timelineHtml}</div>
    </div>
  `;
}

function ensureHistoryDetailModal() {
  let overlay = document.getElementById('history-detail-overlay');
  if (overlay) return overlay;
  overlay = document.createElement('div');
  overlay.id = 'history-detail-overlay';
  overlay.className = 'hd-overlay';
  overlay.hidden = true;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '本局完整牌谱');
  overlay.innerHTML = `
    <div class="hd-dialog" tabindex="-1">
      <div class="hd-header">
        <div class="hd-title-wrap">
          <strong class="hd-title">本局完整牌谱</strong>
          <span class="hd-summary" id="history-detail-summary"></span>
        </div>
        <button type="button" class="hd-close-btn" data-action="close-history-detail" aria-label="关闭牌谱">关闭</button>
      </div>
      <div class="hd-body" id="history-detail-body"></div>
    </div>
  `;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('[data-action="close-history-detail"]')) {
      closeHistoryDetailModal();
    }
  });
  if (!historyKeyBound) {
    historyKeyBound = true;
    window.addEventListener('keydown', (e) => {
      const el = document.getElementById('history-detail-overlay');
      if (!el || el.hidden) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeHistoryDetailModal();
        return;
      }
      if (e.key === 'Tab') {
        const focusables = Array.from(
          el.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
        ).filter((node) => {
          if (node.hidden) return false;
          const style = window.getComputedStyle(node);
          return style.display !== 'none' && style.visibility !== 'hidden';
        });
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!focusables.length) {
          const dialog = el.querySelector('.hd-dialog');
          if (dialog) dialog.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || !el.contains(active)) {
            last.focus();
          } else {
            const idx = focusables.indexOf(active);
            focusables[idx > 0 ? idx - 1 : focusables.length - 1].focus();
          }
        } else {
          if (active === last || !el.contains(active)) {
            first.focus();
          } else {
            const idx = focusables.indexOf(active);
            focusables[idx >= 0 && idx < focusables.length - 1 ? idx + 1 : 0].focus();
          }
        }
        return;
      }
      const closeBtn = el.querySelector('[data-action="close-history-detail"]');
      if ((e.key === 'Enter' || e.key === ' ') && closeBtn && (e.target === closeBtn || document.activeElement === closeBtn)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeHistoryDetailModal();
        return;
      }
      e.stopImmediatePropagation();
    }, true);
  }
  document.body.appendChild(overlay);
  return overlay;
}

function renderHistoryDetailModalBody() {
  const overlay = document.getElementById('history-detail-overlay');
  if (!overlay) return;
  const history = Array.isArray(state.playHistory) ? state.playHistory : [];
  const counts = getHistoryCounts(history);
  const summaryEl = overlay.querySelector('#history-detail-summary');
  const bodyEl = overlay.querySelector('#history-detail-body');
  if (summaryEl) {
    summaryEl.textContent = `出牌 ${counts.plays} 手 · 过牌 ${counts.passes} 次`;
  }
  if (bodyEl) {
    bodyEl.innerHTML = renderHistoryReviewSectionsHtml(history);
  }
}

function openHistoryDetailModal() {
  const overlay = ensureHistoryDetailModal();
  const wasHidden = overlay.hidden;
  if (wasHidden) {
    overlay._prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  renderHistoryDetailModalBody();
  overlay.hidden = false;
  if (wasHidden) {
    overlay._pausedTimers = true;
    pausePendingTimers();
  }
  const closeBtn = overlay.querySelector('[data-action="close-history-detail"]');
  const dialog = overlay.querySelector('.hd-dialog');
  if (closeBtn) {
    closeBtn.focus();
  } else if (dialog) {
    dialog.focus();
  }
}

function closeHistoryDetailModal() {
  const overlay = document.getElementById('history-detail-overlay');
  if (!overlay) return;
  const wasOpen = !overlay.hidden;
  overlay.hidden = true;
  const body = overlay.querySelector('#history-detail-body');
  if (body) body.innerHTML = '';
  const summary = overlay.querySelector('#history-detail-summary');
  if (summary) summary.textContent = '';
  if (wasOpen) {
    if (overlay._pausedTimers) {
      overlay._pausedTimers = false;
      resumePendingTimers();
    }
    const prevFocus = overlay._prevFocus;
    overlay._prevFocus = null;
    if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
      prevFocus.focus();
    }
  }
}

function renderRoundHistory(force = false) {
  const host = document.getElementById('round-history');
  if (!host) return;
  if (!host.dataset.historyBound) {
    host.dataset.historyBound = '1';
    host.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="open-history-detail"]')) {
        openHistoryDetailModal();
      }
    });
  }
  if (state.mode !== 'god') {
    host.hidden = true;
    host.innerHTML = '';
    lastRoundHistorySig = '';
    closeHistoryDetailModal();
    return;
  }
  const history = Array.isArray(state.playHistory) ? state.playHistory : [];
  const sig = getPlayHistorySignature(history);
  if (!force && sig === lastRoundHistorySig && !host.hidden && host.childElementCount > 0) {
    return;
  }
  lastRoundHistorySig = sig;
  const counts = getHistoryCounts(history);
  const grouped = groupHistoryBySeat(history);
  const colsHtml = HISTORY_SEAT_ORDER.map((seat) => {
    const plays = grouped[seat] || [];
    const cardCount = plays.reduce((sum, item) => sum + item.move.cards.length, 0);
    const handsHtml = plays.length > 0
      ? plays.map((item) => renderHistoryHandGroup(item, true)).join('')
      : '<span class="rh-empty">未出牌</span>';
    return `
      <div class="rh-col${seat === 0 ? ' is-self' : ''}" data-seat="${seat}">
        <div class="rh-col-head">
          <span class="rh-name">${escapeHistoryHtml(getHistoryPlayerName(seat))}</span>
          <span class="rh-stat">${plays.length}手/${cardCount}张</span>
        </div>
        <div class="rh-col-plays">${handsHtml}</div>
      </div>
    `;
  }).join('');

  host.innerHTML = `
    <div class="rh-head">
      <div class="rh-head-info">
        <span class="rh-title">本局已出牌</span>
        <span class="rh-counts">出牌 ${counts.plays} 手 · 过牌 ${counts.passes} 次</span>
      </div>
      <button type="button" class="rh-detail-btn" data-action="open-history-detail">详细牌谱</button>
    </div>
    <div class="rh-grid">${colsHtml}</div>
  `;
  host.hidden = false;
  host.querySelectorAll('.rh-col-plays').forEach((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const overlay = document.getElementById('history-detail-overlay');
  if (overlay && !overlay.hidden) {
    renderHistoryDetailModalBody();
  }
}

function renderSettlementHistory() {
  closeHistoryDetailModal();
  const body = document.getElementById('settlement-body');
  if (!body) return;
  body.querySelectorAll('#settlement-history-review, .settlement-history').forEach((node) => node.remove());
  if (state.mode !== 'god') return;
  const history = Array.isArray(state.playHistory) ? state.playHistory : [];
  const counts = getHistoryCounts(history);
  const details = document.createElement('details');
  details.id = 'settlement-history-review';
  details.className = 'settlement-history';
  details.open = true;
  details.innerHTML = `
    <summary class="sh-summary">
      <span>本局完整牌谱</span>
      <span class="sh-summary-stat">出牌 ${counts.plays} 手 · 过牌 ${counts.passes} 次</span>
    </summary>
    <div class="sh-content">${renderHistoryReviewSectionsHtml(history)}</div>
  `;
  body.appendChild(details);
}

function renderOpponentHands(force = false) {
  const revealed = state.mode === 'god';
  renderRoundHistory(force);
  for (const seat of [1, 2]) {
    const hand = state.hands[seat];
    const sig = `${revealed ? 'G' : 'H'}:${hand.map((c) => c.id).join(',')}`;
    if (!force && state.lastOppSignatures[seat] === sig) continue;
    state.lastOppSignatures[seat] = sig;

    const container = dom.oppHands[seat];
    container.classList.toggle('is-revealed', revealed);
    container.style.setProperty('--n', String(Math.max(1, hand.length)));

    if (hand.length === 0) {
      container.innerHTML = '';
      continue;
    }

    container.innerHTML = hand
      .map((card, idx) => {
        const svg = revealed ? cardFace(card) : cardBack();
        const title = revealed ? `${rank(card.r)}${card.s}` : '背面牌';
        return `<div class="opp-card" style="--i:${idx}" title="${title}">${svg}</div>`;
      })
      .join('');
  }
}

function renderTrickSlots() {
  for (let seat = 0; seat < 3; seat++) {
    const slotEl = dom.playSlots[seat];
    const entry = state.trickSlots[seat];
    const isOwner = state.trickOwner === seat && entry?.kind === 'play';

    if (!entry) {
      slotEl.innerHTML = '';
      slotEl.classList.remove('is-active-play', 'is-dim-play', 'is-pass');
      continue;
    }

    if (entry.kind === 'pass') {
      slotEl.classList.remove('is-active-play', 'is-dim-play');
      slotEl.classList.add('is-pass');
      slotEl.innerHTML = `<div class="pass-pill" data-stamp="${entry.stamp}">不出</div>`;
      continue;
    }

    slotEl.classList.remove('is-pass');
    slotEl.classList.toggle('is-active-play', isOwner);
    slotEl.classList.toggle('is-dim-play', !isOwner);

    const cards = entry.move.cards;
    const bombClass = isBombMove(entry.move) ? ' is-bomb' : '';
    const cardsHtml = cards
      .map((card, idx) => `<div class="table-card" style="--i:${idx}">${cardFace(card)}</div>`)
      .join('');

    slotEl.innerHTML = `
      <div class="played-group${bombClass}" style="--n:${cards.length}" data-stamp="${entry.stamp}">
        <div class="played-cards">${cardsHtml}</div>
        <span class="move-badge">${escapeHtml(entry.move.type)}</span>
      </div>
    `;
  }
}

function renderTurnBanner() {
  dom.turnBanner.textContent = state.statusText;
  dom.turnBanner.classList.toggle('is-player-turn', state.turn === 0 && !state.resolvingTrick && !state.roundEnded);
  dom.turnBanner.classList.toggle('is-resolving', state.resolvingTrick);
}

function renderPlayerHand(force = false) {
  const hand = state.hands[0];
  const sig = hand.map((c) => c.id).join(',');
  if (!force && state.lastPlayerHandSignature === sig) {
    syncHandSelectionClasses();
    return;
  }
  state.lastPlayerHandSignature = sig;

  const validIds = new Set(hand.map((c) => c.id));
  for (const id of Array.from(state.selectedIds)) {
    if (!validIds.has(id)) state.selectedIds.delete(id);
  }

  dom.playerHand.style.setProperty('--n', String(Math.max(1, hand.length)));
  dom.playerHand.innerHTML = hand
    .map((card, idx) => {
      const selected = state.selectedIds.has(card.id);
      return `
        <button
          type="button"
          class="hand-card${selected ? ' is-selected' : ''}"
          data-card-id="${card.id}"
          style="--i:${idx}"
          aria-pressed="${selected}"
          aria-label="${card.s}${rank(card.r)}"
        >${cardFace(card)}</button>
      `;
    })
    .join('');
}

function syncHandSelectionClasses() {
  const nodes = dom.playerHand.querySelectorAll('.hand-card');
  for (const el of nodes) {
    const selected = state.selectedIds.has(el.dataset.cardId);
    el.classList.toggle('is-selected', selected);
    el.setAttribute('aria-pressed', String(selected));
  }
}

function updateActionControls() {
  const myTurn = state.turn === 0 && !state.resolvingTrick && !state.roundEnded;
  const evalRes = evaluateHumanSelection();
  const followMoves = myTurn && state.lastMove ? moves(state.hands[0] || [], state.lastMove) : [];
  const mustBeat = followMoves.length > 0;
  const onlyBomb = mustBeat && followMoves.every(isBombMove);

  dom.btnPlay.disabled = !evalRes.canPlay;
  dom.btnPass.disabled = !myTurn || !state.lastMove || mustBeat;
  dom.btnPass.title = mustBeat
    ? (onlyBomb ? '仅剩炸弹可压，必须出炸弹' : '有牌可管必须出牌，不可不出')
    : '';
  dom.btnHint.disabled = !myTurn;
  dom.btnClear.disabled = state.selectedIds.size === 0;

  if (evalRes.message) {
    dom.selectionHint.textContent = evalRes.message;
    dom.selectionHint.classList.toggle('is-valid', evalRes.canPlay);
    dom.selectionHint.classList.toggle('is-invalid', evalRes.cards.length > 0 && !evalRes.canPlay);
  } else if (myTurn) {
    if (!state.lastMove) {
      dom.selectionHint.textContent = '请点击或滑动选牌领出';
    } else if (onlyBomb) {
      dom.selectionHint.textContent = `仅剩炸弹可压过 ${formatMoveLabel(state.lastMove)}，必须出炸弹`;
    } else if (mustBeat) {
      dom.selectionHint.textContent = `必须压过 ${formatMoveLabel(state.lastMove)}（能管必管，不可不出）`;
    } else {
      dom.selectionHint.textContent = `无牌可压过 ${formatMoveLabel(state.lastMove)}，请点击「不出」或按 P`;
    }
    dom.selectionHint.classList.remove('is-valid', 'is-invalid');
  } else {
    dom.selectionHint.textContent = '';
    dom.selectionHint.classList.remove('is-valid', 'is-invalid');
  }
}

function renderTrainingTools() {
  const insightEl = document.getElementById('insight');
  if (state.mode !== 'training') {
    dom.coachPanel.hidden = true;
    if (insightEl) insightEl.hidden = true;
    return;
  }

  renderCardCounter();
  renderCoachPanel();
  if (insightEl) {
    insightEl.hidden = false;
    const { outsideMap } = computeOutsideCounts();
    const analysis = analyzeTable(
      state.hands[0] || [],
      outsideMap,
      [state.hands[1]?.length || 0, state.hands[2]?.length || 0]
    );
    renderInsightBar(insightEl, analysis, (topic) => {
      const q = buildInsightQuizByTopic(analysis, topic);
      if (!q) return;
      state.quiz.current = q;
      state.quiz.lastKey = q.key;
      state.quiz.answered = false;
      dom.app.classList.add('is-quiz-hiding-counter');
      renderQuizModal();
      openModal('quiz');
    });
  }
}

function renderCardCounter() {
  const { seenMap, ownMap, outsideMap } = computeOutsideCounts();
  dom.cardCounter.innerHTML = RANKS_DESC.map((r) => {
    const out = outsideMap[r];
    const total = DECK_TOTALS[r];
    const keyRank = r >= 14 && out > 0;
    const cls = out === 0 ? 'is-zero' : keyRank ? 'is-hot' : '';
    const title = `${rank(r)}：牌组共${total}张，已出${seenMap[r]}张，你手牌${ownMap[r]}张，外面剩${out}张`;
    return `
      <div class="counter-cell ${cls}" title="${title}">
        <span class="counter-rank">${rank(r)}</span>
        <span class="counter-num">${out}</span>
      </div>
    `;
  }).join('');
}

function renderCoachPanel() {
  dom.btnCoachToggle.classList.toggle('is-active', state.coachOpen);
  dom.btnCoachToggle.setAttribute('aria-pressed', String(state.coachOpen));

  if (!state.coachOpen) {
    dom.coachPanel.hidden = true;
    return;
  }
  dom.coachPanel.hidden = false;

  if (state.roundEnded) {
    state.currentCoach = null;
    dom.coachMoveText.textContent = '本局已分胜负';
    dom.coachReason.textContent = '复盘刚才的出牌节奏，准备下一局。';
    dom.btnCoachApply.hidden = true;
    return;
  }

  if (state.turn !== 0 || state.resolvingTrick) {
    state.currentCoach = null;
    const actor = state.resolvingTrick ? '本轮结算中' : `${PLAYERS[state.turn].name} 正在出牌`;
    dom.coachMoveText.textContent = actor;
    dom.coachReason.textContent = '留意对手打出的高牌与剩余张数，提前规划下一手拆牌方案。';
    dom.btnCoachApply.hidden = true;
    return;
  }

  const remaining = [state.hands[1].length, state.hands[2].length];
  const res = coach(state.hands[0], state.lastMove, remaining);
  state.currentCoach = res;

  if (res && res.move) {
    dom.coachMoveText.textContent = `建议出 ${formatMoveLabel(res.move)}`;
    dom.coachReason.textContent = res.reason || '按当前局面优先打出此手更利于控场。';
    dom.btnCoachApply.hidden = false;
  } else {
    dom.coachMoveText.textContent = '建议：不出（无牌可管）';
    dom.coachReason.textContent = res?.reason || '当前无合法牌型（含拆牌与炸弹）可压过桌面，只能选择不出。';
    dom.btnCoachApply.hidden = true;
  }
}

function generateQuizQuestion() {
  const { seenMap, ownMap, outsideMap } = computeOutsideCounts();
  const candidates = [];

  for (const r of RANKS_DESC) {
    const total = DECK_TOTALS[r];
    const played = seenMap[r];
    const own = ownMap[r];
    const out = outsideMap[r];
    const weight = (r >= 13 ? 3 : 1) + (played > 0 ? 4 : 0) + (own > 0 ? 1 : 0);

    candidates.push({
      key: `out-${r}`,
      weight,
      question: `根据已打出的牌与你的手牌，目前外面（两位对手手中）还剩几张「${rank(r)}」？`,
      options: Array.from({ length: total + 1 }, (_, n) => ({ label: `${n} 张`, value: n })),
      answer: out,
      explain: `牌组共 ${total} 张「${rank(r)}」，桌面已出 ${played} 张，你手中有 ${own} 张，因此外面还剩 ${out} 张。`,
    });

    if (played > 0) {
      candidates.push({
        key: `seen-${r}`,
        weight: weight + 2,
        question: `本局牌桌上目前已经打出了几张「${rank(r)}」？`,
        options: Array.from({ length: total + 1 }, (_, n) => ({ label: `${n} 张`, value: n })),
        answer: played,
        explain: `截至当前，本局共打出 ${played} 张「${rank(r)}」（你手中 ${own} 张，外面余 ${out} 张）。`,
      });
    }
  }

  const twoWhere = seenMap[15] > 0 ? 'seen' : ownMap[15] > 0 ? 'own' : 'out';
  candidates.push({
    key: 'where-2',
    weight: 4,
    question: '整副牌唯一一张最大的单牌「2」，目前处于什么位置？',
    options: [
      { label: '还在对手手中', value: 'out' },
      { label: '在我自己手里', value: 'own' },
      { label: '已经打出', value: 'seen' },
    ],
    answer: twoWhere,
    explain:
      twoWhere === 'seen'
        ? '唯一的「2」已经在本局打出，现在最大单牌变为 A。'
        : twoWhere === 'own'
          ? '唯一的「2」就在你的手牌里，可用来抢回关键牌权。'
          : '「2」尚未打出也不在你手中，一定握在两位对手之一手里。',
  });

  const insightCounts = computeOutsideCounts();
  const insightAnalysis = analyzeTable(
    state.hands[0] || [],
    insightCounts.outsideMap,
    [state.hands[1]?.length || 0, state.hands[2]?.length || 0]
  );
  candidates.push(...buildInsightQuizzes(insightAnalysis));
  const filtered = candidates.filter((c) => c.key !== state.quiz.lastKey);
  const pool = filtered.length ? filtered : candidates;
  const sumW = pool.reduce((acc, item) => acc + item.weight, 0);
  let pick = Math.random() * sumW;
  let chosen = pool[0];
  for (const item of pool) {
    pick -= item.weight;
    if (pick <= 0) {
      chosen = item;
      break;
    }
  }

  state.quiz.current = chosen;
  state.quiz.lastKey = chosen.key;
  state.quiz.answered = false;
  renderQuizModal();
}

function renderQuizModal() {
  const q = state.quiz.current;
  if (!q) return;

  dom.quizStats.textContent = `正确 ${state.quiz.correct} / ${state.quiz.total}${
    state.quiz.streak >= 2 ? ` · 连对 ${state.quiz.streak}` : ''
  }`;
  dom.quizQuestion.textContent = q.question;
  dom.quizFeedback.hidden = true;
  dom.quizFeedback.className = 'quiz-feedback';
  dom.quizFeedback.textContent = '';

  dom.quizOptions.innerHTML = q.options
    .map(
      (opt, idx) =>
        `<button type="button" class="quiz-opt-btn" data-opt-idx="${idx}">${escapeHtml(opt.label)}</button>`
    )
    .join('');

  dom.quizOptions.querySelectorAll('.quiz-opt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.quiz.answered) return;
      state.quiz.answered = true;
      const opt = q.options[Number(btn.dataset.optIdx)];
      const isRight = opt.value === q.answer;
      state.quiz.total += 1;
      if (isRight) {
        state.quiz.correct += 1;
        state.quiz.streak += 1;
      } else {
        state.quiz.streak = 0;
      }
      sfx.quiz(isRight);

      dom.quizOptions.querySelectorAll('.quiz-opt-btn').forEach((b) => {
        const bOpt = q.options[Number(b.dataset.optIdx)];
        b.disabled = true;
        if (bOpt.value === q.answer) b.classList.add('is-correct');
        else if (b === btn && !isRight) b.classList.add('is-wrong');
      });

      dom.quizStats.textContent = `正确 ${state.quiz.correct} / ${state.quiz.total}${
        state.quiz.streak >= 2 ? ` · 连对 ${state.quiz.streak}` : ''
      }`;
      dom.quizFeedback.hidden = false;
      dom.quizFeedback.classList.add(isRight ? 'is-correct' : 'is-wrong');
      dom.quizFeedback.textContent = `${isRight ? '回答正确！' : '记错了一点：'}${q.explain}`;
    });
  });
}

function openQuizModal() {
  dom.app.classList.add('is-quiz-hiding-counter');
  generateQuizQuestion();
  openModal('quiz');
}

function openConfirmRestart() {
  if (state.networkMode) {
    openMultiplayerModal();
    return;
  }
  dom.confirmMessage.textContent = '确认重新开始整场对局吗？当前局数与所有玩家积分将重置为 500 分。';
  openModal('confirm');
}

function openModal(name) {
  if (name === 'settlement') renderSettlementHistory();
  const modals = {
    rules: dom.modalRules,
    settlement: dom.modalSettlement,
    confirm: dom.modalConfirm,
    quiz: dom.modalQuiz,
    multiplayer: dom.modalMultiplayer,
  };
  for (const [key, el] of Object.entries(modals)) {
    if (el) el.hidden = key !== name;
  }
  if (name !== 'quiz') {
    dom.app.classList.remove('is-quiz-hiding-counter');
  }
  state.activeModal = name;
  dom.modalBackdrop.hidden = false;
  if (!state.networkMode) {
    pausePendingTimers();
  }
}

function closeModal() {
  state.activeModal = null;
  dom.modalBackdrop.hidden = true;
  dom.modalRules.hidden = true;
  dom.modalSettlement.hidden = true;
  dom.modalConfirm.hidden = true;
  dom.modalQuiz.hidden = true;
  if (dom.modalMultiplayer) dom.modalMultiplayer.hidden = true;
  dom.app.classList.remove('is-quiz-hiding-counter');
  if (!state.networkMode) {
    resumePendingTimers();
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function applyDragCard(cardEl) {
  if (!cardEl) return;
  const id = cardEl.dataset.cardId;
  if (!id || dragState.touched.has(id)) return;
  dragState.touched.add(id);

  if (dragState.action === 'add') {
    state.selectedIds.add(id);
  } else {
    state.selectedIds.delete(id);
  }
  sfx.select();
  syncHandSelectionClasses();
  updateActionControls();
}

function bindHandSelectionEvents() {
  const handEl = dom.playerHand;

  handEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const cardEl = e.target.closest('.hand-card');
    if (!cardEl || !handEl.contains(cardEl)) return;
    e.preventDefault();

    const id = cardEl.dataset.cardId;
    dragState.active = true;
    dragState.pointerId = e.pointerId;
    dragState.action = state.selectedIds.has(id) ? 'remove' : 'add';
    dragState.touched = new Set();

    try {
      handEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }

    applyDragCard(cardEl);
  });

  handEl.addEventListener('pointermove', (e) => {
    if (!dragState.active || e.pointerId !== dragState.pointerId) return;
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const cardEl = hit?.closest?.('.hand-card');
    if (cardEl && handEl.contains(cardEl)) {
      applyDragCard(cardEl);
    }
  });

  const endDrag = (e) => {
    if (!dragState.active || (e && e.pointerId !== dragState.pointerId)) return;
    dragState.active = false;
    dragState.pointerId = null;
    dragState.touched.clear();
  };

  handEl.addEventListener('pointerup', endDrag);
  handEl.addEventListener('pointercancel', endDrag);
  window.addEventListener('pointerup', () => {
    if (dragState.active) {
      dragState.active = false;
      dragState.pointerId = null;
      dragState.touched.clear();
    }
  });
}

function bindEvents() {
  for (const btn of dom.modeButtons) {
    btn.addEventListener('click', () => {
      setMode(btn.dataset.mode);
    });
  }

  dom.diffSelect.addEventListener('change', () => {
    state.difficulty = Number(dom.diffSelect.value);
    const labels = ['简单', '中等', '困难'];
    showToast(`AI 难度已切换为「${labels[state.difficulty] || '中等'}」`);
  });

  dom.btnRestart.addEventListener('click', openConfirmRestart);
  dom.btnConfirmRestart.addEventListener('click', startMatch);

  dom.btnSound.addEventListener('click', () => {
    const enabled = sfx.toggle();
    dom.btnSound.classList.toggle('is-active', enabled);
    dom.btnSound.setAttribute('aria-pressed', String(enabled));
    dom.btnSound.title = enabled ? '关闭音效' : '开启音效';
    showToast(enabled ? '音效已开启' : '音效已静音', 1500);
  });

  dom.btnRules.addEventListener('click', () => openModal('rules'));

  dom.btnCoachToggle.addEventListener('click', () => {
    state.coachOpen = !state.coachOpen;
    renderCoachPanel();
  });

  dom.btnCoachApply.addEventListener('click', () => {
    if (state.currentCoach?.move) {
      selectMoveCards(state.currentCoach.move);
    }
  });

  dom.btnQuiz.addEventListener('click', openQuizModal);
  dom.btnQuizNext.addEventListener('click', generateQuizQuestion);

  dom.btnPlay.addEventListener('click', handleHumanPlay);
  dom.btnPass.addEventListener('click', handleHumanPass);
  dom.btnHint.addEventListener('click', handleHumanHint);
  dom.btnClear.addEventListener('click', clearSelection);

  dom.modalBackdrop.addEventListener('click', (e) => {
    if (e.target === dom.modalBackdrop && state.activeModal !== 'settlement') {
      closeModal();
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', closeModal);
  });

  bindHandSelectionEvents();

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = e.target?.tagName;
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.key === 'Escape') {
      if (state.activeModal && state.activeModal !== 'settlement') {
        e.preventDefault();
        closeModal();
      } else if (!state.activeModal && state.selectedIds.size > 0) {
        e.preventDefault();
        clearSelection();
      }
      return;
    }

    if (state.activeModal) return;

    if (e.key === 'Enter' || e.key === ' ') {
      if (tag === 'BUTTON' && !e.target.classList.contains('hand-card')) return;
      e.preventDefault();
      handleHumanPlay();
    } else if (e.key === 'h' || e.key === 'H') {
      e.preventDefault();
      handleHumanHint();
    } else if (e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      handleHumanPass();
    }
  });
}

const mp = {
  user: null,
  connected: false,
  snapshot: null,
  lastEventSeq: 0,
  lastSettlementKey: '',
  authTab: 'login',
};

const mpClient = new MultiplayerClient({
  onState: (snap) => applyMultiplayerSnapshot(snap),
  onError: (msg) => showToast(msg, 2600),
  onStatusChange: (connected) => {
    mp.connected = connected;
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
  },
  onUnauthorized: (msg) => {
    mp.user = null;
    mp.snapshot = null;
    mp.connected = false;
    exitNetworkMode(false);
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
    showMpAuthError(msg || '登录已失效，请重新登录');
    openModal('multiplayer');
  },
});

function placeholderCards(seat, count) {
  return Array.from({ length: Math.max(0, count || 0) }, (_, i) => ({
    id: `hidden-${seat}-${i}`,
    r: 0,
    s: '',
  }));
}

function restoreDefaultPlayers() {
  for (let i = 0; i < 3; i++) {
    Object.assign(PLAYERS[i], DEFAULT_PLAYERS[i]);
  }
  state.lastAvatarSignatures = ['', '', ''];
}

function exitNetworkMode(restartLocal = true) {
  const wasNetwork = state.networkMode;
  state.networkMode = false;
  dom.app.dataset.network = 'false';
  mp.lastSettlementKey = '';
  restoreDefaultPlayers();
  if (wasNetwork && restartLocal) {
    startMatch();
  }
}

function showMpAuthError(msg) {
  if (!dom.mpAuthError) return;
  if (!msg) {
    dom.mpAuthError.hidden = true;
    dom.mpAuthError.textContent = '';
  } else {
    dom.mpAuthError.hidden = false;
    dom.mpAuthError.textContent = msg;
  }
}

function switchMpAuthTab(tab) {
  mp.authTab = tab === 'register' ? 'register' : 'login';
  showMpAuthError('');
  for (const btn of dom.mpAuthTabs) {
    const active = btn.dataset.authTab === mp.authTab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  if (dom.mpLoginForm) dom.mpLoginForm.hidden = mp.authTab !== 'login';
  if (dom.mpRegisterForm) dom.mpRegisterForm.hidden = mp.authTab !== 'register';
}

function openMultiplayerModal() {
  showMpAuthError('');
  renderMultiplayerLobby();
  openModal('multiplayer');
}

function renderMultiplayerEntryButton() {
  if (!dom.btnMultiplayer) return;
  dom.btnMultiplayer.classList.toggle('is-connected', Boolean(mp.user && mp.connected));
  if (!mp.user) {
    dom.mpEntryAvatar.hidden = true;
    dom.mpEntryAvatar.innerHTML = '';
    dom.mpEntryLabel.textContent = '多人联机';
    return;
  }
  dom.mpEntryAvatar.hidden = false;
  dom.mpEntryAvatar.innerHTML = renderPlayerAvatarHtml(mp.user, 0);
  const statusTag = state.networkMode ? '联机中' : '大厅';
  dom.mpEntryLabel.textContent = `${mp.user.nickname} · ${statusTag}`;
}

function renderMultiplayerLobby() {
  if (!dom.modalMultiplayer) return;

  if (!mp.user) {
    dom.mpAuthView.hidden = false;
    dom.mpLobbyView.hidden = true;
    dom.mpModalFooter.hidden = true;
    dom.mpConnPill.hidden = true;
    return;
  }

  dom.mpAuthView.hidden = true;
  dom.mpLobbyView.hidden = false;
  dom.mpModalFooter.hidden = false;
  dom.mpConnPill.hidden = false;
  dom.mpConnPill.classList.toggle('is-online', mp.connected);
  dom.mpConnPill.textContent = mp.connected ? '联机已连接' : '连接中…';

  // Profile card
  dom.mpProfileAvatar.innerHTML = renderPlayerAvatarHtml(mp.user, 0);
  dom.mpProfileName.textContent = mp.user.nickname;
  dom.mpProfileGender.textContent = mp.user.gender || '男';
  dom.mpProfileGender.classList.toggle('is-female', mp.user.gender === '女');
  dom.mpProfilePhone.textContent = `手机号：${mp.user.phone}`;
  dom.mpProfileStats.textContent = `战绩：${mp.user.gamesWon || 0} 胜 / ${mp.user.gamesPlayed || 0} 场`;

  const lobby = mp.snapshot?.lobby || {
    phase: 'lobby',
    seats: [null, null, null],
    mySeat: -1,
    humanCount: 0,
    difficulty: 1,
    canStart: false,
  };

  if (dom.mpDiffSelect) {
    dom.mpDiffSelect.value = String(lobby.difficulty ?? 1);
    dom.mpDiffSelect.disabled = lobby.phase !== 'lobby';
  }

  // Render 3 seats
  const seatsHtml = [0, 1, 2]
    .map((idx) => {
      const seat = lobby.seats[idx];
      if (!seat) {
        const canSit = lobby.phase === 'lobby';
        return `
          <div class="mp-seat-card" data-seat-index="${idx}">
            <span class="mp-seat-index">${idx + 1} 号座</span>
            <div class="mp-seat-avatar">+</div>
            <div class="mp-seat-name">空座</div>
            <div class="mp-seat-tags">
              <span class="mp-seat-tag">等待入座</span>
            </div>
            <button class="mp-seat-btn" type="button" data-mp-sit="${idx}" ${canSit ? '' : 'disabled'}>点击入座</button>
          </div>
        `;
      }

      const isBot = seat.type === 'bot';
      const isMe = Boolean(seat.isMe);
      const cardClass = [
        'mp-seat-card',
        'is-occupied',
        isMe ? 'is-me' : '',
        isBot ? 'is-bot' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const tags = [];
      if (isBot) {
        tags.push('<span class="mp-seat-tag is-bot">电脑补位</span>');
      } else {
        tags.push(`<span class="mp-seat-tag">${escapeHtml(seat.gender || '男')}</span>`);
        if (isMe) tags.push('<span class="mp-seat-tag is-me">我</span>');
        tags.push(
          seat.online
            ? '<span class="mp-seat-tag is-online">在线</span>'
            : '<span class="mp-seat-tag is-offline">离线</span>'
        );
      }

      let actionHtml = '';
      if (lobby.phase === 'lobby') {
        if (isMe) {
          actionHtml = `<button class="mp-seat-btn is-ghost" type="button" data-mp-leave>离座</button>`;
        } else if (!isBot && !seat.online) {
          actionHtml = `<button class="mp-seat-btn is-ghost" type="button" data-mp-kick="${idx}">请离离线座</button>`;
        } else {
          actionHtml = `<button class="mp-seat-btn is-ghost" type="button" disabled>已入座</button>`;
        }
      } else {
        actionHtml = `<button class="mp-seat-btn is-ghost" type="button" disabled>对局中</button>`;
      }

      return `
        <div class="${cardClass}" data-seat-index="${idx}">
          <span class="mp-seat-index">${idx + 1} 号座</span>
          <div class="mp-seat-avatar">${renderPlayerAvatarHtml(seat, idx)}</div>
          <div class="mp-seat-name">${escapeHtml(seat.nickname)}</div>
          <div class="mp-seat-tags">${tags.join('')}</div>
          ${actionHtml}
        </div>
      `;
    })
    .join('');

  dom.mpSeatsGrid.innerHTML = seatsHtml;

  // Lobby hint & footer buttons
  const inMatch = lobby.phase === 'playing' || lobby.phase === 'settled';
  if (inMatch) {
    dom.mpLobbyHint.textContent =
      lobby.mySeat >= 0
        ? '当前牌桌正在进行联机对局，可随时回到牌局或结束并返回大厅。'
        : '当前牌桌已开局，请等待本场对局结束后入座。';
  } else if (lobby.humanCount >= 3) {
    dom.mpLobbyHint.textContent = '已满 3/3 名真人玩家入座，点击「开始对局」立即开战！';
  } else if (lobby.humanCount === 2) {
    dom.mpLobbyHint.textContent =
      lobby.mySeat >= 0
        ? '已入座 2/3 人，点击「开始对局」将自动加入 1 名电脑玩家！'
        : '已有 2 名玩家入座，你可抢占最后 1 个空座一起 3 人联机！';
  } else if (lobby.humanCount === 1) {
    dom.mpLobbyHint.textContent =
      lobby.mySeat >= 0
        ? '已入座 1/3 人，再等待 1 名好友入座即可点击开始（2 人开局自动补 1 个电脑）。'
        : '已有 1 名玩家入座，点击空座入座后即可 2 人 + 1 电脑开局！';
  } else {
    dom.mpLobbyHint.textContent = '请选择任意空座入座（2 名玩家入座点击开始将自动补入 1 名电脑）。';
  }

  dom.btnMpStart.hidden = inMatch;
  dom.btnMpStart.disabled = !lobby.canStart;
  dom.btnMpStart.textContent = lobby.humanCount === 2 ? '开始对局（+1电脑）' : '开始对局';
  dom.btnMpResume.hidden = !(inMatch && lobby.mySeat >= 0);
  dom.btnMpReturnLobby.hidden = !(inMatch && lobby.mySeat >= 0);
  dom.btnMpOffline.hidden = inMatch && lobby.mySeat >= 0;
}

function handleMultiplayerEventEffects(ev) {
  if (!ev) return;
  switch (ev.kind) {
    case 'deal':
      sfx.deal();
      break;
    case 'play':
      if (ev.isBomb) {
        sfx.bomb();
        triggerBombEffect();
      } else if (ev.move) {
        sfx.play(ev.move, ev.seat ?? 0);
      }
      if (ev.nextSeat === 0) sfx.myTurn();
      break;
    case 'pass':
      sfx.pass();
      if (ev.nextSeat === 0) sfx.myTurn();
      break;
    case 'trick-clear':
      sfx.trickClear(ev.leader ?? 0);
      break;
    case 'bomb-score':
      if (ev.toastText) showToast(ev.toastText, 2800);
      if (!ev.over) sfx.trickClear(ev.leader ?? 0);
      break;
    default:
      break;
  }
}

function applyMultiplayerSnapshot(snap) {
  mp.snapshot = snap;
  const isNewEvent = typeof snap.eventSeq === 'number' && snap.eventSeq > mp.lastEventSeq;
  if (typeof snap.eventSeq === 'number') {
    mp.lastEventSeq = Math.max(mp.lastEventSeq, snap.eventSeq);
  }

  if (snap.phase === 'lobby') {
    const wasInMatch = state.networkMode;
    if (wasInMatch) {
      exitNetworkMode(true);
      if (state.activeModal === 'settlement') {
        closeModal();
      }
      openMultiplayerModal();
      showToast('已返回联机大厅');
      apiFetchMe().then((u) => {
        if (u) {
          mp.user = u;
          renderMultiplayerEntryButton();
          renderMultiplayerLobby();
        }
      });
    }
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
    return;
  }

  // Playing or settled
  const g = snap.game;
  if (!g || !g.isSeated) {
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
    return;
  }

  cancelPendingTimers();
  state.networkMode = true;
  dom.app.dataset.network = 'true';
  state.mode = 'normal';
  dom.app.dataset.mode = 'normal';
  dom.trainingBar.hidden = true;

  for (let i = 0; i < 3; i++) {
    const p = g.players[i];
    if (p) {
      PLAYERS[i].name = p.nickname;
      PLAYERS[i].gender = p.gender;
      PLAYERS[i].avatarUrl = p.avatarUrl || '';
      PLAYERS[i].type = p.type;
    }
  }

  state.round = g.round;
  state.difficulty = g.difficulty;
  state.scores = [...g.scores];
  state.bombDelta = [...g.bombDelta];
  state.seenCards = cloneCards(g.seenCards || []);
  state.turn = g.turn;
  state.lastMove = cloneMove(g.lastMove);
  state.trickOwner = g.trickOwner;
  state.passCount = g.passCount;
  state.trickSlots = g.trickSlots.map((slot) =>
    slot ? (slot.kind === 'pass' ? { kind: 'pass', stamp: slot.stamp } : { kind: 'play', move: cloneMove(slot.move), stamp: slot.stamp }) : null
  );
  state.resolvingTrick = Boolean(g.resolvingTrick);
  state.roundEnded = Boolean(g.roundEnded);
  state.matchOver = Boolean(g.matchOver);
  state.statusText = g.statusText || '';

  if (snap.phase === 'settled' && g.settlement?.remainingHands) {
    state.hands = g.settlement.remainingHands.map((h) => sortCards(cloneCards(h)));
  } else {
    state.hands = [
      sortCards(cloneCards(g.myHand || [])),
      placeholderCards(1, g.handCounts[1]),
      placeholderCards(2, g.handCounts[2]),
    ];
  }

  resetHints();

  if (isNewEvent && snap.lastEvent) {
    handleMultiplayerEventEffects(snap.lastEvent);
  }

  if (snap.phase === 'playing') {
    mp.lastSettlementKey = '';
    if (state.activeModal === 'multiplayer' || state.activeModal === 'settlement') {
      closeModal();
    }
  }

  renderAll({ forceHands: true });
  renderMultiplayerEntryButton();
  renderMultiplayerLobby();

  if (snap.phase === 'settled' && g.settlement) {
    const s = g.settlement;
    const key = `${g.round}-${s.over}-${snap.eventSeq}`;
    if (mp.lastSettlementKey !== key) {
      mp.lastSettlementKey = key;
      if (s.winner === 0 || (s.over && s.leaders.includes(0))) {
        sfx.win();
      } else {
        sfx.lose();
      }
      openMatchSettlement(s.winner, s.counts, s);
      if (s.over) {
        apiFetchMe().then((u) => {
          if (u) {
            mp.user = u;
            renderMultiplayerEntryButton();
            renderMultiplayerLobby();
          }
        });
      }
    }
  }
}

function bindMultiplayerEvents() {
  dom.btnMultiplayer?.addEventListener('click', openMultiplayerModal);

  for (const tabBtn of dom.mpAuthTabs) {
    tabBtn.addEventListener('click', () => switchMpAuthTab(tabBtn.dataset.authTab));
  }

  dom.mpLoginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showMpAuthError('');
    const phone = dom.mpLoginPhone.value.trim();
    const password = dom.mpLoginPassword.value;
    try {
      const { token, user } = await apiLogin(phone, password);
      mp.user = user;
      dom.mpLoginPassword.value = '';
      renderMultiplayerEntryButton();
      renderMultiplayerLobby();
      mpClient.connect(token);
      showToast(`欢迎回来，${user.nickname}！`);
    } catch (err) {
      showMpAuthError(err.message || '登录失败');
    }
  });

  dom.mpRegisterForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showMpAuthError('');
    const phone = dom.mpRegPhone.value.trim();
    const nickname = dom.mpRegNickname.value.trim();
    const gender = dom.mpRegisterForm.querySelector('input[name="reg-gender"]:checked')?.value || '男';
    const password = dom.mpRegPassword.value;
    try {
      const { token, user } = await apiRegister({ phone, nickname, gender, password });
      mp.user = user;
      dom.mpRegPassword.value = '';
      renderMultiplayerEntryButton();
      renderMultiplayerLobby();
      mpClient.connect(token);
      showToast(`注册成功，欢迎 ${user.nickname}！`);
    } catch (err) {
      showMpAuthError(err.message || '注册失败');
    }
  });

  dom.mpAvatarInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      showToast('正在上传头像…', 1500);
      const { user } = await apiUploadAvatar(file);
      mp.user = user;
      renderMultiplayerEntryButton();
      renderMultiplayerLobby();
      showToast('头像上传成功！');
    } catch (err) {
      showToast(err.message || '头像上传失败', 2600);
    }
  });

  dom.btnMpLogout?.addEventListener('click', async () => {
    await apiLogout();
    mpClient.disconnect();
    mp.user = null;
    mp.snapshot = null;
    mp.connected = false;
    exitNetworkMode(true);
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
    showToast('已退出登录');
  });

  dom.mpSeatsGrid?.addEventListener('click', (e) => {
    const sitBtn = e.target.closest('[data-mp-sit]');
    if (sitBtn) {
      mpClient.sit(Number(sitBtn.dataset.mpSit));
      return;
    }
    if (e.target.closest('[data-mp-leave]')) {
      mpClient.leaveSeat();
      return;
    }
    const kickBtn = e.target.closest('[data-mp-kick]');
    if (kickBtn) {
      mpClient.kickOffline(Number(kickBtn.dataset.mpKick));
    }
  });

  dom.mpDiffSelect?.addEventListener('change', () => {
    mpClient.setDifficulty(Number(dom.mpDiffSelect.value));
  });

  dom.btnMpStart?.addEventListener('click', () => {
    mpClient.startGame();
  });

  dom.btnMpResume?.addEventListener('click', () => {
    closeModal();
  });

  dom.btnMpReturnLobby?.addEventListener('click', () => {
    mpClient.returnToLobby();
  });

  dom.btnMpOffline?.addEventListener('click', () => {
    closeModal();
  });
}

async function restoreMultiplayerSession() {
  const user = await apiFetchMe();
  if (!user) return;
  mp.user = user;
  renderMultiplayerEntryButton();
  renderMultiplayerLobby();
  mpClient.connect();
}

function init() {
  dom.app.dataset.network = 'false';
  dom.btnSound.classList.toggle('is-active', sfx.enabled);
  dom.btnSound.setAttribute('aria-pressed', String(sfx.enabled));
  dom.btnSound.title = sfx.enabled ? '关闭音效' : '开启音效';

  for (let i = 0; i < 3; i++) {
    dom.avatars[i].innerHTML = avatar(i);
  }

  try {
    mountTable(dom.tableStage);
  } catch (err) {
    console.warn('3D 牌桌初始化降级为二维绒面：', err);
  }

  bindEvents();
  bindMultiplayerEvents();
  renderMultiplayerEntryButton();
  startMatch();
  restoreMultiplayerSession();
}

init();
