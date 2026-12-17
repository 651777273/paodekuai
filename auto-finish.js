import { analyze, isMoveLegalForHand, sortCards } from './engine.js';
import { checkOpponentCanBeat, normalizeOutsideContext } from './insight.js';

const MAX_SEARCH_NODES = 120000;

const TYPE_PRIORITY = {
  飞机: 8,
  连对: 7,
  顺子: 6,
  三带二: 5,
  对子: 4,
  单张: 3,
  炸弹: 1,
};

function encodeCounts(counts) {
  let key = 0;
  for (let r = 3; r <= 15; r += 1) {
    key = key * 5 + counts[r];
  }
  return key;
}

function countAllBombsInCounts(counts) {
  let bombs = 0;
  for (let r = 3; r <= 13; r += 1) {
    if (counts[r] === 4) bombs += 1;
  }
  return bombs;
}

function countBreaksBombs(counts, deltas, type, high) {
  let broken = 0;
  for (let i = 0; i < deltas.length; i += 1) {
    const r = deltas[i][0];
    if (r >= 3 && r <= 13 && counts[r] === 4 && !(type === '炸弹' && high === r)) {
      broken += 1;
    }
  }
  return broken;
}

function inspectOneMoveFinish(counts, total) {
  if (total <= 0) return null;

  if (total === 1) {
    for (let r = 15; r >= 3; r -= 1) {
      if (counts[r] === 1) return { type: '单张', high: r, length: 1 };
    }
    return null;
  }

  if (total === 2) {
    for (let r = 15; r >= 3; r -= 1) {
      if (counts[r] === 2) return { type: '对子', high: r, length: 2 };
    }
    return null;
  }

  if (total === 3) {
    for (let r = 15; r >= 3; r -= 1) {
      if (counts[r] === 3) return { type: '三张', high: r, length: 3 };
    }
    return null;
  }

  if (total === 4) {
    let distinct = 0;
    let maxR = 0;
    let minR = 16;
    let tripleR = 0;
    for (let r = 3; r <= 15; r += 1) {
      const c = counts[r];
      if (c === 0) continue;
      distinct += 1;
      if (r > maxR) maxR = r;
      if (r < minR) minR = r;
      if (c === 3) tripleR = r;
    }
    if (distinct === 1 && maxR >= 3 && maxR <= 13) {
      return { type: '炸弹', high: maxR, length: 4 };
    }
    if (
      distinct === 2 &&
      maxR <= 14 &&
      maxR - minR === 1 &&
      counts[maxR] === 2 &&
      counts[minR] === 2
    ) {
      return { type: '连对', high: maxR, length: 4 };
    }
    if (distinct === 2 && tripleR > 0) {
      return { type: '三带一', high: tripleR, length: 4 };
    }
    return null;
  }

  if (total === 5) {
    let tripleR = 0;
    let distinct = 0;
    let maxR = 0;
    let minR = 16;
    for (let r = 3; r <= 15; r += 1) {
      const c = counts[r];
      if (c === 0) continue;
      distinct += 1;
      if (r > maxR) maxR = r;
      if (r < minR) minR = r;
      if (c === 3) tripleR = r;
    }
    if (tripleR > 0) {
      return { type: '三带二', high: tripleR, length: 5 };
    }
    if (distinct === 5 && maxR <= 14 && maxR - minR === 4) {
      return { type: '顺子', high: maxR, length: 5 };
    }
    return null;
  }

  if (total === 10 || total === 15) {
    const k = total === 10 ? 2 : 3;
    for (let h = 14; h >= 3 + k - 1; h -= 1) {
      const low = h - k + 1;
      let ok = true;
      for (let r = low; r <= h; r += 1) {
        if (counts[r] !== 3) {
          ok = false;
          break;
        }
      }
      if (ok) {
        return { type: '飞机', high: h, length: total };
      }
    }
  }

  if (total <= 12) {
    let distinct = 0;
    let maxR = 0;
    let minR = 16;
    let allOnes = true;
    for (let r = 3; r <= 15; r += 1) {
      const c = counts[r];
      if (c === 0) continue;
      if (c !== 1) {
        allOnes = false;
        break;
      }
      distinct += 1;
      if (r > maxR) maxR = r;
      if (r < minR) minR = r;
    }
    if (allOnes && distinct === total && maxR <= 14 && maxR - minR === total - 1) {
      return { type: '顺子', high: maxR, length: total };
    }
  }

  if (total % 2 === 0 && total <= 24) {
    const pairs = total / 2;
    let distinct = 0;
    let maxR = 0;
    let minR = 16;
    let allTwos = true;
    for (let r = 3; r <= 15; r += 1) {
      const c = counts[r];
      if (c === 0) continue;
      if (c !== 2) {
        allTwos = false;
        break;
      }
      distinct += 1;
      if (r > maxR) maxR = r;
      if (r < minR) minR = r;
    }
    if (allTwos && distinct === pairs && maxR <= 14 && maxR - minR === pairs - 1) {
      return { type: '连对', high: maxR, length: total };
    }
  }

  return null;
}

function createDominanceChecker(ctx) {
  const cache = new Map();
  return function isDominant(type, length, high) {
    const key = `${type}:${length}:${high}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const dom = !checkOpponentCanBeat({ type, length, high }, ctx).canBeat;
    cache.set(key, dom);
    return dom;
  };
}

function hasHigherPlaneBody(played, k, targetHigh) {
  for (let h = 14; h > targetHigh; h -= 1) {
    const low = h - k + 1;
    let ok = true;
    for (let r = low; r <= h; r += 1) {
      if (played[r] !== 3) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function generateDominantLeads(counts, total, nextCount, isDominant) {
  const cands = [];

  const pushCand = (type, high, length, deltas) => {
    cands.push({
      type,
      high,
      length,
      deltas,
      breaksBombs: countBreaksBombs(counts, deltas, type, high),
      isBomb: type === '炸弹' ? 1 : 0,
    });
  };

  // 1. 飞机 (k = 3 len 15, k = 2 len 10)
  for (const k of [3, 2]) {
    const len = k * 5;
    if (total <= len) continue;
    const wingNeed = k * 2;
    for (let h = 14; h >= 3 + k - 1; h -= 1) {
      const low = h - k + 1;
      let bodyOk = true;
      for (let r = low; r <= h; r += 1) {
        if (counts[r] < 3) {
          bodyOk = false;
          break;
        }
      }
      if (!bodyOk || !isDominant('飞机', len, h)) continue;

      const remRanks = [];
      for (let r = 3; r <= 15; r += 1) {
        if ((r < low || r > h) && counts[r] > 0) remRanks.push(r);
      }
      const suf = new Int8Array(remRanks.length + 1);
      for (let i = remRanks.length - 1; i >= 0; i -= 1) {
        suf[i] = suf[i + 1] + counts[remRanks[i]];
      }
      if (suf[0] < wingNeed) continue;

      const played = new Int8Array(16);
      for (let r = low; r <= h; r += 1) played[r] = 3;
      const picked = [];

      const dfsWings = (idx, need) => {
        if (need === 0) {
          if (hasHigherPlaneBody(played, k, h)) return;
          const deltas = [];
          for (let r = low; r <= h; r += 1) deltas.push([r, 3]);
          for (let i = 0; i < picked.length; i += 1) deltas.push(picked[i]);
          pushCand('飞机', h, len, deltas);
          return;
        }
        if (idx >= remRanks.length || suf[idx] < need) return;
        const r = remRanks[idx];
        const maxTake = Math.min(counts[r], need);
        for (let take = 0; take <= maxTake; take += 1) {
          if (take > 0) {
            played[r] = take;
            picked.push([r, take]);
          }
          dfsWings(idx + 1, need - take);
          if (take > 0) {
            played[r] = 0;
            picked.pop();
          }
        }
      };

      dfsWings(0, wingNeed);
    }
  }

  // 2. 连对 (len >= 4, even, < total)
  if (total > 4) {
    let r = 3;
    while (r <= 14) {
      if (counts[r] >= 2) {
        const start = r;
        while (r <= 14 && counts[r] >= 2) r += 1;
        const end = r - 1;
        const runLen = end - start + 1;
        if (runLen >= 2) {
          const maxPairs = Math.min(runLen, Math.floor((total - 1) / 2));
          for (let pairs = maxPairs; pairs >= 2; pairs -= 1) {
            const len = pairs * 2;
            for (let h = end; h >= start + pairs - 1; h -= 1) {
              if (!isDominant('连对', len, h)) continue;
              const deltas = [];
              for (let x = h - pairs + 1; x <= h; x += 1) deltas.push([x, 2]);
              pushCand('连对', h, len, deltas);
            }
          }
        }
      } else {
        r += 1;
      }
    }
  }

  // 3. 顺子 (len >= 5, < total)
  if (total > 5) {
    let r = 3;
    while (r <= 14) {
      if (counts[r] >= 1) {
        const start = r;
        while (r <= 14 && counts[r] >= 1) r += 1;
        const end = r - 1;
        const runLen = end - start + 1;
        if (runLen >= 5) {
          const maxLen = Math.min(runLen, total - 1);
          for (let len = maxLen; len >= 5; len -= 1) {
            for (let h = end; h >= start + len - 1; h -= 1) {
              if (!isDominant('顺子', len, h)) continue;
              const deltas = [];
              for (let x = h - len + 1; x <= h; x += 1) deltas.push([x, 1]);
              pushCand('顺子', h, len, deltas);
            }
          }
        }
      } else {
        r += 1;
      }
    }
  }

  // 4. 三带二 (len = 5, < total)
  if (total > 5) {
    for (let r = 14; r >= 3; r -= 1) {
      if (counts[r] < 3 || !isDominant('三带二', 5, r)) continue;
      const others = [];
      for (let w = 3; w <= 15; w += 1) {
        if (w !== r && counts[w] > 0) others.push(w);
      }
      for (let i = 0; i < others.length; i += 1) {
        const w = others[i];
        if (counts[w] >= 2) {
          pushCand('三带二', r, 5, [
            [r, 3],
            [w, 2],
          ]);
        }
      }
      for (let i = 0; i < others.length; i += 1) {
        for (let j = i + 1; j < others.length; j += 1) {
          pushCand('三带二', r, 5, [
            [r, 3],
            [others[i], 1],
            [others[j], 1],
          ]);
        }
      }
    }
  }

  // 5. 对子 (len = 2, < total)
  if (total > 2) {
    for (let r = 14; r >= 3; r -= 1) {
      if (counts[r] >= 2 && isDominant('对子', 2, r)) {
        pushCand('对子', r, 2, [[r, 2]]);
      }
    }
  }

  // 6. 单张 (len = 1, < total; respect nextCount === 1 highest single rule)
  if (total > 1) {
    if (nextCount === 1) {
      for (let r = 15; r >= 3; r -= 1) {
        if (counts[r] > 0) {
          if (isDominant('单张', 1, r)) {
            pushCand('单张', r, 1, [[r, 1]]);
          }
          break;
        }
      }
    } else {
      for (let r = 15; r >= 3; r -= 1) {
        if (counts[r] >= 1 && isDominant('单张', 1, r)) {
          pushCand('单张', r, 1, [[r, 1]]);
        }
      }
    }
  }

  // 7. 炸弹 (len = 4, < total; smaller bomb first to preserve higher bombs)
  if (total > 4) {
    for (let r = 3; r <= 13; r += 1) {
      if (counts[r] === 4 && isDominant('炸弹', 4, r)) {
        pushCand('炸弹', r, 4, [[r, 4]]);
      }
    }
  }

  return cands;
}

function applyDeltas(counts, deltas, sign) {
  for (let i = 0; i < deltas.length; i += 1) {
    counts[deltas[i][0]] += sign * deltas[i][1];
  }
}

function compareSubResult(a, b) {
  if (a.plays !== b.plays) return a.plays - b.plays;
  if (a.brokenBombs !== b.brokenBombs) return a.brokenBombs - b.brokenBombs;
  if (a.bombLeads !== b.bombLeads) return a.bombLeads - b.bombLeads;
  return 0;
}

function compareDeltas(a, b) {
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i += 1) {
    if (a[i][0] !== b[i][0]) return a[i][0] - b[i][0];
    if (a[i][1] !== b[i][1]) return a[i][1] - b[i][1];
  }
  return a.length - b.length;
}

function compareRootChoice(a, b) {
  const costDiff = compareSubResult(a.cost, b.cost);
  if (costDiff !== 0) return costDiff;
  if (a.cand.isBomb !== b.cand.isBomb) return a.cand.isBomb - b.cand.isBomb;
  if (a.cand.isBomb === 1 && a.cand.high !== b.cand.high) {
    return a.cand.high - b.cand.high;
  }
  if (a.cand.length !== b.cand.length) return b.cand.length - a.cand.length;
  const pDiff = (TYPE_PRIORITY[b.cand.type] || 0) - (TYPE_PRIORITY[a.cand.type] || 0);
  if (pDiff !== 0) return pDiff;
  if (a.cand.high !== b.cand.high) return b.cand.high - a.cand.high;
  return compareDeltas(a.cand.deltas, b.cand.deltas);
}

function materializeMove(hand, cand, nextCount) {
  const sorted = sortCards(hand);
  const byRank = new Map();
  for (let i = 0; i < sorted.length; i += 1) {
    const c = sorted[i];
    const bucket = byRank.get(c.r);
    if (bucket) bucket.push(c);
    else byRank.set(c.r, [c]);
  }

  const picked = [];
  for (let i = 0; i < cand.deltas.length; i += 1) {
    const [r, take] = cand.deltas[i];
    const bucket = byRank.get(r);
    if (!bucket || bucket.length < take) return null;
    for (let j = 0; j < take; j += 1) {
      picked.push(bucket[j]);
    }
  }

  const move = analyze(picked);
  if (!move) return null;
  if (move.type !== cand.type || move.high !== cand.high || move.cards.length !== cand.length) {
    return null;
  }
  if (!isMoveLegalForHand(move, hand, null, nextCount)) {
    return null;
  }
  return move;
}

export function findFinishLead(hand, outsideMap, sizes) {
  if (!Array.isArray(hand) || hand.length === 0) return null;

  const hasValidSizes =
    Array.isArray(sizes) &&
    sizes.length >= 2 &&
    Number.isFinite(Number(sizes[0])) &&
    Number.isFinite(Number(sizes[1]));
  const nextCount = hasValidSizes ? Math.max(0, Number(sizes[0])) : null;

  const wholeMove = analyze(hand);
  if (wholeMove && isMoveLegalForHand(wholeMove, hand, null, nextCount)) {
    return wholeMove;
  }

  if (!hasValidSizes || !outsideMap || typeof outsideMap !== 'object') {
    return null;
  }

  const counts = new Int8Array(16);
  const seenIds = new Set();
  for (let i = 0; i < hand.length; i += 1) {
    const card = hand[i];
    if (!card || typeof card.id !== 'string' || seenIds.has(card.id)) return null;
    const r = Number(card.r);
    if (!Number.isInteger(r) || r < 3 || r > 15) return null;
    seenIds.add(card.id);
    counts[r] += 1;
    if (counts[r] > 4) return null;
  }

  const ctx = normalizeOutsideContext(outsideMap, sizes);
  const isDominant = createDominanceChecker(ctx);

  const rootCands = generateDominantLeads(counts, hand.length, nextCount, isDominant);
  if (rootCands.length === 0) return null;

  const solvedMemo = new Map();
  const unsolvable = new Set();
  const failDepth = new Map();
  let nodes = 0;
  let aborted = false;

  const search = (total, budget) => {
    if (aborted) return { res: null, cutoff: true };
    if (nodes >= MAX_SEARCH_NODES) {
      aborted = true;
      return { res: null, cutoff: true };
    }
    nodes += 1;

    const oneMove = inspectOneMoveFinish(counts, total);
    if (oneMove) {
      const brokenBombs = oneMove.type === '炸弹' ? 0 : countAllBombsInCounts(counts);
      return { res: { plays: 1, brokenBombs, bombLeads: 0 }, cutoff: false };
    }

    if (budget <= 1) {
      return { res: null, cutoff: true };
    }

    const stateKey = encodeCounts(counts);
    if (unsolvable.has(stateKey)) {
      return { res: null, cutoff: false };
    }
    if ((failDepth.get(stateKey) || 0) >= budget) {
      return { res: null, cutoff: true };
    }

    const memoKey = stateKey * 32 + budget;
    const cached = solvedMemo.get(memoKey);
    if (cached !== undefined) {
      return { res: cached, cutoff: false };
    }

    const cands = generateDominantLeads(counts, total, nextCount, isDominant);
    let best = null;
    let localCutoff = false;

    for (let i = 0; i < cands.length; i += 1) {
      const cand = cands[i];
      applyDeltas(counts, cand.deltas, -1);
      const sub = search(total - cand.length, budget - 1);
      applyDeltas(counts, cand.deltas, 1);

      if (aborted) break;
      if (sub.res !== null) {
        const cost = {
          plays: 1 + sub.res.plays,
          brokenBombs: cand.breaksBombs + sub.res.brokenBombs,
          bombLeads: cand.isBomb + sub.res.bombLeads,
        };
        if (!best || compareSubResult(cost, best) < 0) {
          best = cost;
        }
      } else if (sub.cutoff) {
        localCutoff = true;
      }
    }

    if (aborted) {
      return { res: null, cutoff: true };
    }

    if (best !== null) {
      solvedMemo.set(memoKey, best);
      return { res: best, cutoff: false };
    }

    if (!localCutoff) {
      unsolvable.add(stateKey);
    } else {
      failDepth.set(stateKey, budget);
    }
    return { res: null, cutoff: localCutoff };
  };

  let bestRoot = null;
  for (let limit = 2; limit <= hand.length; limit += 1) {
    let rootCutoff = false;
    for (let i = 0; i < rootCands.length; i += 1) {
      const cand = rootCands[i];
      applyDeltas(counts, cand.deltas, -1);
      const sub = search(hand.length - cand.length, limit - 1);
      applyDeltas(counts, cand.deltas, 1);

      if (aborted) break;
      if (sub.res !== null) {
        const choice = {
          cand,
          cost: {
            plays: 1 + sub.res.plays,
            brokenBombs: cand.breaksBombs + sub.res.brokenBombs,
            bombLeads: cand.isBomb + sub.res.bombLeads,
          },
        };
        if (!bestRoot || compareRootChoice(choice, bestRoot) < 0) {
          bestRoot = choice;
        }
      } else if (sub.cutoff) {
        rootCutoff = true;
      }
    }

    if (bestRoot || aborted || !rootCutoff) {
      break;
    }
  }

  if (!bestRoot) return null;
  return materializeMove(hand, bestRoot.cand, nextCount);
}
