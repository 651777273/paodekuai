import {
  deal,
  sortCards,
  analyze,
  beats,
  isMoveLegalForHand,
  getIllegalMoveReason,
  moves,
  choose,
  settle,
  settleBomb,
} from '../engine.js';

const INITIAL_SCORE = 500;
const MIN_BOT_SPEED_MS = 1000;
const MAX_BOT_SPEED_MS = 3000;
const DEFAULT_BOT_SPEED_MS = 1500;

const BOT_PRESETS = [
  { botId: 'bot-1', nickname: '电脑 · 墨棋先生', gender: '男', avatarUrl: '' },
  { botId: 'bot-2', nickname: '电脑 · 白鹭算师', gender: '女', avatarUrl: '' },
  { botId: 'bot-3', nickname: '电脑 · 玄机道长', gender: '男', avatarUrl: '' },
];

function isBombMove(move) {
  return Boolean(move && typeof move.type === 'string' && move.type.includes('炸'));
}

function clampBotSpeed(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return DEFAULT_BOT_SPEED_MS;
  return Math.max(MIN_BOT_SPEED_MS, Math.min(MAX_BOT_SPEED_MS, Math.round(n)));
}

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

function validateMoveAgainstHand(move, hand, prev, nextCount) {
  if (!move || !Array.isArray(move.cards) || move.cards.length === 0) return false;
  const handIds = new Set(hand.map((c) => c.id));
  if (!move.cards.every((c) => handIds.has(c.id))) return false;
  const checked = analyze(move.cards);
  if (!checked) return false;
  return isMoveLegalForHand(checked, hand, prev, nextCount);
}

export function createTable({
  db,
  aiDelayMs = 820,
  trickResetDelayMs = 1050,
  settleDelayMs = 780,
  nextEventSeq = null,
  onStateChange = null,
} = {}) {
  const connections = new Map(); // ws -> { user }
  const userSockets = new Map(); // userId -> Set<ws>

  let phase = 'lobby'; // 'lobby' | 'playing' | 'settled'
  let seats = [null, null, null];
  let difficulty = 1; // 0 simple, 1 medium, 2 hard, 3 cheat

  // 3 电脑观战学习模式状态
  let spectatorMode = false;
  let botDifficulties = [1, 2, 3];
  let botSpeedMs = DEFAULT_BOT_SPEED_MS;
  const userWatchSeats = new Map(); // userId -> 0 | 1 | 2
  const userRevealAll = new Map(); // userId -> boolean

  // Authoritative match state (absolute seat indices 0, 1, 2)
  let round = 1;
  let scores = [INITIAL_SCORE, INITIAL_SCORE, INITIAL_SCORE];
  let bombDelta = [0, 0, 0];
  let hands = [[], [], []];
  let seenCards = [];
  let turn = 0;
  let lastMove = null;
  let trickOwner = null;
  let passCount = 0;
  let trickSlots = [null, null, null];
  let resolvingTrick = false;
  let roundEnded = false;
  let matchOver = false;
  let stampCounter = 0;
  let eventSeq = 0;
  const allocEventSeq = typeof nextEventSeq === 'function' ? nextEventSeq : () => eventSeq + 1;
  let lastEvent = null;
  let settlement = null;
  let statusMeta = { kind: 'idle' };

  let timerToken = 0;
  const timers = new Set();

  function schedule(fn, delay) {
    const token = timerToken;
    const id = setTimeout(() => {
      timers.delete(id);
      if (token !== timerToken) return;
      fn();
    }, Math.max(0, delay));
    timers.add(id);
    return id;
  }

  function cancelTimers() {
    timerToken += 1;
    for (const id of timers) clearTimeout(id);
    timers.clear();
  }

  function getSeatIndexByUserId(userId) {
    return seats.findIndex((s) => s && s.type === 'human' && s.userId === userId);
  }

  function getHumanCount() {
    return seats.filter((s) => s && s.type === 'human').length;
  }

  function getOnlineHumanCount() {
    return seats.filter((s) => s && s.type === 'human' && s.online).length;
  }

  function seatPublicInfo(seat, viewerUserId, absSeat) {
    if (!seat) return null;
    if (seat.type === 'bot') {
      return {
        type: 'bot',
        isBot: true,
        takenOver: Boolean(seat.takenOver),
        absSeat,
        botId: seat.botId,
        nickname: seat.nickname,
        gender: seat.gender,
        avatarUrl: seat.avatarUrl || '',
        difficulty: seat.difficulty != null ? seat.difficulty : difficulty,
        online: true,
        isMe: false,
      };
    }
    return {
      type: 'human',
      isBot: false,
      takenOver: false,
      absSeat,
      userId: seat.userId,
      nickname: seat.nickname,
      gender: seat.gender,
      avatarUrl: seat.avatarUrl || '',
      online: Boolean(seat.online),
      isMe: seat.userId === viewerUserId,
    };
  }

  function nameForViewer(absSeat, myAbsSeat) {
    if (absSeat === myAbsSeat) return '你';
    return seats[absSeat]?.nickname || `玩家${absSeat + 1}`;
  }

  function formatStatusText(myAbsSeat) {
    if (phase === 'lobby') return '等待玩家入座开局';
    switch (statusMeta.kind) {
      case 'round-start': {
        const starter = statusMeta.starter;
        if (starter === myAbsSeat) return `第 ${round} 局开始，轮到你先手领出`;
        return `第 ${round} 局开始，由 ${nameForViewer(starter, myAbsSeat)} 先手领出`;
      }
      case 'play': {
        const { actor, moveType, nextSeat } = statusMeta;
        const actorName = nameForViewer(actor, myAbsSeat);
        const nextLabel =
          nextSeat === myAbsSeat
            ? '轮到你跟牌'
            : `轮到 ${nameForViewer(nextSeat, myAbsSeat)} 思考…`;
        return `${actorName}打出 ${moveType} · ${nextLabel}`;
      }
      case 'pass': {
        const { actor, nextSeat, owner, moveType } = statusMeta;
        const actorName = nameForViewer(actor, myAbsSeat);
        const ownerName = nameForViewer(owner, myAbsSeat);
        if (nextSeat === myAbsSeat) {
          return `${actorName}不出 · 轮到你应对 ${ownerName} 的 ${moveType}`;
        }
        return `${actorName}不出 · 轮到 ${nameForViewer(nextSeat, myAbsSeat)} 思考…`;
      }
      case 'trick-resolving': {
        const ownerText = nameForViewer(statusMeta.owner, myAbsSeat);
        return `两家均无牌可管 · ${ownerText} 重新获得领出权`;
      }
      case 'trick-clear': {
        const leader = statusMeta.leader;
        if (leader === myAbsSeat) return '新一轮牌权归你，请自由领出';
        return `新一轮牌权归 ${nameForViewer(leader, myAbsSeat)}，等待领出…`;
      }
      case 'round-win': {
        const winner = statusMeta.winner;
        if (winner === myAbsSeat) return '你已出完所有手牌，本局获胜！';
        return `${nameForViewer(winner, myAbsSeat)} 出完手牌，本局结束`;
      }
      case 'bomb-over':
        return '有玩家因炸弹积分归零，整场对局结束';
      default:
        return '';
    }
  }

  function rotateEvent(ev, baseSeat, myAbsSeat) {
    if (!ev) return null;
    const toRel = (abs) => (abs == null ? null : (abs - baseSeat + 3) % 3);
    const out = { ...ev };
    if (ev.absSeat != null) out.seat = toRel(ev.absSeat);
    if (ev.nextSeat != null) out.nextSeat = toRel(ev.nextSeat);
    if (ev.leader != null) out.leader = toRel(ev.leader);
    if (ev.winner != null) out.winner = toRel(ev.winner);
    if (ev.delta) {
      out.delta = [0, 1, 2].map((rel) => ev.delta[(baseSeat + rel) % 3]);
    }
    if (ev.kind === 'bomb-score' && ev.leader != null && ev.delta) {
      const winnerName = nameForViewer(ev.leader, myAbsSeat);
      const lossText = [0, 1, 2]
        .filter((i) => i !== ev.leader)
        .map((i) => `${nameForViewer(i, myAbsSeat)} ${ev.delta[i]}`)
        .join('，');
      out.toastText = `炸弹得分！${winnerName} +${ev.delta[ev.leader]}（${lossText}）`;
    }
    if (ev.kind === 'bot-takeover') {
      const baseName = ev.originalName || `玩家${(ev.absSeat ?? 0) + 1}`;
      out.toastText = `${baseName} 已退出，剩余手牌与积分由电脑接管`;
    }
    return out;
  }

  function buildSnapshotFor(userId) {
    const myAbsSeat = getSeatIndexByUserId(userId);
    const isSpectating = spectatorMode && phase !== 'lobby';
    const watchAbsSeat = isSpectating ? (userWatchSeats.get(userId) ?? 0) : null;
    const revealAllHands = isSpectating ? Boolean(userRevealAll.get(userId)) : false;
    const baseSeat = isSpectating ? watchAbsSeat : myAbsSeat >= 0 ? myAbsSeat : 0;
    const humanCount = getHumanCount();
    const toAbs = (rel) => (baseSeat + rel) % 3;
    const toRel = (abs) => (abs == null ? null : (abs - baseSeat + 3) % 3);
    const currentBotDiffs = seats.map((s, i) => s?.difficulty ?? (spectatorMode ? botDifficulties[i] : difficulty));

    const lobby = {
      phase,
      seats: [0, 1, 2].map((i) => seatPublicInfo(seats[i], userId, i)),
      mySeat: myAbsSeat,
      humanCount,
      difficulty,
      spectatorMode,
      botDifficulties: [...botDifficulties],
      botSpeedMs,
      canStart: phase === 'lobby' && myAbsSeat >= 0 && humanCount >= 1,
    };

    if (phase === 'lobby') {
      return {
        type: 'state',
        phase,
        eventSeq,
        lastEvent: rotateEvent(lastEvent, baseSeat, myAbsSeat),
        lobby,
        game: null,
      };
    }

    const rotatedPlayers = [0, 1, 2].map((rel) => {
      const abs = toAbs(rel);
      return seatPublicInfo(seats[abs], userId, abs);
    });

    const rotatedSettlement = settlement
      ? {
          winner: toRel(settlement.winner),
          counts: [0, 1, 2].map((rel) => settlement.counts[toAbs(rel)]),
          scores: [0, 1, 2].map((rel) => settlement.scores[toAbs(rel)]),
          delta: [0, 1, 2].map((rel) => settlement.delta[toAbs(rel)]),
          bombDelta: [0, 1, 2].map((rel) => settlement.bombDelta[toAbs(rel)]),
          handDelta: [0, 1, 2].map((rel) => settlement.handDelta[toAbs(rel)]),
          over: settlement.over,
          leaders: settlement.leaders.map((abs) => toRel(abs)),
          remainingHands: [0, 1, 2].map((rel) => cloneCards(settlement.remainingHands[toAbs(rel)])),
        }
      : null;

    return {
      type: 'state',
      phase,
      eventSeq,
      lastEvent: rotateEvent(lastEvent, baseSeat, myAbsSeat),
      lobby,
      game: {
        isSpectating,
        isSeated: isSpectating ? true : myAbsSeat >= 0,
        myAbsSeat,
        watchAbsSeat,
        revealAllHands,
        allHands:
          isSpectating && revealAllHands
            ? [0, 1, 2].map((rel) => cloneCards(hands[toAbs(rel)]))
            : null,
        botSpeedMs,
        botDifficulties: currentBotDiffs,
        round,
        difficulty,
        players: rotatedPlayers,
        scores: [0, 1, 2].map((rel) => scores[toAbs(rel)]),
        bombDelta: [0, 1, 2].map((rel) => bombDelta[toAbs(rel)]),
        myHand: isSpectating
          ? cloneCards(hands[baseSeat])
          : myAbsSeat >= 0
            ? cloneCards(hands[myAbsSeat])
            : [],
        handCounts: [0, 1, 2].map((rel) => hands[toAbs(rel)].length),
        seenCards: cloneCards(seenCards),
        turn: toRel(turn),
        lastMove: cloneMove(lastMove),
        trickOwner: toRel(trickOwner),
        passCount,
        trickSlots: [0, 1, 2].map((rel) => {
          const slot = trickSlots[toAbs(rel)];
          if (!slot) return null;
          if (slot.kind === 'pass') return { kind: 'pass', stamp: slot.stamp };
          return { kind: 'play', move: cloneMove(slot.move), stamp: slot.stamp };
        }),
        resolvingTrick,
        roundEnded,
        matchOver,
        statusText: formatStatusText(myAbsSeat),
        settlement: rotatedSettlement,
      },
    };
  }

  function broadcast(ev = null) {
    if (ev) {
      eventSeq = allocEventSeq();
      lastEvent = ev;
    }
    for (const [ws, meta] of connections.entries()) {
      ws.send(buildSnapshotFor(meta.user.id));
    }
    onStateChange?.();
  }

  function resetToLobby() {
    cancelTimers();
    phase = 'lobby';
    spectatorMode = false;
    userWatchSeats.clear();
    userRevealAll.clear();
    // 保留在线真人座位，清理所有电脑（含接管电脑与观战电脑）与离线座位
    seats = seats.map((s) => (s && s.type === 'human' && s.online ? s : null));
    round = 1;
    scores = [INITIAL_SCORE, INITIAL_SCORE, INITIAL_SCORE];
    bombDelta = [0, 0, 0];
    hands = [[], [], []];
    seenCards = [];
    turn = 0;
    lastMove = null;
    trickOwner = null;
    passCount = 0;
    trickSlots = [null, null, null];
    resolvingTrick = false;
    roundEnded = false;
    matchOver = false;
    settlement = null;
    statusMeta = { kind: 'idle' };
    broadcast({ kind: 'lobby-reset' });
  }

  function takeoverSeatByBot(seatIdx) {
    const prevSeat = seats[seatIdx];
    if (!prevSeat || prevSeat.type !== 'human') return false;

    const baseName = String(prevSeat.nickname || `玩家${seatIdx + 1}`).replace(/（电脑接管）$/, '');
    const takeoverName = `${baseName}（电脑接管）`;

    // 无缝转为电脑接管：保留 hands[seatIdx]、scores[seatIdx]、bombDelta[seatIdx] 与轮次顺序
    seats[seatIdx] = {
      type: 'bot',
      isBot: true,
      takenOver: true,
      botId: `takeover-${seatIdx}-${prevSeat.userId}`,
      originalUserId: prevSeat.userId,
      originalNickname: baseName,
      nickname: takeoverName,
      gender: prevSeat.gender || '男',
      avatarUrl: prevSeat.avatarUrl || '',
    };

    // 只有当桌上已无任何在线真人玩家时才重置牌桌回大厅
    if (getOnlineHumanCount() === 0) {
      resetToLobby();
      return true;
    }

    broadcast({
      kind: 'bot-takeover',
      absSeat: seatIdx,
      originalName: baseName,
      nickname: takeoverName,
    });

    if (phase === 'playing' && turn === seatIdx && !roundEnded && !resolvingTrick) {
      queueBotTurn();
    }
    return true;
  }

  function startRound(starterSeat) {
    cancelTimers();
    phase = 'playing';
    bombDelta = [0, 0, 0];
    const dealt = deal(starterSeat);
    hands = dealt.map((h) => sortCards(cloneCards(h)));
    seenCards = [];
    turn = starterSeat;
    lastMove = null;
    trickOwner = null;
    passCount = 0;
    trickSlots = [null, null, null];
    resolvingTrick = false;
    roundEnded = false;
    settlement = null;
    statusMeta = { kind: 'round-start', starter: starterSeat };

    broadcast({ kind: 'deal', absSeat: starterSeat });

    if (seats[turn]?.type === 'bot') {
      queueBotTurn();
    }
  }

  function executePlay(seat, move) {
    const playIds = new Set(move.cards.map((c) => c.id));
    hands[seat] = sortCards(hands[seat].filter((c) => !playIds.has(c.id)));
    seenCards.push(...cloneCards(move.cards));

    for (let i = 0; i < 3; i++) {
      if (i !== seat && trickSlots[i]?.kind === 'pass') {
        trickSlots[i] = null;
      }
    }
    trickSlots[seat] = {
      kind: 'play',
      move: cloneMove(move),
      stamp: ++stampCounter,
    };
    lastMove = cloneMove(move);
    trickOwner = seat;
    passCount = 0;

    const bomb = isBombMove(move);

    if (hands[seat].length === 0) {
      roundEnded = true;
      statusMeta = { kind: 'round-win', winner: seat };
      broadcast({ kind: 'play', absSeat: seat, move: cloneMove(move), isBomb: bomb, nextSeat: null });
      schedule(() => handleRoundWin(seat), settleDelayMs);
      return;
    }

    const nextSeat = (seat + 1) % 3;
    turn = nextSeat;
    statusMeta = { kind: 'play', actor: seat, moveType: move.type, nextSeat };
    broadcast({ kind: 'play', absSeat: seat, move: cloneMove(move), isBomb: bomb, nextSeat });

    if (seats[turn]?.type === 'bot') {
      queueBotTurn();
    }
  }

  function executePass(seat) {
    if (!lastMove) return false;
    const nextCount = hands[(seat + 1) % 3].length;
    if (moves(hands[seat] || [], lastMove, nextCount).length > 0) return false;

    trickSlots[seat] = {
      kind: 'pass',
      stamp: ++stampCounter,
    };
    passCount += 1;

    if (passCount >= 2) {
      const owner = trickOwner;
      resolvingTrick = true;
      statusMeta = { kind: 'trick-resolving', owner };
      broadcast({ kind: 'pass', absSeat: seat, nextSeat: null });
      schedule(() => finishTrickReset(owner), trickResetDelayMs);
      return true;
    }

    const nextSeat = (seat + 1) % 3;
    turn = nextSeat;
    statusMeta = { kind: 'pass', actor: seat, nextSeat, owner: trickOwner, moveType: lastMove.type };
    broadcast({ kind: 'pass', absSeat: seat, nextSeat });

    if (seats[turn]?.type === 'bot') {
      queueBotTurn();
    }
    return true;
  }

  function finishTrickReset(nextLeader) {
    let bombResult = null;
    if (
      !roundEnded &&
      !matchOver &&
      lastMove &&
      isBombMove(lastMove) &&
      trickOwner === nextLeader
    ) {
      bombResult = settleBomb(scores, nextLeader);
      scores = [...bombResult.scores];
      for (let i = 0; i < 3; i++) {
        bombDelta[i] += bombResult.delta[i];
      }
    }

    trickSlots = [null, null, null];
    lastMove = null;
    trickOwner = null;
    passCount = 0;
    resolvingTrick = false;
    turn = nextLeader;

    if (bombResult && bombResult.over) {
      matchOver = true;
      roundEnded = true;
      phase = 'settled';
      statusMeta = { kind: 'bomb-over' };
      const counts = hands.map((h) => h.length);
      settlement = {
        winner: null,
        counts,
        scores: [...scores],
        delta: [...bombDelta],
        bombDelta: [...bombDelta],
        handDelta: [0, 0, 0],
        over: true,
        leaders: [...bombResult.leaders],
        remainingHands: hands.map((h) => cloneCards(h)),
      };
      persistMatchStats(bombResult.leaders);
      broadcast({
        kind: 'bomb-score',
        leader: nextLeader,
        delta: [...bombResult.delta],
        over: true,
        leaders: [...bombResult.leaders],
      });
      return;
    }

    statusMeta = { kind: 'trick-clear', leader: nextLeader };
    if (bombResult) {
      broadcast({
        kind: 'bomb-score',
        leader: nextLeader,
        delta: [...bombResult.delta],
        over: false,
      });
    } else {
      broadcast({ kind: 'trick-clear', leader: nextLeader });
    }

    if (seats[turn]?.type === 'bot') {
      queueBotTurn();
    }
  }

  function handleRoundWin(winner) {
    if (lastMove && isBombMove(lastMove) && trickOwner === winner) {
      const finalBombResult = settleBomb(scores, winner);
      scores = [...finalBombResult.scores];
      for (let i = 0; i < 3; i++) {
        bombDelta[i] += finalBombResult.delta[i];
      }
    }

    const counts = hands.map((h) => h.length);
    const handResult = settle(scores, counts, winner);
    const bDelta = [...bombDelta];
    const hDelta = [...handResult.delta];
    const totalDelta = [0, 1, 2].map((i) => bDelta[i] + hDelta[i]);

    scores = [...handResult.scores];
    matchOver = Boolean(handResult.over);
    phase = 'settled';
    settlement = {
      winner,
      counts,
      scores: [...scores],
      delta: totalDelta,
      bombDelta: bDelta,
      handDelta: hDelta,
      over: matchOver,
      leaders: [...handResult.leaders],
      remainingHands: hands.map((h) => cloneCards(h)),
    };

    if (matchOver) {
      persistMatchStats(handResult.leaders);
    }

    broadcast({
      kind: 'settled',
      winner,
      over: matchOver,
      leaders: [...handResult.leaders],
    });
  }

  function persistMatchStats(leaderAbsSeats) {
    if (!db || spectatorMode) return;
    const participantUserIds = seats
      .filter((s) => s && s.type === 'human')
      .map((s) => s.userId);
    const winnerUserIds = leaderAbsSeats
      .map((idx) => seats[idx])
      .filter((s) => s && s.type === 'human')
      .map((s) => s.userId);
    try {
      db.recordMatchResult(participantUserIds, winnerUserIds);
    } catch {
      // ignore stats write error
    }
  }

  function queueBotTurn() {
    const seat = turn;
    if (phase !== 'playing' || roundEnded || resolvingTrick) return;
    if (!seats[seat] || seats[seat].type !== 'bot') return;

    const delay = spectatorMode
      ? clampBotSpeed(botSpeedMs)
      : aiDelayMs + Math.floor(Math.random() * 200);

    schedule(() => {
      if (phase !== 'playing' || turn !== seat || roundEnded || resolvingTrick) return;
      if (!seats[seat] || seats[seat].type !== 'bot') return;

      const hand = hands[seat];
      const nextSeat = (seat + 1) % 3;
      const prevSeat = (seat + 2) % 3;
      const nextCount = hands[nextSeat].length;
      const remaining = [nextCount, hands[prevSeat].length];
      const context = {
        oppHands: [hands[nextSeat], hands[prevSeat]],
        scores: [scores[seat], scores[nextSeat], scores[prevSeat]],
      };
      const seatDiff = seats[seat]?.difficulty ?? difficulty;
      let chosen = choose(hand, lastMove, seatDiff, remaining, context);

      if (chosen && !validateMoveAgainstHand(chosen, hand, lastMove, nextCount)) {
        chosen = null;
      }

      if (!chosen) {
        const legal = moves(hand, lastMove, nextCount);
        if (legal.length > 0) {
          chosen = legal.find((m) => !isBombMove(m)) || legal[0];
        } else if (!lastMove && hand.length > 0) {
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

  return {
    addConnection(ws, user) {
      connections.set(ws, { user });
      let set = userSockets.get(user.id);
      if (!set) {
        set = new Set();
        userSockets.set(user.id, set);
      }
      set.add(ws);

      const seatIdx = getSeatIndexByUserId(user.id);
      if (seatIdx >= 0) {
        seats[seatIdx].online = true;
        seats[seatIdx].nickname = user.nickname;
        seats[seatIdx].gender = user.gender;
        seats[seatIdx].avatarUrl = user.avatarUrl || '';
        broadcast();
      } else {
        ws.send(buildSnapshotFor(user.id));
      }
    },

    removeConnection(ws) {
      const meta = connections.get(ws);
      if (!meta) return;
      connections.delete(ws);
      const set = userSockets.get(meta.user.id);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(meta.user.id);
          userWatchSeats.delete(meta.user.id);
          userRevealAll.delete(meta.user.id);
          const seatIdx = getSeatIndexByUserId(meta.user.id);
          if (seatIdx >= 0) {
            if (phase === 'playing' || phase === 'settled') {
              takeoverSeatByBot(seatIdx);
            } else {
              seats[seatIdx].online = false;
              broadcast();
            }
          }
        }
      }
      if (spectatorMode && connections.size === 0) {
        resetToLobby();
      }
    },

    syncUserProfile(updatedUser) {
      for (const [, meta] of connections.entries()) {
        if (meta.user.id === updatedUser.id) {
          meta.user = updatedUser;
        }
      }
      const seatIdx = getSeatIndexByUserId(updatedUser.id);
      if (seatIdx >= 0) {
        seats[seatIdx].nickname = updatedUser.nickname;
        seats[seatIdx].gender = updatedUser.gender;
        seats[seatIdx].avatarUrl = updatedUser.avatarUrl || '';
        broadcast();
      }
    },

    sit(user, seatIndex) {
      if (phase !== 'lobby') {
        return { error: '对局进行中，无法更换座位' };
      }
      const idx = Number(seatIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx > 2) {
        return { error: '座位号无效' };
      }
      const currentIdx = getSeatIndexByUserId(user.id);
      if (currentIdx === idx) {
        return { ok: true };
      }
      if (seats[idx] !== null) {
        return { error: '该座位已有玩家' };
      }
      if (currentIdx >= 0) {
        seats[currentIdx] = null;
      }
      seats[idx] = {
        type: 'human',
        isBot: false,
        takenOver: false,
        userId: user.id,
        nickname: user.nickname,
        gender: user.gender,
        avatarUrl: user.avatarUrl || '',
        online: true,
      };
      broadcast();
      return { ok: true };
    },

    leaveSeat(userId) {
      const idx = getSeatIndexByUserId(userId);
      if (idx < 0) {
        return { ok: true };
      }
      if (phase === 'playing' || phase === 'settled') {
        takeoverSeatByBot(idx);
        return { ok: true, takenOver: true };
      }
      seats[idx] = null;
      broadcast();
      return { ok: true };
    },

    kickOfflineSeat(seatIndex) {
      if (phase !== 'lobby') {
        return { error: '仅可在大厅清理离线座位' };
      }
      const idx = Number(seatIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx > 2) return { error: '座位号无效' };
      const target = seats[idx];
      if (!target || target.type !== 'human' || target.online) {
        return { error: '该座位不处于离线状态' };
      }
      seats[idx] = null;
      broadcast();
      return { ok: true };
    },

    setDifficulty(nextDiff) {
      const d = Number(nextDiff);
      if (![0, 1, 2, 3].includes(d)) return { error: '无效的难度设置' };
      difficulty = d;
      broadcast();
      return { ok: true };
    },

    startGame(userId) {
      if (phase !== 'lobby') {
        return { error: '当前已在对局中' };
      }
      const mySeat = getSeatIndexByUserId(userId);
      if (mySeat < 0) {
        return { error: '请先选择一个座位入座' };
      }
      const humanCount = getHumanCount();
      if (humanCount < 1) {
        return { error: '请先选择空座加入牌桌' };
      }

      spectatorMode = false;
      userWatchSeats.clear();
      userRevealAll.clear();

      // Automatically fill remaining empty seat(s) with Computer bot(s)
      let botIdx = 0;
      for (let i = 0; i < 3; i++) {
        if (!seats[i]) {
          const preset = BOT_PRESETS[botIdx % BOT_PRESETS.length];
          botIdx += 1;
          seats[i] = {
            type: 'bot',
            isBot: true,
            takenOver: false,
            botId: preset.botId,
            nickname: preset.nickname,
            gender: preset.gender,
            avatarUrl: '',
          };
        }
      }

      round = 1;
      scores = [INITIAL_SCORE, INITIAL_SCORE, INITIAL_SCORE];
      matchOver = false;
      const starter = mySeat;
      startRound(starter);
      return { ok: true };
    },

    startSpectatorGame(
      userId,
      {
        botDifficulties: nextDiffs = [1, 2, 3],
        watchSeat = 0,
        botSpeedMs: nextSpeed = DEFAULT_BOT_SPEED_MS,
        revealAllHands = false,
      } = {}
    ) {
      if (phase !== 'lobby') {
        return { error: '当前已在对局中' };
      }
      if (!Array.isArray(nextDiffs) || nextDiffs.length !== 3) {
        return { error: '需要为 3 名电脑分别指定强度' };
      }
      const parsedDiffs = nextDiffs.map((v) => Number(v));
      if (!parsedDiffs.every((d) => [0, 1, 2, 3].includes(d))) {
        return { error: '无效的电脑强度设置' };
      }
      const wSeat = Number(watchSeat);
      if (!Number.isInteger(wSeat) || wSeat < 0 || wSeat > 2) {
        return { error: '观战座位号无效' };
      }

      botDifficulties = parsedDiffs;
      botSpeedMs = clampBotSpeed(nextSpeed);
      spectatorMode = true;
      userWatchSeats.clear();
      userRevealAll.clear();
      if (userId != null) {
        userWatchSeats.set(userId, wSeat);
        userRevealAll.set(userId, Boolean(revealAllHands));
      }

      // 清理大厅占座，将 3 个座位全部设为电脑并绑定各自强度
      seats = [0, 1, 2].map((i) => ({
        type: 'bot',
        isBot: true,
        takenOver: false,
        botId: BOT_PRESETS[i].botId,
        nickname: BOT_PRESETS[i].nickname,
        gender: BOT_PRESETS[i].gender,
        avatarUrl: BOT_PRESETS[i].avatarUrl || '',
        difficulty: botDifficulties[i],
      }));

      round = 1;
      scores = [INITIAL_SCORE, INITIAL_SCORE, INITIAL_SCORE];
      matchOver = false;
      startRound(0);
      return { ok: true };
    },

    setWatchSeat(userId, seatIndex) {
      if (!spectatorMode || phase === 'lobby') {
        return { error: '当前未处于观战学习模式' };
      }
      const idx = Number(seatIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx > 2) {
        return { error: '观战座位号无效' };
      }
      userWatchSeats.set(userId, idx);
      const sockets = userSockets.get(userId);
      if (sockets) {
        const snap = buildSnapshotFor(userId);
        for (const ws of sockets) {
          ws.send(snap);
        }
      }
      return { ok: true, watchSeat: idx };
    },

    setRevealAll(userId, revealAll) {
      if (!spectatorMode || phase === 'lobby') {
        return { error: '当前未处于观战学习模式' };
      }
      const next = Boolean(revealAll);
      userRevealAll.set(userId, next);
      const sockets = userSockets.get(userId);
      if (sockets) {
        const snap = buildSnapshotFor(userId);
        for (const ws of sockets) {
          ws.send(snap);
        }
      }
      return { ok: true, revealAllHands: next };
    },

    setBotSpeed(speedMs) {
      const n = Number(speedMs);
      if (!Number.isFinite(n)) {
        return { error: '无效的出牌速度设置' };
      }
      botSpeedMs = clampBotSpeed(n);
      broadcast();
      return { ok: true, botSpeedMs };
    },

    play(userId, cardIds) {
      if (spectatorMode) {
        return { error: '观战学习模式下不可代打' };
      }
      if (phase !== 'playing' || resolvingTrick || roundEnded) {
        return { error: '当前无法出牌' };
      }
      const seat = getSeatIndexByUserId(userId);
      if (seat < 0 || seat !== turn) {
        return { error: '还没有轮到你出牌' };
      }
      if (!Array.isArray(cardIds) || cardIds.length === 0) {
        return { error: '请先选择要打出的牌' };
      }
      const idSet = new Set(cardIds);
      if (idSet.size !== cardIds.length) {
        return { error: '选牌存在重复' };
      }
      const hand = hands[seat];
      const cards = hand.filter((c) => idSet.has(c.id));
      if (cards.length !== cardIds.length) {
        return { error: '所选牌不在你的手牌中' };
      }
      const move = analyze(cards);
      if (!move) {
        return { error: '所选牌不是合法牌型' };
      }
      const nextCount = hands[(seat + 1) % 3].length;
      const illegalReason = getIllegalMoveReason(move, hand, lastMove, nextCount);
      if (illegalReason) {
        return { error: illegalReason };
      }
      executePlay(seat, move);
      return { ok: true };
    },

    pass(userId) {
      if (spectatorMode) {
        return { error: '观战学习模式下不可代打' };
      }
      if (phase !== 'playing' || resolvingTrick || roundEnded) {
        return { error: '当前无法过牌' };
      }
      const seat = getSeatIndexByUserId(userId);
      if (seat < 0 || seat !== turn) {
        return { error: '还没有轮到你' };
      }
      if (!lastMove) {
        return { error: '当前由你领出，必须出牌' };
      }
      const nextCount = hands[(seat + 1) % 3].length;
      const legal = moves(hands[seat] || [], lastMove, nextCount);
      if (legal.length > 0) {
        const onlyBomb = legal.every(isBombMove);
        return {
          error: onlyBomb ? '仅剩炸弹可压，必须出炸弹' : '有牌可管必须出牌，不可不出',
        };
      }
      executePass(seat);
      return { ok: true };
    },

    nextRound(userId) {
      if (phase === 'playing') {
        return { ok: true, alreadyStarted: true };
      }
      if (phase !== 'settled' || matchOver) {
        return { error: '当前不能开始下一局' };
      }
      if (spectatorMode) {
        const starter = settlement?.winner != null ? settlement.winner : 0;
        round += 1;
        startRound(starter);
        return { ok: true };
      }
      const seat = getSeatIndexByUserId(userId);
      if (seat < 0) return { error: '只有入座玩家可操作' };
      const starter = settlement?.winner != null ? settlement.winner : seat;
      round += 1;
      startRound(starter);
      return { ok: true };
    },

    rematch(userId) {
      if (phase === 'playing') {
        return { ok: true, alreadyStarted: true };
      }
      if (phase !== 'settled') {
        return { error: '当前不能重开整场' };
      }
      if (spectatorMode) {
        round = 1;
        scores = [INITIAL_SCORE, INITIAL_SCORE, INITIAL_SCORE];
        matchOver = false;
        startRound(0);
        return { ok: true };
      }
      const seat = getSeatIndexByUserId(userId);
      if (seat < 0) return { error: '只有入座玩家可操作' };
      round = 1;
      scores = [INITIAL_SCORE, INITIAL_SCORE, INITIAL_SCORE];
      matchOver = false;
      startRound(seat);
      return { ok: true };
    },

    returnToLobby(userId) {
      if (spectatorMode) {
        resetToLobby();
        return { ok: true };
      }
      const seat = getSeatIndexByUserId(userId);
      if (seat < 0 && phase !== 'lobby') {
        return { error: '只有入座玩家可返回大厅' };
      }
      if (phase === 'playing' || phase === 'settled') {
        takeoverSeatByBot(seat);
        return { ok: true };
      }
      resetToLobby();
      return { ok: true };
    },

    getSnapshotFor: buildSnapshotFor,

    getDebugState() {
      return {
        phase,
        seats,
        round,
        scores,
        turn,
        hands,
        difficulty,
        matchOver,
        spectatorMode,
        botDifficulties,
        botSpeedMs,
      };
    },

    destroy() {
      cancelTimers();
    },

    detachConnection(ws) {
      const meta = connections.get(ws);
      if (!meta) return;
      connections.delete(ws);
      const set = userSockets.get(meta.user.id);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(meta.user.id);
        }
      }
    },

    hasHumanSeat(userId) {
      return getSeatIndexByUserId(userId) >= 0;
    },

    getConnectionCount() {
      return connections.size;
    },

    getHumanCount,
  };
}

export function createRoom({
  db,
  aiDelayMs = 820,
  trickResetDelayMs = 1050,
  settleDelayMs = 780,
  onStateChange = null,
} = {}) {
  let sharedEventSeq = 0;
  const nextEventSeq = () => {
    sharedEventSeq += 1;
    return sharedEventSeq;
  };

  const tableOptions = {
    db,
    aiDelayMs,
    trickResetDelayMs,
    settleDelayMs,
    nextEventSeq,
    onStateChange,
  };

  const publicTable = createTable(tableOptions);
  const privateTables = new Map(); // userId -> table
  const connections = new Map(); // ws -> { user, table }
  const userSockets = new Map(); // userId -> Set<ws>

  function getTableForUser(userId) {
    if (userId != null && privateTables.has(userId)) {
      return privateTables.get(userId);
    }
    return publicTable;
  }

  function getSingleActiveTable() {
    if (
      privateTables.size === 1 &&
      publicTable.getDebugState().phase === 'lobby' &&
      publicTable.getConnectionCount() === 0 &&
      publicTable.getHumanCount() === 0
    ) {
      return privateTables.values().next().value;
    }
    return publicTable;
  }

  function cleanupPrivateTable(userId, { reconnectToPublic = true } = {}) {
    const priv = privateTables.get(userId);
    if (!priv) return false;
    privateTables.delete(userId);

    const sockets = userSockets.get(userId);
    const moved = [];
    if (sockets) {
      for (const ws of sockets) {
        const meta = connections.get(ws);
        if (meta && meta.table === priv) {
          priv.detachConnection(ws);
          moved.push({ ws, user: meta.user });
        }
      }
    }

    priv.destroy();

    if (reconnectToPublic) {
      for (const { ws, user } of moved) {
        connections.set(ws, { user, table: publicTable });
        publicTable.addConnection(ws, user);
      }
    }
    onStateChange?.();
    return true;
  }

  return {
    addConnection(ws, user) {
      let set = userSockets.get(user.id);
      if (!set) {
        set = new Set();
        userSockets.set(user.id, set);
      }
      set.add(ws);

      const targetTable = getTableForUser(user.id);
      connections.set(ws, { user, table: targetTable });
      targetTable.addConnection(ws, user);
    },

    removeConnection(ws) {
      const meta = connections.get(ws);
      if (!meta) return;
      connections.delete(ws);

      const userId = meta.user.id;
      const set = userSockets.get(userId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(userId);
        }
      }

      const table = meta.table;
      if (table === publicTable) {
        publicTable.removeConnection(ws);
        return;
      }

      table.detachConnection(ws);
      const remaining = userSockets.get(userId);
      if (!remaining || remaining.size === 0) {
        if (privateTables.get(userId) === table) {
          privateTables.delete(userId);
        }
        table.destroy();
      }
    },

    syncUserProfile(updatedUser) {
      for (const [, meta] of connections.entries()) {
        if (meta.user.id === updatedUser.id) {
          meta.user = updatedUser;
        }
      }
      publicTable.syncUserProfile(updatedUser);
      const priv = privateTables.get(updatedUser.id);
      if (priv) {
        priv.syncUserProfile(updatedUser);
      }
    },

    sit(user, seatIndex) {
      return getTableForUser(user?.id).sit(user, seatIndex);
    },

    leaveSeat(userId) {
      if (userId != null && privateTables.has(userId)) {
        cleanupPrivateTable(userId, { reconnectToPublic: true });
        return { ok: true };
      }
      return publicTable.leaveSeat(userId);
    },

    kickOfflineSeat(seatIndex, userId) {
      return getTableForUser(userId).kickOfflineSeat(seatIndex);
    },

    setDifficulty(nextDiff, userId) {
      return getTableForUser(userId).setDifficulty(nextDiff);
    },

    startGame(userId) {
      return getTableForUser(userId).startGame(userId);
    },

    startSpectatorGame(userId, opts = {}) {
      if (userId == null) {
        return publicTable.startSpectatorGame(userId, opts);
      }
      if (privateTables.has(userId)) {
        return { error: '当前已在对局中' };
      }
      if (publicTable.getDebugState().phase !== 'lobby' && publicTable.hasHumanSeat(userId)) {
        return { error: '当前已在对局中' };
      }

      const priv = createTable(tableOptions);
      const res = priv.startSpectatorGame(userId, opts);
      if (res && res.error) {
        priv.destroy();
        return res;
      }

      const sockets = userSockets.get(userId);
      const moved = [];
      if (sockets) {
        for (const ws of sockets) {
          const meta = connections.get(ws);
          if (meta && meta.table === publicTable) {
            publicTable.detachConnection(ws);
            moved.push({ ws, user: meta.user });
          }
        }
      }

      if (publicTable.getDebugState().phase === 'lobby' && publicTable.hasHumanSeat(userId)) {
        publicTable.leaveSeat(userId);
      }

      privateTables.set(userId, priv);

      for (const { ws, user } of moved) {
        connections.set(ws, { user, table: priv });
        priv.addConnection(ws, user);
      }

      onStateChange?.();
      return res;
    },

    setWatchSeat(userId, seatIndex) {
      return getTableForUser(userId).setWatchSeat(userId, seatIndex);
    },

    setRevealAll(userId, revealAll) {
      return getTableForUser(userId).setRevealAll(userId, revealAll);
    },

    setBotSpeed(speedMs, userId) {
      if (userId != null) {
        return getTableForUser(userId).setBotSpeed(speedMs);
      }
      return getSingleActiveTable().setBotSpeed(speedMs);
    },

    play(userId, cardIds) {
      return getTableForUser(userId).play(userId, cardIds);
    },

    pass(userId) {
      return getTableForUser(userId).pass(userId);
    },

    nextRound(userId) {
      return getTableForUser(userId).nextRound(userId);
    },

    rematch(userId) {
      return getTableForUser(userId).rematch(userId);
    },

    returnToLobby(userId) {
      if (userId != null && privateTables.has(userId)) {
        cleanupPrivateTable(userId, { reconnectToPublic: true });
        return { ok: true };
      }
      return publicTable.returnToLobby(userId);
    },

    getSnapshotFor(userId) {
      return getTableForUser(userId).getSnapshotFor(userId);
    },

    getDebugState(userId) {
      if (userId != null) {
        return getTableForUser(userId).getDebugState();
      }
      return getSingleActiveTable().getDebugState();
    },

    destroy() {
      publicTable.destroy();
      for (const priv of privateTables.values()) {
        priv.destroy();
      }
      privateTables.clear();
      connections.clear();
      userSockets.clear();
    },
  };
}
