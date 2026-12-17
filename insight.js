import { rank, moves } from './engine.js';

const SUPPORTED_TYPES = new Set([
  '单张',
  '对子',
  '三张',
  '三带一',
  '三带二',
  '顺子',
  '连对',
  '飞机',
  '炸弹',
]);

const TYPE_PRIORITY = {
  炸弹: 9,
  飞机: 8,
  连对: 7,
  顺子: 6,
  三带二: 5,
  三带一: 4,
  三张: 3,
  对子: 2,
  单张: 1,
};

function probeTripleARules() {
  try {
    const sample = [
      { r: 14, s: '♠', id: '_probe_a0' },
      { r: 14, s: '♥', id: '_probe_a1' },
      { r: 14, s: '♣', id: '_probe_a2' },
    ];
    const list = moves(sample, null) || [];
    const isBomb = list.some((m) => m.type === '炸弹');
    const canBeTriple = list.some((m) => m.type === '三张');
    return { isBomb, canBeTriple };
  } catch {
    return { isBomb: false, canBeTriple: true };
  }
}

const TRIPLE_A_RULES = probeTripleARules();
const containerStates = new WeakMap();

function fmtRank(r) {
  if (r == null) return '无';
  try {
    const out = rank(r);
    if (out != null && out !== '') return String(out);
  } catch {
    // fallback below
  }
  const map = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2' };
  return map[r] || String(r);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shuffle(list) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function normalizeOutsideContext(outsideMap, sizes) {
  const out = {};
  let outsideTotal = 0;
  for (let r = 3; r <= 15; r += 1) {
    const count = Math.max(0, Number(outsideMap?.[r] ?? outsideMap?.[String(r)] ?? 0) || 0);
    out[r] = count;
    outsideTotal += count;
  }

  const sRight = Math.max(0, Number(sizes?.[0]) || 0);
  const sLeft = Math.max(0, Number(sizes?.[1]) || 0);
  return {
    out,
    outsideTotal,
    sRight,
    sLeft,
    maxOppSize: Math.max(sRight, sLeft),
  };
}

function normalizeCounts(hand, outsideMap, sizes) {
  const own = {};
  for (let r = 3; r <= 15; r += 1) {
    own[r] = 0;
  }
  for (const card of hand || []) {
    const r = Number(card?.r);
    if (r >= 3 && r <= 15) own[r] += 1;
  }
  return {
    own,
    ...normalizeOutsideContext(outsideMap, sizes),
  };
}

function inspectOutsideGroup(count, groupSize, sRight, sLeft) {
  const maxOpp = Math.max(sRight, sLeft);
  const canForm = count >= groupSize && maxOpp >= groupSize;
  const rightCan = count >= groupSize && sRight >= groupSize;
  const leftCan = count >= groupSize && sLeft >= groupSize;
  const minRight = Math.max(0, count - sLeft);
  const minLeft = Math.max(0, count - sRight);
  const rightMust = rightCan && minRight >= groupSize;
  const leftMust = leftCan && minLeft >= groupSize;
  const maxWithoutGroup =
    Math.min(sRight, groupSize - 1) + Math.min(sLeft, groupSize - 1);
  const guaranteed = canForm && count > maxWithoutGroup;

  let owner = '已无';
  if (guaranteed) {
    if (rightMust && leftMust) owner = '对手(两家均有)';
    else if (rightMust) owner = '右家';
    else if (leftMust) owner = '左家';
    else owner = '对手(未明)';
  } else if (canForm) {
    owner = '不确定是否成组';
  }

  let sideHint = '';
  if (canForm) {
    if (rightMust && leftMust) {
      sideHint = '两家剩余张数下界均迫使各持至少一组';
    } else if (rightMust && leftCan) {
      sideHint = `左家仅${sLeft}张，右家必持至少${minRight}张（左家也可能有）`;
    } else if (leftMust && rightCan) {
      sideHint = `右家仅${sRight}张，左家必持至少${minLeft}张（右家也可能有）`;
    } else if (rightMust && !leftCan) {
      sideHint = sLeft === 0 ? '左家已0张，外牌全在右家' : `左家仅${sLeft}张不足以成组，必在右家`;
    } else if (leftMust && !rightCan) {
      sideHint = sRight === 0 ? '右家已0张，外牌全在左家' : `右家仅${sRight}张不足以成组，必在左家`;
    } else if (rightCan && !leftCan) {
      sideHint = `仅右家容量(${sRight}张)足够成组，但左家(${sLeft}张)可能分走拆分`;
    } else if (leftCan && !rightCan) {
      sideHint = `仅左家容量(${sLeft}张)足够成组，但右家(${sRight}张)可能分走拆分`;
    } else if (guaranteed) {
      sideHint = `右家${sRight}张、左家${sLeft}张均可能持有，无法定位左右`;
    } else {
      sideHint = `两家均有容量(${sRight}张/${sLeft}张)，外牌可能拆分`;
    }
  }

  return {
    canForm,
    guaranteed,
    rightCan,
    leftCan,
    rightMust,
    leftMust,
    minRight,
    minLeft,
    owner,
    sideHint,
  };
}

function analyzeCategory(kind, label, groupSize, ctx) {
  const { own, out, sRight, sLeft } = ctx;
  const maxRankLimit = groupSize === 1 ? 15 : 14;

  let myMax = null;
  for (let r = maxRankLimit; r >= 3; r -= 1) {
    if (own[r] >= groupSize) {
      myMax = r;
      break;
    }
  }

  let outPossibleMax = null;
  let outGuaranteedMax = null;
  const outInfoByRank = {};
  for (let r = maxRankLimit; r >= 3; r -= 1) {
    if (out[r] < groupSize) continue;
    const info = inspectOutsideGroup(out[r], groupSize, sRight, sLeft);
    outInfoByRank[r] = info;
    if (info.canForm && outPossibleMax === null) outPossibleMax = r;
    if (info.guaranteed && outGuaranteedMax === null) outGuaranteedMax = r;
  }

  const uncertainRanks = [];
  const guaranteedFloorRank =
    myMax !== null && outGuaranteedMax !== null
      ? Math.max(myMax, outGuaranteedMax)
      : myMax ?? outGuaranteedMax;

  for (let r = maxRankLimit; r >= 3; r -= 1) {
    if (guaranteedFloorRank !== null && r <= guaranteedFloorRank) break;
    const info = outInfoByRank[r];
    if (info && info.canForm && !info.guaranteed) uncertainRanks.push(r);
  }

  let floorOwner = '已无';
  if (guaranteedFloorRank !== null) {
    if (myMax === guaranteedFloorRank && outGuaranteedMax === guaranteedFloorRank) {
      floorOwner = '我并列';
    } else if (myMax === guaranteedFloorRank) {
      floorOwner = '我';
    } else {
      floorOwner = outInfoByRank[guaranteedFloorRank]?.owner || '对手(未明)';
    }
  }

  let maxRank = null;
  let owner = '已无';
  let certainty = '确定';
  let guaranteed = true;
  let detail = '';

  if (myMax === null && outPossibleMax === null) {
    maxRank = null;
    owner = '已无';
    certainty = '确定';
    guaranteed = true;
    detail = `我手牌与外牌均无法组成${label}（右家${sRight}张、左家${sLeft}张）。`;
  } else if (myMax !== null && (outPossibleMax === null || myMax > outPossibleMax)) {
    maxRank = myMax;
    owner = '我';
    certainty = '确定';
    guaranteed = true;
    const higherNote =
      groupSize > 1
        ? `更高点数外牌数量或对手余牌(右${sRight}/左${sLeft})均不足成${label}`
        : '外牌已无更高单张';
    detail = `我持最大${label}${fmtRank(myMax)}（确定独大）；${higherNote}。`;
  } else if (myMax !== null && outPossibleMax === myMax) {
    maxRank = myMax;
    const tieInfo = outInfoByRank[myMax];
    if (tieInfo.guaranteed) {
      owner = '我并列';
      certainty = '确定';
      guaranteed = true;
      detail = `我持${label}${fmtRank(myMax)}，外牌另剩${out[myMax]}张${fmtRank(myMax)}（${tieInfo.owner}必成组，${tieInfo.sideHint}），与我并列最大。`;
    } else {
      owner = '可能并列';
      certainty = '不确定';
      guaranteed = false;
      detail = `我持${label}${fmtRank(myMax)}，外牌另剩${out[myMax]}张${fmtRank(myMax)}（${tieInfo.sideHint}）；对手可能成${label}与我并列，若外牌拆分则我独大。`;
    }
  } else {
    maxRank = outPossibleMax;
    const topInfo = outInfoByRank[outPossibleMax];
    if (topInfo.guaranteed) {
      owner = topInfo.owner;
      certainty = '确定';
      guaranteed = true;
      detail = `外牌剩${out[outPossibleMax]}张${fmtRank(outPossibleMax)}，必成最大${label}，归属${topInfo.owner}（${topInfo.sideHint}）${myMax !== null ? `；我方最大仅${fmtRank(myMax)}` : '；我方无此牌型'}。`;
    } else {
      owner = '不确定是否成组';
      certainty = '不确定';
      guaranteed = false;
      const candText = uncertainRanks.map((r) => `${fmtRank(r)}(外${out[r]}张)`).join('、');
      const floorText =
        guaranteedFloorRank !== null
          ? `若外牌均拆分，保底最大为${fmtRank(guaranteedFloorRank)}（${floorOwner}）`
          : `若外牌均拆分，场上可能已无${label}`;
      detail = `最高可能${label}为${fmtRank(outPossibleMax)}，但外牌未必集中（${topInfo.sideHint}）；待定高点：${candText}。${floorText}。`;
    }
  }

  if (groupSize === 3 && maxRank === 14 && TRIPLE_A_RULES.isBomb) {
    detail += '（注：当前规则下三A属炸弹。）';
  }

  const maxRankLabel = fmtRank(maxRank);
  let shortText = '已无';
  if (owner === '我') shortText = `${maxRankLabel}·我`;
  else if (owner === '右家') shortText = `${maxRankLabel}·右家`;
  else if (owner === '左家') shortText = `${maxRankLabel}·左家`;
  else if (owner === '对手(未明)') shortText = `${maxRankLabel}·对手未明`;
  else if (owner === '对手(两家均有)') shortText = `${maxRankLabel}·两家均有`;
  else if (owner === '我并列') shortText = `${maxRankLabel}·我并列`;
  else if (owner === '可能并列') shortText = `${maxRankLabel}·我(可能并列)`;
  else if (owner === '不确定是否成组') shortText = `${maxRankLabel}·可能拆开`;

  return {
    kind,
    label,
    groupSize,
    maxRank,
    maxRankLabel,
    myMax,
    outPossibleMax,
    outGuaranteedMax,
    owner,
    certainty,
    guaranteed,
    shortText,
    detail,
    uncertainRanks,
    floorRank: guaranteedFloorRank,
    floorOwner,
  };
}

function analyzeBombThreats(ctx) {
  const { out, sRight, sLeft } = ctx;
  const items = [];

  if (TRIPLE_A_RULES.isBomb && out[14] >= 3) {
    const info = inspectOutsideGroup(out[14], 3, sRight, sLeft);
    if (info.canForm) {
      items.push({
        rank: 14,
        rankLabel: fmtRank(14),
        count: out[14],
        needed: 3,
        guaranteed: info.guaranteed,
        owner: info.owner,
        note: `外牌3张A（${info.guaranteed ? `确定在${info.owner}` : info.sideHint}）`,
      });
    }
  }

  for (let r = 13; r >= 3; r -= 1) {
    if (out[r] < 4) continue;
    const info = inspectOutsideGroup(out[r], 4, sRight, sLeft);
    if (info.canForm) {
      items.push({
        rank: r,
        rankLabel: fmtRank(r),
        count: out[r],
        needed: 4,
        guaranteed: info.guaranteed,
        owner: info.owner,
        note: `外牌4张${fmtRank(r)}（${info.guaranteed ? `确定在${info.owner}` : info.sideHint}）`,
      });
    }
  }

  const possibleRanks = items.map((item) => item.rank);
  const guaranteedRanks = items.filter((item) => item.guaranteed).map((item) => item.rank);
  const hasThreat = items.length > 0;
  const guaranteed = guaranteedRanks.length > 0;

  let summary = '无外炸威胁';
  if (hasThreat) {
    const rankList = items
      .map((item) => `${item.rankLabel}${item.guaranteed ? '(必有)' : ''}`)
      .join('、');
    summary = `防外炸：${rankList}`;
  }

  return {
    hasThreat,
    guaranteed,
    possibleRanks,
    guaranteedRanks,
    items,
    summary,
  };
}

function formatMoveLabel(type, len, high) {
  const hi = fmtRank(high);
  if (type === '单张') return { coreLabel: hi, label: `单${hi}` };
  if (type === '对子') return { coreLabel: hi, label: `对${hi}` };
  if (type === '三张') return { coreLabel: hi, label: `三${hi}` };
  if (type === '三带一') return { coreLabel: hi, label: `三带一(${hi})` };
  if (type === '三带二') return { coreLabel: hi, label: `三带二(${hi})` };
  if (type === '顺子') {
    const lo = fmtRank(high - len + 1);
    return { coreLabel: `${lo}-${hi}`, label: `${len}顺(${lo}-${hi})` };
  }
  if (type === '连对') {
    const pairs = Math.floor(len / 2);
    const lo = fmtRank(high - pairs + 1);
    return { coreLabel: `${lo}-${hi}`, label: `${pairs}连对(${lo}-${hi})` };
  }
  if (type === '飞机') {
    const wings = len % 5 === 0 ? Math.floor(len / 5) : Math.floor(len / 3);
    const lo = fmtRank(high - wings + 1);
    return { coreLabel: `${lo}-${hi}`, label: `${wings}飞机(${lo}-${hi})` };
  }
  if (type === '炸弹') {
    return { coreLabel: hi, label: high === 14 && len === 3 ? '三A炸' : `炸弹(${hi})` };
  }
  return { coreLabel: hi, label: `${type}(${hi})` };
}

export function checkOpponentCanBeat(rep, ctx) {
  const normalized =
    ctx &&
    ctx.out &&
    typeof ctx.outsideTotal === 'number' &&
    typeof ctx.maxOppSize === 'number'
      ? ctx
      : normalizeOutsideContext(ctx?.outsideMap ?? ctx?.out ?? ctx, ctx?.sizes);
  const { out, outsideTotal, maxOppSize } = normalized;
  const type = rep?.type;
  const len = Number(rep?.length ?? rep?.cards?.length ?? 0);
  const high = Number(rep?.high);

  if (maxOppSize < len) {
    return { canBeat: false, reason: `两家最多仅剩${maxOppSize}张，不足${len}张` };
  }

  if (type === '单张') {
    for (let r = 15; r > high; r -= 1) {
      if (out[r] >= 1) {
        return { canBeat: true, reason: `外牌仍有更高单张${fmtRank(r)}` };
      }
    }
    return { canBeat: false, reason: '外牌已无更高单张' };
  }

  if (type === '对子') {
    for (let r = 14; r > high; r -= 1) {
      if (out[r] >= 2) {
        return { canBeat: true, reason: `外牌剩${out[r]}张${fmtRank(r)}，可能凑出更大对子` };
      }
    }
    return { canBeat: false, reason: '外牌无更高点数达到2张' };
  }

  if (type === '三张') {
    const maxTriple = TRIPLE_A_RULES.canBeTriple || !TRIPLE_A_RULES.isBomb ? 14 : 13;
    for (let r = maxTriple; r > high; r -= 1) {
      if (out[r] >= 3) {
        return { canBeat: true, reason: `外牌剩${out[r]}张${fmtRank(r)}，可能凑出更大三张` };
      }
    }
    return { canBeat: false, reason: '外牌无更高点数达到3张' };
  }

  if (type === '三带一') {
    return { canBeat: false, reason: '三带一仅限领出收尾，跟牌阶段无法用同牌型压制' };
  }

  if (type === '三带二') {
    if (outsideTotal < 5) {
      return { canBeat: false, reason: '外牌总数不足5张' };
    }
    for (let r = 14; r > high; r -= 1) {
      if (out[r] >= 3 && outsideTotal - out[r] >= 2) {
        return { canBeat: true, reason: `外牌剩${out[r]}张${fmtRank(r)}且另有${outsideTotal - out[r]}张不同点数余牌，可能出更大三带二` };
      }
    }
    return { canBeat: false, reason: '外牌无更高三张或不同点数带牌不足2张' };
  }

  if (type === '顺子') {
    for (let end = 14; end > high; end -= 1) {
      const start = end - len + 1;
      if (start < 3) break;
      let ok = true;
      for (let r = start; r <= end; r += 1) {
        if (out[r] < 1) {
          ok = false;
          break;
        }
      }
      if (ok) {
        return {
          canBeat: true,
          reason: `外牌可覆盖更高${len}顺${fmtRank(start)}-${fmtRank(end)}`,
        };
      }
    }
    return { canBeat: false, reason: `外牌无法凑出高于${fmtRank(high)}的${len}张顺子` };
  }

  if (type === '连对') {
    const pairs = Math.floor(len / 2);
    for (let end = 14; end > high; end -= 1) {
      const start = end - pairs + 1;
      if (start < 3) break;
      let ok = true;
      for (let r = start; r <= end; r += 1) {
        if (out[r] < 2) {
          ok = false;
          break;
        }
      }
      if (ok) {
        return {
          canBeat: true,
          reason: `外牌可凑出更高${pairs}连对${fmtRank(start)}-${fmtRank(end)}`,
        };
      }
    }
    return { canBeat: false, reason: `外牌无法凑出高于${fmtRank(high)}的${pairs}连对` };
  }

  if (type === '飞机') {
    const hasWings = len % 5 === 0;
    const count = hasWings ? Math.floor(len / 5) : Math.floor(len / 3);
    const wingsNeeded = hasWings ? count * 2 : 0;
    for (let end = 14; end > high; end -= 1) {
      const start = end - count + 1;
      if (start < 3) break;
      let bodyOk = true;
      let bodyTotalOut = 0;
      for (let r = start; r <= end; r += 1) {
        if (out[r] < 3) {
          bodyOk = false;
          break;
        }
        bodyTotalOut += out[r];
      }
      if (!bodyOk) continue;
      const nonBodyCount = outsideTotal - bodyTotalOut;
      if (nonBodyCount >= wingsNeeded) {
        return {
          canBeat: true,
          reason: `外牌可凑出更高${count}飞机${fmtRank(start)}-${fmtRank(end)}且非机身副牌够${wingsNeeded}张`,
        };
      }
    }
    return {
      canBeat: false,
      reason: `外牌无法凑出高于${fmtRank(high)}的${count}飞机（含非机身副牌约束）`,
    };
  }

  if (type === '炸弹') {
    if (TRIPLE_A_RULES.isBomb && high < 14 && out[14] >= 3 && maxOppSize >= 3) {
      return { canBeat: true, reason: '外牌可能存在三A炸弹' };
    }
    for (let r = 13; r > high; r -= 1) {
      if (out[r] >= 4 && maxOppSize >= 4) {
        return { canBeat: true, reason: `外牌4张${fmtRank(r)}可能成更大炸弹` };
      }
    }
    return { canBeat: false, reason: '外牌已无更大炸弹' };
  }

  return { canBeat: true, reason: '未支持牌型' };
}

function analyzeDominantMoves(hand, ctx, bombThreats) {
  if (!hand || !hand.length) {
    return { dominant: [], nonDominant: [], dominantSummary: '无手牌' };
  }

  let allMoves = [];
  try {
    allMoves = moves(hand, null) || [];
  } catch {
    allMoves = [];
  }

  const repsByKey = new Map();
  for (const m of allMoves) {
    if (!m || !SUPPORTED_TYPES.has(m.type) || !Array.isArray(m.cards)) continue;
    const len = m.cards.length;
    const key = m.type === '炸弹' ? '炸弹' : `${m.type}:${len}`;
    const prev = repsByKey.get(key);
    if (!prev || m.high > prev.high) {
      repsByKey.set(key, {
        key,
        type: m.type,
        length: len,
        high: m.high,
      });
    }
  }

  const reps = Array.from(repsByKey.values()).sort((a, b) => {
    const pDiff = (TYPE_PRIORITY[b.type] || 0) - (TYPE_PRIORITY[a.type] || 0);
    if (pDiff !== 0) return pDiff;
    if (b.length !== a.length) return b.length - a.length;
    return b.high - a.high;
  });

  const dominant = [];
  const nonDominant = [];

  for (const rep of reps) {
    const { coreLabel, label } = formatMoveLabel(rep.type, rep.length, rep.high);
    const check = checkOpponentCanBeat(rep, ctx);
    const isBomb = rep.type === '炸弹';
    const item = {
      key: rep.key,
      type: rep.type,
      length: rep.length,
      high: rep.high,
      highLabel: fmtRank(rep.high),
      coreLabel,
      label,
      reason: check.reason,
      bombThreat: !isBomb && bombThreats.hasThreat,
      bombRanks: !isBomb ? bombThreats.possibleRanks.slice() : [],
    };
    if (!check.canBeat) dominant.push(item);
    else nonDominant.push(item);
  }

  let dominantSummary = '无明大';
  if (dominant.length === 1) {
    dominantSummary = `${dominant[0].label}${dominant[0].bombThreat ? '·防炸' : ''}`;
  } else if (dominant.length === 2) {
    const anyThreat = dominant.some((d) => d.bombThreat);
    dominantSummary = `${dominant[0].label}/${dominant[1].label}${anyThreat ? '·防炸' : ''}`;
  } else if (dominant.length >= 3) {
    const anyThreat = dominant.some((d) => d.bombThreat);
    dominantSummary = `${dominant[0].label}等${dominant.length}项${anyThreat ? '·防炸' : ''}`;
  }

  return { dominant, nonDominant, dominantSummary };
}

export function analyzeTable(hand, outsideMap, sizes) {
  const ctx = normalizeCounts(hand, outsideMap, sizes);
  const single = analyzeCategory('single', '单张', 1, ctx);
  const pair = analyzeCategory('pair', '对子', 2, ctx);
  const triple = analyzeCategory('triple', '三张', 3, ctx);
  const bombThreats = analyzeBombThreats(ctx);
  const { dominant, nonDominant, dominantSummary } = analyzeDominantMoves(
    hand,
    ctx,
    bombThreats
  );

  return {
    sizes: [ctx.sRight, ctx.sLeft],
    outsideTotal: ctx.outsideTotal,
    maxOppSize: ctx.maxOppSize,
    single,
    pair,
    triple,
    dominant,
    nonDominant,
    bombThreats,
    dominantSummary,
  };
}

function ownerOptionText(rankNum, owner) {
  if (owner === '已无' || rankNum == null) return '已无（场上不再可能成组）';
  const r = fmtRank(rankNum);
  const map = {
    我: `${r}，归属：我（确定）`,
    右家: `${r}，归属：右家（确定）`,
    左家: `${r}，归属：左家（确定）`,
    '对手(未明)': `${r}，归属：对手未明（确定存在）`,
    '对手(两家均有)': `${r}，归属：两家对手均有（确定）`,
    我并列: `${r}，归属：我与对手并列（确定）`,
    可能并列: `${r}，归属：我持此点，对手可能并列（不确定）`,
    不确定是否成组: `${r}，归属：不确定是否成组（外牌可能拆分）`,
  };
  return map[owner] || `${r}，归属：${owner}`;
}

function buildUniqueOptions(correct, distractors) {
  const result = [correct];
  const usedValues = new Set([correct.value]);
  const usedLabels = new Set([correct.label]);

  for (const item of distractors) {
    if (result.length >= 4) break;
    if (!item || !item.label || !item.value) continue;
    if (usedValues.has(item.value) || usedLabels.has(item.label)) continue;
    usedValues.add(item.value);
    usedLabels.add(item.label);
    result.push(item);
  }

  return shuffle(result);
}

function buildCategoryQuiz(analysis, topic) {
  const cat = analysis?.[topic];
  if (!cat) return null;

  const [sRight, sLeft] = analysis.sizes;
  const maxLimit = cat.groupSize === 1 ? 15 : 14;
  const question = `当前右家剩${sRight}张、左家剩${sLeft}张。仅按我手牌与已出牌推理，当前最大的${cat.label}点数及归属最准确的是？`;

  const correctValue = `${cat.maxRank ?? 'none'}|${cat.owner}`;
  const correct = {
    value: correctValue,
    label: ownerOptionText(cat.maxRank, cat.owner),
  };

  const distractors = [];
  const pushDist = (r, owner) => {
    const val = `${r ?? 'none'}|${owner}`;
    distractors.push({ value: val, label: ownerOptionText(r, owner) });
  };

  if (cat.maxRank !== null) {
    const r = cat.maxRank;
    if (cat.owner === '我') {
      pushDist(r, '我并列');
      if (cat.groupSize > 1) pushDist(r, '可能并列');
      if (r < maxLimit) pushDist(r + 1, cat.groupSize > 1 ? '不确定是否成组' : '对手(未明)');
      if (r > 3) pushDist(r - 1, '我');
      pushDist(r, '对手(未明)');
    } else if (cat.owner === '对手(未明)' || cat.owner === '对手(两家均有)') {
      pushDist(r, '右家');
      pushDist(r, '左家');
      if (cat.groupSize > 1) pushDist(r, '不确定是否成组');
      if (cat.myMax !== null && cat.myMax !== r) pushDist(cat.myMax, '我');
      pushDist(r, '我并列');
    } else if (cat.owner === '右家' || cat.owner === '左家') {
      pushDist(r, '对手(未明)');
      pushDist(r, cat.owner === '右家' ? '左家' : '右家');
      if (cat.groupSize > 1) pushDist(r, '不确定是否成组');
      if (cat.myMax !== null && cat.myMax !== r) pushDist(cat.myMax, '我');
    } else if (cat.owner === '我并列') {
      pushDist(r, '我');
      pushDist(r, '可能并列');
      pushDist(r, '对手(未明)');
      if (r < maxLimit) pushDist(r + 1, '对手(未明)');
    } else if (cat.owner === '可能并列') {
      pushDist(r, '我');
      pushDist(r, '我并列');
      pushDist(r, '不确定是否成组');
      pushDist(r, '对手(未明)');
    } else if (cat.owner === '不确定是否成组') {
      pushDist(r, '对手(未明)');
      if (cat.floorRank !== null && cat.floorRank !== r) {
        pushDist(cat.floorRank, cat.floorOwner);
      }
      if (cat.myMax !== null && cat.myMax !== r) pushDist(cat.myMax, '我');
      pushDist(r, '右家');
      pushDist(null, '已无');
    }
  } else {
    pushDist(maxLimit, cat.groupSize > 1 ? '不确定是否成组' : '对手(未明)');
    pushDist(maxLimit - 1, '对手(未明)');
    pushDist(maxLimit - 1, '我');
    pushDist(maxLimit - 2, '右家');
  }

  const fallbackRanks = [maxLimit, maxLimit - 1, maxLimit - 2, 11, 10, 9];
  const fallbackOwners =
    cat.groupSize === 1
      ? ['对手(未明)', '我', '右家', '左家', '我并列']
      : ['不确定是否成组', '对手(未明)', '我', '可能并列', '已无'];
  for (const fr of fallbackRanks) {
    for (const fo of fallbackOwners) {
      if (distractors.length >= 10) break;
      pushDist(fo === '已无' ? null : fr, fo);
    }
  }

  const options = buildUniqueOptions(correct, distractors);
  const weight =
    cat.owner === '不确定是否成组' || cat.owner === '可能并列' || cat.owner === '我并列'
      ? 1.5
      : cat.owner === '已无'
        ? 0.9
        : 1.25;

  return {
    key: `insight-${topic}-${cat.maxRank ?? 'none'}-${cat.owner}`,
    weight,
    question,
    options,
    answer: correct.value,
    explain: cat.detail,
  };
}

function buildDominantQuiz(analysis) {
  if (!analysis) return null;
  const [sRight, sLeft] = analysis.sizes;
  const { dominant, nonDominant, bombThreats } = analysis;

  if (dominant.length > 0 && nonDominant.length >= 2) {
    const preferred = dominant.filter((d) => !(d.type === '单张' && d.high === 15));
    const pool = preferred.length ? preferred : dominant;
    const chosen = pool[Math.floor(Math.random() * pool.length)];

    const question = `当前右家剩${sRight}张、左家剩${sLeft}张。按“同型同长度无人能更大（炸弹另计）”，我手中以下哪项属于明大牌型？`;
    const correct = { value: chosen.key, label: chosen.label };
    const distractors = shuffle(nonDominant)
      .slice(0, 3)
      .map((item) => ({ value: item.key, label: item.label }));
    distractors.push({ value: 'none', label: '以上均非明大牌型' });

    const options = buildUniqueOptions(correct, distractors);
    const chosenBombNote = chosen.bombThreat
      ? `（注：${bombThreats.summary}）`
      : '（且无外炸威胁）';
    const counterExamples = distractors
      .filter((d) => d.value !== 'none')
      .map((d) => {
        const ref = nonDominant.find((n) => n.key === d.value);
        return ref ? `${ref.label}：${ref.reason}` : '';
      })
      .filter(Boolean)
      .slice(0, 2)
      .join('；');

    return {
      key: `insight-dominant-pick-${chosen.key}-${dominant.length}`,
      weight: 1.5,
      question,
      options,
      answer: correct.value,
      explain: `${chosen.label}为明大：${chosen.reason}${chosenBombNote}。${counterExamples ? `其余选项非明大：${counterExamples}。` : ''}`,
    };
  }

  if (dominant.length === 0 && nonDominant.length >= 3) {
    const question = `当前右家剩${sRight}张、左家剩${sLeft}张。按“同型同长度无人能更大（炸弹另计）”，我手中以下哪项属于明大牌型？`;
    const correct = { value: 'none', label: '当前手中无任何明大牌型' };
    const distractors = shuffle(nonDominant)
      .slice(0, 3)
      .map((item) => ({ value: item.key, label: item.label }));
    const options = buildUniqueOptions(correct, distractors);
    const reasons = nonDominant
      .slice(0, 3)
      .map((item) => `${item.label}（${item.reason}）`)
      .join('；');

    return {
      key: `insight-dominant-none-${nonDominant.length}`,
      weight: 1.2,
      question,
      options,
      answer: correct.value,
      explain: `当前手中所有牌型对手均可能出更大同型：${reasons}。${bombThreats.summary}。`,
    };
  }

  const hasDom = dominant.length > 0;
  const hasBomb = bombThreats.hasThreat;
  const topLabels = hasDom
    ? dominant
        .slice(0, 2)
        .map((d) => d.label)
        .join('、')
    : nonDominant
        .slice(0, 2)
        .map((d) => d.label)
        .join('、') || '核心牌型';

  const question = `当前右家剩${sRight}张、左家剩${sLeft}张。关于我方当前“同型明大”与外炸风险，哪项判断最准确？`;
  const correctValue = `${hasDom ? 'dom' : 'nodom'}|${hasBomb ? 'bomb' : 'nobomb'}`;
  const matrix = [
    {
      value: 'dom|bomb',
      label: `有明大（如${topLabels}），但仍需防外炸`,
    },
    {
      value: 'dom|nobomb',
      label: `有明大（如${topLabels}），且无外炸威胁`,
    },
    {
      value: 'nodom|bomb',
      label: '当前无明大牌型，且需防外炸',
    },
    {
      value: 'nodom|nobomb',
      label: '当前无明大牌型，但无外炸威胁',
    },
  ];
  const correct = matrix.find((m) => m.value === correctValue) || matrix[0];
  const distractors = matrix.filter((m) => m.value !== correct.value);
  const options = buildUniqueOptions(correct, distractors);

  const domDetail = hasDom
    ? `我方明大牌型：${dominant.map((d) => `${d.label}（${d.reason}）`).join('；')}。`
    : '我方当前无同型必大牌型。';

  return {
    key: `insight-dominant-matrix-${correctValue}-${dominant.length}`,
    weight: 1.3,
    question,
    options,
    answer: correct.value,
    explain: `${domDetail}${bombThreats.summary}。`,
  };
}

export function buildInsightQuizByTopic(analysis, topic) {
  if (!analysis) return null;
  if (topic === 'single' || topic === 'pair' || topic === 'triple') {
    return buildCategoryQuiz(analysis, topic);
  }
  if (topic === 'dominant') {
    return buildDominantQuiz(analysis);
  }
  return null;
}

export function buildInsightQuizzes(analysis) {
  if (!analysis) return [];
  const topics = ['single', 'pair', 'triple', 'dominant'];
  const list = [];
  for (const topic of topics) {
    const q = buildInsightQuizByTopic(analysis, topic);
    if (q) list.push(q);
  }
  return list;
}

function toneClassForOwner(owner) {
  if (owner === '我' || owner === '我并列') return 'is-mine';
  if (owner === '不确定是否成组' || owner === '可能并列') return 'is-uncertain';
  if (owner === '已无') return 'is-none';
  return 'is-opp';
}

export function renderInsightBar(container, analysis, onTriggerQuiz) {
  if (!container || !analysis) return;

  let st = containerStates.get(container);
  if (!st) {
    st = { onTriggerQuiz: null, masked: false };
    containerStates.set(container, st);
    const syncCounterTitles = (isMasked) => {
      const root = container.parentElement || document;
      const cells = root.querySelectorAll('.counter-cell');
      cells.forEach((cell) => {
        if (isMasked) {
          if (cell.hasAttribute('title')) {
            cell.setAttribute('data-insight-title', cell.getAttribute('title') || '');
            cell.removeAttribute('title');
          }
        } else if (cell.hasAttribute('data-insight-title')) {
          cell.setAttribute('title', cell.getAttribute('data-insight-title') || '');
          cell.removeAttribute('data-insight-title');
        }
      });
    };
    const applyMaskState = (currentState) => {
      const isMasked = Boolean(currentState && currentState.masked);
      container.classList.toggle('is-insight-masked', isMasked);
      const maskBtn = container.querySelector('[data-insight-mask]');
      if (maskBtn) {
        maskBtn.textContent = isMasked ? '看答案' : '遮答案';
        maskBtn.setAttribute('aria-pressed', isMasked ? 'true' : 'false');
      }
      if (isMasked) {
        const detailsEl = container.querySelector('.insight-details');
        if (detailsEl) detailsEl.open = false;
      }
      syncCounterTitles(isMasked);
    };
    st.syncMask = () => applyMaskState(containerStates.get(container) || st);
    container.addEventListener('click', (event) => {
      const maskBtn = event.target.closest('[data-insight-mask]');
      if (maskBtn) {
        const current = containerStates.get(container);
        if (current) {
          current.masked = !current.masked;
          applyMaskState(current);
        }
        return;
      }
      const closeBtn = event.target.closest('[data-insight-close]');
      if (closeBtn) {
        const detailsEl = container.querySelector('.insight-details');
        if (detailsEl) detailsEl.open = false;
        return;
      }
      const quizBtn = event.target.closest('[data-insight-quiz]');
      if (quizBtn) {
        const detailsEl = container.querySelector('.insight-details');
        if (detailsEl) detailsEl.open = false;
        const topic = quizBtn.getAttribute('data-insight-quiz');
        const current = containerStates.get(container);
        if (current && typeof current.onTriggerQuiz === 'function') {
          current.onTriggerQuiz(topic);
        }
      }
    });
  }
  st.onTriggerQuiz = onTriggerQuiz;

  const { single, pair, triple, dominant, bombThreats, dominantSummary, sizes } = analysis;
  const domTone = dominant.length
    ? dominant.some((d) => d.bombThreat)
      ? 'is-uncertain'
      : 'is-mine'
    : 'is-none';

  const dominantDetailHtml = dominant.length
    ? `<ul class="insight-dom-list">${dominant
        .map(
          (d) =>
            `<li><strong>${escapeHtml(d.label)}</strong><span class="insight-dom-meta">${escapeHtml(d.reason)}${
              d.bombThreat
                ? ` · <em class="insight-risk-tag">防炸:${escapeHtml(d.bombRanks.map(fmtRank).join('/'))}</em>`
                : ' · <em class="insight-safe-tag">无外炸</em>'
            }</span></li>`
        )
        .join('')}</ul>`
    : '<p class="insight-empty">当前手牌暂无“同型同长度无人能更大”的明大牌型。</p>';

  const bombDetailHtml = bombThreats.hasThreat
    ? `<ul class="insight-bomb-list">${bombThreats.items
        .map((b) => `<li>${escapeHtml(b.note)}</li>`)
        .join('')}</ul>`
    : '<p class="insight-safe-note">外牌数量或对手容量均不足以凑出炸弹，当前无外炸威胁。</p>';

  container.innerHTML = `
    <div class="insight-chips" role="group" aria-label="局势明大快捷测验">
      <button type="button" class="insight-chip ${toneClassForOwner(single.owner)}" data-insight-quiz="single" title="点击出题：单张最大训练" aria-label="单张最大训练">
        <span class="insight-tag">单</span>
        <span class="insight-val">${escapeHtml(single.shortText)}</span>
        <span class="insight-cue">测</span>
      </button>
      <button type="button" class="insight-chip ${toneClassForOwner(pair.owner)}" data-insight-quiz="pair" title="点击出题：对子最大训练" aria-label="对子最大训练">
        <span class="insight-tag">双</span>
        <span class="insight-val">${escapeHtml(pair.shortText)}</span>
        <span class="insight-cue">测</span>
      </button>
      <button type="button" class="insight-chip ${toneClassForOwner(triple.owner)}" data-insight-quiz="triple" title="点击出题：三张最大训练" aria-label="三张最大训练">
        <span class="insight-tag">三</span>
        <span class="insight-val">${escapeHtml(triple.shortText)}</span>
        <span class="insight-cue">测</span>
      </button>
      <button type="button" class="insight-chip insight-chip-dom ${domTone}" data-insight-quiz="dominant" title="点击出题：我方明大牌型训练" aria-label="明大牌型训练">
        <span class="insight-tag">明大</span>
        <span class="insight-val">${escapeHtml(dominantSummary)}</span>
        <span class="insight-cue">测</span>
      </button>
    </div>
    <button type="button" class="insight-mask-btn" data-insight-mask aria-pressed="false">遮答案</button>
    <details class="insight-details">
      <summary class="insight-summary-btn" aria-label="展开详细依据与外炸风险">依据</summary>
      <div class="insight-popover" role="region" aria-label="局势详细依据">
        <div class="insight-popover-head">
          <span>局势依据（右家${sizes[0]}张 / 左家${sizes[1]}张）</span>
          <button type="button" class="insight-close-btn" data-insight-close>收起</button>
        </div>
        <div class="insight-section">
          <div class="insight-row"><strong>单张：</strong><span>${escapeHtml(single.detail)}</span></div>
          <div class="insight-row"><strong>对子：</strong><span>${escapeHtml(pair.detail)}</span></div>
          <div class="insight-row"><strong>三张：</strong><span>${escapeHtml(triple.detail)}</span></div>
        </div>
        <div class="insight-section">
          <div class="insight-subhead">我方明大（按同型同长度）</div>
          ${dominantDetailHtml}
        </div>
        <div class="insight-section">
          <div class="insight-subhead">外炸风险 · ${escapeHtml(bombThreats.summary)}</div>
          ${bombDetailHtml}
        </div>
      </div>
    </details>
  `;
  if (st && typeof st.syncMask === 'function') st.syncMask();
}
