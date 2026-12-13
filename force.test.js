// force.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { deck, deal, analyze, moves, beats, choose, coach } from './engine.js';

const ALL_CARDS = deck();
const LEVELS = [0, 1, 2];

const cardsByRank = (r, count = 4) => {
  const matched = ALL_CARDS.filter((c) => c.r === r);
  assert.ok(matched.length >= count, `点数 ${r} 至少需要 ${count} 张，实际 ${matched.length} 张`);
  return matched.slice(0, count);
};

const cardOf = (r, index = 0) => {
  const matched = ALL_CARDS.filter((c) => c.r === r);
  assert.ok(matched[index], `找不到点数 ${r} 的第 ${index} 张牌`);
  return matched[index];
};

const quad = (r) => cardsByRank(r, 4);
const single2 = () => cardOf(15, 0);

const normalizeHands = (dealt) => {
  const hands = Array.isArray(dealt) ? dealt : dealt?.hands;
  assert.ok(Array.isArray(hands) && hands.length === 3, 'deal() 应返回 3 家手牌');
  return hands.map((h) => [...h]);
};

const assertMoveValidInHand = (hand, move, prev = null) => {
  assert.ok(move && Array.isArray(move.cards) && move.cards.length > 0, '合法出牌必须包含至少一张牌');
  const handIds = new Set(hand.map((c) => c.id));
  const usedIds = new Set();
  for (const c of move.cards) {
    assert.ok(handIds.has(c.id), `出牌 ${c.id} 不在当前手牌中`);
    assert.ok(!usedIds.has(c.id), `出牌包含重复牌 ${c.id}`);
    usedIds.add(c.id);
  }
  const parsed = analyze(move.cards);
  assert.ok(parsed, `所出牌型无效: ${move.cards.map((c) => c.id).join(',')}`);
  if (prev !== null) {
    assert.equal(beats(move, prev), true, `所出牌未能压过上家牌`);
  }
};

const removeCards = (hand, cards) => {
  const used = new Set(cards.map((c) => c.id));
  return hand.filter((c) => !used.has(c.id));
};

test('deck() 牌库为 3~K 各 4 张、3 张 A、1 张 ♠2，且三张 A 不是炸弹', () => {
  assert.equal(ALL_CARDS.length, 48);
  assert.equal(new Set(ALL_CARDS.map((c) => c.id)).size, 48);

  for (let r = 3; r <= 13; r++) {
    assert.equal(ALL_CARDS.filter((c) => c.r === r).length, 4, `点数 ${r} 应有 4 张`);
  }

  const aces = ALL_CARDS.filter((c) => c.r === 14);
  assert.equal(aces.length, 3, 'A 应只有 3 张');
  const tripleA = analyze(aces);
  assert.ok(tripleA, '三张 A 应为合法牌型');
  assert.notEqual(tripleA.type, '炸弹', '三张 A 不是炸弹');

  const twos = ALL_CARDS.filter((c) => c.r === 15);
  assert.equal(twos.length, 1, '2 应只有 1 张');
  assert.equal(twos[0].s, '♠', '唯一的 2 应为 ♠2');
});

test('四 K 为全游戏最大牌：压一切非炸弹与其他炸弹，且没有任何牌能压过', () => {
  const fourK = analyze(quad(13));
  assert.ok(fourK);
  assert.equal(fourK.type, '炸弹');
  assert.equal(fourK.high, 13);

  const nonBombs = [
    analyze([single2()]),
    analyze(cardsByRank(14, 2)),
    analyze(cardsByRank(14, 3)),
    analyze([cardOf(10), cardOf(11), cardOf(12), cardOf(13), cardOf(14)]),
  ];
  for (const nb of nonBombs) {
    assert.ok(nb && nb.type !== '炸弹');
    assert.equal(beats(fourK, nb), true);
    assert.equal(beats(nb, fourK), false);
  }

  for (let r = 3; r <= 12; r++) {
    const lowerBomb = analyze(quad(r));
    assert.equal(beats(fourK, lowerBomb), true);
    assert.equal(beats(lowerBomb, fourK), false);
  }
  assert.equal(beats(fourK, fourK), false);

  const loadedHand = [...quad(12), ...quad(11), single2(), ...cardsByRank(14, 3)];
  assert.equal(moves(loadedHand, fourK).length, 0);
});

test('四 3 为最小炸弹：能压单 2 等任意非炸弹，且被 4..K 炸弹压制', () => {
  const four3 = analyze(quad(3));
  assert.ok(four3);
  assert.equal(four3.type, '炸弹');
  assert.equal(four3.high, 3);

  const nonBombs = [
    analyze([single2()]),
    analyze(cardsByRank(14, 2)),
    analyze(cardsByRank(14, 3)),
    analyze([cardOf(10), cardOf(11), cardOf(12), cardOf(13), cardOf(14)]),
  ];
  for (const nb of nonBombs) {
    assert.ok(nb && nb.type !== '炸弹');
    assert.equal(beats(four3, nb), true, '四 3 必须能压任意非炸弹');
    assert.equal(beats(nb, four3), false, '非炸弹不能压四 3');
  }

  for (let r = 4; r <= 13; r++) {
    const bigger = analyze(quad(r));
    assert.equal(beats(bigger, four3), true, `四 ${r} 应压过四 3`);
    assert.equal(beats(four3, bigger), false, `四 3 不能压过四 ${r}`);
  }
});

test('11 档炸弹 (3..K) 严格按点数全序比较', () => {
  const bombs = [];
  for (let r = 3; r <= 13; r++) {
    const b = analyze(quad(r));
    assert.ok(b, `四张 ${r} 应被识别为炸弹`);
    assert.equal(b.type, '炸弹');
    assert.equal(b.high, r);
    bombs.push(b);
  }

  assert.equal(bombs.length, 11);
  for (let i = 0; i < bombs.length; i++) {
    for (let j = 0; j < bombs.length; j++) {
      assert.equal(
        beats(bombs[i], bombs[j]),
        i > j,
        `炸弹 ${bombs[i].high} vs ${bombs[j].high} 比较结果错误`
      );
    }
  }
});

test('能管必管：三难度 AI 与教练在只有炸弹能压时必须出炸弹', () => {
  const cases = [
    {
      name: '上家出单 2，手牌仅靠四 3 炸弹可压',
      prev: analyze([single2()]),
      hand: [...quad(3), cardOf(5, 0), cardOf(6, 0), cardOf(7, 0)],
    },
    {
      name: '上家出对 A，手牌仅靠四 4 炸弹可压',
      prev: analyze(cardsByRank(14, 2)),
      hand: [...quad(4), cardOf(8, 0), cardOf(9, 0)],
    },
    {
      name: '上家出四 5 炸弹，手牌有四 6 炸弹可压',
      prev: analyze(quad(5)),
      hand: [...quad(6), single2(), cardOf(14, 0)],
    },
  ];

  for (const { name, prev, hand } of cases) {
    const legal = moves(hand, prev);
    assert.ok(legal.length > 0, `${name} 应存在合法压牌`);
    assert.ok(legal.every((m) => m.type === '炸弹'), `${name} 合法压牌应均为炸弹`);

    for (const remaining of [[10, 10], [1, 10], [15, 15]]) {
      for (const level of LEVELS) {
        const res = choose(hand, prev, level, remaining);
        assertMoveValidInHand(hand, res, prev);
        assert.equal(res.type, '炸弹', `${name} level=${level} 必须出炸弹`);
      }
      const advice = coach(hand, prev, remaining);
      assertMoveValidInHand(hand, advice.move, prev);
      assert.equal(advice.move.type, '炸弹', `${name} 教练必须建议出炸弹`);
      assert.equal(typeof advice.reason, 'string');
    }
  }
});

test('能管必管：三难度 AI 与教练需要拆对/拆三/拆顺时必须拆牌管上', () => {
  const cases = [
    {
      name: '拆对 A 压单 K',
      prev: analyze([cardOf(13, 0)]),
      hand: [...cardsByRank(14, 2), cardOf(3, 0), cardOf(4, 0), cardOf(5, 0)],
    },
    {
      name: '拆三 K 压单 Q',
      prev: analyze([cardOf(12, 0)]),
      hand: [...cardsByRank(13, 3), cardOf(3, 0), cardOf(4, 0)],
    },
    {
      name: '拆三 K 压对 Q',
      prev: analyze(cardsByRank(12, 2)),
      hand: [...cardsByRank(13, 3), cardOf(4, 0), cardOf(5, 0)],
    },
    {
      name: '拆顺子 9-10-J-Q-K 压单 Q',
      prev: analyze([cardOf(12, 0)]),
      hand: [cardOf(9, 0), cardOf(10, 0), cardOf(11, 0), cardOf(12, 1), cardOf(13, 0)],
    },
  ];

  for (const { name, prev, hand } of cases) {
    assert.ok(moves(hand, prev).length > 0, `${name} 应有合法拆牌跟牌`);
    for (const remaining of [[12, 12], [2, 8]]) {
      for (const level of LEVELS) {
        const res = choose(hand, prev, level, remaining);
        assertMoveValidInHand(hand, res, prev);
      }
      const advice = coach(hand, prev, remaining);
      assertMoveValidInHand(hand, advice.move, prev);
      assert.equal(typeof advice.reason, 'string');
    }
  }
});

test('能管必管：不愿交出 ♠2 但只有 ♠2 能管时，三难度 AI 与教练必须出 ♠2', () => {
  const prev = analyze([cardOf(14, 0)]);
  const hand = [single2(), cardOf(3, 0), cardOf(3, 1), cardOf(4, 0), cardOf(5, 0), cardOf(6, 0)];

  const legal = moves(hand, prev);
  assert.equal(legal.length, 1);
  assert.equal(legal[0].cards.length, 1);
  assert.equal(legal[0].cards[0].r, 15);

  for (const remaining of [[15, 15], [8, 8], [1, 10]]) {
    for (const level of LEVELS) {
      const res = choose(hand, prev, level, remaining);
      assertMoveValidInHand(hand, res, prev);
      assert.equal(res.cards.length, 1);
      assert.equal(res.cards[0].r, 15, `level=${level} 必须打 ♠2 压单 A`);
    }
    const advice = coach(hand, prev, remaining);
    assertMoveValidInHand(hand, advice.move, prev);
    assert.equal(advice.move.cards.length, 1);
    assert.equal(advice.move.cards[0].r, 15, '教练必须建议打 ♠2 压单 A');
    assert.equal(typeof advice.reason, 'string');
  }
});

test('完全无牌可管时，三难度 AI 与教练才返回 null', () => {
  const cases = [
    {
      name: '单 2 无法被非炸弹压制',
      prev: analyze([single2()]),
      hand: [...cardsByRank(14, 3), ...cardsByRank(13, 3), cardOf(3, 0)],
    },
    {
      name: '四 K 无法被任何牌压制',
      prev: analyze(quad(13)),
      hand: [...quad(12), single2(), ...cardsByRank(14, 3)],
    },
    {
      name: '对 A 无更大对子且无炸弹',
      prev: analyze(cardsByRank(14, 2)),
      hand: [single2(), cardOf(13, 0), cardOf(12, 0), cardOf(11, 0), cardOf(10, 0)],
    },
    {
      name: '四 8 炸弹，手牌仅有更小的四 7 炸弹',
      prev: analyze(quad(8)),
      hand: [...quad(7), single2(), ...cardsByRank(14, 3)],
    },
  ];

  for (const { name, prev, hand } of cases) {
    assert.equal(moves(hand, prev).length, 0, `${name} 不应有合法出牌`);
    for (const level of LEVELS) {
      assert.equal(choose(hand, prev, level, [8, 8]), null, `${name} level=${level} 应返回 null`);
    }
    const advice = coach(hand, prev, [8, 8]);
    assert.equal(advice.move, null, `${name} 教练应返回 move: null`);
  }
});

test('随机完整局验证：三难度 AI 与教练全程有合法跟牌必打，连过两家牌权回归', () => {
  const levelProfiles = [
    [0, 1, 2],
    [2, 2, 2],
    [1, 1, 1],
    [0, 0, 0],
    [2, 0, 1],
    [1, 2, 0],
  ];

  let forcedFollowTurns = 0;
  let passTurns = 0;
  let leadRegainCount = 0;

  for (let game = 0; game < 24; game++) {
    const hands = normalizeHands(deal());
    assert.deepEqual(hands.map((h) => h.length), [16, 16, 16]);
    assert.equal(new Set(hands.flat().map((c) => c.id)).size, 48);

    const levels = levelProfiles[game % levelProfiles.length];
    let seat = game % 3;
    let prev = null;
    let lastSeat = seat;
    let passCount = 0;
    let winner = -1;

    for (let turn = 0; turn < 300; turn++) {
      const hand = hands[seat];
      const remaining = [hands[(seat + 1) % 3].length, hands[(seat + 2) % 3].length];
      const legal = moves(hand, prev);
      const move = choose(hand, prev, levels[seat], remaining);
      const advice = coach(hand, prev, remaining);

      if (prev === null) {
        assert.ok(legal.length > 0, '领出时必有合法牌可打');
        assertMoveValidInHand(hand, move, null);
        assertMoveValidInHand(hand, advice.move, null);
      } else if (legal.length > 0) {
        forcedFollowTurns++;
        assert.ok(move !== null, `第 ${game + 1} 局第 ${turn + 1} 手：有合法跟牌却返回 null`);
        assertMoveValidInHand(hand, move, prev);
        assert.ok(advice.move !== null, `第 ${game + 1} 局第 ${turn + 1} 手：有合法跟牌但教练返回 null`);
        assertMoveValidInHand(hand, advice.move, prev);
      } else {
        passTurns++;
        assert.equal(move, null, '无合法跟牌时必须返回 null');
        assert.equal(advice.move, null, '无合法跟牌时教练必须返回 null');
      }

      if (move !== null) {
        hands[seat] = removeCards(hand, move.cards);
        prev = move;
        lastSeat = seat;
        passCount = 0;
        if (hands[seat].length === 0) {
          winner = seat;
          break;
        }
      } else {
        passCount++;
        if (passCount === 2) {
          assert.equal((seat + 1) % 3, lastSeat, '连续两家不出后，牌权必须回到最后合法出牌者');
          prev = null;
          passCount = 0;
          leadRegainCount++;
        }
      }

      seat = (seat + 1) % 3;
    }

    assert.ok(winner >= 0 && winner <= 2, `第 ${game + 1} 局未在 300 手内正常结束`);
    assert.equal(hands[winner].length, 0);
    for (let s = 0; s < 3; s++) {
      if (s !== winner) assert.ok(hands[s].length > 0);
    }
  }

  assert.ok(forcedFollowTurns > 0, '随机对局应覆盖至少一次强制跟牌');
  assert.ok(passTurns > 0, '随机对局应覆盖至少一次无牌可管');
  assert.ok(leadRegainCount > 0, '随机对局应覆盖至少一次两家不出后牌权回归');
});
