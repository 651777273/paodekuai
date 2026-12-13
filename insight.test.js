import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTable } from './insight.js';
import { deck } from './engine.js';

function makeHand(ranks) {
  const pool = deck();
  return ranks.map((r) => {
    const idx = pool.findIndex((c) => c.r === r);
    assert.notEqual(idx, -1, `牌库中缺少点数 ${r}`);
    return pool.splice(idx, 1)[0];
  });
}

test('外牌2张A可能拆开，对子归属应为不确定是否成组', () => {
  const hand = makeHand([13, 13, 5]);
  const res = analyzeTable(hand, { 14: 2, 7: 1 }, [2, 1]);
  assert.equal(res.pair.myMax, 13);
  assert.equal(res.pair.outPossibleMax, 14);
  assert.equal(res.pair.maxRank, 14);
  assert.equal(res.pair.owner, '不确定是否成组');
});

test('外牌3张A必有对子（抽屉原理），对子归属对手(未明)', () => {
  const hand = makeHand([13, 13, 4]);
  const res = analyzeTable(hand, { 14: 3, 6: 2 }, [3, 2]);
  assert.equal(res.pair.myMax, 13);
  assert.equal(res.pair.outPossibleMax, 14);
  assert.equal(res.pair.maxRank, 14);
  assert.equal(res.pair.owner, '对手(未明)');
});

test('手牌KKK对比外牌AAA：双方均可成三张时为不确定是否成组', () => {
  const hand = makeHand([13, 13, 13, 3, 4]);
  const res = analyzeTable(hand, { 14: 3, 8: 2 }, [3, 2]);
  assert.equal(res.triple.myMax, 13);
  assert.equal(res.triple.outPossibleMax, 14);
  assert.equal(res.triple.maxRank, 14);
  assert.equal(res.triple.owner, '不确定是否成组');
});

test('两家剩余张数均不足2张时，外牌无法成对，我方对子最大', () => {
  const hand = makeHand([12, 12, 3]);
  const res = analyzeTable(hand, { 14: 2 }, [1, 1]);
  assert.equal(res.pair.myMax, 12);
  assert.equal(res.pair.outPossibleMax, null);
  assert.equal(res.pair.maxRank, 12);
  assert.equal(res.pair.owner, '我');
});

test('手牌含单2时单张最大为我，且明大包含单张2', () => {
  const hand = makeHand([15, 7, 8]);
  const res = analyzeTable(hand, { 14: 2, 13: 2 }, [2, 2]);
  assert.equal(res.single.myMax, 15);
  assert.equal(res.single.maxRank, 15);
  assert.equal(res.single.owner, '我');
  const domSingle = res.dominant.find((d) => d.type === '单张' && d.high === 15);
  assert.ok(domSingle, '明大列表应包含单张2');
  assert.equal(domSingle.bombThreat, false);
});

test('手牌QQKKAA无更高连对时，明大包含连对', () => {
  const hand = makeHand([12, 12, 13, 13, 14, 14]);
  const res = analyzeTable(hand, { 9: 2, 10: 2, 11: 2 }, [3, 3]);
  const domConsecPair = res.dominant.find((d) => d.type === '连对' && d.high === 14);
  assert.ok(domConsecPair, '明大列表应包含高点为A的连对');
});

test('手牌10JQKA通天顺子时，明大包含顺子', () => {
  const hand = makeHand([10, 11, 12, 13, 14]);
  const res = analyzeTable(hand, { 6: 1, 7: 1, 8: 1, 9: 1, 10: 1 }, [5, 0]);
  const domStraight = res.dominant.find((d) => d.type === '顺子' && d.high === 14);
  assert.ok(domStraight, '明大列表应包含10JQKA明大顺子');
});

test('手牌飞机带够翅膀且外牌无更大飞机时，明大包含飞机', () => {
  const hand = makeHand([12, 12, 12, 13, 13, 13, 3, 4, 5, 6]);
  const res = analyzeTable(hand, { 7: 2, 8: 2, 9: 2 }, [3, 3]);
  const domPlane = res.dominant.find((d) => d.type.includes('飞机') && d.high === 13);
  assert.ok(domPlane, '明大列表应包含KKKQQQ飞机');
});

test('外牌存在4张同点数且有人手牌>=4时，触发炸弹风险', () => {
  const hand = makeHand([15, 14, 14]);
  const res = analyzeTable(hand, { 10: 4, 5: 2 }, [4, 2]);
  assert.equal(res.bombThreats.hasThreat, true);
  const domSingle = res.dominant.find((d) => d.type === '单张' && d.high === 15);
  assert.ok(domSingle, '应包含单张2明大');
  assert.equal(domSingle.bombThreat, true);

  const safeRes = analyzeTable(hand, { 10: 4, 5: 2 }, [3, 3]);
  assert.equal(safeRes.bombThreats.hasThreat, false);
});

test('场上已无对子/三张时返回已无，仅右家有牌时单张归右家', () => {
  const hand = makeHand([9]);
  const res = analyzeTable(hand, { 15: 1 }, [1, 0]);
  assert.equal(res.single.maxRank, 15);
  assert.equal(res.single.owner, '右家');
  assert.equal(res.pair.maxRank, null);
  assert.equal(res.pair.owner, '已无');
  assert.equal(res.triple.maxRank, null);
  assert.equal(res.triple.owner, '已无');
});
