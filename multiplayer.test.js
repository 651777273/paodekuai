import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from './server/db.js';
import { createRoom } from './server/room.js';
import { moves } from './engine.js';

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

    // Avatar update
    const updated = db.updateUserAvatar(liang.user.id, '/uploads/test.png');
    assert.equal(updated.avatarUrl, '/uploads/test.png');
    assert.equal(db.getUserByToken(liang.token).avatarUrl, '/uploads/test.png');
  } finally {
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

  // Only 1 seated -> cannot start
  assert.equal(room.sit(liang, 0).ok, true);
  assert.ok(room.startGame(liang.id).error);

  // 2nd player sits at seat 1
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

test('头像更新实时同步至牌桌广播，且支持返回大厅清理电脑补位', () => {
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

    // Start game -> empty seat 1 becomes Computer bot
    assert.equal(room.startGame(zhang.id).ok, true);
    const snapA = room.getSnapshotFor(liang.id);
    assert.equal(snapA.phase, 'playing');
    assert.equal(snapA.game.players[0].nickname, '亮哥');
    assert.equal(snapA.game.players[1].type, 'bot');
    assert.equal(snapA.game.players[2].nickname, '张老板');
    assert.equal(snapA.game.players[2].avatarUrl, '/uploads/zhang-avatar.png');

    // Return to lobby removes bot but keeps both humans seated
    assert.equal(room.returnToLobby(liang.id).ok, true);
    const afterLobby = room.getSnapshotFor(liang.id);
    assert.equal(afterLobby.phase, 'lobby');
    assert.equal(afterLobby.lobby.seats[0].nickname, '亮哥');
    assert.equal(afterLobby.lobby.seats[1], null);
    assert.equal(afterLobby.lobby.seats[2].nickname, '张老板');
  } finally {
    room.destroy();
    db.close();
  }
});
