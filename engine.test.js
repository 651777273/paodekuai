import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  deck,
  deal,
  rank,
  sortCards,
  analyze,
  beats,
  isMoveLegalForHand,
  getIllegalMoveReason,
  moves,
  choose,
  coach,
  settle,
  shouldAutoPass
} from './engine.js';

const fullDeckMap = new Map(deck().map(c => [c.id, c]));
const cards = (...ids) => ids.map(id => {
  const c = fullDeckMap.get(id);
  assert.ok(c, `无效测试牌面: ${id}`);
  return c;
});

describe('牌库、发牌与排序', () => {
  it('deck() 返回标准48张不重复牌库', () => {
    const d = deck();
    assert.equal(d.length, 48);
    assert.equal(new Set(d.map(c => c.id)).size, 48);

    const byRank = new Map();
    for (const c of d) byRank.set(c.r, (byRank.get(c.r) || 0) + 1);
    for (let r = 3; r <= 13; r++) assert.equal(byRank.get(r), 4);
    assert.equal(byRank.get(14), 3);
    assert.equal(byRank.get(15), 1);
  });

  it('deal() 发出三副各16张互不重复手牌', () => {
    const hands = deal();
    assert.equal(hands.length, 3);
    const seen = new Set();
    for (const h of hands) {
      assert.equal(h.length, 16);
      for (const c of h) seen.add(c.id);
    }
    assert.equal(seen.size, 48);
  });

  it('rank() 与 sortCards() 正确映射且不修改原数组', () => {
    assert.equal(rank(3), '3');
    assert.equal(rank(10), '10');
    assert.equal(rank(11), 'J');
    assert.equal(rank(12), 'Q');
    assert.equal(rank(13), 'K');
    assert.equal(rank(14), 'A');
    assert.equal(rank(15), '2');

    const raw = cards('3♦', '2♠', 'A♣', 'A♠', '10♥');
    const copy = raw.slice();
    const sorted = sortCards(raw);
    assert.deepEqual(raw, copy);
    assert.deepEqual(sorted.map(c => c.id), ['2♠', 'A♠', 'A♣', '10♥', '3♦']);
  });
});

describe('牌型识别 analyze() 与大小比较 beats()', () => {
  it('正确识别全部合法牌型', () => {
    assert.deepEqual(
      { type: analyze(cards('2♠')).type, high: analyze(cards('2♠')).high },
      { type: '单张', high: 15 }
    );
    assert.deepEqual(
      { type: analyze(cards('A♠', 'A♥')).type, high: analyze(cards('A♠', 'A♥')).high },
      { type: '对子', high: 14 }
    );
    assert.deepEqual(
      { type: analyze(cards('A♠', 'A♥', 'A♣')).type, high: analyze(cards('A♠', 'A♥', 'A♣')).high },
      { type: '三张', high: 14 }
    );
    assert.deepEqual(
      { type: analyze(cards('7♠', '7♥', '7♣', '9♠')).type, high: analyze(cards('7♠', '7♥', '7♣', '9♠')).high },
      { type: '三带一', high: 7 }
    );
    // 三带二（带对子 / 带两张散牌含2）
    const tPair = analyze(cards('K♠', 'K♥', 'K♣', '4♠', '4♥'));
    assert.equal(tPair.type, '三带二');
    assert.equal(tPair.high, 13);

    const tMixed = analyze(cards('A♠', 'A♥', 'A♣', '2♠', '3♦'));
    assert.equal(tMixed.type, '三带二');
    assert.equal(tMixed.high, 14);

    // 顺子到A
    const run = analyze(cards('10♠', 'J♥', 'Q♣', 'K♦', 'A♠'));
    assert.equal(run.type, '顺子');
    assert.equal(run.high, 14);

    // 连对（2连对及多连对到A）
    const cp2 = analyze(cards('3♠', '3♥', '4♠', '4♥'));
    assert.equal(cp2.type, '连对');
    assert.equal(cp2.high, 4);

    const cp3 = analyze(cards('Q♠', 'Q♥', 'K♠', 'K♥', 'A♠', 'A♥'));
    assert.equal(cp3.type, '连对');
    assert.equal(cp3.high, 14);

    // 炸弹
    const bomb = analyze(cards('K♠', 'K♥', 'K♣', 'K♦'));
    assert.equal(bomb.type, '炸弹');
    assert.equal(bomb.high, 13);
  });

  it('拒绝非法牌型与边界违规', () => {
    assert.equal(analyze([]), null);
    assert.equal(analyze(cards('3♠', '4♥', '5♣', '6♦')), null); // 4张顺子非法
    assert.equal(analyze(cards('J♠', 'Q♥', 'K♣', 'A♠', '2♠')), null); // 顺子含2非法
    assert.equal(analyze(cards('A♠', '2♠', '3♠', '4♠', '5♠')), null); // A2345非法
    assert.equal(analyze(cards('3♠', '3♥', '5♠', '5♥')), null); // 不连续对子
    assert.equal(analyze(cards('7♠', '7♥', '7♣', '7♦', '9♠')), null); // 四带一非法
    assert.equal(analyze([fullDeckMap.get('8♠'), fullDeckMap.get('8♠')]), null); // 重复牌ID
  });

  it('beats() 正确处理同型压制、长度匹配、三带二比三张与炸弹压制', () => {
    const s2 = analyze(cards('2♠'));
    const sA = analyze(cards('A♠'));
    assert.equal(beats(s2, null), true);
    assert.equal(beats(s2, sA), true);
    assert.equal(beats(sA, s2), false);

    // 三带二只比三张部分，AAA最大
    const aaa = analyze(cards('A♠', 'A♥', 'A♣', '3♦', '4♣'));
    const kkk = analyze(cards('K♠', 'K♥', 'K♣', '2♠', 'Q♠'));
    assert.equal(beats(aaa, kkk), true);
    assert.equal(beats(kkk, aaa), false);

    // 顺子/连对必须等长
    const run5a = analyze(cards('3♠', '4♠', '5♠', '6♠', '7♠'));
    const run5b = analyze(cards('4♥', '5♥', '6♥', '7♥', '8♥'));
    const run6 = analyze(cards('4♥', '5♥', '6♥', '7♥', '8♥', '9♥'));
    assert.equal(beats(run5b, run5a), true);
    assert.equal(beats(run6, run5a), false);

    // 炸弹压制所有非炸弹，炸弹之间比点数
    const bomb3 = analyze(cards('3♠', '3♥', '3♣', '3♦'));
    const bombK = analyze(cards('K♠', 'K♥', 'K♣', 'K♦'));
    assert.equal(beats(bomb3, s2), true);
    assert.equal(beats(bomb3, aaa), true);
    assert.equal(beats(bomb3, run6), true);
    assert.equal(beats(bombK, bomb3), true);
    assert.equal(beats(bomb3, bombK), false);
    assert.equal(beats(s2, bomb3), false);
  });
});

describe('moves() 穷举合法性与完备性', () => {
  it('先手穷举包含所有牌型且每手均合法', () => {
    const hand = cards(
      '3♠', '3♥', '4♠', '4♥', '5♠', '5♥', '6♠', '7♠',
      '9♠', '9♥', '9♣', '9♦', '2♠'
    );
    const all = moves(hand, null);
    const types = new Set(all.map(m => m.type));
    assert.ok(types.has('单张'));
    assert.ok(types.has('对子'));
    assert.ok(!types.has('三张'));
    assert.ok(!types.has('三带一'));
    assert.ok(types.has('三带二'));
    assert.ok(types.has('顺子'));
    assert.ok(types.has('连对'));
    assert.ok(types.has('炸弹'));

    const handIds = new Set(hand.map(c => c.id));
    for (const m of all) {
      const checked = analyze(m.cards);
      assert.ok(checked, 'moves 返回了非法牌型');
      assert.equal(checked.type, m.type);
      assert.equal(checked.high, m.high);
      for (const c of m.cards) assert.ok(handIds.has(c.id));
    }
  });

  it('跟牌仅返回可压制牌型含炸弹，压不过时返回空数组', () => {
    const hand = cards('4♠', '4♥', '4♣', '4♦', '6♠', '6♥', '7♠', '7♥', 'K♠');
    const prevRun = analyze(cards('3♦', '4♦', '5♦', '6♦', '7♦'));
    // 只有炸弹4444能压顺子（注意4♦不在该测试用同一牌面，但只测逻辑）
    const beatsRun = moves(hand, prevRun);
    assert.equal(beatsRun.length, 1);
    assert.equal(beatsRun[0].type, '炸弹');

    const prevBomb = analyze(cards('K♠', 'K♥', 'K♣', 'K♦'));
    assert.deepEqual(moves(hand, prevBomb), []);
  });
});

describe('计分结算 settle()', () => {
  it('按剩牌1-16张阶梯计分且免扣为正0', () => {
    const expected = [0, 0, 0, 5, 5, 5, 5, 5, 10, 10, 10, 10, 10, 15, 15, 15, 30];
    for (let c = 1; c <= 16; c++) {
      const p = expected[c];
      const res = settle([500, 500, 500], [0, c, 2], 0);
      assert.deepEqual(res.delta, [p, p ? -p : 0, 0]);
      assert.deepEqual(res.scores, [500 + p, 500 - p, 500]);
      assert.equal(res.over, false);
    }
  });

  it('覆盖每个赢家下标、双家累计、双免扣与输入不可变', () => {
    const origScores = [500, 500, 500];
    const origCounts = [0, 16, 13];
    const r0 = settle(origScores, origCounts, 0);
    assert.deepEqual(origScores, [500, 500, 500]);
    assert.deepEqual(origCounts, [0, 16, 13]);
    assert.deepEqual(r0.scores, [545, 470, 485]);
    assert.deepEqual(r0.delta, [45, -30, -15]);
    assert.equal(r0.over, false);
    assert.deepEqual(r0.leaders, [0]);

    const r1 = settle([500, 500, 500], [8, 0, 3], 1);
    assert.deepEqual(r1.scores, [490, 515, 495]);
    assert.deepEqual(r1.delta, [-10, 15, -5]);
    assert.equal(r1.over, false);
    assert.deepEqual(r1.leaders, [1]);

    const r2 = settle([500, 500, 500], [15, 7, 0], 2);
    assert.deepEqual(r2.scores, [485, 495, 520]);
    assert.deepEqual(r2.delta, [-15, -5, 20]);
    assert.equal(r2.over, false);
    assert.deepEqual(r2.leaders, [2]);

    // 双家均剩 1–2 张免扣，分数不变且无 -0
    const rExempt = settle([500, 500, 500], [0, 1, 2], 0);
    assert.deepEqual(rExempt.scores, [500, 500, 500]);
    assert.deepEqual(rExempt.delta, [0, 0, 0]);
    assert.ok(rExempt.delta.every(d => Object.is(d, 0)));
    assert.equal(rExempt.over, false);
    assert.deepEqual(rExempt.leaders, [0, 1, 2]);
  });

  it('归零封顶、实际收付守恒、并列第一与本局赢家不一定是冠军', () => {
    // 输家余额不足时封顶到自身余额，赢家仅收实际扣除
    const rCap1 = settle([500, 10, 500], [0, 16, 12], 0);
    assert.deepEqual(rCap1.scores, [520, 0, 490]);
    assert.deepEqual(rCap1.delta, [20, -10, -10]);
    assert.equal(rCap1.delta[0] + rCap1.delta[1] + rCap1.delta[2], 0);
    assert.equal(rCap1.over, true);
    assert.deepEqual(rCap1.leaders, [0]);

    // 两家输家同时触底封顶
    const rCap2 = settle([500, 4, 8], [0, 7, 13], 0);
    assert.deepEqual(rCap2.scores, [512, 0, 0]);
    assert.deepEqual(rCap2.delta, [12, -4, -8]);
    assert.equal(rCap2.over, true);
    assert.deepEqual(rCap2.leaders, [0]);

    // 余额已为 0 时实际扣分为 0，避免 -0
    const rZero = settle([500, 0, 500], [0, 16, 2], 0);
    assert.deepEqual(rZero.scores, [500, 0, 500]);
    assert.deepEqual(rZero.delta, [0, 0, 0]);
    assert.ok(rZero.delta.every(d => Object.is(d, 0)));
    assert.equal(rZero.over, true);
    assert.deepEqual(rZero.leaders, [0, 2]);

    // 归零结束且出现最高分并列
    const rTie = settle([485, 10, 505], [0, 16, 5], 0);
    assert.deepEqual(rTie.scores, [500, 0, 500]);
    assert.deepEqual(rTie.delta, [15, -10, -5]);
    assert.equal(rTie.over, true);
    assert.deepEqual(rTie.leaders, [0, 2]);

    // 终局时本局赢家（0 号）并非总分冠军（2 号）
    const rNotChamp = settle([400, 10, 1090], [0, 16, 3], 0);
    assert.deepEqual(rNotChamp.scores, [415, 0, 1085]);
    assert.deepEqual(rNotChamp.delta, [15, -10, -5]);
    assert.equal(rNotChamp.over, true);
    assert.deepEqual(rNotChamp.leaders, [2]);

    // 非终局时本局赢家同样可能不是当前最高分
    const rMidLead = settle([450, 500, 550], [0, 5, 2], 0);
    assert.deepEqual(rMidLead.scores, [455, 495, 550]);
    assert.deepEqual(rMidLead.delta, [5, -5, 0]);
    assert.ok(Object.is(rMidLead.delta[2], 0));
    assert.equal(rMidLead.over, false);
    assert.deepEqual(rMidLead.leaders, [2]);
  });
});

describe('AI 策略与教练验证', () => {
  it('困难 AI 下家报单时首出避单或顶大，跟单时顶最大单', () => {
    const hLead = cards('3♠', '5♠', '5♥', 'K♠');
    const mLead = choose(hLead, null, 2, [1, 8]);
    assert.equal(mLead.type, '对子');

    const hFollow = cards('7♠', 'Q♠', 'A♠');
    const prev = analyze(cards('6♦'));
    const mFollow = choose(hFollow, prev, 2, [1, 7]);
    assert.equal(mFollow.type, '单张');
    assert.equal(mFollow.high, 14);
  });

  it('coach() 返回合法建议与中文战术理由', () => {
    const h = cards('2♠', '6♠', '6♥');
    const c1 = coach(h, null, [1, 2]);
    assert.ok(c1.move);
    assert.equal(c1.move.high, 15);
    assert.ok(typeof c1.reason === 'string' && c1.reason.length > 4);

    const c2 = coach(cards('3♠', '4♥'), analyze(cards('2♠')), [5, 5]);
    assert.equal(c2.move, null);
    assert.ok(c2.reason.includes('不出'));
  });
});

describe('完整单局与整场对局模拟', () => {
  function playOneRound(levels, startPlayer) {
    const hands = deal();
    let turn = startPlayer;
    let prev = null;
    let passes = 0;
    let playedCount = 0;
    let steps = 0;

    while (steps++ < 300) {
      const nextIdx = (turn + 1) % 3;
      const prevIdx = (turn + 2) % 3;
      const rem = [hands[nextIdx].length, hands[prevIdx].length];
      const m = choose(hands[turn], prev, levels[turn], rem);

      if (prev === null) {
        assert.ok(m !== null, '先手必须出牌');
      }

      if (m) {
        const checked = analyze(m.cards);
        assert.ok(checked, 'AI 出牌必须为有效牌型');
        assert.ok(beats(checked, prev), 'AI 出牌必须压过上家');
        const beforeLen = hands[turn].length;
        const drop = new Set(m.cards.map(c => c.id));
        hands[turn] = hands[turn].filter(c => !drop.has(c.id));
        assert.equal(hands[turn].length, beforeLen - m.cards.length);
        playedCount += m.cards.length;
        prev = checked;
        passes = 0;

        if (hands[turn].length === 0) {
          const leftTotal = hands[0].length + hands[1].length + hands[2].length;
          assert.equal(playedCount + leftTotal, 48);
          return { winner: turn, counts: hands.map(h => h.length) };
        }
      } else {
        passes++;
        if (passes === 2) {
          prev = null;
          passes = 0;
        }
      }
      turn = (turn + 1) % 3;
    }

    assert.fail('单局模拟超时未结束');
  }

  it('连续模拟 30 局混合难度 AI 对战，全部合法完赛', () => {
    const combos = [
      [0, 1, 2],
      [2, 2, 2],
      [1, 0, 2]
    ];
    for (let i = 0; i < 30; i++) {
      const res = playOneRound(combos[i % combos.length], i % 3);
      assert.equal(res.counts[res.winner], 0);
    }
  });

  it('确定性合法计分序列完整推进至归零终局，总分守恒 1500', () => {
    const pattern = [
      { winner: 0, counts: [0, 16, 13] },
      { winner: 2, counts: [8, 16, 0] },
      { winner: 1, counts: [5, 0, 1] },
      { winner: 0, counts: [0, 1, 2] },
      { winner: 2, counts: [3, 15, 0] },
    ];
    let scores = [500, 500, 500];
    let leader = 0;
    let rounds = 0;
    let lastResult = null;
    const winnersSeen = new Set();

    while (rounds < 100) {
      const { winner, counts } = pattern[rounds % pattern.length];
      assert.equal(counts[winner], 0);
      assert.ok(counts.every((c, i) => i === winner || (c >= 1 && c <= 16)));
      lastResult = settle(scores, counts, winner);
      scores = lastResult.scores;
      rounds++;
      winnersSeen.add(winner);
      assert.equal(scores[0] + scores[1] + scores[2], 1500);
      assert.ok(scores.every(s => s >= 0));
      leader = winner;
      if (lastResult.over) break;
    }

    assert.equal(rounds, 36);
    assert.ok(lastResult.over, '整场应在有限局数内归零结束');
    assert.deepEqual(scores, [700, 0, 800]);
    assert.deepEqual(lastResult.leaders, [2]);
    assert.equal(leader, 0);
    assert.equal(winnersSeen.size, 3);
  });
});

describe('三张收尾规则（三不带 / 三带一 / 三带二）', () => {
  it('领出且仅剩3张允许三不带，仅剩4张允许三带一', () => {
    const h3 = cards('9♠', '9♥', '9♣');
    const m3 = moves(h3, null);
    assert.ok(m3.some(m => m.type === '三张' && m.high === 9));
    assert.equal(isMoveLegalForHand(analyze(h3), h3, null), true);

    const h4 = cards('9♠', '9♥', '9♣', '3♦');
    const m4 = moves(h4, null);
    assert.ok(m4.some(m => m.type === '三带一' && m.high === 9));
    assert.ok(!m4.some(m => m.type === '三张'));
    assert.equal(isMoveLegalForHand(analyze(h4), h4, null), true);
  });

  it('手牌 >= 5 张或跟牌阶段严禁三不带与三带一', () => {
    const h5 = cards('9♠', '9♥', '9♣', '3♦', '4♠');
    const m5 = moves(h5, null);
    assert.ok(!m5.some(m => m.type === '三张' || m.type === '三带一'));
    assert.equal(isMoveLegalForHand(analyze(cards('9♠', '9♥', '9♣')), h5, null), false);
    assert.equal(isMoveLegalForHand(analyze(cards('9♠', '9♥', '9♣', '3♦')), h5, null), false);
    assert.ok(getIllegalMoveReason(analyze(cards('9♠', '9♥', '9♣')), h5, null).includes('三带二'));
    assert.ok(getIllegalMoveReason(analyze(cards('9♠', '9♥', '9♣', '3♦')), h5, null).includes('三带二'));

    const prevTriple2 = analyze(cards('6♠', '6♥', '6♣', '3♠', '4♦'));
    assert.equal(isMoveLegalForHand(analyze(cards('9♠', '9♥', '9♣')), cards('9♠', '9♥', '9♣'), prevTriple2), false);
    assert.equal(isMoveLegalForHand(analyze(cards('9♠', '9♥', '9♣', '3♦')), cards('9♠', '9♥', '9♣', '3♦'), prevTriple2), false);
    assert.equal(moves(cards('9♠', '9♥', '9♣', '3♦'), prevTriple2).length, 0);
  });
});

describe('作弊 AI（level 3）合规最优点数博弈策略', () => {
  it('持有绝对最大炸弹且必胜时，优先先炸赚 +20 分再收尾', () => {
    const myHand = cards('K♠', 'K♥', 'K♣', 'K♦', '3♠');
    const nextHand = cards('5♠', '6♠', '7♠', '8♠', '9♠');
    const prevHand = cards('10♠', 'J♠', 'Q♠', 'A♠', '2♠');
    const chosen = choose(myHand, null, 3, [5, 5], {
      oppHands: [nextHand, prevHand],
      scores: [500, 500, 500],
    });
    assert.equal(chosen.type, '炸弹');
    assert.equal(chosen.high, 13);
  });

  it('对手持有更大炸弹时避免贸然出小炸弹送分', () => {
    const myHand = cards('4♠', '4♥', '4♣', '4♦', '6♠', '6♥', '8♠', '9♠');
    const nextHand = cards('K♠', 'K♥', 'K♣', 'K♦', '10♠', 'J♠', 'Q♠');
    const prevHand = cards('7♠', '7♥', 'A♠', 'A♥', '2♠', '3♠');
    const chosen = choose(myHand, null, 3, [7, 6], {
      oppHands: [nextHand, prevHand],
      scores: [500, 500, 500],
    });
    assert.notEqual(chosen.type, '炸弹');
  });

  it('200 局含 level 3 AI 对战全部合法完赛且性能达标', () => {
    const t0 = Date.now();
    for (let i = 0; i < 200; i++) {
      const hands = deal(i % 3);
      let scores = [500, 500, 500];
      let turn = i % 3;
      let prev = null;
      let passes = 0;
      let steps = 0;
      while (steps++ < 300) {
        const nextIdx = (turn + 1) % 3;
        const prevIdx = (turn + 2) % 3;
        const m = choose(hands[turn], prev, 3, [hands[nextIdx].length, hands[prevIdx].length], {
          oppHands: [hands[nextIdx], hands[prevIdx]],
          scores: [scores[turn], scores[nextIdx], scores[prevIdx]],
        });
        if (m) {
          assert.ok(isMoveLegalForHand(m, hands[turn], prev));
          const drop = new Set(m.cards.map(c => c.id));
          hands[turn] = hands[turn].filter(c => !drop.has(c.id));
          prev = m;
          passes = 0;
          if (hands[turn].length === 0) break;
        } else {
          passes++;
          if (passes === 2) { prev = null; passes = 0; }
        }
        turn = (turn + 1) % 3;
      }
      assert.ok(steps < 300);
    }
    assert.ok(Date.now() - t0 < 15000, '200 局模拟耗时过长');
  });
});

describe('自动过牌判断 shouldAutoPass()', () => {
  it('手牌少于当前牌型且无炸弹可压时返回 true', () => {
    const prevStraight = analyze(cards('3♠', '4♥', '5♣', '6♦', '7♠'));
    const hand4NoBomb = sortCards(cards('A♠', 'K♥', '9♣', '4♦'));
    assert.equal(shouldAutoPass(hand4NoBomb, prevStraight), true);

    const prevPair = analyze(cards('10♠', '10♥'));
    const hand1 = cards('2♠');
    assert.equal(shouldAutoPass(hand1, prevPair), true);
  });

  it('手牌少于当前牌型但手握炸弹可压时返回 false（能管必管）', () => {
    const prevStraight = analyze(cards('3♠', '4♥', '5♣', '6♦', '7♠'));
    const handBomb = sortCards(cards('8♠', '8♥', '8♣', '8♦'));
    assert.equal(shouldAutoPass(handBomb, prevStraight), false);
  });

  it('仅剩 1 张手牌时，要不起返回 true，能管上返回 false', () => {
    const prevSingleAce = analyze(cards('A♠'));
    assert.equal(shouldAutoPass(cards('K♥'), prevSingleAce), true);
    assert.equal(shouldAutoPass(cards('2♠'), prevSingleAce), false);

    const prevSingle2 = analyze(cards('2♠'));
    assert.equal(shouldAutoPass(cards('A♥'), prevSingle2), true);
  });

  it('领出阶段或手牌数 >= 当前牌型且大于 1 张时不自动过牌', () => {
    assert.equal(shouldAutoPass(cards('3♠'), null), false);
    const prevPair = analyze(cards('K♠', 'K♥'));
    const hand3NoPair = sortCards(cards('A♠', '9♥', '4♣'));
    assert.equal(shouldAutoPass(hand3NoPair, prevPair), false);
  });
});

describe('严禁随意拆炸弹跟牌（困难 AI 与提示）', () => {
  it('手握炸弹 6666 与 QQQ 跟对 4 时，绝不拆炸弹 6666 出对 6', () => {
    const hand = sortCards(
      cards('K♣', 'Q♠', 'Q♥', 'Q♦', 'J♠', '10♦', '7♠', '6♠', '6♥', '6♣', '6♦', '5♣', '4♥', '4♣', '3♠', '3♣')
    );
    const prevPair4 = analyze(cards('4♠', '4♦'));
    const hardPick = choose(hand, prevPair4, 2, [14, 14]);
    const coachPick = coach(hand, prevPair4, [14, 14]);
    assert.ok(hardPick);
    assert.ok(coachPick?.move);
    assert.notEqual(hardPick.type === '对子' && hardPick.high === 6, true, '困难 AI 不应拆炸弹 6666 出对 6');
    assert.notEqual(coachPick.move.type === '对子' && coachPick.move.high === 6, true, '提示不应拆炸弹 6666 出对 6');
  });
});

describe('下家报单必须出最大单张规则（nextCount === 1）', () => {
  it('领出与跟牌时仅允许手牌最高点数出单，含同点不同花色与对子中的牌，其它合法牌型不受影响', () => {
    const leadHand = cards('3♠', '5♠', '5♥', 'K♠', 'K♥');
    const leadMoves = moves(leadHand, null, 1);
    assert.deepEqual(
      leadMoves.filter(m => m.type === '单张').map(m => m.high),
      [13]
    );
    assert.ok(leadMoves.some(m => m.type === '对子' && m.high === 5));
    assert.ok(leadMoves.some(m => m.type === '对子' && m.high === 13));

    for (const id of ['K♠', 'K♥']) {
      const m = analyze(cards(id));
      assert.equal(isMoveLegalForHand(m, leadHand, null, 1), true);
      assert.equal(getIllegalMoveReason(m, leadHand, null, 1), '');
    }
    for (const id of ['3♠', '5♠']) {
      const m = analyze(cards(id));
      assert.equal(isMoveLegalForHand(m, leadHand, null, 1), false);
      assert.ok(getIllegalMoveReason(m, leadHand, null, 1).length > 0);
    }

    const pair5 = analyze(cards('5♠', '5♥'));
    assert.equal(isMoveLegalForHand(pair5, leadHand, null, 1), true);
    assert.equal(getIllegalMoveReason(pair5, leadHand, null, 1), '');
    const prevPair4 = analyze(cards('4♠', '4♥'));
    assert.equal(isMoveLegalForHand(pair5, leadHand, prevPair4, 1), true);
    assert.ok(moves(leadHand, prevPair4, 1).some(m => m.type === '对子' && m.high === 5));

    const followHand = cards('4♠', '4♥', '4♣', '4♦', '9♠', 'K♠', 'K♥');
    const prevSingle6 = analyze(cards('6♦'));
    const followMoves = moves(followHand, prevSingle6, 1);
    assert.deepEqual(
      followMoves.filter(m => m.type === '单张').map(m => m.high),
      [13]
    );
    assert.ok(followMoves.some(m => m.type === '炸弹' && m.high === 4));

    const lesserSingle9 = analyze(cards('9♠'));
    assert.equal(beats(lesserSingle9, prevSingle6), true);
    assert.equal(isMoveLegalForHand(lesserSingle9, followHand, prevSingle6, 1), false);
    assert.ok(getIllegalMoveReason(lesserSingle9, followHand, prevSingle6, 1).length > 0);

    for (const id of ['K♠', 'K♥']) {
      const m = analyze(cards(id));
      assert.equal(isMoveLegalForHand(m, followHand, prevSingle6, 1), true);
      assert.equal(getIllegalMoveReason(m, followHand, prevSingle6, 1), '');
    }
    const bomb4 = analyze(cards('4♠', '4♥', '4♣', '4♦'));
    assert.equal(isMoveLegalForHand(bomb4, followHand, prevSingle6, 1), true);
    assert.equal(getIllegalMoveReason(bomb4, followHand, prevSingle6, 1), '');

    assert.deepEqual(
      moves(leadHand, null, 2).filter(m => m.type === '单张').map(m => m.high),
      [3, 5, 13]
    );
    assert.equal(isMoveLegalForHand(analyze(cards('3♠')), leadHand, null, 2), true);
    assert.equal(getIllegalMoveReason(analyze(cards('3♠')), leadHand, null, 2), '');
    assert.deepEqual(
      moves(followHand, prevSingle6, 2).filter(m => m.type === '单张').map(m => m.high),
      [9, 13]
    );
    assert.equal(isMoveLegalForHand(lesserSingle9, followHand, prevSingle6, 2), true);
    assert.equal(getIllegalMoveReason(lesserSingle9, followHand, prevSingle6, 2), '');
  });

  it('choose(0/1/2/3) 与 coach() 依据 remaining[0] 遵守报单顶大约束', () => {
    const prevOpp = cards('3♠', '4♠', '5♠', '10♠', 'J♠');
    const cheatCtx = {
      oppHands: [cards('8♦'), prevOpp],
      scores: [500, 500, 500],
    };

    const followHand = cards('7♠', '9♥', 'K♠', 'K♥');
    const prevSingle6 = analyze(cards('6♦'));
    for (const level of [0, 1, 2, 3]) {
      const m = choose(followHand, prevSingle6, level, [1, 5], level === 3 ? cheatCtx : null);
      assert.ok(m);
      assert.equal(m.type, '单张');
      assert.equal(m.high, 13);
      assert.equal(isMoveLegalForHand(m, followHand, prevSingle6, 1), true);
    }
    const followCoach = coach(followHand, prevSingle6, [1, 5]);
    assert.ok(followCoach.move);
    assert.equal(followCoach.move.type, '单张');
    assert.equal(followCoach.move.high, 13);
    assert.equal(isMoveLegalForHand(followCoach.move, followHand, prevSingle6, 1), true);

    const leadSingles = cards('7♠', '9♥', 'Q♣', 'A♠');
    for (const level of [0, 1, 2, 3]) {
      const m = choose(leadSingles, null, level, [1, 5], level === 3 ? cheatCtx : null);
      assert.ok(m);
      assert.equal(m.type, '单张');
      assert.equal(m.high, 14);
      assert.equal(isMoveLegalForHand(m, leadSingles, null, 1), true);
    }
    const leadCoach = coach(leadSingles, null, [1, 5]);
    assert.ok(leadCoach.move);
    assert.equal(leadCoach.move.type, '单张');
    assert.equal(leadCoach.move.high, 14);
    assert.equal(isMoveLegalForHand(leadCoach.move, leadSingles, null, 1), true);

    const leadMixed = cards('3♠', '5♠', '5♥', 'K♠', 'K♥');
    const mixedCtx = {
      oppHands: [cards('4♦'), cards('6♠', '7♠', '8♠', '9♠', '10♠')],
      scores: [500, 500, 500],
    };
    for (const level of [0, 1, 2, 3]) {
      const runs = level === 0 ? 12 : 1;
      for (let i = 0; i < runs; i++) {
        const m = choose(leadMixed, null, level, [1, 5], level === 3 ? mixedCtx : null);
        assert.ok(m);
        assert.equal(isMoveLegalForHand(m, leadMixed, null, 1), true);
        if (m.type === '单张') assert.equal(m.high, 13);
      }
    }
    const mixedCoach = coach(leadMixed, null, [1, 5]);
    assert.ok(mixedCoach.move);
    assert.equal(isMoveLegalForHand(mixedCoach.move, leadMixed, null, 1), true);
    if (mixedCoach.move.type === '单张') assert.equal(mixedCoach.move.high, 13);

    const nonNext1Med = choose(leadSingles, prevSingle6, 1, [5, 1]);
    const nonNext1Hard = choose(leadSingles, prevSingle6, 2, [5, 1]);
    const nonNext1Coach = coach(leadSingles, prevSingle6, [5, 1]);
    assert.equal(nonNext1Med.type, '单张');
    assert.equal(nonNext1Med.high, 7);
    assert.equal(nonNext1Hard.type, '单张');
    assert.equal(nonNext1Hard.high, 7);
    assert.equal(nonNext1Coach.move.type, '单张');
    assert.equal(nonNext1Coach.move.high, 7);
  });
});
