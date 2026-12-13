const SUITS = ['♠', '♥', '♣', '♦'];
const SUIT_WEIGHT = { '♠': 4, '♥': 3, '♣': 2, '♦': 1 };
const RANK_TEXT = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2' };
const TEXT_RANK = {
  '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
  J: 11, Q: 12, K: 13, A: 14, '2': 15
};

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
    if (distinct === 1 && ranksDesc[0] >= 3 && ranksDesc[0] <= 13) return { cards: sorted, type: '炸弹', high: ranksDesc[0] };
    if (
      distinct === 2 &&
      ranksDesc[0] <= 14 &&
      ranksDesc[0] - ranksDesc[1] === 1 &&
      byRank.get(ranksDesc[0]).length === 2 &&
      byRank.get(ranksDesc[1]).length === 2
    ) {
      return { cards: sorted, type: '连对', high: ranksDesc[0] };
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

export function moves(hand, prev = null) {
  if (!Array.isArray(hand) || hand.length === 0) return [];
  const byRank = groupByRank(hand);
  const ranksAsc = [...byRank.keys()].sort((a, b) => a - b);
  const out = [];

  const addBombs = minHigh => {
    for (const r of ranksAsc) {
      if (r >= 3 && r <= 13 && r > minHigh && byRank.get(r).length === 4) {
        out.push({ cards: byRank.get(r).slice(0, 4), type: '炸弹', high: r });
      }
    }
  };

  if (!prev) {
    for (const r of ranksAsc) {
      out.push({ cards: [byRank.get(r)[0]], type: '单张', high: r });
    }
    for (const r of ranksAsc) {
      if (byRank.get(r).length >= 2) {
        out.push({ cards: byRank.get(r).slice(0, 2), type: '对子', high: r });
      }
    }
    for (const r of ranksAsc) {
      if (byRank.get(r).length >= 3) {
        out.push({ cards: byRank.get(r).slice(0, 3), type: '三张', high: r });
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

  if (prev.type === '单张') {
    for (const r of ranksAsc) {
      if (r > prev.high) out.push({ cards: [byRank.get(r)[0]], type: '单张', high: r });
    }
  } else if (prev.type === '对子') {
    for (const r of ranksAsc) {
      if (r > prev.high && byRank.get(r).length >= 2) {
        out.push({ cards: byRank.get(r).slice(0, 2), type: '对子', high: r });
      }
    }
  } else if (prev.type === '三张') {
    for (const r of ranksAsc) {
      if (r > prev.high && byRank.get(r).length >= 3) {
        out.push({ cards: byRank.get(r).slice(0, 3), type: '三张', high: r });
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

// 仅用于AI评估的高控牌启发式（并非绝对无敌）：
// 炸弹中只有四个K（high === 13）绝对无敌；其余炸弹(3..Q)、单2及A顶对子/连对/顺子/三带二仅为强控制牌，仍可能被(更大)炸弹压制。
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
  if (single) {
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
    const simple = pool.filter(m => m.type === '单张' || m.type === '对子' || m.type === '三张');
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
  const baseEval = evaluateHand(hand);
  const candidates = pruneCandidates(hand, legal);
  const hasNonSingleLead = !prev && candidates.some(m => m.type !== '单张' && m.type !== '炸弹');

  let bestMove = null;
  let bestScore = -Infinity;

  for (const m of candidates) {
    const rem = removeCards(hand, m.cards);
    const remEval = evaluateHand(rem);
    let score = remEval.score;

    // Guaranteed 2-turn finish: unbeatable control followed by 1 single legal move
    if (remEval.singleMove && isUnbeatable(m)) {
      score += m.type === '炸弹' ? 460 : 420;
    } else if (remEval.singleMove && m.high >= 13 && m.type !== '单张') {
      score += 80;
    }

    if (!prev) {
      // Never waste a bomb on lead when >= 2 non-bomb turns remain
      if (m.type === '炸弹' && !remEval.singleMove) {
        score -= 95;
      }

      // Prefer shedding multi-card weak structures early on lead
      if (m.type === '顺子' || m.type === '连对' || m.type === '三带二' || m.type === '飞机') {
        score += 12 + m.cards.length * 1.5;
      }
      // Slight preference to lead lower cards first unless blocking or setting up finish
      if (!(remEval.singleMove && isUnbeatable(m))) {
        score -= m.high * 1.8;
      }

      // Interception: next player at 1 card
      if (nextCount === 1 && m.type === '单张' && !(remEval.singleMove && isUnbeatable(m))) {
        score += hasNonSingleLead ? -95 : m.high * 6;
      }
      // Caution: next player at 2 cards
      if (nextCount === 2 && m.type === '对子' && !isUnbeatable(m) && m.high <= 11) {
        score -= 36;
      }
    } else {
      // Following an opponent's trick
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
        // Blocking next player on singles/pairs
        if (prev.type === '单张' && nextCount === 1) {
          score += m.high * 7 + 40;
        } else if (prev.type === '对子' && nextCount === 2) {
          score += m.high * 4 + 25;
        } else {
          // Normally win trick with minimal card expense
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

export function choose(hand, prev = null, level = 1, remaining = [16, 16]) {
  if (!Array.isArray(hand) || hand.length === 0) return null;
  const legal = moves(hand, prev);
  if (legal.length === 0) return null;
  const rem = Array.isArray(remaining) && remaining.length >= 2 ? remaining : [16, 16];

  let picked = null;
  if (level === 0) picked = chooseEasy(hand, prev, legal);
  else if (level === 2) picked = chooseHard(hand, prev, legal, rem);
  else picked = chooseMedium(hand, prev, legal, rem);

  return picked || legal[0];
}

function fmtMove(move) {
  if (!move) return '不出';
  if (move.type === '单张') return `单张 ${rank(move.high)}`;
  if (move.type === '对子') return `对 ${rank(move.high)}`;
  if (move.type === '三张') return `三个 ${rank(move.high)}`;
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
  const legal = moves(hand, prev);
  const remCounts = Array.isArray(remaining) && remaining.length >= 2 ? remaining : [16, 16];
  const [nextCount, prevCount] = remCounts;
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

  if (leftMove && isUnbeatable(move)) {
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
        reason: `下家已报单且手牌只能出单张，必须顶出大单${fmtMove(move)}全力拦截。`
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
      reason: `下家仅剩1张牌，用${fmtMove(move)}高位顶牌拦截，避免放走下家。`
    };
  }

  return {
    move,
    reason: `用${fmtMove(move)}稳健压制，拆牌代价最小且保留关键大牌控制节奏。`
  };
}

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

function makeHand(codes) {
  return sortCards(
    codes.map(code => {
      const s = code.slice(-1);
      const rText = code.slice(0, -1);
      const r = TEXT_RANK[rText];
      return { id: `${rank(r)}${s}`, r, s };
    })
  );
}

export const puzzles = [
  {
    name: '残局一：报单先控',
    tip: '下家仅剩1张A、上家握有对K。先打2锁死牌权再走对6，切忌先走对6或拆单。',
    hands: [
      makeHand(['2♠', '6♠', '6♥']),
      makeHand(['A♣']),
      makeHand(['K♠', 'K♥'])
    ]
  },
  {
    name: '残局二：三带二保王',
    tip: '下家暗藏AAA，上家手握Q与连对。用三带二带走4、5并保住2（或先打2再出三带二），切忌裸出三K。',
    hands: [
      makeHand(['2♠', 'K♠', 'K♥', 'K♣', '5♦', '4♣']),
      makeHand(['A♠', 'A♥', 'A♣']),
      makeHand(['Q♠', '10♠', '10♥', '9♠', '9♥'])
    ]
  },
  {
    name: '残局三：留炸后发',
    tip: '手握7777炸弹、8-Q顺子与对4。切忌先炸丢掉后手，先出顺子或对子试探，对手接牌再反炸收尾。',
    hands: [
      makeHand(['Q♠', 'J♥', '10♣', '9♦', '8♠', '7♠', '7♥', '7♣', '7♦', '4♠', '4♥']),
      makeHand(['A♠', 'K♠', 'Q♥', 'J♣', '10♦', '9♠']),
      makeHand(['A♥', 'A♣', '3♦'])
    ]
  },
  {
    name: '残局四：大对控场',
    tip: '下家握有2与7788连对，上家只有对K。必须先出最大对AA抢占绝对牌权，再用5566连对一击制胜。',
    hands: [
      makeHand(['A♠', 'A♥', '6♠', '6♥', '5♠', '5♥']),
      makeHand(['2♠', '8♠', '8♥', '7♠', '7♥']),
      makeHand(['K♠', 'K♥'])
    ]
  },
  {
    name: '残局五：十张飞机',
    tip: '十张飞机=2组连续三张（333444）+任意4张副牌（可混带对6与散牌8、9，不得与3、4同点）。全选十张一手清空！',
    hands: [
      makeHand(['3♠', '3♥', '3♣', '4♠', '4♥', '4♣', '6♠', '6♥', '8♠', '9♦']),
      makeHand(['2♠', 'A♠', 'K♠']),
      makeHand(['Q♠', 'J♠', '10♠'])
    ]
  },
  {
    name: '残局六：十五张飞机',
    tip: '十五张飞机=3组连续三张（333444555）+任意6张副牌（可混带对7、对9与散牌J、Q，不得与3、4、5同点）。全选十五张一手清空！',
    hands: [
      makeHand(['3♠', '3♥', '3♣', '4♠', '4♥', '4♣', '5♠', '5♥', '5♣', '7♠', '7♥', '9♠', '9♥', 'J♠', 'Q♦']),
      makeHand(['2♠', 'A♠', 'K♠']),
      makeHand(['A♥', 'K♥', '10♠'])
    ]
  }
];
