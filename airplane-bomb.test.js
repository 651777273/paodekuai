import test from 'node:test';
import assert from 'node:assert/strict';
import { deck, analyze, moves, beats, choose, coach, settleBomb, settle } from './engine.js';

function pick(ranks) {
  const pool = deck();
  const used = new Set();
  return ranks.map((r) => {
    const idx = pool.findIndex((c, i) => !used.has(i) && c.r === r);
    assert.notEqual(idx, -1, `牌池缺少点数 ${r}`);
    used.add(idx);
    return pool[idx];
  });
}

function synth(ranks) {
  const suits = ['♠', '♥', '♣', '♦'];
  const count = new Map();
  return ranks.map((r) => {
    const n = count.get(r) ?? 0;
    count.set(r, n + 1);
    const s = suits[n % 4];
    return { r, s, id: `${r}${s}` };
  });
}

test('飞机识别、长度与合法副牌（散牌、对子、含2、机身到A）', () => {
  const a10 = analyze(pick([3, 3, 3, 4, 4, 4, 6, 7, 8, 9]));
  assert.equal(a10?.type, '飞机');
  assert.equal(a10?.high, 4);
  assert.equal(a10?.cards.length, 10);

  const a10Pairs = analyze(pick([5, 5, 5, 6, 6, 6, 7, 7, 8, 8]));
  assert.equal(a10Pairs?.type, '飞机');
  assert.equal(a10Pairs?.high, 6);

  const a10With2 = analyze(pick([13, 13, 13, 14, 14, 14, 3, 4, 5, 15]));
  assert.equal(a10With2?.type, '飞机');
  assert.equal(a10With2?.high, 14);

  const a15 = analyze(pick([3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 7, 8, 9, 10, 11]));
  assert.equal(a15?.type, '飞机');
  assert.equal(a15?.high, 5);
  assert.equal(a15?.cards.length, 15);

  const a15Top = analyze(pick([12, 12, 12, 13, 13, 13, 14, 14, 14, 3, 3, 4, 4, 9, 15]));
  assert.equal(a15Top?.type, '飞机');
  assert.equal(a15Top?.high, 14);
  assert.equal(a15Top?.cards.length, 15);
});

test('非法飞机均返回 null（裸飞、缺牌、不连续、机身同点副牌、含2机身）', () => {
  assert.equal(analyze(pick([3, 3, 3, 4, 4, 4])), null);
  assert.equal(analyze(pick([3, 3, 3, 4, 4, 4, 5, 5, 5])), null);
  assert.equal(analyze(pick([3, 3, 3, 4, 4, 4, 6, 7])), null);
  assert.equal(analyze(pick([3, 3, 3, 4, 4, 4, 6, 7, 8])), null);
  assert.equal(analyze(pick([3, 3, 3, 4, 4, 4, 6, 7, 8, 9, 10])), null);
  assert.equal(analyze(pick([3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 7, 8, 9, 10])), null);
  assert.equal(analyze(pick([3, 3, 3, 5, 5, 5, 6, 7, 8, 9])), null);
  assert.equal(analyze(pick([3, 3, 3, 4, 4, 4, 6, 6, 6, 7, 8, 9, 10, 11, 12])), null);
  assert.equal(analyze(pick([3, 3, 3, 3, 4, 4, 4, 6, 7, 8])), null);
  assert.equal(analyze(pick([3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 6, 7, 8, 9, 10])), null);
  assert.equal(analyze(synth([14, 14, 14, 15, 15, 15, 3, 4, 5, 6])), null);
});

test('飞机比较：同长度比 high，跨长度不可压，炸弹可压飞机', () => {
  const air10Low = analyze(pick([3, 3, 3, 4, 4, 4, 6, 7, 8, 9]));
  const air10High = analyze(pick([4, 4, 4, 5, 5, 5, 6, 7, 8, 9]));
  const air15Low = analyze(pick([3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 7, 8, 9, 10, 11]));
  const air15High = analyze(pick([4, 4, 4, 5, 5, 5, 6, 6, 6, 7, 8, 9, 10, 11, 12]));
  const bomb3 = analyze(pick([3, 3, 3, 3]));

  assert.equal(beats(air10High, air10Low), true);
  assert.equal(beats(air10Low, air10High), false);
  assert.equal(beats(air10Low, air10Low), false);
  assert.equal(beats(air15High, air15Low), true);
  assert.equal(beats(air15Low, air15High), false);
  assert.equal(beats(air15High, air10Low), false);
  assert.equal(beats(air10High, air15Low), false);
  assert.equal(beats(bomb3, air10High), true);
  assert.equal(beats(bomb3, air15High), true);
  assert.equal(beats(air10High, bomb3), false);
  assert.equal(beats(air15High, bomb3), false);
});

test('moves 枚举首发与跟牌飞机及炸弹', () => {
  const leadHand = pick([3, 3, 3, 4, 4, 4, 6, 7, 8, 9, 10]);
  const leadPlanes = moves(leadHand, null).filter((m) => m.type === '飞机');
  assert.ok(leadPlanes.length > 0);
  assert.ok(leadPlanes.every((m) => m.cards.length === 10 && m.high === 4));

  const prev10 = analyze(pick([4, 4, 4, 5, 5, 5, 7, 8, 9, 10]));
  const followHand = pick([3, 3, 3, 6, 6, 6, 7, 7, 7, 8, 9, 10, 11]);
  const followMoves = moves(followHand, prev10);
  assert.ok(followMoves.length > 0);
  assert.ok(
    followMoves.every(
      (m) => m.type === '飞机' && m.cards.length === 10 && m.high === 7 && beats(m, prev10)
    )
  );

  assert.deepEqual(moves(pick([3, 3, 3, 4, 4, 4, 6, 7, 8, 9]), prev10), []);

  const bombFollow = moves(pick([3, 3, 3, 3, 6, 6, 6, 7, 7, 7, 8, 9, 10, 11]), prev10);
  assert.ok(bombFollow.some((m) => m.type === '飞机'));
  assert.ok(bombFollow.some((m) => m.type === '炸弹'));
  assert.ok(bombFollow.every((m) => beats(m, prev10)));

  const prev15 = analyze(pick([3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 7, 8, 9, 10, 11]));
  assert.deepEqual(moves(pick([7, 7, 7, 8, 8, 8, 3, 4, 5, 6]), prev15), []);
});

test('三档 AI 与 coach：有飞机必管、一手15张飞机出完', () => {
  const prev10 = analyze(pick([3, 3, 3, 4, 4, 4, 8, 9, 10, 11]));
  const beatHand = pick([5, 5, 5, 6, 6, 6, 7, 8, 9, 10, 12]);
  for (const level of [0, 1, 2]) {
    const m = choose(beatHand, prev10, level, [10, 10]);
    assert.ok(m, `level=${level} 有飞机必管`);
    assert.equal(m.type, '飞机');
    assert.equal(m.cards.length, 10);
    assert.equal(beats(m, prev10), true);
  }
  const cBeat = coach(beatHand, prev10, [10, 10]);
  assert.ok(cBeat?.move);
  assert.equal(cBeat.move.type, '飞机');
  assert.equal(beats(cBeat.move, prev10), true);
  assert.equal(typeof cBeat.reason, 'string');

  const hand15 = pick([3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 7, 8, 9, 10, 11]);
  for (const level of [0, 1, 2]) {
    const m = choose(hand15, null, level, [5, 5]);
    assert.ok(m, `level=${level} 应一手出完15张`);
    assert.equal(m.type, '飞机');
    assert.equal(m.cards.length, 15);
    assert.equal(m.high, 5);
  }
  const cFinish = coach(hand15, null, [5, 5]);
  assert.equal(cFinish?.move?.type, '飞机');
  assert.equal(cFinish?.move?.cards.length, 15);
});

test('settleBomb：守恒、封顶、可重复、并列、赢家非冠军', () => {
  assert.equal(typeof settle, 'function');

  const init = [500, 500, 500];
  const r1 = settleBomb(init, 0);
  assert.deepEqual(init, [500, 500, 500]);
  assert.deepEqual(r1.scores, [520, 490, 490]);
  assert.deepEqual(r1.delta, [20, -10, -10]);
  assert.equal(r1.over, false);
  assert.deepEqual(r1.leaders, [0]);
  assert.equal(r1.delta.reduce((a, b) => a + b, 0), 0);
  assert.equal(r1.scores.reduce((a, b) => a + b, 0), 1500);

  const cap = settleBomb([500, 5, 0], 0);
  assert.deepEqual(cap.scores, [505, 0, 0]);
  assert.deepEqual(cap.delta, [5, -5, 0]);
  assert.equal(cap.over, true);
  assert.deepEqual(cap.leaders, [0]);
  assert.equal(cap.delta.reduce((a, b) => a + b, 0), 0);

  const exactZero = settleBomb([500, 10, 500], 0);
  assert.deepEqual(exactZero.scores, [520, 0, 490]);
  assert.deepEqual(exactZero.delta, [20, -10, -10]);
  assert.equal(exactZero.over, true);

  const rep1 = settleBomb(r1.scores, 0);
  assert.deepEqual(rep1.scores, [540, 480, 480]);
  const rep2 = settleBomb(rep1.scores, 1);
  assert.deepEqual(rep2.scores, [530, 500, 470]);
  assert.equal(rep2.scores.reduce((a, b) => a + b, 0), 1500);
  assert.equal(rep2.over, false);
  assert.deepEqual(rep2.leaders, [0]);

  const tieAll = settleBomb([480, 510, 510], 0);
  assert.deepEqual(tieAll.scores, [500, 500, 500]);
  assert.equal(tieAll.over, false);
  assert.deepEqual([...tieAll.leaders].sort((a, b) => a - b), [0, 1, 2]);

  const tieOver = settleBomb([490, 510, 0], 0);
  assert.deepEqual(tieOver.scores, [500, 500, 0]);
  assert.deepEqual(tieOver.delta, [10, -10, 0]);
  assert.equal(tieOver.over, true);
  assert.deepEqual([...tieOver.leaders].sort((a, b) => a - b), [0, 1]);

  const notLeader = settleBomb([200, 800, 500], 0);
  assert.deepEqual(notLeader.scores, [220, 790, 490]);
  assert.deepEqual(notLeader.delta, [20, -10, -10]);
  assert.equal(notLeader.over, false);
  assert.deepEqual(notLeader.leaders, [1]);

  const notLeaderOver = settleBomb([200, 800, 5], 0);
  assert.deepEqual(notLeaderOver.scores, [215, 790, 0]);
  assert.deepEqual(notLeaderOver.delta, [15, -10, -5]);
  assert.equal(notLeaderOver.over, true);
  assert.deepEqual(notLeaderOver.leaders, [1]);
});
