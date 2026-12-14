import {
  deal,
  sortCards,
  analyze,
  beats,
  moves,
  choose,
  settle,
  settleBomb,
} from '../engine.js';

const INITIAL_SCORE = 500;
const BOT_PRESETS = [
  { botId: 'bot-1', nickname: '电脑 · 苏清澜', gender: '女', avatarUrl: '' },
  { botId: 'bot-2', nickname: '电脑 · 陆沉舟', gender: '男', avatarUrl: '' },
];

function isBombMove(move) {
  return Boolean(move && typeof move.type === 'string' && move.type.includes('炸'));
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

function validateMoveAgainstHand(move, hand, prev) {
  if (!move || !Array.isArray(move.cards) || move.cards.length === 0) return false;
  const handIds = new Set(hand.map((c) => c.id));
  if (!move.cards.every((c) => handIds.has(c.id))) return false;
  const checked = analyze(move.cards);
  if (!checked) return false;
  return beats(checked, prev);
}

export function createRoom({
  db,
  aiDelayMs = 820,
  trickResetDelayMs = 1050,
  settleDelayMs = 780,
} = {}) {
  const connections = new Map(); // ws -> { user }
  const userSockets = new Map(); // userId -> Set<ws>

  let phase = 'lobby'; // 'lobby' | 'playing' | 'settled'
  let seats = [null, null, null];
  let difficulty = 1; // 0 simple, 1 medium, 2 hard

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

  function seatPublicInfo(seat, viewerUserId, absSeat) {
    if (!seat) return null;
    if (seat.type === 'bot') {
      return {
        type: 'bot',
        absSeat,
        botId: seat.botId,
        nickname: seat.nickname,
        gender: seat.gender,
        avatarUrl: '',
        online: true,
        isMe: false,
      };
    }
    return {
      type: 'human',
      absSeat,
      userId: seat.userId,
      phone: seat.phone,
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
    return out;
  }

  function buildSnapshotFor(userId) {
    const myAbsSeat = getSeatIndexByUserId(userId);
    const baseSeat = myAbsSeat >= 0 ? myAbsSeat : 0;
    const humanCount = getHumanCount();
    const toAbs = (rel) => (baseSeat + rel) % 3;
    const toRel = (abs) => (abs == null ? null : (abs - baseSeat + 3) % 3);

    const lobby = {
      phase,
      seats: [0, 1, 2].map((i) => seatPublicInfo(seats[i], userId, i)),
      mySeat: myAbsSeat,
      humanCount,
      difficulty,
      canStart: phase === 'lobby' && myAbsSeat >= 0 && humanCount >= 2,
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
        isSeated: myAbsSeat >= 0,
        myAbsSeat,
        round,
        difficulty,
        players: rotatedPlayers,
        scores: [0, 1, 2].map((rel) => scores[toAbs(rel)]),
        bombDelta: [0, 1, 2].map((rel) => bombDelta[toAbs(rel)]),
        myHand: myAbsSeat >= 0 ? cloneCards(hands[myAbsSeat]) : [],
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
      eventSeq += 1;
      lastEvent = ev;
    }
    for (const [ws, meta] of connections.entries()) {
      ws.send(buildSnapshotFor(meta.user.id));
    }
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
    if (moves(hands[seat] || [], lastMove).length > 0) return false;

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
      passCount === 2 &&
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
    if (!db) return;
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

    const delay = aiDelayMs + Math.floor(Math.random() * 200);
    schedule(() => {
      if (phase !== 'playing' || turn !== seat || roundEnded || resolvingTrick) return;
      if (!seats[seat] || seats[seat].type !== 'bot') return;

      const hand = hands[seat];
      const remaining = [hands[(seat + 1) % 3].length, hands[(seat + 2) % 3].length];
      let chosen = choose(hand, lastMove, difficulty, remaining);

      if (chosen && !validateMoveAgainstHand(chosen, hand, lastMove)) {
        chosen = null;
      }

      if (!chosen) {
        const legal = moves(hand, lastMove);
        if (legal.length > 0) {
          chosen = legal.find((m) => !isBombMove(m)) || legal[0];
        } else if (!lastMove && hand.length > 0) {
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
          const seatIdx = getSeatIndexByUserId(meta.user.id);
          if (seatIdx >= 0) {
            seats[seatIdx].online = false;
            broadcast();
          }
        }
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
        userId: user.id,
        phone: user.phone,
        nickname: user.nickname,
        gender: user.gender,
        avatarUrl: user.avatarUrl || '',
        online: true,
      };
      broadcast();
      return { ok: true };
    },

    leaveSeat(userId) {
      if (phase !== 'lobby') {
        return { error: '对局进行中，请先结束并返回大厅' };
      }
      const idx = getSeatIndexByUserId(userId);
      if (idx >= 0) {
        seats[idx] = null;
        broadcast();
      }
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
      if (![0, 1, 2].includes(d)) return { error: '无效的难度设置' };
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
      if (humanCount < 2) {
        return { error: '至少需要 2 名玩家入座，点击开始将自动补 1 个电脑' };
      }

      // Automatically fill remaining empty seat(s) with Computer bot(s)
      let botIdx = 0;
      for (let i = 0; i < 3; i++) {
        if (!seats[i]) {
          const preset = BOT_PRESETS[botIdx % BOT_PRESETS.length];
          botIdx += 1;
          seats[i] = {
            type: 'bot',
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

    play(userId, cardIds) {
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
      if (lastMove && !beats(move, lastMove)) {
        return { error: '所选牌压不过当前桌面牌' };
      }
      executePlay(seat, move);
      return { ok: true };
    },

    pass(userId) {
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
      const legal = moves(hands[seat] || [], lastMove);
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
      if (phase !== 'settled' || matchOver) {
        return { error: '当前不能开始下一局' };
      }
      const seat = getSeatIndexByUserId(userId);
      if (seat < 0) return { error: '只有入座玩家可操作' };
      const starter = settlement?.winner != null ? settlement.winner : seat;
      round += 1;
      startRound(starter);
      return { ok: true };
    },

    rematch(userId) {
      if (phase !== 'settled') {
        return { error: '当前不能重开整场' };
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
      const seat = getSeatIndexByUserId(userId);
      if (seat < 0 && phase !== 'lobby') {
        return { error: '只有入座玩家可返回大厅' };
      }
      cancelTimers();
      phase = 'lobby';
      // Strip bots and keep seated humans
      seats = seats.map((s) => (s && s.type === 'human' ? s : null));
      round = 1;
      scores = [INITIAL_SCORE, INITIAL_SCORE, INITIAL_SCORE];
      bombDelta = [0, 0, 0];
      hands = [[], [], []];
      seenCards = [];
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
      return { ok: true };
    },

    getSnapshotFor: buildSnapshotFor,

    getDebugState() {
      return { phase, seats, round, scores, turn, hands, difficulty, matchOver };
    },

    destroy() {
      cancelTimers();
    },
  };
}
