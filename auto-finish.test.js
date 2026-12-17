import test from 'node:test';
import assert from 'node:assert/strict';
import { findFinishLead } from './auto-finish.js';
import { deck, analyze } from './engine.js';

const ALL_CARDS = deck();

function pick(...ranks) {
  const used = new Set();
  return ranks.map((r) => {
    const card = ALL_CARDS.find((c) => c.r === r && !used.has(c.id));
    assert.ok(card, `missing card for rank ${r}`);
    used.add(card.id);
    return card;
  });
}

function removeCards(hand, played) {
  const ids = new Set(played.map((c) => c.id));
  return hand.filter((c) => !ids.has(c.id));
}

test('single 2 then pair 33 finishes cleanly', () => {
  const hand = pick(15, 3, 3);
  const outsideMap = { 14: 2, 13: 2 };
  const sizes = [2, 2];

  const lead1 = findFinishLead(hand, outsideMap, sizes);
  assert.ok(lead1);
  assert.equal(lead1.type, '单张');
  assert.equal(lead1.high, 15);
  assert.equal(analyze(lead1.cards)?.type, '单张');

  const rem = removeCards(hand, lead1.cards);
  const lead2 = findFinishLead(rem, outsideMap, sizes);
  assert.ok(lead2);
  assert.equal(lead2.type, '对子');
  assert.equal(lead2.high, 3);
  assert.equal(lead2.cards.length, 2);
  assert.equal(analyze(lead2.cards)?.type, '对子');
});

test('no auto-finish with 2+3+6 when opponents hold higher singles and bigger pairs', () => {
  const hand = pick(15, 3, 6);
  const outsideMap = { 14: 2, 13: 2, 12: 1 };
  const sizes = [3, 2];

  assert.equal(findFinishLead(hand, outsideMap, sizes), null);
});

test('multiple dominant leads prefer longer non-bomb lead and finish in sequence', () => {
  const hand = pick(15, 14, 14, 4);
  const outsideMap = { 13: 2, 12: 2 };
  const sizes = [2, 2];

  const lead1 = findFinishLead(hand, outsideMap, sizes);
  assert.ok(lead1);
  assert.equal(lead1.type, '对子');
  assert.equal(lead1.high, 14);
  assert.equal(lead1.cards.length, 2);

  const rem1 = removeCards(hand, lead1.cards);
  const lead2 = findFinishLead(rem1, outsideMap, sizes);
  assert.ok(lead2);
  assert.equal(lead2.type, '单张');
  assert.equal(lead2.high, 15);

  const rem2 = removeCards(rem1, lead2.cards);
  const lead3 = findFinishLead(rem2, outsideMap, sizes);
  assert.ok(lead3);
  assert.equal(lead3.type, '单张');
  assert.equal(lead3.high, 4);
});

test('whole hand straight finishes immediately even when higher straight is outside', () => {
  const hand = pick(3, 4, 5, 6, 7);
  const outsideMap = { 14: 1, 13: 1, 12: 1, 11: 1, 10: 1 };
  const sizes = [5, 5];

  const lead = findFinishLead(hand, outsideMap, sizes);
  assert.ok(lead);
  assert.equal(lead.type, '顺子');
  assert.equal(lead.high, 7);
  assert.equal(lead.cards.length, 5);
  assert.equal(analyze(lead.cards)?.type, '顺子');
});

test('report single enforces highest single rule when next player has 1 card', () => {
  const hand = pick(13, 13, 13, 13, 12);
  const outsideMap = { 11: 1, 10: 2 };

  const normalLead = findFinishLead(hand, outsideMap, [2, 2]);
  assert.ok(normalLead);
  assert.equal(normalLead.type, '单张');
  assert.equal(normalLead.high, 12);

  const reportSingleLead = findFinishLead(hand, outsideMap, [1, 2]);
  assert.ok(reportSingleLead);
  assert.equal(reportSingleLead.type, '炸弹');
  assert.equal(reportSingleLead.high, 13);

  const singleChain = findFinishLead(pick(15, 14, 3), { 12: 1, 11: 2 }, [1, 2]);
  assert.ok(singleChain);
  assert.equal(singleChain.type, '单张');
  assert.equal(singleChain.high, 15);
});

test('bomb dominance respects higher outside bomb and opponent hand size', () => {
  const hand = pick(8, 8, 8, 8, 3);

  const dominantBomb = findFinishLead(hand, { 15: 1, 14: 2, 7: 4 }, [4, 3]);
  assert.ok(dominantBomb);
  assert.equal(dominantBomb.type, '炸弹');
  assert.equal(dominantBomb.high, 8);
  assert.equal(analyze(dominantBomb.cards)?.type, '炸弹');

  assert.equal(findFinishLead(hand, { 15: 1, 14: 2, 9: 4 }, [4, 3]), null);

  const splitHigherBomb = findFinishLead(hand, { 15: 1, 14: 2, 9: 4 }, [3, 3]);
  assert.ok(splitHigherBomb);
  assert.equal(splitHigherBomb.type, '炸弹');
  assert.equal(splitHigherBomb.high, 8);
});

test('plane lead and triple attachments finish cleanly', () => {
  const planeHand = pick(10, 10, 10, 9, 9, 9, 3, 4, 5, 6, 7, 7);
  const planeOutside = { 15: 1, 14: 2, 13: 2, 12: 2, 11: 2 };
  const planeLead = findFinishLead(planeHand, planeOutside, [10, 5]);
  assert.ok(planeLead);
  assert.equal(planeLead.type, '飞机');
  assert.equal(planeLead.high, 10);
  assert.equal(planeLead.cards.length, 10);
  assert.equal(analyze(planeLead.cards)?.type, '飞机');

  const planeRem = removeCards(planeHand, planeLead.cards);
  const planeFinish = findFinishLead(planeRem, planeOutside, [10, 5]);
  assert.ok(planeFinish);
  assert.equal(planeFinish.type, '对子');
  assert.equal(planeFinish.high, 7);

  const tripleOutside = { 15: 1, 14: 2, 12: 3, 11: 2 };

  const threeWithOneHand = pick(13, 13, 13, 8, 8, 5, 5, 5, 4);
  const t1Lead = findFinishLead(threeWithOneHand, tripleOutside, [5, 5]);
  assert.ok(t1Lead);
  assert.equal(t1Lead.type, '三带二');
  assert.equal(t1Lead.high, 13);
  assert.equal(t1Lead.cards.length, 5);
  assert.equal(analyze(t1Lead.cards)?.type, '三带二');

  const t1Rem = removeCards(threeWithOneHand, t1Lead.cards);
  const t1Finish = findFinishLead(t1Rem, tripleOutside, [5, 5]);
  assert.ok(t1Finish);
  assert.equal(t1Finish.type, '三带一');
  assert.equal(t1Finish.high, 5);
  assert.equal(t1Finish.cards.length, 4);

  const bareTripleHand = pick(13, 13, 13, 6, 4, 5, 5, 5);
  const t2Lead = findFinishLead(bareTripleHand, tripleOutside, [5, 5]);
  assert.ok(t2Lead);
  assert.equal(t2Lead.type, '三带二');
  assert.equal(t2Lead.high, 13);

  const t2Rem = removeCards(bareTripleHand, t2Lead.cards);
  const t2Finish = findFinishLead(t2Rem, tripleOutside, [5, 5]);
  assert.ok(t2Finish);
  assert.equal(t2Finish.type, '三张');
  assert.equal(t2Finish.high, 5);
  assert.equal(t2Finish.cards.length, 3);
});
