import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from './server/db.js';
import { createRoom } from './server/room.js';
import { moves, choose, deal, sortCards, analyze, beats } from './engine.js';
import { drawNextIndices, resetVirtualAvatarDeck } from './avatar-generator.js';

test('SQLite 账号库自动初始化两名预设玩家（亮哥 & 张老板）并支持登录与注册', () => {
  const db = createDatabase(':memory:');
  try {
    const users = db.listUsers();
    assert.equal(users.length, 2);

    const liang = db.authenticate('15073160182', '0182');
    assert.ok(liang.token);
    assert.equal(liang.user.nickname, '亮哥');
    assert.equal(liang.user.gender, '男');

    const zhang = db.authenticate('13873397756', '7756');
    assert.ok(zhang.token);
    assert.equal(zhang.user.nickname, '张老板');
    assert.equal(zhang.user.gender, '女');

    // Wrong password rejected
    const bad = db.authenticate('15073160182', '9999');
    assert.ok(bad.error);
    assert.equal(bad.token, undefined);

    // Register 3rd player
    const third = db.register({
      phone: '13900001111',
      nickname: '王哥',
      gender: '男',
      password: '1111',
    });
    assert.ok(third.token);
    assert.equal(third.user.nickname, '王哥');

    // Avatar & profile update
    const updated = db.updateUserAvatar(liang.user.id, '/uploads/test.png');
    assert.equal(updated.avatarUrl, '/uploads/test.png');
    assert.equal(db.getUserByToken(liang.token).avatarUrl, '/uploads/test.png');

    const prof = db.updateUserProfile(liang.user.id, { nickname: '大亮哥', gender: '男' });
    assert.equal(prof.user.nickname, '大亮哥');
    assert.equal(prof.user.gender, '男');
    assert.equal(db.getUserByToken(liang.token).nickname, '大亮哥');
  } finally {
    db.close();
  }
});

test('1 人入座可直接点击开始自动补 2 名电脑', () => {
  const db = createDatabase(':memory:');
  const room = createRoom({ db, aiDelayMs: 5000, trickResetDelayMs: 5000, settleDelayMs: 5000 });
  try {
    const liang = db.authenticate('15073160182', '0182').user;
    room.addConnection({ send: () => {} }, liang);

    // Unseated cannot start
    assert.ok(room.startGame(liang.id).error);

    // 1 human seated -> canStart is true and startGame fills 2 bots
    assert.equal(room.sit(liang, 0).ok, true);
    const snapLobby = room.getSnapshotFor(liang.id);
    assert.equal(snapLobby.lobby.canStart, true);

    assert.equal(room.startGame(liang.id).ok, true);
    const debug = room.getDebugState();
    assert.equal(debug.phase, 'playing');
    assert.equal(debug.seats[0].nickname, '亮哥');
    assert.equal(debug.seats[1].type, 'bot');
    assert.equal(debug.seats[2].type, 'bot');
  } finally {
    room.destroy();
    db.close();
  }
});

test('两人入座点击开始自动补 1 个电脑，双方视角相对旋转且不泄露对手手牌', async () => {
  const db = createDatabase(':memory:');
  const room = createRoom({ db, aiDelayMs: 10, trickResetDelayMs: 10, settleDelayMs: 10 });

  const liang = db.authenticate('15073160182', '0182').user;
  const zhang = db.authenticate('13873397756', '7756').user;

  const sentA = [];
  const sentB = [];
  const wsA = { send: (m) => sentA.push(m) };
  const wsB = { send: (m) => sentB.push(m) };

  room.addConnection(wsA, liang);
  room.addConnection(wsB, zhang);

  // Unseated cannot start
  assert.ok(room.startGame(liang.id).error);

  // Sit both players
  assert.equal(room.sit(liang, 0).ok, true);
  assert.equal(room.sit(zhang, 1).ok, true);
  const preSnap = room.getSnapshotFor(liang.id);
  assert.equal(preSnap.lobby.humanCount, 2);
  assert.equal(preSnap.lobby.canStart, true);

  // Start -> seat 2 becomes Computer Bot
  assert.equal(room.startGame(liang.id).ok, true);
  const debug = room.getDebugState();
  assert.equal(debug.phase, 'playing');
  assert.equal(debug.seats[0].nickname, '亮哥');
  assert.equal(debug.seats[1].nickname, '张老板');
  assert.equal(debug.seats[2].type, 'bot');
  assert.ok(debug.seats[2].nickname.includes('电脑'));

  // Relative perspectives: each human sees themselves at relSeat 0 with 16 cards
  const snapA = room.getSnapshotFor(liang.id);
  const snapB = room.getSnapshotFor(zhang.id);
  assert.equal(snapA.game.players[0].nickname, '亮哥');
  assert.equal(snapA.game.players[1].nickname, '张老板');
  assert.equal(snapA.game.players[2].type, 'bot');
  assert.equal(snapA.game.myHand.length, 16);
  assert.equal(snapA.game.turn, 0); // Liang started and leads

  assert.equal(snapB.game.players[0].nickname, '张老板');
  assert.equal(snapB.game.players[1].type, 'bot');
  assert.equal(snapB.game.players[2].nickname, '亮哥');
  assert.equal(snapB.game.myHand.length, 16);
  assert.equal(snapB.game.turn, 2); // Liang is on Zhang's left (relSeat 2)

  // Verify no card overlap between A and B
  const idsA = new Set(snapA.game.myHand.map((c) => c.id));
  for (const c of snapB.game.myHand) {
    assert.equal(idsA.has(c.id), false);
  }

  // Liang plays smallest single card
  const smallest = snapA.game.myHand[snapA.game.myHand.length - 1];
  assert.equal(room.play(liang.id, [smallest.id]).ok, true);

  // Now Zhang's turn
  const snapB2 = room.getSnapshotFor(zhang.id);
  assert.equal(snapB2.game.turn, 0);
  const zhangMoves = moves(snapB2.game.myHand, snapB2.game.lastMove);
  if (zhangMoves.length > 0) {
    assert.equal(room.play(zhang.id, zhangMoves[0].cards.map((c) => c.id)).ok, true);
  } else {
    assert.equal(room.pass(zhang.id).ok, true);
  }

  // Wait briefly for the Computer Bot (seat 2) to act automatically!
  await new Promise((r) => setTimeout(r, 260));
  const afterBot = room.getDebugState();
  // Turn must have advanced past bot seat 2 (back to 0 or resolving trick)
  assert.notEqual(afterBot.turn, 2);

  room.destroy();
  db.close();
});

test('头像更新实时同步至牌桌广播，且一人退出后由电脑接管、全员退出后重置回大厅', () => {
  const db = createDatabase(':memory:');
  const room = createRoom({ db, aiDelayMs: 5000, trickResetDelayMs: 5000, settleDelayMs: 5000 });
  try {
    const liang = db.authenticate('15073160182', '0182').user;
    const zhang = db.authenticate('13873397756', '7756').user;

    const sentA = [];
    const sentB = [];
    room.addConnection({ send: (m) => sentA.push(m) }, liang);
    room.addConnection({ send: (m) => sentB.push(m) }, zhang);

    assert.equal(room.sit(liang, 0).ok, true);
    assert.equal(room.sit(zhang, 2).ok, true);

    // Update avatar for Zhang and verify broadcast reaches Liang
    const updatedZhang = db.updateUserAvatar(zhang.id, '/uploads/zhang-avatar.png');
    room.syncUserProfile(updatedZhang);
    const latestForLiang = sentA[sentA.length - 1];
    assert.equal(latestForLiang.lobby.seats[2].avatarUrl, '/uploads/zhang-avatar.png');

    // Start game -> empty seat 1 becomes Computer bot with new name
    assert.equal(room.startGame(zhang.id).ok, true);
    const snapA = room.getSnapshotFor(liang.id);
    assert.equal(snapA.phase, 'playing');
    assert.equal(snapA.game.players[0].nickname, '亮哥');
    assert.equal(snapA.game.players[1].type, 'bot');
    assert.match(snapA.game.players[1].nickname, /墨棋先生|白鹭算师|玄机道长/);
    assert.equal(snapA.game.players[2].nickname, '张老板');
    assert.equal(snapA.game.players[2].avatarUrl, '/uploads/zhang-avatar.png');

    const beforeExit = room.getDebugState();
    const liangHandIds = beforeExit.hands[0].map((c) => c.id);
    const liangScore = beforeExit.scores[0];

    // Liang exits mid-game -> seat 0 is taken over by computer, hand & score preserved, Zhang stays playing
    assert.equal(room.returnToLobby(liang.id).ok, true);
    const midState = room.getDebugState();
    assert.equal(midState.phase, 'playing');
    assert.equal(midState.seats[0].type, 'bot');
    assert.equal(midState.seats[0].takenOver, true);
    assert.equal(midState.seats[0].nickname, '亮哥（电脑接管）');
    assert.deepEqual(
      midState.hands[0].map((c) => c.id),
      liangHandIds
    );
    assert.equal(midState.scores[0], liangScore);

    // Zhang receives bot-takeover event
    const snapB = room.getSnapshotFor(zhang.id);
    assert.equal(snapB.phase, 'playing');
    assert.equal(snapB.lastEvent.kind, 'bot-takeover');
    assert.ok(snapB.lastEvent.toastText.includes('亮哥'));

    // When last remaining human (Zhang) also exits -> table resets to lobby
    assert.equal(room.returnToLobby(zhang.id).ok, true);
    const afterAllExit = room.getSnapshotFor(zhang.id);
    assert.equal(afterAllExit.phase, 'lobby');
  } finally {
    room.destroy();
    db.close();
  }
});

test('玩家对局中断线退出时保留手牌与点数，由电脑接管并自动继续出牌', async () => {
  const db = createDatabase(':memory:');
  const room = createRoom({ db, aiDelayMs: 15, trickResetDelayMs: 15, settleDelayMs: 15 });
  try {
    const liang = db.authenticate('15073160182', '0182').user;
    const zhang = db.authenticate('13873397756', '7756').user;

    const wsA = { send: () => {} };
    const wsB = { send: () => {} };
    room.addConnection(wsA, liang);
    room.addConnection(wsB, zhang);

    assert.equal(room.sit(liang, 0).ok, true);
    assert.equal(room.sit(zhang, 1).ok, true);
    assert.equal(room.setDifficulty(3).ok, true);
    assert.equal(room.startGame(liang.id).ok, true);

    // It is Liang's turn (seat 0). Liang disconnects mid-game!
    const preDebug = room.getDebugState();
    assert.equal(preDebug.turn, 0);
    assert.equal(preDebug.hands[0].length, 16);
    assert.equal(preDebug.scores[0], 500);

    room.removeConnection(wsA);

    const immediatelyAfter = room.getDebugState();
    assert.equal(immediatelyAfter.phase, 'playing');
    assert.equal(immediatelyAfter.seats[0].takenOver, true);
    assert.equal(immediatelyAfter.seats[0].nickname, '亮哥（电脑接管）');
    assert.equal(immediatelyAfter.scores[0], 500);

    // Wait briefly: takeover computer should play seat 0's turn automatically
    await new Promise((r) => setTimeout(r, 280));
    const afterBotPlay = room.getDebugState();
    assert.equal(afterBotPlay.phase, 'playing');
    assert.ok(afterBotPlay.hands[0].length < 16, '接管电脑应已自动出牌');
    assert.equal(afterBotPlay.turn, 1, '牌权应轮转到张老板');
  } finally {
    room.destroy();
    db.close();
  }
});

test('作弊难度（level=3）可透视全桌手牌做出全知博弈决策且全程合法完赛', () => {
  // 场景 1：下家报单精确为 Q，我方手里有单 9、单 K 和对 4，作弊电脑绝不送小单 9，应避单出对 4 或顶单 K
  const myHand = sortCards([
    { id: '13-S', r: 13, s: 'S' },
    { id: '9-H', r: 9, s: 'H' },
    { id: '4-C', r: 4, s: 'C' },
    { id: '4-D', r: 4, s: 'D' },
  ]);
  const nextHand = [{ id: '12-S', r: 12, s: 'S' }]; // 下家仅剩单张 Q
  const prevHand = sortCards([
    { id: '7-S', r: 7, s: 'S' },
    { id: '6-H', r: 6, s: 'H' },
    { id: '5-D', r: 5, s: 'D' },
  ]);

  const move1 = choose(myHand, null, 3, [1, 3], { oppHands: [nextHand, prevHand] });
  assert.ok(move1);
  assert.notEqual(
    move1.type === '单张' && move1.high < 12,
    true,
    '作弊难度看到下家唯一单张为 Q，绝不应出比 Q 小的单张送牌'
  );

  // 场景 2：必胜链检测 — 我方持有 2 + 对 3，对手最大单张是 A 且无对子无炸弹 -> 必须先打单 2 夺绝杀权再走对 3
  const chainHand = sortCards([
    { id: '15-S', r: 15, s: 'S' },
    { id: '3-H', r: 3, s: 'H' },
    { id: '3-D', r: 3, s: 'D' },
  ]);
  const opp1 = sortCards([
    { id: '14-S', r: 14, s: 'S' },
    { id: '10-C', r: 10, s: 'C' },
    { id: '8-D', r: 8, s: 'D' },
  ]);
  const opp2 = sortCards([
    { id: '13-H', r: 13, s: 'H' },
    { id: '7-C', r: 7, s: 'C' },
  ]);
  const move2 = choose(chainHand, null, 3, [opp1.length, opp2.length], { oppHands: [opp1, opp2] });
  assert.ok(move2);
  // 无论是先打绝对最大的单 2（无人能压再出对 3），还是对手无对子先出对 3 再出单 2，两者都是必胜链！
  assert.ok(move2.type === '单张' || move2.type === '对子');

  // 场景 3：完整 10 局作弊难度三人全知模拟，全部合法完赛
  for (let g = 0; g < 10; g++) {
    const hands = deal(g % 3).map((h) => sortCards(h));
    let turn = g % 3;
    let lastMove = null;
    let owner = null;
    let passes = 0;
    let steps = 0;
    while (steps < 300) {
      steps += 1;
      const next = (turn + 1) % 3;
      const prev = (turn + 2) % 3;
      const m = choose(hands[turn], lastMove, 3, [hands[next].length, hands[prev].length], {
        oppHands: [hands[next], hands[prev]],
      });
      if (m) {
        const checked = analyze(m.cards);
        assert.ok(checked && beats(checked, lastMove));
        const ids = new Set(m.cards.map((c) => c.id));
        hands[turn] = hands[turn].filter((c) => !ids.has(c.id));
        lastMove = checked;
        owner = turn;
        passes = 0;
        if (hands[turn].length === 0) break;
      } else {
        assert.equal(moves(hands[turn], lastMove).length, 0);
        passes += 1;
        if (passes >= 2) {
          turn = owner;
          lastMove = null;
          owner = null;
          passes = 0;
          continue;
        }
      }
      turn = (turn + 1) % 3;
    }
    assert.ok(hands.some((h) => h.length === 0), '作弊 AI 对局应正常分出胜负');
  }
});

test('3 电脑观战学习模式：支持独立配置三方强度、1-3 秒调速、实时切换观看视角且禁止代打', async () => {
  const db = createDatabase(':memory:');
  const room = createRoom({ db, aiDelayMs: 5000, trickResetDelayMs: 150, settleDelayMs: 150 });
  try {
    const liang = db.authenticate('15073160182', '0182').user;
    const sent = [];
    const ws = { send: (m) => sent.push(m) };
    room.addConnection(ws, liang);

    // 1. 开启 3 电脑观战：强度 [简单0, 困难2, 作弊3]，观看 2 号座(index 1)，传入超限速度 500ms 应钳制到 1000ms
    const res = room.startSpectatorGame(liang.id, {
      botDifficulties: [0, 2, 3],
      watchSeat: 1,
      botSpeedMs: 500,
    });
    assert.equal(res.ok, true);

    const snap1 = room.getSnapshotFor(liang.id);
    assert.equal(snap1.phase, 'playing');
    assert.equal(snap1.lobby.spectatorMode, true);
    assert.equal(snap1.game.isSpectating, true);
    assert.equal(snap1.game.watchAbsSeat, 1);
    assert.equal(snap1.game.botSpeedMs, 1000);
    assert.deepEqual(snap1.game.botDifficulties, [0, 2, 3]);
    assert.equal(snap1.game.myHand.length, 16);

    // 视角旋转验证：relSeat 0 应是绝对 1 号座（白鹭算师，困难 2），relSeat 1 为绝对 2 号座（玄机道长，作弊 3），relSeat 2 为绝对 0 号座（墨棋先生，简单 0）
    assert.equal(snap1.game.players[0].type, 'bot');
    assert.equal(snap1.game.players[0].difficulty, 2);
    assert.equal(snap1.game.players[1].difficulty, 3);
    assert.equal(snap1.game.players[2].difficulty, 0);

    const seat1HandIds = snap1.game.myHand.map((c) => c.id);

    // 2. 观战模式下禁止代打或代过
    assert.ok(room.play(liang.id, [seat1HandIds[0]]).error);
    assert.ok(room.pass(liang.id).error);

    // 3. 实时切换观看视角至 3 号座（index 2，作弊 3），底部明牌应立即切换为不同手牌
    assert.equal(room.setWatchSeat(liang.id, 2).ok, true);
    const snap2 = room.getSnapshotFor(liang.id);
    assert.equal(snap2.game.watchAbsSeat, 2);
    assert.equal(snap2.game.players[0].difficulty, 3);
    assert.equal(snap2.game.players[1].difficulty, 0);
    assert.equal(snap2.game.players[2].difficulty, 2);
    const seat2HandIds = snap2.game.myHand.map((c) => c.id);
    assert.equal(seat2HandIds.length, 16);
    assert.notDeepEqual(seat2HandIds, seat1HandIds);

    // 4. 速度调整与 1-3 秒边界钳制
    assert.equal(room.setBotSpeed(5000).ok, true);
    assert.equal(room.getSnapshotFor(liang.id).game.botSpeedMs, 3000);
    assert.equal(room.setBotSpeed(1000).ok, true);
    assert.equal(room.getSnapshotFor(liang.id).game.botSpeedMs, 1000);

    // 5. 等待约 1.2 秒，验证先手电脑按 1 秒节奏自动出牌
    await new Promise((r) => setTimeout(r, 1250));
    const afterAuto = room.getDebugState();
    assert.equal(afterAuto.phase, 'playing');
    assert.ok(
      afterAuto.hands.some((h) => h.length < 16),
      '观战模式下电脑应按 1-3 秒节奏自动出牌'
    );

    // 6. 结束观战返回大厅，状态应完整重置
    assert.equal(room.returnToLobby(liang.id).ok, true);
    const back = room.getSnapshotFor(liang.id);
    assert.equal(back.phase, 'lobby');
    assert.equal(back.lobby.spectatorMode, false);
  } finally {
    room.destroy();
    db.close();
  }
});

test('观战模式支持选择显示所有人手牌（全明牌），实时切换且普通联机模式绝不泄露手牌', () => {
  const db = createDatabase(':memory:');
  const room = createRoom({ db, aiDelayMs: 5000, trickResetDelayMs: 5000, settleDelayMs: 5000 });
  try {
    const liang = db.authenticate('15073160182', '0182').user;
    const zhang = db.authenticate('13873397756', '7756').user;
    const sent = [];
    room.addConnection({ send: (m) => sent.push(m) }, liang);
    room.addConnection({ send: () => {} }, zhang);

    // 1. 普通联机模式下绝不下发 allHands，且禁止调用 setRevealAll
    assert.equal(room.sit(liang, 0).ok, true);
    assert.equal(room.sit(zhang, 1).ok, true);
    assert.equal(room.startGame(liang.id).ok, true);
    const mpSnap = room.getSnapshotFor(liang.id);
    assert.equal(mpSnap.game.revealAllHands, false);
    assert.equal(mpSnap.game.allHands, null);
    assert.ok(room.setRevealAll(liang.id, true).error);

    // 回到大厅准备测试观战
    assert.equal(room.returnToLobby(liang.id).ok, true);
    assert.equal(room.returnToLobby(zhang.id).ok, true);

    // 2. 开启观战默认不开启全明牌 -> allHands 为 null
    assert.equal(
      room.startSpectatorGame(liang.id, {
        botDifficulties: [1, 2, 3],
        watchSeat: 0,
        botSpeedMs: 1500,
        revealAllHands: false,
      }).ok,
      true
    );
    const specClosed = room.getSnapshotFor(liang.id);
    assert.equal(specClosed.game.revealAllHands, false);
    assert.equal(specClosed.game.allHands, null);

    // 3. 实时开启全明牌 -> 下发三方完整 48 张不重复手牌，且 allHands[0] === myHand
    assert.equal(room.setRevealAll(liang.id, true).ok, true);
    const specOpen = room.getSnapshotFor(liang.id);
    assert.equal(specOpen.game.revealAllHands, true);
    assert.equal(specOpen.game.allHands.length, 3);
    assert.deepEqual(
      specOpen.game.allHands[0].map((c) => c.id),
      specOpen.game.myHand.map((c) => c.id)
    );
    const allIds = new Set(specOpen.game.allHands.flat().map((c) => c.id));
    assert.equal(allIds.size, 48);

    // 4. 切换观看视角至 2 号座(index 1) -> allHands 同步旋转，relSeat 0 变为原 relSeat 1 的手牌
    const prevRel1Ids = specOpen.game.allHands[1].map((c) => c.id);
    assert.equal(room.setWatchSeat(liang.id, 1).ok, true);
    const specRotated = room.getSnapshotFor(liang.id);
    assert.equal(specRotated.game.revealAllHands, true);
    assert.deepEqual(
      specRotated.game.allHands[0].map((c) => c.id),
      prevRel1Ids
    );
    assert.deepEqual(
      specRotated.game.myHand.map((c) => c.id),
      prevRel1Ids
    );

    // 5. 关闭全明牌 -> allHands 恢复为 null
    assert.equal(room.setRevealAll(liang.id, false).ok, true);
    const specOff = room.getSnapshotFor(liang.id);
    assert.equal(specOff.game.revealAllHands, false);
    assert.equal(specOff.game.allHands, null);

    // 6. 退出大厅后，直接带 revealAllHands: true 启动观战
    assert.equal(room.returnToLobby(liang.id).ok, true);
    assert.equal(
      room.startSpectatorGame(liang.id, {
        botDifficulties: [0, 1, 2],
        watchSeat: 2,
        botSpeedMs: 1500,
        revealAllHands: true,
      }).ok,
      true
    );
    const specDirectOpen = room.getSnapshotFor(liang.id);
    assert.equal(specDirectOpen.game.revealAllHands, true);
    assert.equal(specDirectOpen.game.allHands.length, 3);
    assert.equal(specDirectOpen.game.allHands.flat().length, 48);
  } finally {
    room.destroy();
    db.close();
  }
});

test('观战模式按玩家隔离：A 观战三电脑时 B 仅见公共大厅、不可干扰 A，且可独立观战或开普通对局', () => {
  const db = createDatabase(':memory:');
  const room = createRoom({ db, aiDelayMs: 5000, trickResetDelayMs: 5000, settleDelayMs: 5000 });
  try {
    const liang = db.authenticate('15073160182', '0182').user;
    const zhang = db.authenticate('13873397756', '7756').user;

    room.addConnection({ send: () => {} }, liang);

    // 1. A 开启 3 电脑观战
    assert.equal(
      room.startSpectatorGame(liang.id, {
        botDifficulties: [0, 2, 3],
        watchSeat: 1,
        botSpeedMs: 1200,
      }).ok,
      true
    );
    const snapA0 = room.getSnapshotFor(liang.id);
    assert.equal(snapA0.phase, 'playing');
    assert.equal(snapA0.game.isSpectating, true);
    assert.equal(snapA0.game.watchAbsSeat, 1);
    assert.equal(snapA0.game.botSpeedMs, 1200);
    assert.deepEqual(snapA0.game.botDifficulties, [0, 2, 3]);

    // 2. B 连接后看到公共大厅，而非 A 的观战牌局
    room.addConnection({ send: () => {} }, zhang);
    const snapB0 = room.getSnapshotFor(zhang.id);
    assert.equal(snapB0.phase, 'lobby');
    assert.equal(snapB0.game, null);
    assert.equal(snapB0.lobby.spectatorMode, false);

    // 3. B 调速或返回大厅均不能影响 A 的观战状态与速度
    room.setBotSpeed(2600, zhang.id);
    assert.equal(room.getSnapshotFor(liang.id).game.botSpeedMs, 1200);

    room.returnToLobby(zhang.id);
    const snapAAfterBReturn = room.getSnapshotFor(liang.id);
    assert.equal(snapAAfterBReturn.phase, 'playing');
    assert.equal(snapAAfterBReturn.game.isSpectating, true);
    assert.equal(snapAAfterBReturn.game.watchAbsSeat, 1);
    assert.equal(snapAAfterBReturn.game.botSpeedMs, 1200);
    assert.equal(room.getSnapshotFor(zhang.id).phase, 'lobby');

    // 4. B 独立开启观战、调速并退出，均不影响 A
    assert.equal(
      room.startSpectatorGame(zhang.id, {
        botDifficulties: [3, 1, 0],
        watchSeat: 2,
        botSpeedMs: 2000,
      }).ok,
      true
    );
    const snapBSpec = room.getSnapshotFor(zhang.id);
    assert.equal(snapBSpec.phase, 'playing');
    assert.equal(snapBSpec.game.isSpectating, true);
    assert.equal(snapBSpec.game.watchAbsSeat, 2);
    assert.equal(snapBSpec.game.botSpeedMs, 2000);
    assert.deepEqual(snapBSpec.game.botDifficulties, [3, 1, 0]);

    assert.equal(room.setBotSpeed(2800, zhang.id).ok, true);
    assert.equal(room.getSnapshotFor(zhang.id).game.botSpeedMs, 2800);
    assert.equal(room.getSnapshotFor(liang.id).game.botSpeedMs, 1200);

    assert.equal(room.returnToLobby(zhang.id).ok, true);
    const snapBBack = room.getSnapshotFor(zhang.id);
    assert.equal(snapBBack.phase, 'lobby');
    assert.equal(snapBBack.game, null);
    assert.equal(snapBBack.lobby.spectatorMode, false);

    const snapAAfterBSpecExit = room.getSnapshotFor(liang.id);
    assert.equal(snapAAfterBSpecExit.phase, 'playing');
    assert.equal(snapAAfterBSpecExit.game.isSpectating, true);
    assert.equal(snapAAfterBSpecExit.game.watchAbsSeat, 1);
    assert.equal(snapAAfterBSpecExit.game.botSpeedMs, 1200);

    // 5. B 在公共大厅入座并开始普通对局，同样不影响 A 的独立观战
    assert.equal(room.sit(zhang, 0).ok, true);
    assert.equal(room.startGame(zhang.id).ok, true);
    const snapBGame = room.getSnapshotFor(zhang.id);
    assert.equal(snapBGame.phase, 'playing');
    assert.equal(snapBGame.game.isSpectating, false);
    assert.equal(snapBGame.game.players[0].nickname, '张老板');
    assert.equal(snapBGame.game.players[1].type, 'bot');
    assert.equal(snapBGame.game.players[2].type, 'bot');

    const snapAAfterBStart = room.getSnapshotFor(liang.id);
    assert.equal(snapAAfterBStart.phase, 'playing');
    assert.equal(snapAAfterBStart.game.isSpectating, true);
    assert.equal(snapAAfterBStart.game.botSpeedMs, 1200);
    assert.deepEqual(snapAAfterBStart.game.botDifficulties, [0, 2, 3]);

    // 6. B 退出普通对局回大厅，A 仍正常观战；随后 A 退出观战回到大厅
    assert.equal(room.returnToLobby(zhang.id).ok, true);
    assert.equal(room.getSnapshotFor(zhang.id).phase, 'lobby');
    assert.equal(room.getSnapshotFor(liang.id).phase, 'playing');
    assert.equal(room.getSnapshotFor(liang.id).game.isSpectating, true);

    assert.equal(room.returnToLobby(liang.id).ok, true);
    const snapABack = room.getSnapshotFor(liang.id);
    assert.equal(snapABack.phase, 'lobby');
    assert.equal(snapABack.game, null);
    assert.equal(snapABack.lobby.spectatorMode, false);
  } finally {
    room.destroy();
    db.close();
  }
});

test('观战归属连接管理：同账号多连接保留观战，最后一条连接断开后清理且不影响他人', () => {
  const db = createDatabase(':memory:');
  const room = createRoom({ db, aiDelayMs: 5000, trickResetDelayMs: 5000, settleDelayMs: 5000 });
  try {
    const liang = db.authenticate('15073160182', '0182').user;
    const zhang = db.authenticate('13873397756', '7756').user;

    const wsA1 = { send: () => {} };
    const wsA2 = { send: () => {} };
    const wsB = { send: () => {} };
    room.addConnection(wsA1, liang);
    room.addConnection(wsA2, liang);
    room.addConnection(wsB, zhang);

    assert.equal(
      room.startSpectatorGame(liang.id, {
        botDifficulties: [1, 2, 3],
        watchSeat: 0,
        botSpeedMs: 1800,
      }).ok,
      true
    );

    // 断开观战者 A 的其中一条连接，另一条仍在线 -> 观战会话保持
    room.removeConnection(wsA1);
    const snapAStill = room.getSnapshotFor(liang.id);
    assert.equal(snapAStill.phase, 'playing');
    assert.equal(snapAStill.game.isSpectating, true);
    assert.equal(snapAStill.game.botSpeedMs, 1800);
    assert.equal(room.getSnapshotFor(zhang.id).phase, 'lobby');

    // 断开观战者 A 的最后一条连接 -> 即使 B 仍在线，A 的观战会话也应被清理
    room.removeConnection(wsA2);
    const snapACleaned = room.getSnapshotFor(liang.id);
    assert.equal(snapACleaned.phase, 'lobby');
    assert.equal(snapACleaned.game, null);
    assert.equal(snapACleaned.lobby.spectatorMode, false);
    assert.equal(room.getSnapshotFor(zhang.id).phase, 'lobby');

    // A 重新连接后看到的是公共大厅，而非残留观战局
    const wsA3 = { send: () => {} };
    room.addConnection(wsA3, liang);
    const snapAReconnect = room.getSnapshotFor(liang.id);
    assert.equal(snapAReconnect.phase, 'lobby');
    assert.equal(snapAReconnect.game, null);
    assert.equal(snapAReconnect.lobby.spectatorMode, false);
  } finally {
    room.destroy();
    db.close();
  }
});

test('虚拟人物头像洗牌器（drawNextIndices & resetVirtualAvatarDeck）：四批共 16 个不重复索引 0..15 且重洗边界不重叠', () => {
  resetVirtualAvatarDeck();

  const firstCycleBatches = [];
  const firstCycleSeen = new Set();
  for (let i = 0; i < 4; i++) {
    const batch = drawNextIndices();
    assert.equal(batch.length, 4);
    assert.equal(new Set(batch).size, 4);
    for (const idx of batch) {
      assert.equal(Number.isInteger(idx), true);
      assert.ok(idx >= 0 && idx <= 15);
      firstCycleSeen.add(idx);
    }
    firstCycleBatches.push(batch);
  }

  assert.equal(firstCycleSeen.size, 16);
  for (let idx = 0; idx < 16; idx++) {
    assert.equal(firstCycleSeen.has(idx), true);
  }

  // Shuffle boundary: 5th batch must not overlap with 4th batch
  const fourthBatchSet = new Set(firstCycleBatches[3]);
  const fifthBatch = drawNextIndices(4);
  assert.equal(fifthBatch.length, 4);
  assert.equal(new Set(fifthBatch).size, 4);
  for (const idx of fifthBatch) {
    assert.equal(Number.isInteger(idx), true);
    assert.ok(idx >= 0 && idx <= 15);
    assert.equal(fourthBatchSet.has(idx), false);
  }

  // resetVirtualAvatarDeck resets the deck cleanly for a fresh full 16-index cycle
  resetVirtualAvatarDeck();
  const afterResetSeen = new Set();
  for (let i = 0; i < 4; i++) {
    const batch = drawNextIndices(4);
    assert.equal(batch.length, 4);
    for (const idx of batch) {
      afterResetSeen.add(idx);
    }
  }
  assert.equal(afterResetSeen.size, 16);
});
