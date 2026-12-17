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
  isMoveLegalForHand,
  getIllegalMoveReason,
  moves,
  choose,
  coach,
  settle,
  settleBomb,
  shouldAutoPass,
} from './engine.js';
import { findFinishLead } from './auto-finish.js';
import { mountTable, cardFace, cardBack } from './art.js';
import inkStrategistAvatarUrl from './avatars/ink-strategist.webp?url';
import azureEgretAvatarUrl from './avatars/azure-egret.webp?url';
import hiddenSageAvatarUrl from './avatars/hidden-sage.webp?url';
import playerAvatarUrl from './avatars/player.webp?url';
import { playBombEffect, clearBombEffect } from './bomb-effect.js';
import {
  apiLogin,
  apiFetchMe,
  apiLogout,
  apiUpdateProfile,
  apiUploadAvatar,
  apiUploadAvatarDataUrl,
  MultiplayerClient,
} from './multiplayer.js';
import { drawVirtualAvatarBatch } from './avatar-generator.js';
import { createLobbySocialController } from './lobby-social.js';

const DEFAULT_PLAYERS = [
  { seat: 0, name: '我', gender: '男', avatarUrl: '', type: 'human', isBot: false, takenOver: false, botId: '' },
  { seat: 1, name: '墨棋先生', gender: '男', avatarUrl: '', type: 'bot', isBot: true, takenOver: false, botId: 'bot-1' },
  { seat: 2, name: '白鹭算师', gender: '女', avatarUrl: '', type: 'bot', isBot: true, takenOver: false, botId: 'bot-2' },
];

const BOT_AVATAR_BY_ID = {
  'bot-1': inkStrategistAvatarUrl,
  'bot-2': azureEgretAvatarUrl,
  'bot-3': hiddenSageAvatarUrl,
};

const BOT_AVATAR_BY_NAME = [
  ['墨棋先生', inkStrategistAvatarUrl],
  ['白鹭算师', azureEgretAvatarUrl],
  ['玄机道长', hiddenSageAvatarUrl],
];

const PLAYERS = DEFAULT_PLAYERS.map((p) => ({ ...p }));

const RANKS_DESC = [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3];
const INITIAL_SCORE = 500;
const AI_DELAY_MS = 760;
const AUTO_PASS_DELAY_MS = 550;
const AUTO_FINISH_DELAY_MS = 480;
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

import { SoundEngine } from './sound.js';
import { initAudioMixer } from './mixer.js';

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
  btnExit: document.getElementById('btn-exit'),
  trainingBar: document.getElementById('training-bar'),
  cardCounter: document.getElementById('card-counter'),
  btnQuiz: document.getElementById('btn-quiz'),
  seats: [0, 1, 2].map((i) => document.getElementById(`seat-${i}`)),
  names: [0, 1, 2].map((i) => document.getElementById(`name-${i}`)),
  avatars: [0, 1, 2].map((i) => document.getElementById(`avatar-${i}`)),
  scores: [0, 1, 2].map((i) => document.getElementById(`score-${i}`)),
  reportSingles: [0, 1, 2].map((i) => document.getElementById(`report-single-${i}`)),
  turnTags: [0, 1, 2].map((i) => document.getElementById(`turn-tag-${i}`)),
  oppHands: {
    1: document.getElementById('opp-hand-1'),
    2: document.getElementById('opp-hand-2'),
  },
  playSlots: [0, 1, 2].map((i) => document.getElementById(`play-slot-${i}`)),
  turnBanner: document.getElementById('turn-banner'),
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
  confirmTitle: document.getElementById('confirm-title'),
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
  mpTitle: document.getElementById('mp-title'),
  btnMpClose: document.getElementById('btn-mp-close'),
  mpConnPill: document.getElementById('mp-conn-pill'),
  mpAuthView: document.getElementById('mp-auth-view'),
  mpAuthError: document.getElementById('mp-auth-error'),
  mpLoginForm: document.getElementById('mp-login-form'),
  mpLoginPhone: document.getElementById('mp-login-phone'),
  mpLoginPassword: document.getElementById('mp-login-password'),
  mpLobbyView: document.getElementById('mp-lobby-view'),
  dealStage: document.getElementById('deal-stage'),
  dealDeck: document.getElementById('deal-deck'),
  dealDeckCount: document.getElementById('deal-deck-count'),
  dealProgress: document.getElementById('deal-progress'),
  dealFlyLayer: document.getElementById('deal-fly-layer'),
  mpProfileAvatar: document.getElementById('mp-profile-avatar'),
  mpProfileName: document.getElementById('mp-profile-name'),
  mpProfileGender: document.getElementById('mp-profile-gender'),
  mpProfilePhone: document.getElementById('mp-profile-phone'),
  mpProfileStats: document.getElementById('mp-profile-stats'),
  mpAvatarInput: document.getElementById('mp-avatar-input'),
  btnMpGenAvatar: document.getElementById('btn-mp-gen-avatar'),
  avatarPickerDialog: document.getElementById('avatar-picker-dialog'),
  btnAvpClose: document.getElementById('btn-avp-close'),
  btnAvpCancel: document.getElementById('btn-avp-cancel'),
  btnAvpRefresh: document.getElementById('btn-avp-refresh'),
  avpStatus: document.getElementById('avp-status'),
  avpGrid: document.getElementById('avp-grid'),
  btnMpLogout: document.getElementById('btn-mp-logout'),
  mpProfileForm: document.getElementById('mp-profile-form'),
  mpEditNickname: document.getElementById('mp-edit-nickname'),
  btnMpSaveProfile: document.getElementById('btn-mp-save-profile'),
  mpDiffSelect: document.getElementById('mp-diff-select'),
  mpSocialCount: document.getElementById('mp-social-count'),
  mpSocialOutgoing: document.getElementById('mp-social-outgoing'),
  mpSocialList: document.getElementById('mp-social-list'),
  mpInviteCard: document.getElementById('mp-invite-card'),
  mpSeatsGrid: document.getElementById('mp-seats-grid'),
  mpLobbyHint: document.getElementById('mp-lobby-hint'),
  mpModalFooter: document.getElementById('mp-modal-footer'),
  btnMpOffline: document.getElementById('btn-mp-offline'),
  btnMpReturnLobby: document.getElementById('btn-mp-return-lobby'),
  btnMpResume: document.getElementById('btn-mp-resume'),
  btnMpStart: document.getElementById('btn-mp-start'),
  actionCluster: document.querySelector('.action-cluster'),
  spectatorBar: document.getElementById('spectator-bar'),
  spectatorTip: document.getElementById('spectator-tip'),
  specWatchBtns: Array.from(document.querySelectorAll('[data-watch-seat]')),
  btnSpecRevealAll: document.getElementById('btn-spec-reveal-all'),
  specRevealLabel: document.getElementById('spec-reveal-label'),
  specLiveSpeed: document.getElementById('spec-live-speed'),
  specLiveSpeedVal: document.getElementById('spec-live-speed-val'),
  btnSpecReturnLobby: document.getElementById('btn-spec-return-lobby'),
  mpSpectatorSection: document.getElementById('mp-spectator-section'),
  mpSpecDiffs: [0, 1, 2].map((i) => document.getElementById(`mp-spec-diff-${i}`)),
  mpSpecSpeed: document.getElementById('mp-spec-speed'),
  mpSpecSpeedVal: document.getElementById('mp-spec-speed-val'),
  mpSpecRevealAll: document.getElementById('mp-spec-reveal-all'),
  btnMpStartSpectator: document.getElementById('btn-mp-start-spectator'),
};

const state = {
  networkMode: false,
  spectatorMode: false,
  spectatorRevealAll: false,
  watchAbsSeat: 0,
  botSpeedMs: 1500,
  botDifficulties: [1, 2, 3],
  mode: 'normal',
  difficulty: 1,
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
  dealing: false,
  selectedIds: new Set(),
  hintCandidates: [],
  hintIndex: -1,
  statusText: '',
  activeModal: null,
  timerToken: 0,
  pendingTimers: new Set(),
  autoPassTimer: null,
  autoPassKey: '',
  autoFinishTimer: null,
  autoFinishKey: '',
  autoFinishPending: false,
  autoFinishPrevStatus: '',
  pendingNetworkPassKey: '',
  pendingNetworkPlayKey: '',
  toastTimer: null,
  stampCounter: 0,
  lastPlayerHandSignature: '',
  lastOppSignatures: { 1: '', 2: '' },
  lastTrickSlotSignatures: ['', '', ''],
  seenTrickStamps: new Set(),
  lastAvatarSignatures: ['', '', ''],
  confirmAction: null,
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

function clearAutoPass(resetKey = true) {
  if (state.autoPassTimer !== null) {
    window.clearTimeout(state.autoPassTimer);
    state.autoPassTimer = null;
  }
  if (resetKey) {
    state.autoPassKey = '';
  }
}

function hasActiveDialog() {
  if (state.activeModal) return true;
  if (dom.avatarPickerDialog?.open) return true;
  const historyOverlay = document.getElementById('history-detail-overlay');
  if (historyOverlay && !historyOverlay.hidden) return true;
  if (document.querySelector('dialog[open]')) return true;
  return false;
}

function isActionableHumanTurn() {
  return (
    !state.spectatorMode &&
    !state.dealing &&
    !state.resolvingTrick &&
    !state.roundEnded &&
    !state.matchOver &&
    !hasActiveDialog() &&
    state.turn === 0 &&
    (state.hands[0]?.length || 0) > 0
  );
}

function isInteractiveControlTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target.isContentEditable || target.closest('[contenteditable="true"], [contenteditable=""]')) {
    return true;
  }
  const tag = target.tagName;
  if (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    tag === 'OPTION' ||
    tag === 'A' ||
    tag === 'SUMMARY'
  ) {
    return true;
  }
  const handCard = target.closest('.hand-card');
  if (handCard && dom.playerHand?.contains(handCard)) {
    return false;
  }
  return Boolean(
    target.closest(
      'button, a[href], summary, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="slider"], [role="combobox"]'
    )
  );
}

function clearAutoFinish(resetKey = true, { restoreStatus = false } = {}) {
  const wasPending = state.autoFinishPending;
  if (state.autoFinishTimer !== null) {
    window.clearTimeout(state.autoFinishTimer);
    state.autoFinishTimer = null;
  }
  state.autoFinishPending = false;
  if (resetKey) {
    state.autoFinishKey = '';
  }
  const prevStatus = state.autoFinishPrevStatus;
  state.autoFinishPrevStatus = '';
  if (wasPending && restoreStatus && prevStatus) {
    state.statusText = prevStatus;
    renderTurnBanner();
  }
}

function getAutoFinishTurnKey(hand, sizes, eventSeq = null) {
  const handIds = (hand || []).map((c) => c.id).join(',');
  const seqPart = state.networkMode ? `:${eventSeq ?? mp.lastEventSeq}` : '';
  return `${state.networkMode ? 'mp' : 'sp'}:${state.round}:${state.turn}:${sizes[0]}:${sizes[1]}:${handIds}${seqPart}`;
}

function maybeScheduleAutoFinish({ eventSeq = null } = {}) {
  if (!isActionableHumanTurn() || state.lastMove) {
    clearAutoFinish(true);
    return false;
  }

  const hand = state.hands[0] || [];
  const nextCount = getNextSeatCount(0);
  const sizes = [nextCount, state.hands[2]?.length || 0];
  const { outsideMap } = computeOutsideCounts();
  const move = findFinishLead(hand, outsideMap, sizes);
  if (!move || !validateMoveAgainstHand(move, hand, null, nextCount)) {
    clearAutoFinish(true);
    return false;
  }

  const key = getAutoFinishTurnKey(hand, sizes, eventSeq);
  if (state.autoFinishKey === key) {
    return true;
  }

  clearAutoFinish(false);
  state.autoFinishKey = key;
  state.autoFinishPending = true;
  state.autoFinishPrevStatus = state.statusText;
  state.statusText = `自动收尾 · ${formatMoveLabel(move)}`;
  renderTurnBanner();
  updateActionControls();

  const token = state.timerToken;
  state.autoFinishTimer = window.setTimeout(() => {
    state.autoFinishTimer = null;
    if (!state.autoFinishPending || state.autoFinishKey !== key) return;
    if (token !== state.timerToken) {
      clearAutoFinish(true);
      return;
    }
    if (!isActionableHumanTurn() || state.lastMove) {
      clearAutoFinish(true);
      return;
    }
    const currentHand = state.hands[0] || [];
    const currentNextCount = getNextSeatCount(0);
    if (!validateMoveAgainstHand(move, currentHand, null, currentNextCount)) {
      clearAutoFinish(true, { restoreStatus: true });
      return;
    }
    state.autoFinishPending = false;
    state.autoFinishPrevStatus = '';
    submitHumanPlayMove(move);
  }, AUTO_FINISH_DELAY_MS);

  return true;
}

function getNextSeatCount(seat) {
  return state.hands[(seat + 1) % 3]?.length ?? 0;
}

function getAutoPassTurnKey(hand, lastMove, nextCount) {
  const lastIds = (lastMove?.cards || []).map((c) => c.id).join(',');
  const handIds = (hand || []).map((c) => c.id).join(',');
  return `${state.networkMode ? 'mp' : 'sp'}:${state.round}:${state.turn}:${state.trickOwner}:${state.passCount}:${nextCount}:${lastMove?.type || ''}:${lastIds}:${handIds}`;
}

function maybeScheduleAutoPass() {
  const myTurn =
    !state.spectatorMode &&
    state.turn === 0 &&
    !state.resolvingTrick &&
    !state.roundEnded &&
    !state.matchOver &&
    !state.dealing;
  const hand = state.hands[0] || [];
  const nextCount = getNextSeatCount(0);
  if (!myTurn || !state.lastMove || !shouldAutoPass(hand, state.lastMove, nextCount)) {
    clearAutoPass(true);
    return false;
  }

  const key = getAutoPassTurnKey(hand, state.lastMove, nextCount);
  if (state.autoPassKey === key) {
    return true;
  }

  clearAutoPass(false);
  state.autoPassKey = key;

  const triggerPass = () => {
    state.autoPassTimer = null;
    if (state.autoPassKey !== key) return;
    if (
      state.spectatorMode ||
      state.dealing ||
      state.resolvingTrick ||
      state.roundEnded ||
      state.matchOver ||
      state.turn !== 0 ||
      !state.lastMove
    ) {
      return;
    }
    if (!shouldAutoPass(state.hands[0] || [], state.lastMove, getNextSeatCount(0))) return;
    handleHumanPass();
  };

  if (!state.networkMode) {
    schedule(triggerPass, AUTO_PASS_DELAY_MS);
  } else {
    state.autoPassTimer = window.setTimeout(triggerPass, AUTO_PASS_DELAY_MS);
  }
  return true;
}

function cancelPendingTimers() {
  clearAutoPass(true);
  clearAutoFinish(true);
  state.pendingNetworkPassKey = '';
  state.pendingNetworkPlayKey = '';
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

const DEAL_WAVES = [6, 5, 5];

const dealAnim = {
  active: false,
  token: 0,
  timers: [],
};

function shuffleCardsCopy(cards) {
  const arr = cloneCards(cards);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function setDealActionLock(locked) {
  if (dom.btnPlay) dom.btnPlay.disabled = locked || !evaluateHumanSelection().canPlay;
  if (dom.btnPass) dom.btnPass.disabled = locked;
  if (dom.btnHint) dom.btnHint.disabled = locked;
  if (dom.btnClear) dom.btnClear.disabled = locked;
}

function stopDealAnimation() {
  dealAnim.token += 1;
  dealAnim.active = false;
  state.dealing = false;
  for (const id of dealAnim.timers) clearTimeout(id);
  dealAnim.timers = [];
  if (dom.dealStage) dom.dealStage.hidden = true;
  if (dom.dealFlyLayer) dom.dealFlyLayer.innerHTML = '';
}

function spawnDealFlyCard(seat, delayMs) {
  if (!dom.dealFlyLayer) return;
  const vectors = [
    { x: '0px', y: '34vh', rot: '0deg' },
    { x: '34vw', y: '-10vh', rot: '18deg' },
    { x: '-34vw', y: '-10vh', rot: '-18deg' },
  ];
  const vec = vectors[seat] || vectors[0];
  const cardEl = document.createElement('span');
  cardEl.className = 'deal-fly-card';
  cardEl.style.setProperty('--fly-x', vec.x);
  cardEl.style.setProperty('--fly-y', vec.y);
  cardEl.style.setProperty('--fly-rot', vec.rot);
  cardEl.style.animationDelay = `${delayMs}ms`;
  dom.dealFlyLayer.appendChild(cardEl);
  const cleanId = setTimeout(() => {
    cardEl.remove();
  }, delayMs + 340);
  dealAnim.timers.push(cleanId);
}

function playDealAnimation({ starterSeat = 0, targetHands, finalStatusText, onComplete }) {
  stopDealAnimation();
  clearBombEffect(document.querySelector('main.stage'));
  const token = dealAnim.token;
  dealAnim.active = true;
  state.dealing = true;

  const start = Number.isInteger(starterSeat) ? ((starterSeat % 3) + 3) % 3 : 0;
  const order = [start, (start + 1) % 3, (start + 2) % 3];
  const reducedMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  // 先以未理牌顺序分波展示，动画结束后自动理牌
  const unsortedHands = targetHands.map((h) => shuffleCardsCopy(h));
  const totalDeck = targetHands.reduce((sum, h) => sum + h.length, 0);
  const revealedCounts = [0, 0, 0];

  state.hands = [[], [], []];
  state.statusText = '正在发牌（6 + 5 + 5）…';
  if (dom.dealStage) dom.dealStage.hidden = false;
  if (dom.dealDeckCount) dom.dealDeckCount.textContent = String(totalDeck);
  if (dom.dealProgress) dom.dealProgress.textContent = '准备发牌…';

  renderAll({ forceHands: true });
  setDealActionLock(true);

  const seatStepMs = reducedMotion ? 45 : 155;
  const waveGapMs = reducedMotion ? 70 : 210;
  let elapsed = reducedMotion ? 30 : 120;
  let dealtTotal = 0;

  DEAL_WAVES.forEach((waveSize, waveIdx) => {
    const waveNum = waveIdx + 1;

    order.forEach((seat, seatOffset) => {
      const fireAt = elapsed;
      const tid = setTimeout(() => {
        if (dealAnim.token !== token) return;

        const targetLen = targetHands[seat].length;
        const prevCount = revealedCounts[seat];
        const nextCount = Math.min(targetLen, prevCount + waveSize);
        const gained = nextCount - prevCount;
        revealedCounts[seat] = nextCount;
        dealtTotal += gained;

        if (dom.dealProgress) {
          dom.dealProgress.textContent = `第 ${waveNum} 轮发牌 · 每人 ${waveSize} 张（${nextCount}/16）`;
        }
        if (dom.dealDeckCount) {
          dom.dealDeckCount.textContent = String(Math.max(0, totalDeck - dealtTotal));
        }

        if (!reducedMotion && gained > 0) {
          const flyCount = Math.min(gained, 3);
          for (let k = 0; k < flyCount; k++) {
            spawnDealFlyCard(seat, k * 34);
          }
        }
        if (seatOffset === 0) {
          sfx.deal();
        }

        state.hands[seat] = unsortedHands[seat].slice(0, nextCount);
        renderAll({ forceHands: true });
        setDealActionLock(true);
      }, fireAt);

      dealAnim.timers.push(tid);
      elapsed += seatStepMs;
    });

    elapsed += waveGapMs;
  });

  const finishId = setTimeout(() => {
    if (dealAnim.token !== token) return;

    if (dom.dealProgress) dom.dealProgress.textContent = '发牌完成 · 自动理牌';
    state.hands = targetHands.map((h) => sortCards(cloneCards(h)));
    dealAnim.active = false;
    state.dealing = false;
    if (finalStatusText) {
      state.statusText = finalStatusText;
    }
    if (dom.dealStage) dom.dealStage.hidden = true;
    if (dom.dealFlyLayer) dom.dealFlyLayer.innerHTML = '';

    renderAll({ forceHands: true });
    setDealActionLock(false);

    if (typeof onComplete === 'function') {
      onComplete();
    }
  }, elapsed + (reducedMotion ? 40 : 180));

  dealAnim.timers.push(finishId);
}

function syncTakeoverBadges() {
  for (let i = 0; i < 3; i++) {
    const nameEl = dom.names?.[i] || document.getElementById(`name-${i}`);
    if (!nameEl) continue;
    let badge = nameEl.parentElement?.querySelector(`.seat-takeover-badge[data-seat="${i}"]`);
    if (PLAYERS[i]?.takenOver) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'seat-takeover-badge';
        badge.dataset.seat = String(i);
        badge.textContent = '电脑接管';
        nameEl.insertAdjacentElement('afterend', badge);
      }
    } else if (badge) {
      badge.remove();
    }
  }
}

function startRound(starterSeat) {
  cancelPendingTimers();
  stopDealAnimation();
  closeModal();
  state.bombDelta = [0, 0, 0];
  const dealt = deal(starterSeat);
  const fullHands = dealt.map((h) => sortCards(cloneCards(h)));
  state.hands = [[], [], []];
  state.seenCards = [];
  state.playHistory = [];
  state.turn = starterSeat;
  state.lastMove = null;
  state.trickOwner = null;
  state.passCount = 0;
  state.trickSlots = [null, null, null];
  resetTrickSlotCache();
  state.resolvingTrick = false;
  state.roundEnded = false;
  state.selectedIds.clear();
  resetHints();

  const readyStatus =
    starterSeat === 0
      ? '新局开始，轮到你先手领出'
      : `第 ${state.round} 局开始，由 ${PLAYERS[starterSeat].name} 先手领出`;

  playDealAnimation({
    starterSeat,
    targetHands: fullHands,
    finalStatusText: readyStatus,
    onComplete: () => {
      if (state.turn !== 0 && !state.networkMode) {
        queueAiTurn();
      }
    },
  });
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
  const canTurn = state.turn === 0 && !state.resolvingTrick && !state.roundEnded && !state.dealing;
  const hand = state.hands[0] || [];
  const nextCount = getNextSeatCount(0);
  const illegalReason = getIllegalMoveReason(move, hand, state.lastMove, nextCount);
  if (illegalReason) {
    return {
      cards,
      move,
      canPlay: false,
      message: `${move.type} · ${illegalReason}`,
    };
  }
  if (!state.lastMove) {
    return {
      cards,
      move,
      canPlay: canTurn,
      message: `${move.type} · ${canTurn ? '可以领出' : '等待你的回合'}`,
    };
  }
  return {
    cards,
    move,
    canPlay: canTurn,
    message: `${move.type} · ${canTurn ? '可压过上家' : '等待你的回合'}`,
  };
}

function executePlay(seat, move) {
  clearAutoFinish(true);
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
    triggerBombEffect(seat, move.cards);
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
  const actor = seat === 0 ? '你' : PLAYERS[seat].name;
  const nextLabel = nextSeat === 0 ? '轮到你跟牌' : `轮到 ${PLAYERS[nextSeat].name} 思考…`;
  state.statusText = `${actor}打出 ${move.type} · ${nextLabel}`;

  renderAll({ forceHands: true });

  if (state.turn !== 0) {
    queueAiTurn();
  }
}

function executePass(seat) {
  clearAutoFinish(true);
  if (!state.lastMove) return;
  if (moves(state.hands[seat] || [], state.lastMove, getNextSeatCount(seat)).length > 0) return;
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
  clearAutoFinish(true);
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
  } else {
    maybeScheduleAutoFinish();
  }
}

function queueAiTurn() {
  const seat = state.turn;
  if (seat === 0 || state.roundEnded || state.resolvingTrick || state.dealing) return;

  const delay = AI_DELAY_MS + Math.floor(Math.random() * 240);
  schedule(() => {
    if (state.turn !== seat || state.roundEnded || state.resolvingTrick || state.dealing) return;
    const hand = state.hands[seat];
    const nextSeat = (seat + 1) % 3;
    const prevSeat = (seat + 2) % 3;
    const nextCount = getNextSeatCount(seat);
    const remaining = [
      nextCount,
      state.hands[prevSeat].length,
    ];
    const context = {
      oppHands: [state.hands[nextSeat], state.hands[prevSeat]],
      scores: [state.scores[seat], state.scores[nextSeat], state.scores[prevSeat]],
    };
    let chosen = choose(hand, state.lastMove, state.difficulty, remaining, context);

    if (chosen && !validateMoveAgainstHand(chosen, hand, state.lastMove, nextCount)) {
      chosen = null;
    }

    if (!chosen) {
      const legal = moves(hand, state.lastMove, nextCount);
      if (legal.length > 0) {
        chosen = legal.find((m) => !isBombMove(m)) || legal[0];
      } else if (!state.lastMove && hand.length > 0) {
        const fallbackCard = nextCount === 1 ? sortCards(hand)[0] : hand[hand.length - 1];
        chosen = analyze([fallbackCard]);
      }
    }

    if (chosen) {
      executePlay(seat, chosen);
    } else {
      executePass(seat);
    }
  }, delay);
}

function validateMoveAgainstHand(move, hand, prev, nextCount) {
  if (!move || !Array.isArray(move.cards) || move.cards.length === 0) return false;
  const handIds = new Set(hand.map((c) => c.id));
  if (!move.cards.every((c) => handIds.has(c.id))) return false;
  const checked = analyze(move.cards);
  if (!checked) return false;
  return isMoveLegalForHand(checked, hand, prev, nextCount);
}

function triggerBombEffect(seat = 0, cards = null) {
  const stage = document.querySelector('main.stage');
  if (!stage) {
    sfx.bomb();
    return;
  }
  playBombEffect(stage, seat, () => sfx.bomb(), cards);
}

function submitHumanPlayMove(move) {
  if (!move || !Array.isArray(move.cards) || move.cards.length === 0) return false;
  if (state.networkMode) {
    const hand = state.hands[0] || [];
    const playIds = move.cards.map((c) => c.id);
    const playKey = `${state.round}:${state.turn}:${hand.map((c) => c.id).join(',')}:${playIds.join(',')}`;
    if (state.pendingNetworkPlayKey === playKey) {
      return false;
    }
    state.pendingNetworkPlayKey = playKey;
    mpClient.play(playIds);
    return true;
  }
  executePlay(0, move);
  return true;
}

function handleHumanPlay() {
  if (state.dealing || state.spectatorMode) return;
  if (state.turn !== 0 || state.resolvingTrick || state.roundEnded) return;
  const evalRes = evaluateHumanSelection();
  if (!evalRes.canPlay || !evalRes.move) {
    clearAutoFinish(true, { restoreStatus: true });
    if (evalRes.cards.length === 0) {
      showToast('请先选择要打出的手牌');
    } else {
      showToast(evalRes.message || '当前所选牌无法打出');
    }
    return;
  }
  clearAutoFinish(true);
  submitHumanPlayMove(evalRes.move);
}

function handleHumanPass() {
  if (state.dealing || state.spectatorMode) return;
  if (state.turn !== 0 || state.resolvingTrick || state.roundEnded) return;
  clearAutoFinish(true, { restoreStatus: true });
  if (!state.lastMove) {
    showToast('当前由你领出，必须出牌');
    return;
  }
  const legal = moves(state.hands[0] || [], state.lastMove, getNextSeatCount(0));
  if (legal.length > 0) {
    const onlyBomb = legal.every(isBombMove);
    showToast(onlyBomb ? '仅剩炸弹可压，必须出炸弹' : '有牌可管必须出牌，不可不出');
    return;
  }
  if (state.networkMode) {
    const passKey = getAutoPassTurnKey(state.hands[0] || [], state.lastMove, getNextSeatCount(0));
    if (state.pendingNetworkPassKey === passKey) {
      return;
    }
    state.pendingNetworkPassKey = passKey;
    clearAutoPass(false);
    state.autoPassKey = passKey;
    mpClient.pass();
    return;
  }
  clearAutoPass(true);
  executePass(0);
}

function handleHumanSpaceAction() {
  if (!isActionableHumanTurn()) return;
  if (state.lastMove) {
    const legal = moves(state.hands[0] || [], state.lastMove, getNextSeatCount(0));
    if (legal.length === 0) {
      handleHumanPass();
      return;
    }
  }
  const evalRes = evaluateHumanSelection();
  if (evalRes.canPlay && evalRes.move) {
    handleHumanPlay();
    return;
  }
  handleHumanHint();
}

function buildHintCandidates() {
  const hand = state.hands[0];
  const prev = state.lastMove;
  const nextCount = getNextSeatCount(0);
  const remaining = [nextCount, state.hands[2].length];
  const coachRes = coach(hand, prev, remaining);
  const all = moves(hand, prev, nextCount) || [];

  const list = [];
  const seenKeys = new Set();

  const pushUnique = (mv, dedupeByShape = false) => {
    if (!mv || !mv.cards || mv.cards.length === 0) return;
    if (!validateMoveAgainstHand(mv, hand, prev, nextCount)) return;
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
  const rankCounts = new Map();
  for (const c of hand) {
    rankCounts.set(c.r, (rankCounts.get(c.r) || 0) + 1);
  }
  const breaksBomb = (mv) =>
    mv.type !== '炸弹' && mv.cards.some((c) => c.r >= 3 && c.r <= 13 && (rankCounts.get(c.r) || 0) === 4);
  const orderedAll = [
    ...all.filter((mv) => !breaksBomb(mv)),
    ...all.filter((mv) => breaksBomb(mv)),
  ];
  for (const mv of orderedAll) {
    pushUnique(mv, true);
    if (list.length >= 16) break;
  }
  return list;
}

function handleHumanHint() {
  if (state.dealing || state.spectatorMode) return;
  if (state.turn !== 0 || state.resolvingTrick || state.roundEnded) return;
  clearAutoFinish(true, { restoreStatus: true });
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
  clearAutoFinish(true, { restoreStatus: true });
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

let settlementAutoTimer = null;
let settlementCountdownTimer = null;

function clearSettlementAutoClose() {
  if (settlementAutoTimer !== null) {
    clearTimeout(settlementAutoTimer);
    settlementAutoTimer = null;
  }
  if (settlementCountdownTimer !== null) {
    clearInterval(settlementCountdownTimer);
    settlementCountdownTimer = null;
  }
}

function scheduleSettlementAutoClose(buttonEl, baseLabel, onTrigger, delayMs = 2000) {
  clearSettlementAutoClose();
  let remainingSec = Math.max(1, Math.ceil(delayMs / 1000));
  if (buttonEl) {
    buttonEl.textContent = `${baseLabel} (${remainingSec}s)`;
  }

  let cancelBtn = dom.settlementFooter.querySelector('[data-action="cancel-auto-close"]');
  if (!cancelBtn) {
    cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'act-btn settlement-cancel-auto-btn';
    cancelBtn.dataset.action = 'cancel-auto-close';
    if (buttonEl && buttonEl.parentElement === dom.settlementFooter) {
      dom.settlementFooter.insertBefore(cancelBtn, buttonEl);
    } else {
      dom.settlementFooter.appendChild(cancelBtn);
    }
  }
  cancelBtn.disabled = false;
  cancelBtn.hidden = false;
  cancelBtn.textContent = '取消自动关闭';
  cancelBtn.onclick = () => {
    clearSettlementAutoClose();
    if (buttonEl) {
      buttonEl.textContent = baseLabel;
    }
    cancelBtn.disabled = true;
    cancelBtn.textContent = '已取消自动关闭';
    showToast('已取消 2 秒自动关闭，请手动点击继续', 2000);
  };

  settlementCountdownTimer = setInterval(() => {
    remainingSec -= 1;
    if (buttonEl && remainingSec > 0) {
      buttonEl.textContent = `${baseLabel} (${remainingSec}s)`;
    }
  }, 1000);
  settlementAutoTimer = setTimeout(() => {
    clearSettlementAutoClose();
    if (state.activeModal !== 'settlement') return;
    closeModal();
    onTrigger();
  }, delayMs);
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

  clearSettlementAutoClose();

  if (state.networkMode) {
    if (over) {
      dom.settlementFooter.innerHTML = `
        <button class="act-btn act-secondary" type="button" data-action="mp-lobby">返回大厅</button>
        <button class="act-btn act-primary" type="button" data-action="mp-rematch">再来一场</button>
      `;
      dom.settlementFooter.querySelector('[data-action="mp-lobby"]')?.addEventListener('click', () => {
        clearSettlementAutoClose();
        mpClient.returnToLobby();
      });
      dom.settlementFooter.querySelector('[data-action="mp-rematch"]')?.addEventListener('click', () => {
        clearSettlementAutoClose();
        mpClient.rematch();
      });
    } else {
      dom.settlementFooter.innerHTML = `
        <button class="act-btn act-secondary" type="button" data-action="mp-lobby">返回大厅</button>
        <button class="act-btn act-primary" type="button" data-action="mp-next">开始下一局</button>
      `;
      dom.settlementFooter.querySelector('[data-action="mp-lobby"]')?.addEventListener('click', () => {
        clearSettlementAutoClose();
        mpClient.returnToLobby();
      });
      dom.settlementFooter.querySelector('[data-action="mp-next"]')?.addEventListener('click', () => {
        clearSettlementAutoClose();
        mpClient.nextRound();
      });
    }
  } else if (over) {
    dom.settlementFooter.innerHTML = `
      <button class="act-btn act-secondary" type="button" data-action="exit-lobby">退出大厅</button>
      <button class="act-btn act-primary" type="button" data-action="new-match">再来一场</button>
    `;
    dom.settlementFooter.querySelector('[data-action="exit-lobby"]')?.addEventListener('click', () => {
      clearSettlementAutoClose();
      closeModal();
      openMultiplayerModal();
    });
    dom.settlementFooter.querySelector('[data-action="new-match"]')?.addEventListener('click', () => {
      clearSettlementAutoClose();
      startMatch();
    });
  } else {
    dom.settlementFooter.innerHTML = `
      <button class="act-btn act-secondary" type="button" data-action="exit-lobby">退出大厅</button>
      <button class="act-btn act-secondary" type="button" data-action="new-match">重开整场</button>
      <button class="act-btn act-primary" type="button" data-action="next-round">开始下一局</button>
    `;
    dom.settlementFooter.querySelector('[data-action="exit-lobby"]')?.addEventListener('click', () => {
      clearSettlementAutoClose();
      closeModal();
      openMultiplayerModal();
    });
    dom.settlementFooter.querySelector('[data-action="new-match"]')?.addEventListener('click', () => {
      clearSettlementAutoClose();
      startMatch();
    });
    dom.settlementFooter.querySelector('[data-action="next-round"]')?.addEventListener('click', () => {
      clearSettlementAutoClose();
      state.round += 1;
      startRound(winner);
    });
  }

  openModal('settlement');

  // 单局结算（及观战终局）2 秒后自动关闭弹窗并继续下一局
  if (!over) {
    const nextBtn = dom.settlementFooter.querySelector('[data-action="mp-next"], [data-action="next-round"]');
    scheduleSettlementAutoClose(nextBtn, '开始下一局', () => {
      if (state.networkMode) {
        mpClient.nextRound();
      } else {
        state.round += 1;
        startRound(winner);
      }
    }, 2000);
  } else if (state.networkMode && state.spectatorMode) {
    const rematchBtn = dom.settlementFooter.querySelector('[data-action="mp-rematch"]');
    scheduleSettlementAutoClose(rematchBtn, '再来一场', () => {
      mpClient.rematch();
    }, 2000);
  }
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

function resolvePlayerAvatarUrl(player) {
  if (player?.avatarUrl) {
    return player.avatarUrl;
  }
  if (player?.botId && BOT_AVATAR_BY_ID[player.botId]) {
    return BOT_AVATAR_BY_ID[player.botId];
  }
  const displayName = String(player?.name || player?.nickname || '');
  if (displayName && (player?.isBot || player?.type === 'bot') && !player?.takenOver) {
    for (const [label, url] of BOT_AVATAR_BY_NAME) {
      if (displayName.includes(label)) {
        return url;
      }
    }
  }
  return playerAvatarUrl;
}

function renderPlayerAvatarHtml(player, fallbackSeat = 0) {
  const src = resolvePlayerAvatarUrl(player, fallbackSeat);
  const alt = player?.name || player?.nickname || '头像';
  return `<img class="custom-avatar-img" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" />`;
}

function renderSeatHeaders() {
  for (let i = 0; i < 3; i++) {
    const isTurn =
      state.turn === i &&
      !state.dealing &&
      !state.resolvingTrick &&
      !state.roundEnded &&
      !state.matchOver;
    const count = state.hands[i].length;
    const p = PLAYERS[i];
    if (dom.names[i]) {
      dom.names[i].textContent = p.name;
    }
    const avSig = `${p.avatarUrl || ''}|${p.botId || ''}|${p.name || ''}|${p.gender || ''}|${p.type || ''}|${p.takenOver ? '1' : '0'}|${i}`;
    if (state.lastAvatarSignatures[i] !== avSig) {
      state.lastAvatarSignatures[i] = avSig;
      dom.avatars[i].innerHTML = renderPlayerAvatarHtml(p, i);
    }
    dom.seats[i].classList.toggle('is-turn', isTurn);
    dom.seats[i].classList.toggle('is-low', count > 0 && count <= 2);
    dom.turnTags[i].hidden = !isTurn;
    const scoreStr = String(state.scores[i]);
    if (dom.scores[i].dataset.scoreVal !== scoreStr) {
      dom.scores[i].dataset.scoreVal = scoreStr;
      dom.scores[i].innerHTML = `${coinIconMarkup(`hud-${i}`)}<span>${scoreStr}</span>`;
    }
    if (dom.reportSingles[i]) {
      dom.reportSingles[i].hidden = state.dealing || count !== 1;
    }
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
  return (PLAYERS && PLAYERS[seat] && PLAYERS[seat].name) || (seat === 0 ? '我' : seat === 1 ? '墨棋先生' : '白鹭算师');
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
  clearAutoFinish(true, { restoreStatus: true });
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
  const revealed =
    state.mode === 'god' ||
    (state.networkMode && state.spectatorMode && state.spectatorRevealAll);
  renderRoundHistory(force);
  for (const seat of [1, 2]) {
    const hand = state.hands[seat];
    const canRevealSeat = revealed && hand.every((c) => c && c.r > 0);
    const sig = `${canRevealSeat ? 'G' : 'H'}:${hand.map((c) => c.id).join(',')}`;
    if (!force && state.lastOppSignatures[seat] === sig) continue;
    state.lastOppSignatures[seat] = sig;

    const container = dom.oppHands[seat];
    container.classList.toggle('is-revealed', canRevealSeat);
    container.style.setProperty('--n', String(Math.max(1, hand.length)));

    if (hand.length === 0) {
      container.innerHTML = '';
      continue;
    }

    container.innerHTML = hand
      .map((card, idx) => {
        const svg = canRevealSeat ? cardFace(card) : cardBack();
        const title = canRevealSeat ? `${rank(card.r)}${card.s}` : '背面牌';
        return `<div class="opp-card" style="--i:${idx}" title="${title}">${svg}</div>`;
      })
      .join('');
  }
}

function resetTrickSlotCache() {
  state.lastTrickSlotSignatures = ['', '', ''];
  state.seenTrickStamps.clear();
  for (let seat = 0; seat < 3; seat++) {
    const slotEl = dom.playSlots[seat];
    if (slotEl) {
      slotEl.innerHTML = '';
      slotEl.classList.remove('is-active-play', 'is-dim-play', 'is-pass');
    }
  }
}

function getTrickSlotSignature(entry) {
  if (!entry) return '';
  if (entry.kind === 'pass') {
    return `pass:${state.round}:${entry.stamp ?? ''}`;
  }
  const ids = (entry.move?.cards || []).map((c) => c.id).join(',');
  return `play:${state.round}:${entry.stamp ?? ''}:${entry.move?.type || ''}:${ids}`;
}

function renderTrickSlots() {
  for (let seat = 0; seat < 3; seat++) {
    const slotEl = dom.playSlots[seat];
    const entry = state.trickSlots[seat];
    const isOwner = state.trickOwner === seat && entry?.kind === 'play';
    const sig = getTrickSlotSignature(entry);

    if (!entry) {
      if (state.lastTrickSlotSignatures[seat] !== '' || slotEl.childElementCount > 0) {
        state.lastTrickSlotSignatures[seat] = '';
        slotEl.innerHTML = '';
      }
      slotEl.classList.remove('is-active-play', 'is-dim-play', 'is-pass');
      continue;
    }

    if (entry.kind === 'pass') {
      slotEl.classList.remove('is-active-play', 'is-dim-play');
      slotEl.classList.add('is-pass');
      if (state.lastTrickSlotSignatures[seat] === sig) continue;
      state.lastTrickSlotSignatures[seat] = sig;
      const stampKey = `pass:${state.round}:${entry.stamp ?? ''}`;
      const seen = state.seenTrickStamps.has(stampKey);
      state.seenTrickStamps.add(stampKey);
      slotEl.innerHTML = `<div class="pass-pill${seen ? ' is-static' : ''}" data-stamp="${entry.stamp}">不出</div>`;
      continue;
    }

    slotEl.classList.remove('is-pass');
    slotEl.classList.toggle('is-active-play', isOwner);
    slotEl.classList.toggle('is-dim-play', !isOwner);

    if (state.lastTrickSlotSignatures[seat] === sig) continue;
    state.lastTrickSlotSignatures[seat] = sig;

    const cards = entry.move.cards;
    const bombClass = isBombMove(entry.move) ? ' is-bomb' : '';
    const stampKey = `play:${state.round}:${entry.stamp ?? ''}`;
    const seen = state.seenTrickStamps.has(stampKey);
    state.seenTrickStamps.add(stampKey);
    const staticClass = seen ? ' is-static' : '';
    const cardsHtml = cards
      .map((card, idx) => `<div class="table-card" style="--i:${idx}">${cardFace(card)}</div>`)
      .join('');

    slotEl.innerHTML = `
      <div class="played-group${bombClass}${staticClass}" style="--n:${cards.length}" data-stamp="${entry.stamp}">
        <div class="played-cards">${cardsHtml}</div>
        <span class="move-badge">${escapeHtml(entry.move.type)}</span>
      </div>
    `;
  }
}

function renderTurnBanner() {
  dom.turnBanner.textContent = state.statusText;
  dom.turnBanner.classList.toggle(
    'is-player-turn',
    state.turn === 0 && !state.dealing && !state.resolvingTrick && !state.roundEnded && !state.matchOver
  );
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
  if (state.networkMode && state.spectatorMode) {
    clearAutoPass(true);
    clearAutoFinish(true);
    if (dom.actionCluster) dom.actionCluster.hidden = true;
    if (dom.spectatorBar) dom.spectatorBar.hidden = false;
    if (dom.spectatorTip) dom.spectatorTip.hidden = false;
    dom.btnPlay.disabled = true;
    dom.btnPass.disabled = true;
    dom.btnHint.disabled = true;
    dom.btnClear.disabled = true;
    dom.selectionHint.textContent = '';
    dom.selectionHint.classList.remove('is-valid', 'is-invalid');
    renderSpectatorBar();
    return;
  }

  if (dom.actionCluster) dom.actionCluster.hidden = false;
  if (dom.spectatorBar) dom.spectatorBar.hidden = true;
  if (dom.spectatorTip) dom.spectatorTip.hidden = true;

  const myTurn = state.turn === 0 && !state.resolvingTrick && !state.roundEnded && !state.dealing;
  if (!myTurn || state.lastMove) {
    clearAutoFinish(true);
  }
  const evalRes = evaluateHumanSelection();
  const hand = state.hands[0] || [];
  const followMoves = myTurn && state.lastMove ? moves(hand, state.lastMove, getNextSeatCount(0)) : [];
  const mustBeat = followMoves.length > 0;
  const onlyBomb = mustBeat && followMoves.every(isBombMove);
  const autoPassing = maybeScheduleAutoPass();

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
      dom.selectionHint.textContent = state.autoFinishPending
        ? '自动收尾中…（手动选牌可取消）'
        : '请点击或滑动选牌领出';
    } else if (onlyBomb) {
      dom.selectionHint.textContent = `仅剩炸弹可压过 ${formatMoveLabel(state.lastMove)}，必须出炸弹`;
    } else if (mustBeat) {
      dom.selectionHint.textContent = `必须压过 ${formatMoveLabel(state.lastMove)}（能管必管，不可不出）`;
    } else if (autoPassing) {
      dom.selectionHint.textContent =
        hand.length === 1
          ? `仅剩 1 张且要不起 ${formatMoveLabel(state.lastMove)}，自动不出…`
          : `手牌少于当前牌型（${state.lastMove.type}），自动不出…`;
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
    if (insightEl) insightEl.hidden = true;
    return;
  }

  renderCardCounter();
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
  if (dom.confirmTitle) dom.confirmTitle.textContent = '重新开始对局';
  dom.confirmMessage.textContent = '确认重新开始整场对局吗？当前局数与所有玩家积分将重置为 500 分。';
  if (dom.btnConfirmRestart) dom.btnConfirmRestart.textContent = '确认重开';
  state.confirmAction = startMatch;
  openModal('confirm');
}

function handleExitClick() {
  if (state.networkMode && state.spectatorMode) {
    mpClient.returnToLobby();
    return;
  }
  if (state.networkMode) {
    if (state.roundEnded || state.matchOver) {
      mpClient.returnToLobby();
      return;
    }
    if (dom.confirmTitle) dom.confirmTitle.textContent = '退出当前牌局';
    dom.confirmMessage.textContent =
      '确认退出当前联机牌局并返回大厅吗？离开后，您剩余的手牌与积分将由电脑接管继续对局。';
    if (dom.btnConfirmRestart) dom.btnConfirmRestart.textContent = '确认退出';
    state.confirmAction = () => {
      closeModal();
      mpClient.returnToLobby();
    };
    openModal('confirm');
    return;
  }
  stopDealAnimation();
  clearBombEffect(document.querySelector('main.stage'));
  openMultiplayerModal();
  showToast(mp.user ? '已退出单机对局，返回联机大厅' : '已退出对局', 2000);
}

function openModal(name) {
  clearAutoFinish(true, { restoreStatus: true });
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
  clearSettlementAutoClose();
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
  clearAutoFinish(true, { restoreStatus: true });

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
    const labels = ['简单', '中等', '困难', '作弊'];
    showToast(`AI 难度已切换为「${labels[state.difficulty] || '中等'}」`);
  });

  dom.btnRestart.addEventListener('click', openConfirmRestart);
  dom.btnConfirmRestart.addEventListener('click', () => {
    const fn = state.confirmAction || startMatch;
    state.confirmAction = null;
    fn();
  });
  dom.btnExit?.addEventListener('click', handleExitClick);

  initAudioMixer({ sfx, btnSound: dom.btnSound, showToast });

  dom.btnRules.addEventListener('click', () => openModal('rules'));

  dom.btnQuiz.addEventListener('click', openQuizModal);
  dom.btnQuizNext.addEventListener('click', generateQuizQuestion);

  dom.btnPlay.addEventListener('click', handleHumanPlay);
  dom.btnPass.addEventListener('click', handleHumanPass);
  dom.btnHint.addEventListener('click', handleHumanHint);
  dom.btnClear.addEventListener('click', clearSelection);

  dom.modalBackdrop.addEventListener('click', (e) => {
    if (e.target === dom.modalBackdrop && state.activeModal !== 'settlement') {
      if (state.activeModal === 'multiplayer' && !mp.user) return;
      closeModal();
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.activeModal === 'multiplayer' && !mp.user) return;
      closeModal();
    });
  });

  bindHandSelectionEvents();

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = e.target?.tagName;
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.key === 'Escape') {
      if (state.activeModal && state.activeModal !== 'settlement') {
        if (state.activeModal === 'multiplayer' && !mp.user) return;
        e.preventDefault();
        closeModal();
      } else if (!state.activeModal && state.selectedIds.size > 0) {
        e.preventDefault();
        clearSelection();
      }
      return;
    }

    if (hasActiveDialog()) return;

    const isSpace = e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar';
    if (isSpace) {
      if (e.repeat) return;
      if (isInteractiveControlTarget(e.target)) return;
      if (!isActionableHumanTurn()) return;
      e.preventDefault();
      handleHumanSpaceAction();
      return;
    }

    if (e.key === 'Enter') {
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
  profileDirty: false,
  pendingSnapshot: null,
  pendingEvents: [],
  pendingAcceptLobbyOpen: false,
};

const avatarPicker = {
  loading: false,
  uploading: false,
  requestSeq: 0,
  selectedIndex: -1,
  items: [],
  lastTrigger: null,
};

const mpClient = new MultiplayerClient({
  onState: (snap) => applyMultiplayerSnapshot(snap),
  onSocial: (msg) => lobbySocial.applySocial(msg),
  onInviteNotice: (msg) => {
    if (msg?.message) {
      showToast(msg.message, 2800);
    }
  },
  onError: (msg) => {
    mp.pendingAcceptLobbyOpen = false;
    state.pendingNetworkPassKey = '';
    state.pendingNetworkPlayKey = '';
    clearAutoFinish(true, { restoreStatus: true });
    lobbySocial.resetPendingActions();
    showToast(msg, 2600);
  },
  onStatusChange: (connected) => {
    mp.connected = connected;
    if (!connected) {
      mp.pendingAcceptLobbyOpen = false;
      lobbySocial.clear();
    } else {
      lobbySocial.refresh();
    }
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
  },
  onUnauthorized: (msg) => {
    closeAvatarPicker({ force: true });
    mp.user = null;
    mp.snapshot = null;
    mp.connected = false;
    mp.pendingAcceptLobbyOpen = false;
    lobbySocial.clear();
    exitNetworkMode(false);
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
    showMpAuthError(msg || '登录已失效，请重新登录');
    openModal('multiplayer');
  },
});

const lobbySocial = createLobbySocialController({
  countEl: dom.mpSocialCount,
  outgoingEl: dom.mpSocialOutgoing,
  listEl: dom.mpSocialList,
  inviteCardEl: dom.mpInviteCard,
  resolveAvatarUrl: resolvePlayerAvatarUrl,
  isConnected: () => Boolean(mp.user && mp.connected),
  isLoggedIn: () => Boolean(mp.user),
  isSpectating: () => Boolean(state.networkMode && state.spectatorMode),
  onInvite: (targetId) => mpClient.sendInvite(targetId),
  onReply: (inviteId, accept) => {
    const sent = mpClient.replyInvite(inviteId, accept);
    if (sent && accept) {
      mp.pendingAcceptLobbyOpen = true;
      if (!state.networkMode && state.activeModal !== 'multiplayer') {
        openMultiplayerModal();
      }
    }
    return sent;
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

const DIFFICULTY_LABELS = ['简单', '中等', '困难', '作弊'];
const SPEC_SEAT_LABELS = ['1号 · 墨棋先生', '2号 · 白鹭算师', '3号 · 玄机道长'];

function syncDifficultyBadges() {
  for (let i = 0; i < 3; i++) {
    const nameEl = document.getElementById(`name-${i}`);
    const row = nameEl?.parentElement;
    if (!row) continue;
    let badge = row.querySelector('.diff-badge');
    const p = PLAYERS[i];
    const shouldShow =
      state.networkMode &&
      state.spectatorMode &&
      p &&
      (p.isBot || p.type === 'bot') &&
      Number.isInteger(p.difficulty);

    if (!shouldShow) {
      if (badge) badge.remove();
      continue;
    }

    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'diff-badge';
      row.appendChild(badge);
    }
    const d = p.difficulty;
    badge.className = `diff-badge is-diff-${d}`;
    badge.textContent = DIFFICULTY_LABELS[d] || '中等';
  }
}

function renderSpectatorBar() {
  const isSpec = Boolean(state.networkMode && state.spectatorMode);
  dom.app.dataset.spectating = String(isSpec);
  dom.app.dataset.specRevealAll = String(isSpec && state.spectatorRevealAll);

  const turnTag0 = document.getElementById('turn-tag-0');
  if (turnTag0) {
    turnTag0.textContent = isSpec ? '思考出牌' : '轮到你';
  }

  if (!dom.spectatorBar) return;
  dom.spectatorBar.hidden = !isSpec;
  if (dom.spectatorTip) dom.spectatorTip.hidden = !isSpec;
  if (dom.actionCluster) dom.actionCluster.hidden = isSpec;
  if (!isSpec) return;

  dom.specWatchBtns.forEach((btn) => {
    const absIdx = Number(btn.dataset.watchSeat);
    const active = absIdx === state.watchAbsSeat;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
    const diffIdx = state.botDifficulties?.[absIdx] ?? 1;
    const diffLabel = DIFFICULTY_LABELS[diffIdx] || '中等';
    btn.textContent = `${SPEC_SEAT_LABELS[absIdx] || `${absIdx + 1}号座`}（${diffLabel}）`;
  });

  if (dom.btnSpecRevealAll) {
    const active = Boolean(state.spectatorRevealAll);
    dom.btnSpecRevealAll.classList.toggle('is-active', active);
    dom.btnSpecRevealAll.setAttribute('aria-pressed', String(active));
    if (dom.specRevealLabel) {
      dom.specRevealLabel.textContent = active ? '全员明牌 · 开' : '显示全员手牌';
    }
  }

  const secStr = (Math.max(1000, Math.min(3000, state.botSpeedMs || 1500)) / 1000).toFixed(1);
  if (dom.specLiveSpeed && document.activeElement !== dom.specLiveSpeed) {
    dom.specLiveSpeed.value = secStr;
  }
  if (dom.specLiveSpeedVal) {
    dom.specLiveSpeedVal.textContent = `${secStr} 秒`;
  }

  if (dom.spectatorTip) {
    const watchedName = PLAYERS[0]?.name || SPEC_SEAT_LABELS[state.watchAbsSeat] || '电脑';
    const watchedDiff = DIFFICULTY_LABELS[PLAYERS[0]?.difficulty ?? state.botDifficulties?.[state.watchAbsSeat] ?? 1] || '中等';
    const handCount = state.hands[0]?.length ?? 0;
    const revealTag = state.spectatorRevealAll ? ' · 全员明牌' : '';
    if (state.roundEnded) {
      dom.spectatorTip.textContent = `观战视角：${watchedName}（${watchedDiff}）${revealTag} · 本局已结束`;
    } else if (state.turn === 0 && !state.resolvingTrick) {
      dom.spectatorTip.textContent = `观战视角：${watchedName}（${watchedDiff}）${revealTag} · 当前轮到 TA 出牌（剩余 ${handCount} 张）`;
    } else if (state.resolvingTrick) {
      dom.spectatorTip.textContent = `观战视角：${watchedName}（${watchedDiff}）${revealTag} · 本轮牌权结算中（剩余 ${handCount} 张）`;
    } else {
      const actorName = PLAYERS[state.turn]?.name || '对手';
      dom.spectatorTip.textContent = `观战视角：${watchedName}（${watchedDiff}）${revealTag} · 剩余 ${handCount} 张 · 正在观察 ${actorName} 出牌`;
    }
  }
}

function exitNetworkMode(restartLocal = true) {
  stopDealAnimation();
  clearAutoFinish(true);
  state.pendingNetworkPassKey = '';
  state.pendingNetworkPlayKey = '';
  clearBombEffect(document.querySelector('main.stage'));
  resetTrickSlotCache();
  mp.pendingSnapshot = null;
  mp.pendingEvents = [];
  const wasNetwork = state.networkMode;
  state.networkMode = false;
  state.spectatorMode = false;
  state.spectatorRevealAll = false;
  state.watchAbsSeat = 0;
  dom.app.dataset.network = 'false';
  dom.app.dataset.spectating = 'false';
  dom.app.dataset.specRevealAll = 'false';
  mp.lastSettlementKey = '';
  restoreDefaultPlayers();
  syncTakeoverBadges();
  syncDifficultyBadges();
  renderSpectatorBar();
  lobbySocial.refresh();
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

function openMultiplayerModal() {
  showMpAuthError('');
  lobbySocial.refresh();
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
  const statusTag = state.networkMode ? (state.spectatorMode ? '观战中' : '联机中') : '大厅';
  dom.mpEntryLabel.textContent = `${mp.user.nickname} · ${statusTag}`;
}

function syncProfileEditInputs() {
  if (!mp.user || !dom.mpProfileForm) return;
  if (dom.mpEditNickname) dom.mpEditNickname.value = mp.user.nickname || '';
  const genderVal = mp.user.gender === '女' ? '女' : '男';
  const radio = dom.mpProfileForm.querySelector(`input[name="edit-gender"][value="${genderVal}"]`);
  if (radio) radio.checked = true;
  mp.profileDirty = false;
}

function renderMultiplayerLobby() {
  if (!dom.modalMultiplayer) return;

  if (!mp.user) {
    if (dom.mpTitle) dom.mpTitle.textContent = '跑得快 · 身份验证';
    if (dom.btnMpClose) dom.btnMpClose.hidden = true;
    dom.mpAuthView.hidden = false;
    dom.mpLobbyView.hidden = true;
    dom.mpModalFooter.hidden = true;
    dom.mpConnPill.hidden = true;
    return;
  }

  if (dom.mpTitle) dom.mpTitle.textContent = '跑得快 · 联机大厅';
  if (dom.btnMpClose) dom.btnMpClose.hidden = false;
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

  if (!mp.profileDirty) {
    syncProfileEditInputs();
  }

  const lobby = mp.snapshot?.lobby || {
    phase: 'lobby',
    seats: [null, null, null],
    mySeat: -1,
    humanCount: 0,
    difficulty: 1,
    spectatorMode: false,
    botDifficulties: [1, 2, 3],
    botSpeedMs: 1500,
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
              <span class="mp-seat-tag">等待加入</span>
            </div>
            <button class="mp-seat-btn" type="button" data-mp-sit="${idx}" ${canSit ? '' : 'disabled'}>加入牌桌</button>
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
        if (seat.takenOver) {
          tags.push('<span class="mp-seat-tag is-takeover">电脑接管</span>');
        } else {
          const dLabel = DIFFICULTY_LABELS[seat.difficulty] || '';
          tags.push(`<span class="mp-seat-tag is-bot">${dLabel ? `电脑·${dLabel}` : '电脑补位'}</span>`);
        }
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

  // 观战学习配置区状态同步
  const inMatch = lobby.phase === 'playing' || lobby.phase === 'settled';
  const isSpectatingMatch = Boolean(inMatch && lobby.spectatorMode);

  dom.mpSpecDiffs.forEach((sel) => {
    if (sel) sel.disabled = inMatch;
  });
  document.querySelectorAll('input[name="spec-watch-seat"]').forEach((radio) => {
    radio.disabled = inMatch;
  });
  if (dom.mpSpecSpeed) {
    dom.mpSpecSpeed.disabled = inMatch;
  }
  if (dom.mpSpecRevealAll) {
    dom.mpSpecRevealAll.disabled = inMatch;
  }
  if (dom.btnMpStartSpectator) {
    dom.btnMpStartSpectator.disabled = inMatch || !mp.connected;
  }

  // Lobby hint & footer buttons
  if (isSpectatingMatch) {
    dom.mpLobbyHint.textContent = '当前牌桌正在进行 3 电脑观战学习，可回到牌桌继续观察或结束并返回大厅。';
  } else if (inMatch) {
    dom.mpLobbyHint.textContent =
      lobby.mySeat >= 0
        ? '当前牌桌正在进行联机对局，可随时回到牌局或结束并返回大厅。'
        : '当前牌桌已开局，请等待本场对局结束后加入。';
  } else if (lobby.humanCount >= 3) {
    dom.mpLobbyHint.textContent = '已满 3/3 名真人玩家入座，点击「开始玩」立即开战！';
  } else if (lobby.humanCount === 2) {
    dom.mpLobbyHint.textContent =
      lobby.mySeat >= 0
        ? '已入座 2/3 人，可等待第 3 位玩家，或直接点击「开始玩」自动补 1 名电脑！'
        : '已有 2 名玩家入座，点击空座加入即可一起 3 人联机！';
  } else if (lobby.humanCount === 1) {
    dom.mpLobbyHint.textContent =
      lobby.mySeat >= 0
        ? '已加入牌桌（1/3 人），可等待其他玩家入座，也可直接点击「开始玩」自动补 2 名电脑！'
        : '已有 1 名玩家入座，点击空座加入牌桌一起玩！';
  } else {
    dom.mpLobbyHint.textContent = '请先点击任意空座「加入牌桌」，或在下方直接开启「3 电脑观战学习」。';
  }

  dom.btnMpStart.hidden = inMatch;
  dom.btnMpStart.disabled = !lobby.canStart;
  dom.btnMpStart.textContent =
    lobby.humanCount === 1
      ? '开始玩（补2电脑）'
      : lobby.humanCount === 2
        ? '开始玩（补1电脑）'
        : '开始玩';

  const canResumeOrReturn = inMatch && (lobby.mySeat >= 0 || isSpectatingMatch);
  dom.btnMpResume.hidden = !canResumeOrReturn;
  dom.btnMpResume.textContent = isSpectatingMatch ? '回到观战' : '回到牌局';
  dom.btnMpReturnLobby.hidden = !canResumeOrReturn;
  dom.btnMpReturnLobby.textContent = isSpectatingMatch ? '结束观战返回大厅' : '退出牌局（电脑接管）';
  dom.btnMpOffline.hidden = canResumeOrReturn;
}

function handleMultiplayerEventEffects(ev) {
  if (!ev) return;
  switch (ev.kind) {
    case 'deal':
      // 发牌音效由 playDealAnimation 分波触发，避免重复播放
      break;
    case 'bot-takeover':
      showToast(ev.toastText || `${ev.originalName || '玩家'} 已退出，剩余牌局由电脑接管`, 3200);
      break;
    case 'play':
      if (ev.isBomb) {
        triggerBombEffect(ev.seat ?? 0, ev.move?.cards);
      } else if (ev.move) {
        sfx.play(ev.move, ev.seat ?? 0);
      }
      break;
    case 'pass':
      sfx.pass();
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

function applyMultiplayerSnapshot(snap, { fromPending = false } = {}) {
  const prevSnap = mp.snapshot;
  mp.snapshot = snap;
  const isNewEvent = !fromPending && typeof snap.eventSeq === 'number' && snap.eventSeq > mp.lastEventSeq;
  if (typeof snap.eventSeq === 'number') {
    mp.lastEventSeq = Math.max(mp.lastEventSeq, snap.eventSeq);
  }

  // 联机发牌动画播放期间，若收到同局后续状态（如先手电脑已出牌或玩家接管），缓冲不丢消息
  const isNewDealEvent = isNewEvent && snap.lastEvent?.kind === 'deal';
  if (dealAnim.active && snap.phase === 'playing' && !isNewDealEvent) {
    mp.pendingSnapshot = snap;
    if (isNewEvent && snap.lastEvent) {
      mp.pendingEvents.push(snap.lastEvent);
    }
    return;
  }

  if (snap.phase === 'lobby') {
    stopDealAnimation();
    mp.pendingSnapshot = null;
    mp.pendingEvents = [];
    const wasInMatch = state.networkMode;
    const shouldOpenFromInvite = mp.pendingAcceptLobbyOpen;
    mp.pendingAcceptLobbyOpen = false;
    if (wasInMatch) {
      exitNetworkMode(true);
      if (state.activeModal === 'settlement') {
        closeModal();
      }
      openMultiplayerModal();
      if (!shouldOpenFromInvite) {
        showToast('已返回联机大厅');
      }
      apiFetchMe().then((u) => {
        if (u) {
          mp.user = u;
          renderMultiplayerEntryButton();
          renderMultiplayerLobby();
        }
      });
    } else if (shouldOpenFromInvite && state.activeModal !== 'multiplayer') {
      openMultiplayerModal();
    }
    lobbySocial.refresh();
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
    return;
  }

  // Playing or settled
  const g = snap.game;
  if (!g || !g.isSeated) {
    if (state.networkMode) {
      exitNetworkMode(true);
      if (state.activeModal === 'settlement') {
        closeModal();
      }
      openMultiplayerModal();
      showToast('已离开牌桌，剩余牌局已由电脑接管', 2600);
    }
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
    return;
  }

  cancelPendingTimers();
  if (snap.phase === 'settled' || isNewDealEvent) {
    stopDealAnimation();
    mp.pendingSnapshot = null;
    mp.pendingEvents = [];
  }

  const isSpec = Boolean(g.isSpectating);
  const specChanged = state.spectatorMode !== isSpec || !state.networkMode;
  state.networkMode = true;
  state.spectatorMode = isSpec;
  state.spectatorRevealAll = isSpec ? Boolean(g.revealAllHands) : false;
  state.watchAbsSeat = isSpec ? (g.watchAbsSeat ?? 0) : 0;
  if (typeof g.botSpeedMs === 'number') {
    state.botSpeedMs = g.botSpeedMs;
  }
  if (Array.isArray(g.botDifficulties) && g.botDifficulties.length === 3) {
    state.botDifficulties = [...g.botDifficulties];
  }

  dom.app.dataset.network = 'true';
  dom.app.dataset.spectating = String(isSpec);
  dom.app.dataset.specRevealAll = String(state.spectatorRevealAll);
  state.mode = 'normal';
  dom.app.dataset.mode = 'normal';
  dom.trainingBar.hidden = true;

  for (let i = 0; i < 3; i++) {
    const p = g.players[i];
    if (p) {
      PLAYERS[i].name = p.nickname;
      PLAYERS[i].gender = p.gender;
      PLAYERS[i].avatarUrl = p.avatarUrl || '';
      PLAYERS[i].botId = p.botId || '';
      PLAYERS[i].type = p.type;
      PLAYERS[i].isBot = Boolean(p.isBot || p.type === 'bot');
      PLAYERS[i].takenOver = Boolean(p.takenOver);
      PLAYERS[i].difficulty = p.difficulty;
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
  if (isSpec) {
    state.selectedIds.clear();
  }

  const targetHands =
    snap.phase === 'settled' && g.settlement?.remainingHands
      ? g.settlement.remainingHands.map((h) => sortCards(cloneCards(h)))
      : isSpec && g.revealAllHands && Array.isArray(g.allHands) && g.allHands.length === 3
        ? g.allHands.map((h) => sortCards(cloneCards(h)))
        : [
            sortCards(cloneCards(g.myHand || [])),
            placeholderCards(1, g.handCounts[1]),
            placeholderCards(2, g.handCounts[2]),
          ];

  resetHints();

  if (snap.phase === 'playing') {
    mp.lastSettlementKey = '';
    if (state.activeModal === 'multiplayer' || state.activeModal === 'settlement') {
      closeModal();
    }
  }

  // 联机开局新发牌事件：播放 6+5+5 发牌动画，结束后自动理牌并回放缓冲消息
  if (isNewDealEvent && snap.phase === 'playing') {
    resetTrickSlotCache();
    const starterRel = snap.lastEvent.seat ?? g.turn ?? 0;
    const finalStatus = g.statusText || '';
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
    syncTakeoverBadges();
    syncDifficultyBadges();
    renderSpectatorBar();
    if (specChanged) {
      lobbySocial.refresh();
    }

    playDealAnimation({
      starterSeat: starterRel,
      targetHands,
      finalStatusText: finalStatus,
      onComplete: () => {
        syncTakeoverBadges();
        syncDifficultyBadges();
        renderSpectatorBar();
        const queuedEvents = mp.pendingEvents.splice(0);
        const queuedSnap = mp.pendingSnapshot;
        mp.pendingSnapshot = null;
        if (queuedSnap) {
          applyMultiplayerSnapshot(queuedSnap, { fromPending: true });
          for (const qEv of queuedEvents) {
            handleMultiplayerEventEffects(qEv);
          }
        }
      },
    });
    return;
  }

  state.hands = targetHands;

  if (isNewEvent && snap.lastEvent) {
    handleMultiplayerEventEffects(snap.lastEvent);
  }

  renderAll({ forceHands: false });
  syncTakeoverBadges();
  syncDifficultyBadges();
  renderSpectatorBar();
  if (specChanged) {
    lobbySocial.refresh();
  }
  renderMultiplayerEntryButton();
  renderMultiplayerLobby();

  const ev = isNewEvent ? snap.lastEvent : null;
  const isFreshNetworkAutoFinish =
    snap.phase === 'playing' &&
    prevSnap?.phase === 'playing' &&
    !isSpec &&
    !state.roundEnded &&
    !state.matchOver &&
    !state.resolvingTrick &&
    !state.dealing &&
    state.turn === 0 &&
    !state.lastMove &&
    ev &&
    (ev.kind === 'trick-clear' || (ev.kind === 'bomb-score' && !ev.over)) &&
    ev.leader === 0;

  if (isFreshNetworkAutoFinish) {
    maybeScheduleAutoFinish({ eventSeq: snap.eventSeq });
  }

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
      if (s.over && !isSpec) {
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

function setAvatarPickerStatus(message = '', isError = false) {
  if (!dom.avpStatus) return;
  if (!message) {
    dom.avpStatus.hidden = true;
    dom.avpStatus.textContent = '';
    dom.avpStatus.classList.remove('is-error');
    return;
  }
  dom.avpStatus.hidden = false;
  dom.avpStatus.textContent = message;
  dom.avpStatus.classList.toggle('is-error', Boolean(isError));
}

function syncAvatarPickerControls() {
  const busy = avatarPicker.loading || avatarPicker.uploading;
  if (dom.btnAvpRefresh) {
    dom.btnAvpRefresh.disabled = busy;
    const labelEl = dom.btnAvpRefresh.querySelector('span');
    if (labelEl) {
      labelEl.textContent = avatarPicker.loading ? '加载中…' : '换一批';
    }
  }
  if (dom.btnAvpCancel) {
    dom.btnAvpCancel.disabled = avatarPicker.uploading;
  }
  if (dom.btnAvpClose) {
    dom.btnAvpClose.disabled = avatarPicker.uploading;
  }
  if (dom.avpGrid) {
    dom.avpGrid.querySelectorAll('.avp-card').forEach((btn) => {
      const idx = Number(btn.dataset.avpIdx);
      const isSelected = avatarPicker.uploading && idx === avatarPicker.selectedIndex;
      btn.disabled = busy;
      btn.classList.toggle('is-selected', isSelected);
      btn.classList.toggle('is-uploading', isSelected);
      const badge = btn.querySelector('.avp-card-badge');
      if (badge) {
        badge.textContent = isSelected ? '应用中…' : '选用';
      }
    });
  }
}

function renderAvatarPickerSkeleton() {
  if (!dom.avpGrid) return;
  dom.avpGrid.innerHTML = Array.from(
    { length: 4 },
    () => '<div class="avp-card is-skeleton" aria-hidden="true"></div>'
  ).join('');
}

function renderAvatarPickerItems(items) {
  if (!dom.avpGrid) return;
  dom.avpGrid.innerHTML = items
    .map(
      (item, idx) => `
        <button type="button" class="avp-card" data-avp-idx="${idx}" aria-label="选择第 ${idx + 1} 个虚拟人物头像">
          <img src="${item.dataUrl}" alt="虚拟人物头像 ${idx + 1}" draggable="false" />
          <span class="avp-card-badge" aria-hidden="true">选用</span>
        </button>
      `
    )
    .join('');
}

async function loadAvatarPickerBatch() {
  if (avatarPicker.loading || avatarPicker.uploading) return;
  const dialog = dom.avatarPickerDialog;
  if (!dialog?.open) return;

  const seq = ++avatarPicker.requestSeq;
  avatarPicker.loading = true;
  avatarPicker.selectedIndex = -1;
  setAvatarPickerStatus('', false);
  if (avatarPicker.items.length === 0) {
    renderAvatarPickerSkeleton();
  }
  syncAvatarPickerControls();

  try {
    const batch = await drawVirtualAvatarBatch(4);
    if (seq !== avatarPicker.requestSeq || !dialog.open) return;
    avatarPicker.items = batch;
    renderAvatarPickerItems(batch);
    setAvatarPickerStatus('', false);
  } catch (err) {
    if (seq !== avatarPicker.requestSeq || !dialog.open) return;
    if (avatarPicker.items.length === 0 && dom.avpGrid) {
      dom.avpGrid.innerHTML = '';
    }
    setAvatarPickerStatus(err?.message || '虚拟人物头像加载失败，请点击「换一批」重试', true);
  } finally {
    if (seq === avatarPicker.requestSeq) {
      avatarPicker.loading = false;
      syncAvatarPickerControls();
    }
  }
}

function openAvatarPicker(triggerEl) {
  const dialog = dom.avatarPickerDialog;
  if (!mp.user || !dialog || dialog.open) return;

  avatarPicker.lastTrigger = triggerEl || dom.btnMpGenAvatar || document.activeElement;
  avatarPicker.loading = false;
  avatarPicker.uploading = false;
  avatarPicker.selectedIndex = -1;
  avatarPicker.items = [];
  setAvatarPickerStatus('', false);
  renderAvatarPickerSkeleton();

  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }

  loadAvatarPickerBatch();
}

function closeAvatarPicker({ force = false } = {}) {
  const dialog = dom.avatarPickerDialog;
  if (!dialog) return;
  if (!force && avatarPicker.uploading) {
    setAvatarPickerStatus('正在应用头像，请稍候…', false);
    return;
  }

  avatarPicker.requestSeq += 1;
  avatarPicker.loading = false;
  if (force) {
    avatarPicker.uploading = false;
    avatarPicker.selectedIndex = -1;
  }

  if (dialog.open) {
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  const trigger = avatarPicker.lastTrigger;
  avatarPicker.lastTrigger = null;
  if (trigger && trigger.isConnected && typeof trigger.focus === 'function') {
    trigger.focus();
  }
}

async function selectVirtualAvatar(idx) {
  if (!mp.user || avatarPicker.loading || avatarPicker.uploading) return;
  const item = avatarPicker.items[idx];
  if (!item?.dataUrl) return;

  const userId = mp.user.id;
  avatarPicker.uploading = true;
  avatarPicker.selectedIndex = idx;
  setAvatarPickerStatus('正在应用所选头像…', false);
  syncAvatarPickerControls();

  try {
    const { user } = await apiUploadAvatarDataUrl(item.dataUrl);
    if (!mp.user || mp.user.id !== userId) {
      return;
    }
    mp.user = user;
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
    avatarPicker.uploading = false;
    avatarPicker.selectedIndex = -1;
    closeAvatarPicker({ force: true });
    showToast('虚拟人物头像已更新！', 2200);
  } catch (err) {
    avatarPicker.uploading = false;
    avatarPicker.selectedIndex = -1;
    const msg = err?.message || '头像更新失败，请重试';
    if (dom.avatarPickerDialog?.open) {
      setAvatarPickerStatus(msg, true);
      syncAvatarPickerControls();
    } else {
      showToast(msg, 2600);
    }
  }
}

function bindAvatarPickerEvents() {
  const dialog = dom.avatarPickerDialog;
  if (!dialog || dialog.dataset.avpBound) return;
  dialog.dataset.avpBound = '1';

  dom.btnAvpClose?.addEventListener('click', () => closeAvatarPicker());
  dom.btnAvpCancel?.addEventListener('click', () => closeAvatarPicker());
  dom.btnAvpRefresh?.addEventListener('click', () => loadAvatarPickerBatch());

  dom.avpGrid?.addEventListener('click', (e) => {
    const cardBtn = e.target.closest('.avp-card[data-avp-idx]');
    if (!cardBtn || cardBtn.disabled) return;
    const idx = Number(cardBtn.dataset.avpIdx);
    if (!Number.isInteger(idx) || idx < 0) return;
    selectVirtualAvatar(idx);
  });

  dialog.addEventListener('pointerdown', (e) => {
    if (e.target === dialog) {
      closeAvatarPicker();
    }
  });

  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeAvatarPicker();
  });

  window.addEventListener(
    'keydown',
    (e) => {
      if (!dialog.open) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closeAvatarPicker();
        return;
      }
      e.stopPropagation();
      e.stopImmediatePropagation();
    },
    true
  );
}

function bindMultiplayerEvents() {
  dom.btnMultiplayer?.addEventListener('click', openMultiplayerModal);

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

  dom.btnMpGenAvatar?.addEventListener('click', () => {
    openAvatarPicker(dom.btnMpGenAvatar);
  });

  bindAvatarPickerEvents();

  dom.mpEditNickname?.addEventListener('input', () => {
    mp.profileDirty = true;
  });

  dom.mpProfileForm?.querySelectorAll('input[name="edit-gender"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      mp.profileDirty = true;
    });
  });

  dom.mpProfileForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!mp.user) return;
    const nickname = dom.mpEditNickname.value.trim();
    const gender =
      dom.mpProfileForm.querySelector('input[name="edit-gender"]:checked')?.value || mp.user.gender || '男';
    if (!nickname) {
      showToast('请输入昵称', 2000);
      return;
    }
    try {
      const { user } = await apiUpdateProfile({ nickname, gender });
      mp.user = user;
      mp.profileDirty = false;
      renderMultiplayerEntryButton();
      renderMultiplayerLobby();
      showToast(`资料已更新：${user.nickname}（${user.gender}）`);
    } catch (err) {
      showToast(err.message || '资料更新失败', 2600);
    }
  });

  dom.btnMpLogout?.addEventListener('click', async () => {
    closeAvatarPicker({ force: true });
    await apiLogout();
    mpClient.disconnect();
    mp.user = null;
    mp.snapshot = null;
    mp.connected = false;
    mp.profileDirty = false;
    mp.pendingAcceptLobbyOpen = false;
    lobbySocial.clear();
    exitNetworkMode(true);
    renderMultiplayerEntryButton();
    renderMultiplayerLobby();
    openMultiplayerModal();
    showToast('已退出登录，请重新验证身份');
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

  dom.mpSpecSpeed?.addEventListener('input', () => {
    const sec = Number(dom.mpSpecSpeed.value || 1.5);
    if (dom.mpSpecSpeedVal) {
      dom.mpSpecSpeedVal.textContent = `${sec.toFixed(1)} 秒`;
    }
  });

  dom.btnMpStartSpectator?.addEventListener('click', () => {
    const botDifficulties = dom.mpSpecDiffs.map((el, idx) => Number(el?.value ?? (idx + 1)));
    const watchRadio = document.querySelector('input[name="spec-watch-seat"]:checked');
    const watchSeat = Number(watchRadio?.value ?? 0);
    const botSpeedMs = Math.round(Number(dom.mpSpecSpeed?.value ?? 1.5) * 1000);
    const revealAllHands = Boolean(dom.mpSpecRevealAll?.checked);
    mpClient.startSpectator({ botDifficulties, watchSeat, botSpeedMs, revealAllHands });
  });

  dom.specWatchBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const seatIdx = Number(btn.dataset.watchSeat);
      if (!Number.isInteger(seatIdx) || seatIdx < 0 || seatIdx > 2) return;
      mpClient.setWatchSeat(seatIdx);
    });
  });

  dom.btnSpecRevealAll?.addEventListener('click', () => {
    if (!state.networkMode || !state.spectatorMode) return;
    mpClient.setRevealAll(!state.spectatorRevealAll);
  });

  dom.specLiveSpeed?.addEventListener('input', () => {
    const sec = Number(dom.specLiveSpeed.value || 1.5);
    if (dom.specLiveSpeedVal) {
      dom.specLiveSpeedVal.textContent = `${sec.toFixed(1)} 秒`;
    }
  });

  dom.specLiveSpeed?.addEventListener('change', () => {
    const speedMs = Math.round(Number(dom.specLiveSpeed.value || 1.5) * 1000);
    mpClient.setBotSpeed(speedMs);
  });

  dom.btnSpecReturnLobby?.addEventListener('click', () => {
    mpClient.returnToLobby();
  });
}

async function restoreMultiplayerSession() {
  const user = await apiFetchMe();
  if (!user) {
    openMultiplayerModal();
    return;
  }
  mp.user = user;
  mp.profileDirty = false;
  renderMultiplayerEntryButton();
  openMultiplayerModal();
  mpClient.connect();
}

function init() {
  dom.app.dataset.network = 'false';
  // 音频控制按钮与混音弹窗已在事件绑定阶段由 initAudioMixer 同步初始化

  for (let i = 0; i < 3; i++) {
    dom.avatars[i].innerHTML = renderPlayerAvatarHtml(PLAYERS[i], i);
  }

  try {
    mountTable(dom.tableStage);
  } catch (err) {
    console.warn('3D 牌桌初始化降级为二维绒面：', err);
  }

  bindEvents();
  const isOfflineFile = window.location.protocol === 'file:';
  if (isOfflineFile) {
    if (dom.btnMultiplayer) dom.btnMultiplayer.hidden = true;
    if (dom.btnExit) dom.btnExit.hidden = true;
    startMatch();
  } else {
    bindMultiplayerEvents();
    renderMultiplayerEntryButton();
    startMatch();
    // 先弹出身份验证 / 联机大厅，避免未登录直接进入牌桌
    openMultiplayerModal();
    restoreMultiplayerSession();
  }
}

init();
