import test from "node:test";
import assert from "node:assert/strict";
import { deck, deal, sortCards } from "./engine.js";

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function simulateShuffle(seed) {
  const rand = createRng(seed);
  const cards = deck();
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

test("deal distributes 48 cards one-by-one counter-clockwise from each starterSeat", () => {
  const seed = 20260401;
  const shuffled = simulateShuffle(seed);
  const resultsByStarter = [];
  const originalRandom = Math.random;

  try {
    for (const starterSeat of [0, 1, 2]) {
      Math.random = createRng(seed);
      const dealt = deal(starterSeat);
      resultsByStarter.push(dealt);

      const expected = [[], [], []];
      for (let i = 0; i < shuffled.length; i++) {
        expected[(starterSeat + i) % 3].push(shuffled[i]);
      }

      assert.equal(dealt.length, 3);
      for (let seat = 0; seat < 3; seat++) {
        assert.equal(dealt[seat].length, 16);
        assert.deepEqual(dealt[seat], sortCards(expected[seat]));
      }
    }
  } finally {
    Math.random = originalRandom;
  }

  assert.deepEqual(resultsByStarter[1][1], resultsByStarter[0][0]);
  assert.deepEqual(resultsByStarter[1][2], resultsByStarter[0][1]);
  assert.deepEqual(resultsByStarter[1][0], resultsByStarter[0][2]);
  assert.deepEqual(resultsByStarter[2][2], resultsByStarter[0][0]);
  assert.deepEqual(resultsByStarter[2][0], resultsByStarter[0][1]);
  assert.deepEqual(resultsByStarter[2][1], resultsByStarter[0][2]);
});
