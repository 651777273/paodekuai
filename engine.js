const SUITS = ['♠', '♥', '♣', '♦'];
const SUIT_WEIGHT = { '♠': 4, '♥': 3, '♣': 2, '♦': 1 };
const RANK_TEXT = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2' };

export function rank(r) {
  return RANK_TEXT[r] || String(r);
}

export function sortCards(cards) {
  return [...cards].sort((a, b) => b.r - a.r || SUIT_WEIGHT[b.s] - SUIT_WEIGHT[a.s]);
}

export function deck() {
  const list = [];
  for (let r = 3; r <= 13; r++) {
    for (const s of SUITS) list.push({ id: `${rank(r)}${s}`, r, s });
  }
  for (const s of ['♠', '♥', '♣']) list.push({ id: `A${s}`, r: 14, s });
  list.push({ id: '2♠', r: 15, s: '♠' });
  return list;
}

export function deal(starterSeat = 0) {
  const cards = deck();
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  const hands = [[], [], []];
  const start = Number.isInteger(starterSeat) ? ((starterSeat % 3) + 3) % 3 : 0;
  for (let i = 0; i < cards.length; i++) {
    hands[(start + i) % 3].push(cards[i]);
  }
  return [
    sortCards(hands[0]),
    sortCards(hands[1]),
    sortCards(hands[2])
  ];
}

function groupByRank(cards) {
  const map = new Map();
  for (const c of sortCards(cards)) {
    const arr = map.get(c.r);
    if (arr) arr.push(c);
    else map.set(c.r, [c]);
  }
  return map;
}

function parsePlane(sorted, byRank) {
  const n = sorted.length;
  const k = n === 10 ? 2 : n === 15 ? 3 : 0;
  if (!k) return null;
  for (let h = 14; h >= 3 + k - 1; h--) {
    const low = h - k + 1;
    let ok = true;
    for (let r = low; r <= h; r++) {
      if (byRank.get(r)?.length !== 3) { ok = false; break; }
    }
    if (ok) {
      const body = sorted.filter(c => c.r >= low && c.r <= h);
      const wings = sorted.filter(c => c.r < low || c.r > h);
      return { cards: [...body, ...wings], type: '飞机', high: h };
    }
  }
  return null;
}

function collectPlanes(byRank, ranksAsc, prev = null) {
  const res = [];
  const seen = new Set();
  const ks = prev ? (prev.cards.length === 10 ? [2] : prev.cards.length === 15 ? [3] : []) : [2, 3];
  const minHigh = prev ? prev.high : 0;
  for (const k of ks) {
    const wingNeed = k * 2;
    const targetLen = k * 5;
    for (let h = Math.max(3 + k - 1, minHigh + 1); h <= 14; h++) {
      const low = h - k + 1;
      let ok = true;
      for (let r = low; r <= h; r++) {
        if ((byRank.get(r)?.length || 0) < 3) { ok = false; break; }
      }
      if (!ok) continue;
      const body = [];
      for (let r = h; r >= low; r--) body.push(...byRank.get(r).slice(0, 3));
      const rem = ranksAsc.filter(r => r < low || r > h);
      const suf = new Array(rem.length + 1).fill(0);
      for (let i = rem.length - 1; i >= 0; i--) suf[i] = suf[i + 1] + byRank.get(rem[i]).length;
      if (suf[0] < wingNeed) continue;
      const picked = [];
      const dfs = (idx, need) => {
        if (need === 0) {
          const mv = analyze([...body, ...picked]);
          if (!mv || mv.type !== '飞机' || mv.high !== h || mv.cards.length !== targetLen) return;
          if (prev && !beats(mv, prev)) return;
          const key = mv.cards.map(c => c.r).join(',');
          if (seen.has(key)) return;
          seen.add(key);
          res.push(mv);
          return;
        }
        if (idx >= rem.length || suf[idx] < need) return;
        const list = byRank.get(rem[idx]);
        const maxTake = Math.min(list.length, need);
        for (let take = 0; take <= maxTake; take++) {
          for (let j = 0; j < take; j++) picked.push(list[j]);
          dfs(idx + 1, need - take);
          picked.length -= take;
        }
      };
      dfs(0, wingNeed);
    }
  }
  return res;
}

export function analyze(cards) {
  if (!Array.isArray(cards) || cards.length === 0) return null;
  const ids = new Set();
  for (const c of cards) {
    if (!c || typeof c.id !== 'string' || ids.has(c.id)) return null;
    ids.add(c.id);
  }

  const n = cards.length;
  const sorted = sortCards(cards);
  const byRank = groupByRank(sorted);
  const ranksDesc = [...byRank.keys()].sort((a, b) => b - a);
  const distinct = ranksDesc.length;

  if (n === 1) return { cards: sorted, type: '单张', high: ranksDesc[0] };
  if (n === 2) {
    return distinct === 1 ? { cards: sorted, type: '对子', high: ranksDesc[0] } : null;
  }
  if (n === 3) {
    return distinct === 1 ? { cards: sorted, type: '三张', high: ranksDesc[0] } : null;
  }
  if (n === 4) {
    // 1) 4张同点炸弹（仅 3~K）
    if (distinct === 1 && ranksDesc[0] >= 3 && ranksDesc[0] <= 13) {
      return { cards: sorted, type: '炸弹', high: ranksDesc[0] };
    }
    // 2) 2+2 连对
    if (
      distinct === 2 &&
      ranksDesc[0] <= 14 &&
      ranksDesc[0] - ranksDesc[1] === 1 &&
      byRank.get(ranksDesc[0]).length === 2 &&
      byRank.get(ranksDesc[1]).length === 2
    ) {
      return { cards: sorted, type: '连对', high: ranksDesc[0] };
    }
    // 3) 三带一（3同点 + 1单张，已排除炸弹与连对）
    if (distinct === 2) {
      let tripleRank = null;
      for (const r of ranksDesc) {
        if (byRank.get(r).length === 3) {
          tripleRank = r;
          break;
        }
      }
      if (tripleRank !== null) {
        const triple = byRank.get(tripleRank);
        const kicker = sorted.filter(c => c.r !== tripleRank);
        return { cards: [...triple, ...kicker], type: '三带一', high: tripleRank };
      }
    }
    return null;
  }
  if (n === 5) {
    let tripleRank = null;
    for (const r of ranksDesc) {
      if (byRank.get(r).length === 3) {
        tripleRank = r;
        break;
      }
    }
    if (tripleRank !== null) {
      const triple = byRank.get(tripleRank);
      const kickers = sorted.filter(c => c.r !== tripleRank);
      return { cards: [...triple, ...kickers], type: '三带二', high: tripleRank };
    }
    if (distinct === 5 && ranksDesc[0] <= 14 && ranksDesc[0] - ranksDesc[4] === 4) {
      return { cards: sorted, type: '顺子', high: ranksDesc[0] };
    }
    return null;
  }

  const plane = parsePlane(sorted, byRank);
  if (plane) return plane;
  if (distinct === n && ranksDesc[0] <= 14 && ranksDesc[0] - ranksDesc[n - 1] === n - 1) {
    return { cards: sorted, type: '顺子', high: ranksDesc[0] };
  }
  if (
    n % 2 === 0 &&
    distinct === n / 2 &&
    ranksDesc[0] <= 14 &&
    ranksDesc[0] - ranksDesc[distinct - 1] === distinct - 1 &&
    ranksDesc.every(r => byRank.get(r).length === 2)
  ) {
    return { cards: sorted, type: '连对', high: ranksDesc[0] };
  }

  return null;
}

export function beats(move, prev) {
  if (!move) return false;
  if (move.type === '炸弹' && !(move.high >= 3 && move.high <= 13)) return false;
  if (!prev) return true;
  if (move.type === '炸弹') {
    return prev.type !== '炸弹' || move.high > prev.high;
  }
  if (prev.type === '炸弹') return false;
  return (
    move.type === prev.type &&
    move.cards.length === prev.cards.length &&
    move.high > prev.high
  );
}

export function getIllegalMoveReason(move, hand, prev = null, nextCount = null) {
  if (!move || !Array.isArray(move.cards) || move.cards.length === 0) {
    return '所选牌不是合法牌型';
  }
  if (!Array.isArray(hand) || hand.length === 0) {
    return '当前手牌为空';
  }
  if (nextCount === 1 && move.type === '单张' && hand.some(card => card.r > move.high)) {
    return '下家已报单，出单张必须打手中最大的单牌';
  }
  if (move.type === '三张') {
    if (prev) {
      return '跟牌阶段不允许出三不带，三张必须带两张（三带二）';
    }
    if (hand.length !== 3) {
      return '仅剩3张且领出时才可出三不带，当前必须出三带二';
    }
  }
  if (move.type === '三带一') {
    if (prev) {
      return '跟牌阶段不允许出三带一，三张必须带两张（三带二）';
    }
    if (hand.length !== 4) {
      return '仅剩4张且领出时才可出三带一，当前必须出三带二';
    }
  }
  if (prev && !beats(move, prev)) {
    return '所选牌压不过当前桌面牌';
  }
  return '';
}

export function isMoveLegalForHand(move, hand, prev = null, nextCount = null) {
  return getIllegalMoveReason(move, hand, prev, nextCount) === '';
}

function collectRuns(validRanks, minLen, exactLen, minHigh, byRank, takeCount, type) {
  const out = [];
  let i = 0;
  while (i < validRanks.length) {
    let j = i;
    while (j + 1 < validRanks.length && validRanks[j + 1] === validRanks[j] + 1) j++;
    const runLen = j - i + 1;
    if (runLen >= minLen) {
      const lenStart = exactLen ?? minLen;
      const lenEnd = exactLen ?? runLen;
      for (let len = lenStart; len <= Math.min(lenEnd, runLen); len++) {
        for (let start = i; start + len - 1 <= j; start++) {
          const high = validRanks[start + len - 1];
          if (high <= minHigh) continue;
          const cards = [];
          for (let k = start + len - 1; k >= start; k--) {
            cards.push(...byRank.get(validRanks[k]).slice(0, takeCount));
          }
          out.push({ cards, type, high });
        }
      }
    }
    i = j + 1;
  }
  return out;
}

function collectThreeWithTwo(byRank, ranksAsc, minHigh) {
  const out = [];
  for (const r of ranksAsc) {
    if (r <= minHigh || byRank.get(r).length < 3) continue;
    const triple = byRank.get(r).slice(0, 3);
    const others = ranksAsc.filter(x => x !== r);
    for (const k of others) {
      if (byRank.get(k).length >= 2) {
        out.push({
          cards: [...triple, ...byRank.get(k).slice(0, 2)],
          type: '三带二',
          high: r
        });
      }
    }
    for (let i = 0; i < others.length; i++) {
      for (let j = i + 1; j < others.length; j++) {
        const c1 = byRank.get(others[j])[0];
        const c2 = byRank.get(others[i])[0];
        out.push({ cards: [...triple, c1, c2], type: '三带二', high: r });
      }
    }
  }
  return out;
}

export function moves(hand, prev = null, nextCount = null) {
  if (!Array.isArray(hand) || hand.length === 0) return [];
  const byRank = groupByRank(hand);
  const ranksAsc = [...byRank.keys()].sort((a, b) => a - b);
  const singleRanks = nextCount === 1 ? ranksAsc.slice(-1) : ranksAsc;
  const out = [];

  const addBombs = minHigh => {
    for (const r of ranksAsc) {
      if (r >= 3 && r <= 13 && r > minHigh && byRank.get(r).length === 4) {
        out.push({ cards: byRank.get(r).slice(0, 4), type: '炸弹', high: r });
      }
    }
  };

  if (!prev) {
    for (const r of singleRanks) {
      out.push({ cards: [byRank.get(r)[0]], type: '单张', high: r });
    }
    for (const r of ranksAsc) {
      if (byRank.get(r).length >= 2) {
        out.push({ cards: byRank.get(r).slice(0, 2), type: '对子', high: r });
      }
    }
    // 严格遵守三张收尾规则：仅手牌 === 3 时允许三不带，仅手牌 === 4 时允许三带一
    if (hand.length === 3 && ranksAsc.length === 1) {
      const r = ranksAsc[0];
      out.push({ cards: byRank.get(r).slice(0, 3), type: '三张', high: r });
    } else if (hand.length === 4 && ranksAsc.length === 2) {
      for (const r of ranksAsc) {
        if (byRank.get(r).length === 3) {
          const kickerRank = ranksAsc.find(x => x !== r);
          out.push({
            cards: [...byRank.get(r).slice(0, 3), byRank.get(kickerRank)[0]],
            type: '三带一',
            high: r
          });
          break;
        }
      }
    }
    out.push(...collectThreeWithTwo(byRank, ranksAsc, 0));
    out.push(...collectPlanes(byRank, ranksAsc));
    const straightRanks = ranksAsc.filter(r => r <= 14);
    out.push(...collectRuns(straightRanks, 5, null, 0, byRank, 1, '顺子'));
    const pairRanks = ranksAsc.filter(r => r <= 14 && byRank.get(r).length >= 2);
    out.push(...collectRuns(pairRanks, 2, null, 0, byRank, 2, '连对'));
    addBombs(0);
    return out;
  }

  if (prev.type === '炸弹') {
    addBombs(prev.high);
    return out;
  }

  // 跟牌阶段严禁出「三张」或「三带一」
  if (prev.type === '单张') {
    for (const r of singleRanks) {
      if (r > prev.high) out.push({ cards: [byRank.get(r)[0]], type: '单张', high: r });
    }
  } else if (prev.type === '对子') {
    for (const r of ranksAsc) {
      if (r > prev.high && byRank.get(r).length >= 2) {
        out.push({ cards: byRank.get(r).slice(0, 2), type: '对子', high: r });
      }
    }
  } else if (prev.type === '三带二') {
    out.push(...collectThreeWithTwo(byRank, ranksAsc, prev.high));
  } else if (prev.type === '飞机') {
    out.push(...collectPlanes(byRank, ranksAsc, prev));
  } else if (prev.type === '顺子') {
    const straightRanks = ranksAsc.filter(r => r <= 14);
    out.push(...collectRuns(straightRanks, 5, prev.cards.length, prev.high, byRank, 1, '顺子'));
  } else if (prev.type === '连对') {
    const pairRanks = ranksAsc.filter(r => r <= 14 && byRank.get(r).length >= 2);
    out.push(...collectRuns(pairRanks, 2, prev.cards.length / 2, prev.high, byRank, 2, '连对'));
  }

  addBombs(0);
  return out;
}

function removeCards(hand, played) {
  const drop = new Set(played.map(c => c.id));
  return hand.filter(c => !drop.has(c.id));
}

function isUnbeatable(move) {
  if (!move) return false;
  if (move.type === '炸弹') return move.high >= 3 && move.high <= 13;
  if (move.type === '单张') return move.high === 15;
  return move.high === 14;
}

function scoreCountsBase(counts, extraTurns) {
  let triples = 0;
  let pairs = 0;
  let singles = 0;
  let controls = 0;
  let weakLiability = 0;
  let lowSingles = [];
  let lowPairs = [];

  for (let r = 3; r <= 15; r++) {
    const c = counts[r];
    if (!c) continue;
    if (c === 3) {
      triples++;
      if (r === 14) controls += 28;
      else if (r === 13) controls += 12;
    } else if (c === 2) {
      pairs++;
      if (r === 14) controls += 22;
      else if (r === 13) controls += 9;
      else if (r <= 10) lowPairs.push(r);
    } else if (c === 1) {
      singles++;
      if (r === 15) controls += 28;
      else if (r === 14) controls += 12;
      else if (r <= 10) lowSingles.push(r);
    }
  }

  const absorbedSingles = Math.min(singles, triples * 2);
  const remSingles = singles - absorbedSingles;
  const remCap = Math.max(0, triples * 2 - singles);
  const absorbedPairs = Math.min(pairs, Math.floor(remCap / 2));
  const remPairs = pairs - absorbedPairs;
  const turns = extraTurns + triples + remPairs + remSingles;

  const unabsorbedLowSingles = Math.max(0, lowSingles.length - absorbedSingles);
  const unabsorbedLowPairs = Math.max(0, lowPairs.length - absorbedPairs);
  weakLiability = unabsorbedLowSingles * 7 + unabsorbedLowPairs * 4;

  return {
    turns,
    score: -turns * 34 + controls - weakLiability
  };
}

function findMaximalRuns(counts, minCount, minLen) {
  const runs = [];
  let r = 3;
  while (r <= 14) {
    if (counts[r] >= minCount) {
      const start = r;
      while (r <= 14 && counts[r] >= minCount) r++;
      const end = r - 1;
      if (end - start + 1 >= minLen) runs.push([start, end]);
    } else {
      r++;
    }
  }
  return runs;
}

function evaluateHand(cards) {
  if (cards.length === 0) {
    return { turns: 0, score: 1200, bombs: 0, singleMove: true };
  }
  const single = analyze(cards);
  if (single && isMoveLegalForHand(single, cards, null)) {
    const bonus = single.type === '炸弹' ? 90 : isUnbeatable(single) ? 45 : 0;
    return {
      turns: 1,
      score: 520 + bonus + single.high * 2,
      bombs: single.type === '炸弹' ? 1 : 0,
      singleMove: true
    };
  }

  const counts = new Int8Array(16);
  for (const c of cards) counts[c.r]++;

  let bombs = 0;
  for (let r = 3; r <= 15; r++) {
    if (counts[r] === 4) {
      bombs++;
      counts[r] = 0;
    }
  }

  let best = { turns: 99, score: -99999 };
  let budget = 36;

  function dfs(extraTurns) {
    const base = scoreCountsBase(counts, extraTurns);
    if (base.score > best.score || (base.score === best.score && base.turns < best.turns)) {
      best = base;
    }
    if (budget <= 0 || extraTurns >= 3) return;

    const pairRuns = findMaximalRuns(counts, 2, 2);
    for (const [s, e] of pairRuns) {
      if (budget-- <= 0) return;
      for (let k = s; k <= e; k++) counts[k] -= 2;
      dfs(extraTurns + 1);
      for (let k = s; k <= e; k++) counts[k] += 2;
    }

    const straights = findMaximalRuns(counts, 1, 5);
    for (const [s, e] of straights) {
      if (budget-- <= 0) return;
      for (let k = s; k <= e; k++) counts[k] -= 1;
      dfs(extraTurns + 1);
      for (let k = s; k <= e; k++) counts[k] += 1;
    }
  }

  dfs(0);
  return {
    turns: best.turns + bombs,
    nonBombTurns: best.turns,
    bombs,
    score: best.score + bombs * 46 - cards.length * 1.4,
    singleMove: false
  };
}

function pruneCandidates(hand, list) {
  if (list.length <= 28) return list;
  const byRank = groupByRank(hand);
  const kept = [];
  const threeBuckets = new Map();

  for (const m of list) {
    if (m.type !== '三带二') {
      kept.push(m);
    } else {
      const arr = threeBuckets.get(m.high);
      if (arr) arr.push(m);
      else threeBuckets.set(m.high, [m]);
    }
  }

  const kickerCost = c => {
    const cnt = byRank.get(c.r).length;
    let cost = c.r;
    if (cnt === 4) cost += 60;
    else if (cnt === 3) cost += 25;
    else if (cnt === 2) cost += 4;
    if (c.r === 15) cost += 40;
    else if (c.r === 14) cost += 18;
    return cost;
  };

  for (const group of threeBuckets.values()) {
    group.sort((a, b) => {
      const ca = kickerCost(a.cards[3]) + kickerCost(a.cards[4]);
      const cb = kickerCost(b.cards[3]) + kickerCost(b.cards[4]);
      return ca - cb;
    });
    kept.push(...group.slice(0, 6));
  }
  return kept;
}

function chooseEasy(hand, prev, legal) {
  const win = legal.find(m => m.cards.length === hand.length);
  if (win) return win;

  const nonBombs = legal.filter(m => m.type !== '炸弹');
  if (!prev) {
    const pool = nonBombs.length > 0 ? nonBombs : legal;
    const simple = pool.filter(m => m.type === '单张' || m.type === '对子' || m.type === '三张' || m.type === '三带一');
    const pickFrom = simple.length > 0 && Math.random() < 0.72 ? simple : pool;
    const idx = Math.floor(Math.random() * Math.min(pickFrom.length, 6));
    return pickFrom[idx];
  }

  if (nonBombs.length === 0) {
    return legal[Math.floor(Math.random() * legal.length)];
  }
  const idx = Math.floor(Math.random() * Math.min(nonBombs.length, 3));
  return nonBombs[idx];
}

function chooseMedium(hand, prev, legal, remaining) {
  const win = legal.find(m => m.cards.length === hand.length);
  if (win) return win;

  const [nextCount, prevCount] = remaining;
  const minOpp = Math.min(nextCount, prevCount);
  const byRank = groupByRank(hand);
  const nonBombs = legal.filter(m => m.type !== '炸弹');
  const bombs = legal.filter(m => m.type === '炸弹');

  if (!prev) {
    const pool = nonBombs.length > 0 ? nonBombs : bombs;
    const scored = pool.map(m => {
      let s = m.cards.length * 8 - m.high * 1.6;
      if (m.type === '飞机') s += 26;
      else if (m.type === '顺子' || m.type === '连对' || m.type === '三带二') s += 16;
      if (m.type === '炸弹') s -= 60;
      const breaksBomb = m.type !== '炸弹' && m.cards.some(c => c.r >= 3 && c.r <= 13 && byRank.get(c.r).length === 4);
      if (breaksBomb) s -= 55;
      if (nextCount === 1 && m.type === '单张') s += m.high * 5 - 65;
      return { m, s };
    });
    scored.sort((a, b) => b.s - a.s);
    return scored[0].m;
  }

  if (nonBombs.length > 0) {
    if (prev.type === '单张' && nextCount === 1) {
      return nonBombs[nonBombs.length - 1];
    }
    const clean = nonBombs.filter(
      m => !m.cards.some(c => c.r >= 3 && c.r <= 13 && byRank.get(c.r).length === 4)
    );
    if (clean.length > 0) return clean[0];
    if (bombs.length > 0 && (minOpp <= 3 || hand.length <= 6)) {
      return bombs[0];
    }
    return nonBombs[0];
  }

  return bombs[0] || legal[0];
}

function chooseHard(hand, prev, legal, remaining) {
  const win = legal.find(m => m.cards.length === hand.length);
  if (win) return win;

  const [nextCount, prevCount] = remaining;
  const minOpp = Math.min(nextCount, prevCount);
  const byRank = groupByRank(hand);
  const baseEval = evaluateHand(hand);
  const candidates = pruneCandidates(hand, legal);
  const hasNonSingleLead = !prev && candidates.some(m => m.type !== '单张' && m.type !== '炸弹');

  let bestMove = null;
  let bestScore = -Infinity;

  for (const m of candidates) {
    const rem = removeCards(hand, m.cards);
    const remEval = evaluateHand(rem);
    let score = remEval.score;
    const breaksBomb =
      m.type !== '炸弹' &&
      m.cards.some(c => c.r >= 3 && c.r <= 13 && (byRank.get(c.r)?.length || 0) === 4);
    if (breaksBomb && !remEval.singleMove) {
      score -= 220;
    }

    if (remEval.singleMove && isUnbeatable(m)) {
      score += m.type === '炸弹' ? 460 : 420;
    } else if (remEval.singleMove && m.high >= 13 && m.type !== '单张') {
      score += 80;
    }

    if (!prev) {
      if (m.type === '炸弹' && !remEval.singleMove) {
        score -= 95;
      }

      if (m.type === '顺子' || m.type === '连对' || m.type === '三带二' || m.type === '飞机') {
        score += 12 + m.cards.length * 1.5;
      }
      if (!(remEval.singleMove && isUnbeatable(m))) {
        score -= m.high * 1.8;
      }

      if (nextCount === 1 && m.type === '单张' && !(remEval.singleMove && isUnbeatable(m))) {
        score += hasNonSingleLead ? -95 : m.high * 6;
      }
      if (nextCount === 2 && m.type === '对子' && !isUnbeatable(m) && m.high <= 11) {
        score -= 36;
      }
    } else {
      const splitCost = (remEval.turns - baseEval.turns);
      if (splitCost > 0) score -= splitCost * 18;

      if (m.type === '炸弹') {
        if (remEval.singleMove) {
          score += 90;
        } else if (minOpp <= 2) {
          score += 45;
        } else if (minOpp <= 4) {
          score += 10;
        } else {
          score -= 55;
        }
      } else {
        if (prev.type === '单张' && nextCount === 1) {
          score += m.high * 7 + 40;
        } else if (prev.type === '对子' && nextCount === 2) {
          score += m.high * 4 + 25;
        } else {
          score -= m.high * 1.5;
        }
      }

      if (minOpp <= 2) score += 30;
    }

    if (score > bestScore) {
      bestScore = score;
      bestMove = m;
    }
  }

  return bestMove || legal[0];
}

// ===== 点数结算与作弊 AI（合规最优点数博弈策略） =====

function calcTierLoss(count) {
  const n = Math.max(0, count);
  if (n >= 16) return 30;
  if (n >= 13) return 15;
  if (n >= 8) return 10;
  if (n >= 3) return 5;
  return 0;
}

const BOMB_SCORE_PER_OPPONENT = 10;

function transferScores(scores, winner, getRawLoss) {
  const next = scores.slice();
  const delta = [0, 0, 0];
  let gained = 0;

  for (let i = 0; i < 3; i++) {
    if (i === winner) continue;
    const rawLoss = getRawLoss(i);
    const actualLoss = Math.min(Math.max(0, next[i]), rawLoss);
    next[i] -= actualLoss;
    delta[i] = actualLoss > 0 ? -actualLoss : 0;
    gained += actualLoss;
  }

  next[winner] += gained;
  delta[winner] = gained;

  const over = next.some(s => s <= 0);
  const top = Math.max(...next);
  const leaders = [];
  for (let i = 0; i < 3; i++) {
    if (next[i] === top) leaders.push(i);
  }

  return { scores: next, delta, over, leaders };
}

export function settle(scores, counts, winner) {
  return transferScores(scores, winner, i => calcTierLoss(counts[i]));
}

export function settleBomb(scores, winner) {
  return transferScores(scores, winner, () => BOMB_SCORE_PER_OPPONENT);
}

function normalizeScores(rawScores) {
  if (Array.isArray(rawScores) && rawScores.length >= 3) {
    return [
      Math.max(0, Number(rawScores[0]) || 0),
      Math.max(0, Number(rawScores[1]) || 0),
      Math.max(0, Number(rawScores[2]) || 0),
    ];
  }
  return [500, 500, 500];
}

function getOppCounters(move, oppHand) {
  if (!Array.isArray(oppHand) || oppHand.length === 0) return [];
  return moves(oppHand, move);
}

function isTableUnbeatable(move, oppHands) {
  for (const opp of oppHands) {
    if (opp.length > 0 && getOppCounters(move, opp).length > 0) {
      return false;
    }
  }
  return true;
}

function getMaxBombRank(cards) {
  if (!Array.isArray(cards) || cards.length < 4) return 0;
  const counts = new Int8Array(16);
  for (const c of cards) counts[c.r]++;
  for (let r = 13; r >= 3; r--) {
    if (counts[r] === 4) return r;
  }
  return 0;
}

function isHighControlCardMove(move) {
  if (!move) return false;
  if (move.type === '单张') return move.high >= 14; // A 或 2
  if (move.type === '对子') return move.high >= 13; // KK 或 AA
  return false;
}

function applyBombForSeat(scores, winnerSeat) {
  const res = settleBomb(scores, winnerSeat);
  return { scores: res.scores, myDelta: res.delta[0], over: res.over };
}

function applyRoundWinForSeat(scores, counts, winnerSeat, lastMoveIsBomb = false) {
  let curScores = scores;
  let totalDelta = 0;
  if (lastMoveIsBomb) {
    const b = applyBombForSeat(curScores, winnerSeat);
    curScores = b.scores;
    totalDelta += b.myDelta;
  }
  const r = settle(curScores, counts, winnerSeat);
  totalDelta += r.delta[0];
  return { scores: r.scores, myDelta: totalDelta, over: r.over };
}

// 最优点数必胜链搜索：在节点预算内比较所有可行必胜链，返回净赢点数最高的首手
function findBestWinningChain(hand, oppHands, scores, budget = { nodes: 0, maxNodes: 80 }) {
  if (hand.length === 0) return { move: null, netPoints: 0, steps: 0 };
  if (budget.nodes >= budget.maxNodes) return null;
  budget.nodes += 1;

  const oppCounts = [0, oppHands[0].length, oppHands[1].length];
  const allMoves = moves(hand, null, oppHands[0].length);
  let best = null;

  const directWins = allMoves.filter(m => m.cards.length === hand.length);
  for (const w of directWins) {
    const res = applyRoundWinForSeat(scores, oppCounts, 0, w.type === '炸弹');
    if (!best || res.myDelta > best.netPoints || (res.myDelta === best.netPoints && 1 < best.steps)) {
      best = { move: w, netPoints: res.myDelta, steps: 1 };
    }
  }

  const hasBombInHand = allMoves.some(m => m.type === '炸弹');
  if (best && !hasBombInHand) return best;

  const candidates = pruneCandidates(hand, allMoves);
  const unbeatable = candidates.filter(m => m.cards.length < hand.length && isTableUnbeatable(m, oppHands));
  if (unbeatable.length === 0) return best;

  unbeatable.sort((a, b) => {
    const bombDiff = (b.type === '炸弹' ? 1 : 0) - (a.type === '炸弹' ? 1 : 0);
    if (bombDiff !== 0) return bombDiff;
    return b.cards.length - a.cards.length || b.high - a.high;
  });

  for (const m of unbeatable.slice(0, 6)) {
    if (budget.nodes >= budget.maxNodes) break;
    const rem = removeCards(hand, m.cards);
    let nextScores = scores;
    let stepDelta = 0;

    if (m.type === '炸弹') {
      const b = applyBombForSeat(scores, 0);
      nextScores = b.scores;
      stepDelta = b.myDelta;
      if (b.over) {
        if (!best || stepDelta > best.netPoints) {
          best = { move: m, netPoints: stepDelta, steps: 1 };
        }
        continue;
      }
    }

    const sub = findBestWinningChain(rem, oppHands, nextScores, budget);
    if (sub) {
      const total = stepDelta + sub.netPoints;
      const steps = 1 + sub.steps;
      if (!best || total > best.netPoints || (total === best.netPoints && steps < best.steps)) {
        best = { move: m, netPoints: total, steps };
      }
    }
  }

  return best;
}

// 快速检测对手是否已持有必胜链（用于逆风保分止损判定）
function hasQuickWinningChain(hand, oppHands, budget = { nodes: 0, maxNodes: 20 }) {
  if (hand.length === 0) return true;
  if (budget.nodes >= budget.maxNodes) return false;
  budget.nodes += 1;

  const allMoves = moves(hand, null);
  if (allMoves.some(m => m.cards.length === hand.length)) return true;

  const candidates = pruneCandidates(hand, allMoves);
  const unbeatable = candidates.filter(m => isTableUnbeatable(m, oppHands));
  if (unbeatable.length === 0) return false;

  unbeatable.sort((a, b) => b.cards.length - a.cards.length || b.high - a.high);
  for (const m of unbeatable.slice(0, 3)) {
    const rem = removeCards(hand, m.cards);
    if (hasQuickWinningChain(rem, oppHands, budget)) return true;
  }
  return false;
}

function evalControlRetention(remHand, oppHands) {
  if (remHand.length === 0) return 0;
  let bonus = 0;
  const remByRank = groupByRank(remHand);

  let maxOppSingle = 0;
  let maxOppPair = 0;
  let maxOppBomb = 0;

  for (const opp of oppHands) {
    if (opp.length === 0) continue;
    const oppByRank = groupByRank(opp);
    for (const [r, arr] of oppByRank.entries()) {
      if (r > maxOppSingle) maxOppSingle = r;
      if (arr.length >= 2 && r > maxOppPair) maxOppPair = r;
      if (arr.length === 4 && r > maxOppBomb) maxOppBomb = r;
    }
  }

  let hasTopSingle = false;
  let hasTopPair = false;
  let hasTopBomb = false;

  for (const [r, arr] of remByRank.entries()) {
    if (r > maxOppSingle) hasTopSingle = true;
    if (arr.length >= 2 && r > maxOppPair) hasTopPair = true;
    if (arr.length === 4 && r > maxOppBomb) hasTopBomb = true;
  }

  if (maxOppSingle > 0 && hasTopSingle) bonus += 38;
  if (maxOppPair > 0 && hasTopPair) bonus += 32;
  if (hasTopBomb) bonus += maxOppBomb > 0 ? 64 : 44;

  return bonus;
}

// 关键档位边界锁死加分（克制权重，绝不压过手牌结构与核心控牌保留）
function getTierLockBonus(oppCount, oppScore) {
  if (oppScore <= 0) return 0;
  if (oppCount === 16) return Math.min(oppScore, 15) * 1.4; // 最多 +21
  if (oppCount === 13) return Math.min(oppScore, 5) * 1.6;  // 最多 +8
  if (oppCount === 8) return Math.min(oppScore, 5) * 1.4;   // 最多 +7
  if (oppCount === 3) return Math.min(oppScore, 5) * 1.8;   // 最多 +9
  return 0;
}

function moveKey(m) {
  return `${m.type}:${m.high}:${m.cards.map(c => c.id).join(',')}`;
}

// 残局/全盘公平独立仿真：对单个候选招模拟三家独立求胜（对手按 chooseHard 独立应对，我方带轻量透视卡点），直接返回真实净赢点数
function simulateEndgameMove(firstMove, hand, nextHand, prevHand, scores) {
  const rem0 = removeCards(hand, firstMove.cards);
  if (rem0.length === 0) {
    return applyRoundWinForSeat(scores, [0, nextHand.length, prevHand.length], 0, firstMove.type === '炸弹').myDelta;
  }

  const simHands = [rem0, nextHand, prevHand];
  let curScores = scores;
  let accNet = 0;
  let turn = 1;
  let lastMove = firstMove;
  let lastPlayer = 0;
  let passes = 0;
  let steps = 0;

  while (steps++ < 56) {
    const curHand = simHands[turn];
    const nIdx = (turn + 1) % 3;
    const pIdx = (turn + 2) % 3;
    const legal = moves(curHand, lastMove, simHands[nIdx].length);

    if (legal.length === 0) {
      passes += 1;
      if (passes >= 2) {
        if (lastMove && lastMove.type === '炸弹') {
          const b = applyBombForSeat(curScores, lastPlayer);
          curScores = b.scores;
          accNet += b.myDelta;
          if (b.over) return accNet;
        }
        turn = lastPlayer;
        lastMove = null;
        passes = 0;
      } else {
        turn = nIdx;
      }
      continue;
    }

    let picked = null;
    if (turn === 0) {
      const opp1 = simHands[1];
      const opp2 = simHands[2];

      // 1) 一手直接收尾（优先炸弹收尾赚 +20）
      const winMoves = legal.filter(m => m.cards.length === curHand.length);
      if (winMoves.length > 0) {
        picked = winMoves.find(m => m.type === '炸弹') || winMoves[0];
      }

      // 2) 中后盘领出直接检测最优点数必胜链
      if (!picked && !lastMove && curHand.length <= 10) {
        const chain = findBestWinningChain(curHand, [opp1, opp2], curScores, { nodes: 0, maxNodes: 16 });
        if (chain && chain.move) picked = chain.move;
      }

      // 3) 轻量透视卡点：下家报单时，跟单用“刚好 >= 下家单张”的最小单张，不浪费 2♠
      if (!picked && lastMove && lastMove.type === '单张' && opp1.length === 1) {
        const targetRank = opp1[0].r;
        const exactBlocks = legal
          .filter(m => m.type === '单张' && m.high >= targetRank)
          .sort((a, b) => a.high - b.high);
        if (exactBlocks.length > 0) {
          picked = exactBlocks[0];
        }
      }

      // 4) 领出时：若有不浪费高控牌、且对手完全管不起的多张结构牌，直接白嫖牌权
      if (!picked && !lastMove && curHand.length >= 5) {
        const freeStructs = legal.filter(
          m =>
            (m.type === '飞机' || m.type === '顺子' || m.type === '连对' || m.type === '三带二') &&
            isTableUnbeatable(m, [opp1, opp2])
        );
        if (freeStructs.length > 0) {
          freeStructs.sort((a, b) => b.cards.length - a.cards.length || a.high - b.high);
          picked = freeStructs[0];
        }
      }

      // 5) 默认走 chooseHard，但若对手剩牌 <= 4 且该招会送对手一手清空，尝试换一个不送赢的合法招
      if (!picked) {
        const hardPick = chooseHard(curHand, lastMove, legal, [opp1.length, opp2.length]);
        const dangerOpp = opp1.length <= 4 || opp2.length <= 4;
        if (dangerOpp && hardPick) {
          const feedsWin = m =>
            (opp1.length <= 4 && getOppCounters(m, opp1).some(c => c.cards.length === opp1.length)) ||
            (opp2.length <= 4 && getOppCounters(m, opp2).some(c => c.cards.length === opp2.length));
          if (feedsWin(hardPick)) {
            const safe = legal.find(m => !feedsWin(m));
            picked = safe || hardPick;
          } else {
            picked = hardPick;
          }
        } else {
          picked = hardPick;
        }
      }
    } else {
      picked = chooseHard(curHand, lastMove, legal, [simHands[nIdx].length, simHands[pIdx].length]);
    }

    const nextRem = removeCards(curHand, picked.cards);
    simHands[turn] = nextRem;

    if (nextRem.length === 0) {
      const counts = [simHands[0].length, simHands[1].length, simHands[2].length];
      const fin = applyRoundWinForSeat(curScores, counts, turn, picked.type === '炸弹');
      return accNet + fin.myDelta;
    }

    lastMove = picked;
    lastPlayer = turn;
    passes = 0;
    turn = nIdx;
  }

  // 若步数上限未结束，按当前局势估算净点数
  const winGain =
    Math.min(curScores[1], calcTierLoss(simHands[1].length)) +
    Math.min(curScores[2], calcTierLoss(simHands[2].length));
  const loseCost = Math.min(curScores[0], calcTierLoss(simHands[0].length));
  return accNet + (simHands[0].length <= Math.min(simHands[1].length, simHands[2].length) ? winGain * 0.5 : -loseCost * 0.5);
}

// 统一的中前期/全盘启发式打分（用于常规决策及仿真候选排序）
function scoreCheatCandidate(m, ctx) {
  const {
    hand, prev, nextHand, prevHand, oppHands, scores,
    myScore, nextScore, prevScore, nextCount, prevCount, minOpp,
    nextEval, prevEval, baseEval, maxOppBomb, defensiveMode,
    myCurrentTierLoss, nextSingleRank, prevSingleRank, hasNonSingleLead,
  } = ctx;

  const rem = removeCards(hand, m.cards);
  const remEval = evaluateHand(rem);

  const nextCounters = getOppCounters(m, nextHand);
  const prevCounters = getOppCounters(m, prevHand);
  const nextNonBombs = nextCounters.filter(c => c.type !== '炸弹');
  const prevNonBombs = prevCounters.filter(c => c.type !== '炸弹');
  const nextBombs = nextCounters.filter(c => c.type === '炸弹');
  const prevBombs = prevCounters.filter(c => c.type === '炸弹');

  const unbeatableAll = nextCounters.length === 0 && prevCounters.length === 0;
  const unbeatableNoBomb = nextNonBombs.length === 0 && prevNonBombs.length === 0;
  const isStruct = m.type === '飞机' || m.type === '顺子' || m.type === '连对' || m.type === '三带二';
  const isHighCtrl = isHighControlCardMove(m);
  const isEndgamePush = remEval.singleMove || remEval.turns <= 2;

  let score = remEval.score + evalControlRetention(rem, oppHands);
  const byRank = ctx.byRank || groupByRank(hand);
  const breaksBomb =
    m.type !== '炸弹' &&
    m.cards.some(c => c.r >= 3 && c.r <= 13 && (byRank.get(c.r)?.length || 0) === 4);
  if (breaksBomb && !remEval.singleMove) {
    score -= 220;
  }

  // (1) 逆风保分止损：对手已听牌/必胜链时，优先压低自身剩牌跨过免扣/降档线
  if (defensiveMode) {
    const afterTierLoss = Math.min(myScore, calcTierLoss(rem.length));
    const savedPts = myCurrentTierLoss - afterTierLoss;
    score += savedPts * 18 + m.cards.length * 14;
    if (rem.length <= 2) score += 120;
  }

  // (2) 严防送对手一手清空（最高优先级红线）
  const nextCanInstantWin = nextCounters.some(c => c.cards.length === nextCount);
  const prevCanInstantWin = prevCounters.some(c => c.cards.length === prevCount);
  if (nextCanInstantWin) score -= 920;
  if (prevCanInstantWin) score -= 800;

  if (nextCounters.length > 0 && nextEval.turns <= 2 && nextCount <= 5) {
    score -= 120;
  }
  if (prevCounters.length > 0 && prevEval.turns <= 2 && prevCount <= 5) {
    score -= 85;
  }

  // (3) 报单精准卡点：看到下家精确点数，刚好 >= 即可锁死，不必浪费 2♠
  if (nextCount === 1 && m.type === '单张') {
    if (m.high >= nextSingleRank) {
      score += 155 - (m.high - nextSingleRank) * 4;
    } else {
      score -= 760;
    }
  }
  if (prevCount === 1 && m.type === '单张') {
    if (m.high >= prevSingleRank) {
      score += 80 - (m.high - prevSingleRank) * 2;
    } else {
      score -= 260;
    }
  }

  if (!prev) {
    // ===== 领出博弈策略 =====
    if (m.type === '炸弹') {
      const bombGain = applyBombForSeat(scores, 0).myDelta;
      if (maxOppBomb > m.high) {
        score -= 240;
      } else if (remEval.singleMove) {
        score += 460 + bombGain * 4;
      } else if (remEval.turns <= 2) {
        score += 130 + bombGain * 3;
      } else {
        score -= 130;
      }
    } else {
      if (isHighCtrl && !isEndgamePush) {
        const mustBlockSingle = nextCount === 1 && m.type === '单张' && !hasNonSingleLead;
        const mustBlockPair = nextCount === 2 && m.type === '对子';
        if (!mustBlockSingle && !mustBlockPair) {
          score -= m.high === 15 ? 165 : m.type === '对子' ? 135 : 95;
        }
      } else if (unbeatableAll) {
        if (remEval.singleMove) {
          score += 520;
        } else if (remEval.turns <= 2) {
          score += 145;
        } else if (isStruct) {
          score += 72;
        } else {
          score += 48;
        }
      } else if (unbeatableNoBomb && (isStruct || isEndgamePush)) {
        score += remEval.singleMove ? 180 : 38;
      }

      if (isStruct) {
        score += 18 + m.cards.length * 2.8;
      }

      if (!isHighCtrl || isEndgamePush) {
        if (nextCounters.length === 0) score += getTierLockBonus(nextCount, nextScore);
        if (prevCounters.length === 0) score += getTierLockBonus(prevCount, prevScore);
      }

      if (nextCount === 1 && m.type === '单张' && hasNonSingleLead && !remEval.singleMove) {
        score -= 110;
      }

      const counterPenalty =
        nextNonBombs.length * (nextCount <= 4 ? 14 : 5.5) +
        prevNonBombs.length * (prevCount <= 4 ? 11 : 4.0) +
        (nextBombs.length + prevBombs.length) * 16;
      score -= counterPenalty;

      if (!remEval.singleMove) {
        score -= m.high * (isStruct ? 1.4 : 2.3);
      }
    }
  } else {
    // ===== 跟牌博弈策略 =====
    const splitCost = remEval.turns - baseEval.turns;
    if (splitCost > 0) score -= splitCost * 20;

    if (m.type === '炸弹') {
      const bombGain = applyBombForSeat(scores, 0).myDelta;
      if (maxOppBomb > m.high) {
        score -= 220;
      } else if (remEval.singleMove) {
        score += 480 + bombGain * 4.5;
      } else if (remEval.turns <= 2 || minOpp <= 2 || nextEval.singleMove || prevEval.singleMove) {
        score += 150 + bombGain * 3.5;
      } else if (minOpp <= 4) {
        score += 45 + bombGain * 2;
      } else {
        score -= 75;
      }
    } else {
      if (unbeatableAll) {
        score += remEval.singleMove ? 520 : remEval.turns <= 2 ? 150 : 75;
        if (nextCounters.length === 0) score += getTierLockBonus(nextCount, nextScore);
        if (prevCounters.length === 0) score += getTierLockBonus(prevCount, prevScore);
      } else if (unbeatableNoBomb) {
        score += remEval.singleMove ? 180 : 35;
      }

      const counterPenalty =
        nextNonBombs.length * (nextCount <= 4 ? 15 : 6.5) +
        prevNonBombs.length * (prevCount <= 4 ? 12 : 4.8) +
        (nextBombs.length + prevBombs.length) * 16;
      score -= counterPenalty;

      score -= m.high * (unbeatableAll ? 2.2 : 1.8);
    }
  }

  return score;
}

function chooseCheat(hand, prev, legal, remaining, context) {
  if (legal.length === 1) return legal[0];

  const rawOppHands = context && Array.isArray(context.oppHands) ? context.oppHands : null;
  if (!rawOppHands || rawOppHands.length < 2) {
    const win = legal.find(m => m.cards.length === hand.length);
    return win || chooseHard(hand, prev, legal, remaining);
  }

  const nextHand = Array.isArray(rawOppHands[0]) ? rawOppHands[0] : [];
  const prevHand = Array.isArray(rawOppHands[1]) ? rawOppHands[1] : [];
  const oppHands = [nextHand, prevHand];

  if (nextHand.length === 0 && prevHand.length === 0) {
    const win = legal.find(m => m.cards.length === hand.length);
    return win || chooseHard(hand, prev, legal, remaining);
  }

  const scores = normalizeScores(context?.scores);
  const myScore = scores[0];
  const nextScore = scores[1];
  const prevScore = scores[2];
  const nextCount = nextHand.length;
  const prevCount = prevHand.length;
  const oppCounts = [0, nextCount, prevCount];

  // 1. 最优点数必胜链（领出或跟牌后直接通过全桌无敌链清空，比较是否先炸赚 +20 分）
  if (!prev) {
    const bestChain = findBestWinningChain(hand, oppHands, scores, { nodes: 0, maxNodes: 80 });
    if (bestChain && bestChain.move) {
      return bestChain.move;
    }
  } else {
    const directWins = legal.filter(m => m.cards.length === hand.length);
    if (directWins.length > 0) {
      let bestWin = directWins[0];
      let bestPts = -Infinity;
      for (const w of directWins) {
        const pts = applyRoundWinForSeat(scores, oppCounts, 0, w.type === '炸弹').myDelta;
        if (pts > bestPts) {
          bestPts = pts;
          bestWin = w;
        }
      }
      return bestWin;
    }

    const candidatesForChain = pruneCandidates(hand, legal);
    let bestFollowChain = null;
    for (const m of candidatesForChain) {
      if (!isTableUnbeatable(m, oppHands)) continue;
      const rem = removeCards(hand, m.cards);
      let nextScores = scores;
      let stepDelta = 0;
      if (m.type === '炸弹') {
        const b = applyBombForSeat(scores, 0);
        nextScores = b.scores;
        stepDelta = b.myDelta;
        if (b.over) {
          if (!bestFollowChain || stepDelta > bestFollowChain.netPoints) {
            bestFollowChain = { move: m, netPoints: stepDelta };
          }
          continue;
        }
      }
      const sub = findBestWinningChain(rem, oppHands, nextScores, { nodes: 0, maxNodes: 45 });
      if (sub) {
        const total = stepDelta + sub.netPoints;
        if (!bestFollowChain || total > bestFollowChain.netPoints) {
          bestFollowChain = { move: m, netPoints: total };
        }
      }
    }
    if (bestFollowChain) return bestFollowChain.move;
  }

  // 2. 构建统一启发式上下文并对全部候选招打分
  const minOpp = Math.min(nextCount || 16, prevCount || 16);
  const nextEval = evaluateHand(nextHand);
  const prevEval = evaluateHand(prevHand);
  const baseEval = evaluateHand(hand);
  const candidates = pruneCandidates(hand, legal);

  const maxOppBomb = Math.max(getMaxBombRank(nextHand), getMaxBombRank(prevHand));
  const nextThreatWin = nextCount <= 6 && (nextEval.singleMove || hasQuickWinningChain(nextHand, [hand, prevHand]));
  const prevThreatWin = prevCount <= 6 && (prevEval.singleMove || hasQuickWinningChain(prevHand, [hand, nextHand]));
  const defensiveMode = (nextThreatWin || prevThreatWin) && baseEval.turns >= 3;

  const ctx = {
    hand, prev, nextHand, prevHand, oppHands, scores,
    myScore, nextScore, prevScore, nextCount, prevCount, minOpp,
    nextEval, prevEval, baseEval, maxOppBomb, defensiveMode,
    myCurrentTierLoss: Math.min(myScore, calcTierLoss(hand.length)),
    nextSingleRank: nextCount === 1 ? nextHand[0].r : 0,
    prevSingleRank: prevCount === 1 ? prevHand[0].r : 0,
    hasNonSingleLead: !prev && candidates.some(m => m.type !== '单张' && m.type !== '炸弹'),
  };

  const scored = candidates.map(m => ({ m, s: scoreCheatCandidate(m, ctx) }));
  scored.sort((a, b) => b.s - a.s);

  // 3. 全盘快速公平仿真：合并启发式前几名 + chooseHard 推荐招 + 关键压制/炸弹招，直接按终局净赢点数择优
  const totalCards = hand.length + nextCount + prevCount;
  const maxRolloutCount = totalCards <= 20 ? 7 : totalCards <= 34 ? 6 : 5;

  const pool = [];
  const seen = new Set();
  const pushCandidate = (m, s) => {
    if (!m || pool.length >= maxRolloutCount) return;
    const k = moveKey(m);
    if (seen.has(k)) return;
    seen.add(k);
    pool.push({ m, s });
  };

  // 先纳入 scoreCheatCandidate 前 3~4 名
  const topHeuristicCount = Math.min(maxRolloutCount - 2, scored.length);
  for (let i = 0; i < topHeuristicCount; i++) {
    pushCandidate(scored[i].m, scored[i].s);
  }

  // 纳入 chooseHard 的推荐招（保证基线不低于困难 AI）
  const hardRec = chooseHard(hand, prev, legal, [nextCount, prevCount]);
  if (hardRec) {
    const found = scored.find(x => moveKey(x.m) === moveKey(hardRec));
    pushCandidate(hardRec, found ? found.s : scoreCheatCandidate(hardRec, ctx));
  }

  // 纳入关键无人能压炸弹（若有）
  const safeBomb = scored.find(x => x.m.type === '炸弹' && x.m.high > maxOppBomb);
  if (safeBomb) {
    pushCandidate(safeBomb.m, safeBomb.s);
  }

  // 用剩余启发式高分招补满配额
  for (let i = topHeuristicCount; i < scored.length && pool.length < maxRolloutCount; i++) {
    pushCandidate(scored[i].m, scored[i].s);
  }

  if (pool.length <= 1) {
    return pool[0]?.m || scored[0]?.m || legal[0];
  }

  let bestMove = pool[0].m;
  let bestKey = -Infinity;

  for (const item of pool) {
    const simNet = simulateEndgameMove(item.m, hand, nextHand, prevHand, scores);
    // 主目标为仿真净赢点数，同分时用启发式分作细粒度决胜
    const key = simNet * 1000 + item.s;
    if (key > bestKey) {
      bestKey = key;
      bestMove = item.m;
    }
  }

  return bestMove;
}

export function choose(hand, prev = null, level = 1, remaining = [16, 16], context = null) {
  if (!Array.isArray(hand) || hand.length === 0) return null;
  const rem = Array.isArray(remaining) && remaining.length >= 2 ? remaining : [16, 16];
  const legal = moves(hand, prev, rem[0]);
  if (legal.length === 0) return null;

  let picked = null;
  if (level === 0) picked = chooseEasy(hand, prev, legal);
  else if (level >= 3) picked = chooseCheat(hand, prev, legal, rem, context);
  else if (level === 2) picked = chooseHard(hand, prev, legal, rem);
  else picked = chooseMedium(hand, prev, legal, rem);

  if (picked && !isMoveLegalForHand(picked, hand, prev, rem[0])) {
    picked = null;
  }

  return picked || legal[0];
}

function fmtMove(move) {
  if (!move) return '不出';
  if (move.type === '单张') return `单张 ${rank(move.high)}`;
  if (move.type === '对子') return `对 ${rank(move.high)}`;
  if (move.type === '三张') return `三个 ${rank(move.high)}`;
  if (move.type === '三带一') {
    const k1 = rank(move.cards[3].r);
    return `三带一（${rank(move.high)}带${k1}）`;
  }
  if (move.type === '飞机') {
    const k = move.cards.length / 5;
    return `飞机 ${rank(move.high - k + 1)}~${rank(move.high)}带${k * 2}张`;
  }
  if (move.type === '炸弹') return `炸弹 ${rank(move.high).repeat(4)}`;
  if (move.type === '三带二') {
    const k1 = rank(move.cards[3].r);
    const k2 = rank(move.cards[4].r);
    return `三带二（${rank(move.high)}带${k1}、${k2}）`;
  }
  if (move.type === '顺子') {
    const low = move.high - move.cards.length + 1;
    return `顺子 ${rank(low)}到${rank(move.high)}`;
  }
  if (move.type === '连对') {
    const low = move.high - move.cards.length / 2 + 1;
    return `连对 ${rank(low)}到${rank(move.high)}`;
  }
  return move.type;
}

export function coach(hand, prev = null, remaining = [16, 16]) {
  const remCounts = Array.isArray(remaining) && remaining.length >= 2 ? remaining : [16, 16];
  const [nextCount, prevCount] = remCounts;
  const legal = moves(hand, prev, nextCount);
  const minOpp = Math.min(nextCount, prevCount);

  if (legal.length === 0) {
    return {
      move: null,
      reason: '当前手牌没有能够压过上家的牌型，只能选择不出。'
    };
  }

  const move = choose(hand, prev, 2, remCounts) || legal[0];
  if (prev && move.cards.length < hand.length && legal.every(m => m.type === '炸弹')) {
    return {
      move,
      reason: `当前只有炸弹能压过上家，按能管必管规则必须出${fmtMove(move)}接管牌权。`
    };
  }

  if (move.cards.length === hand.length) {
    return {
      move,
      reason: `打出${fmtMove(move)}即可一手清完手牌直接获胜。`
    };
  }
  if (move.type === '飞机') {
    const left = hand.length - move.cards.length;
    return {
      move,
      reason: `打出${fmtMove(move)}可一次甩出${move.cards.length}张牌并顺带清理散牌，打完仅剩${left}张，大幅扩大节奏优势。`
    };
  }

  const left = removeCards(hand, move.cards);
  const leftMove = analyze(left);

  if (leftMove && isMoveLegalForHand(leftMove, left, null) && isUnbeatable(move)) {
    if (move.type === '炸弹' && move.high === 13) {
      return {
        move,
        reason: `先出${fmtMove(move)}（全牌库最大牌，无人能压），下轮直接出${fmtMove(leftMove)}即可锁定胜局。`
      };
    }
    const risk = move.type === '炸弹' ? '更大炸弹' : '炸弹';
    return {
      move,
      reason: `先出${fmtMove(move)}强力争控牌权，只要对手没有${risk}压制，下轮出${fmtMove(leftMove)}就有很大机会收尾。`
    };
  }

  if (!prev) {
    if (nextCount === 1 && move.type !== '单张') {
      return {
        move,
        reason: `下家仅剩1张牌（报单），改出${fmtMove(move)}避开单张，防止下家顺走。`
      };
    }
    if (nextCount === 1 && move.type === '单张') {
      return {
        move,
        reason: `下家已报单，按报单顶大规则出单张必须打手中最大单牌，出${fmtMove(move)}全力拦截。`
      };
    }
    if (move.type === '三带二') {
      return {
        move,
        reason: `出${fmtMove(move)}顺手清理小散牌，减少出牌轮次并保留大牌控场。`
      };
    }
    if (move.type === '顺子' || move.type === '连对') {
      return {
        move,
        reason: `先出${fmtMove(move)}高效消化中小牌，同时保留炸弹或大牌作为后手。`
      };
    }
    return {
      move,
      reason: `首出${fmtMove(move)}节奏最稳，不破坏剩余牌型结构，便于后续控场。`
    };
  }

  if (move.type === '炸弹') {
    const isMaxBomb = move.high === 13;
    let why;
    if (prev && legal.every(m => m.type === '炸弹')) {
      why = `当前只有炸弹能压过上家，按能管必管规则必须出${fmtMove(move)}接管牌权。`;
    } else if (!prev) {
      why = isMaxBomb
        ? `主动出${fmtMove(move)}（全牌库最大牌，无人能压），可稳稳掌控出牌节奏。`
        : `主动出${fmtMove(move)}压缩手牌轮次并争控先手，注意防范对手可能藏有更大炸弹。`;
    } else if (minOpp <= 3) {
      why = isMaxBomb
        ? `对手仅剩${minOpp}张牌告急，果断出最大炸弹${fmtMove(move)}稳稳截停并夺回先手。`
        : `对手仅剩${minOpp}张牌告急，果断出${fmtMove(move)}截停并争回先手。`;
    } else {
      why = isMaxBomb
        ? `此时出最大炸弹${fmtMove(move)}可绝对夺回牌权，剩余手牌轮次少，便于主导节奏。`
        : `此时出${fmtMove(move)}压制上家并减少剩余轮次，有利于抢占主动权（留意更大炸弹）。`;
    }
    return { move, reason: why };
  }

  if (prev.type === '单张' && nextCount === 1) {
    return {
      move,
      reason: `下家已报单，按报单顶大规则跟单张必须打手中最大单牌，用${fmtMove(move)}顶牌拦截。`
    };
  }

  return {
    move,
    reason: `用${fmtMove(move)}稳健压制，拆牌代价最小且保留关键大牌控制节奏。`
  };
}

/**
 * 判断轮到玩家跟牌时是否应自动「不出」过牌：
 * 1) 手牌张数少于当前桌面牌型张数，且无炸弹等任何合法可管牌型；
 * 2) 仅剩 1 张手牌，且要不起当前桌面牌型。
 */
export function shouldAutoPass(hand, lastMove, nextCount = null) {
  if (!Array.isArray(hand) || hand.length === 0) return false;
  if (!lastMove || !Array.isArray(lastMove.cards) || lastMove.cards.length === 0) return false;
  const fewerThanCurrent = hand.length < lastMove.cards.length;
  const singleCardLeft = hand.length === 1;
  if (!fewerThanCurrent && !singleCardLeft) return false;
  return moves(hand, lastMove, nextCount).length === 0;
}
