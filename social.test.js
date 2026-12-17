import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMultiplayerServer } from './server/index.js';

const VALID_STATUSES = new Set(['lobby', 'seated', 'playing', 'settled', 'spectating']);

class TestClient {
  constructor(ws) {
    this.ws = ws;
    this.messages = [];
    this.waiters = new Set();

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      this.messages.push(msg);
      for (const waiter of Array.from(this.waiters)) {
        if (waiter.predicate(msg)) {
          waiter.resolve(msg);
        }
      }
    });
  }

  mark() {
    return this.messages.length;
  }

  latest(type) {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      if (this.messages[i]?.type === type) return this.messages[i];
    }
    return null;
  }

  send(payload) {
    this.ws.send(JSON.stringify(payload));
  }

  waitFor(predicate, { from = 0, timeoutMs = 3000, label = 'message' } = {}) {
    for (let i = from; i < this.messages.length; i++) {
      if (predicate(this.messages[i])) {
        return Promise.resolve(this.messages[i]);
      }
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve: (msg) => {
          clearTimeout(waiter.timer);
          this.waiters.delete(waiter);
          resolve(msg);
        },
        reject: (err) => {
          clearTimeout(waiter.timer);
          this.waiters.delete(waiter);
          reject(err);
        },
        timer: setTimeout(() => {
          this.waiters.delete(waiter);
          const recent = this.messages.slice(-5).map((m) => m.type).join(', ');
          reject(new Error(`Timed out waiting for ${label} after ${timeoutMs}ms (recent: [${recent}])`));
        }, timeoutMs),
      };
      this.waiters.add(waiter);
    });
  }

  async sync() {
    const from = this.mark();
    this.send({ type: 'ping' });
    await this.waitFor((m) => m.type === 'pong', { from, label: 'pong' });
  }

  async close() {
    for (const waiter of Array.from(this.waiters)) {
      waiter.reject(new Error('WebSocket closed'));
    }
    if (this.ws.readyState === WebSocket.CLOSED) return;
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 1000);
      timer.unref?.();
      this.ws.addEventListener(
        'close',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
      if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
        this.ws.close();
      }
    });
  }
}

function connectClient(port, token, timeoutMs = 3000) {
  const url = `ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`;
  const ws = new WebSocket(url);
  const client = new TestClient(ws);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`Timed out connecting WebSocket after ${timeoutMs}ms`));
    }, timeoutMs);
    const cleanup = () => clearTimeout(timer);
    ws.addEventListener(
      'open',
      () => {
        cleanup();
        resolve(client);
      },
      { once: true }
    );
    ws.addEventListener(
      'error',
      () => {
        cleanup();
        reject(new Error('WebSocket connection error'));
      },
      { once: true }
    );
  });
}

async function withServer(fn) {
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paodekuai-social-'));
  const app = createMultiplayerServer({
    dbPath: ':memory:',
    uploadsDir,
    aiDelayMs: 5000,
    trickResetDelayMs: 5000,
    settleDelayMs: 5000,
  });
  const clients = [];
  const connect = async (token) => {
    const client = await connectClient(port, token);
    clients.push(client);
    return client;
  };
  const { port } = await app.listen(0, '127.0.0.1');
  try {
    const liang = app.db.authenticate('15073160182', '0182');
    const zhang = app.db.authenticate('13873397756', '7756');
    assert.ok(liang.token && zhang.token);
    await fn({ app, port, liang, zhang, connect });
  } finally {
    await Promise.allSettled(clients.map((c) => c.close()));
    await app.close();
    fs.rmSync(uploadsDir, { recursive: true, force: true });
  }
}

function assertSocialPlayer(player, expectedUser, expectedStatus, expectedCanInvite) {
  assert.ok(player, 'expected online player entry');
  assert.equal(player.id, expectedUser.id);
  assert.equal(player.nickname, expectedUser.nickname);
  assert.equal(typeof player.avatarUrl, 'string');
  assert.equal(VALID_STATUSES.has(player.status), true);
  assert.equal(player.status, expectedStatus);
  assert.equal(player.canInvite, expectedCanInvite);
}

test('在线社交列表、观战状态、邀请拒绝保留观战及再次邀请接受后双人入座（不自动开局）', async () => {
  await withServer(async ({ app, liang, zhang, connect }) => {
    const liangWs = await connect(liang.token);
    const zhangWs = await connect(zhang.token);

    // 1. 双方均上线：各自 social.players 仅包含对方（不含自己）
    const liangSocial0 = await liangWs.waitFor(
      (m) => m.type === 'social' && m.players.length === 1,
      { label: 'liang initial social' }
    );
    const zhangSocial0 = await zhangWs.waitFor(
      (m) => m.type === 'social' && m.players.length === 1,
      { label: 'zhang initial social' }
    );

    assert.equal(liangSocial0.incoming, null);
    assert.equal(liangSocial0.outgoing, null);
    assert.equal(liangSocial0.players.some((p) => p.id === liang.user.id), false);
    assertSocialPlayer(liangSocial0.players[0], zhang.user, 'lobby', true);

    assert.equal(zhangSocial0.incoming, null);
    assert.equal(zhangSocial0.outgoing, null);
    assert.equal(zhangSocial0.players.some((p) => p.id === zhang.user.id), false);
    assertSocialPlayer(zhangSocial0.players[0], liang.user, 'lobby', true);

    // 2. 张老板开启私人 3 电脑观战 -> 亮哥看到其状态变为 spectating 且可邀请
    const liangMarkSpec = liangWs.mark();
    const zhangMarkSpec = zhangWs.mark();
    zhangWs.send({
      type: 'start_spectator',
      botDifficulties: [1, 2, 3],
      watchSeat: 0,
      botSpeedMs: 3000,
      revealAllHands: false,
    });

    const zhangSpecState = await zhangWs.waitFor(
      (m) => m.type === 'state' && m.phase === 'playing' && m.game?.isSpectating === true,
      { from: zhangMarkSpec, label: 'zhang spectator state' }
    );
    assert.equal(zhangSpecState.game.isSpectating, true);

    const liangSocialSpec = await liangWs.waitFor(
      (m) => m.type === 'social' && m.players[0]?.status === 'spectating',
      { from: liangMarkSpec, label: 'liang sees zhang spectating' }
    );
    assertSocialPlayer(liangSocialSpec.players[0], zhang.user, 'spectating', true);

    // 3. 亮哥在大厅未入座状态下发起第一次邀请
    const liangMarkInv1 = liangWs.mark();
    const zhangMarkInv1 = zhangWs.mark();
    liangWs.send({ type: 'invite', targetId: zhang.user.id });

    const liangSocialInv1 = await liangWs.waitFor(
      (m) => m.type === 'social' && m.outgoing?.toId === zhang.user.id,
      { from: liangMarkInv1, label: 'liang outgoing invite 1' }
    );
    const zhangSocialInv1 = await zhangWs.waitFor(
      (m) => m.type === 'social' && m.incoming?.fromId === liang.user.id,
      { from: zhangMarkInv1, label: 'zhang incoming invite 1' }
    );

    const invite1 = liangSocialInv1.outgoing;
    assert.ok(invite1.id);
    assert.equal(invite1.nickname, zhang.user.nickname);
    assert.equal(typeof invite1.expiresAt, 'number');
    assert.ok(invite1.expiresAt > Date.now() && invite1.expiresAt <= Date.now() + 65_000);
    assert.equal(liangSocialInv1.incoming, null);

    assert.equal(zhangSocialInv1.incoming.id, invite1.id);
    assert.equal(zhangSocialInv1.incoming.nickname, liang.user.nickname);
    assert.equal(typeof zhangSocialInv1.incoming.expiresAt, 'number');
    assert.equal(zhangSocialInv1.outgoing, null);

    // 4. 张老板拒绝邀请 -> 亮哥收到 invite_notice，观战状态不受影响且亮哥仍未入座
    const liangMarkRej = liangWs.mark();
    const zhangMarkRej = zhangWs.mark();
    zhangWs.send({ type: 'invite_reply', inviteId: invite1.id, accept: false });

    const rejNotice = await liangWs.waitFor(
      (m) => m.type === 'invite_notice' && typeof m.message === 'string' && m.message.length > 0,
      { from: liangMarkRej, label: 'liang reject notice' }
    );
    assert.ok(rejNotice.message.length > 0);

    const liangAfterRej = await liangWs.waitFor(
      (m) => m.type === 'social' && m.outgoing === null && m.incoming === null,
      { from: liangMarkRej, label: 'liang social cleared after reject' }
    );
    assertSocialPlayer(liangAfterRej.players[0], zhang.user, 'spectating', true);

    await zhangWs.waitFor(
      (m) => m.type === 'social' && m.incoming === null && m.outgoing === null,
      { from: zhangMarkRej, label: 'zhang social cleared after reject' }
    );
    await zhangWs.sync();
    await liangWs.sync();

    const zhangSnapAfterRej = app.room.getSnapshotFor(zhang.user.id);
    assert.equal(zhangSnapAfterRej.phase, 'playing');
    assert.equal(zhangSnapAfterRej.game?.isSpectating, true);

    const liangSnapAfterRej = app.room.getSnapshotFor(liang.user.id);
    assert.equal(liangSnapAfterRej.phase, 'lobby');
    assert.equal(liangSnapAfterRej.lobby.mySeat, -1);

    // 5. 亮哥发起第二次邀请，张老板接受 -> 结束其私人观战，双方在公共大厅入座且不自动开局
    const zhangMarkInv2 = zhangWs.mark();
    liangWs.send({ type: 'invite', targetId: zhang.user.id });

    const zhangSocialInv2 = await zhangWs.waitFor(
      (m) => m.type === 'social' && m.incoming?.fromId === liang.user.id && m.incoming.id !== invite1.id,
      { from: zhangMarkInv2, label: 'zhang incoming invite 2' }
    );
    const invite2 = zhangSocialInv2.incoming;

    const liangMarkAcc = liangWs.mark();
    const zhangMarkAcc = zhangWs.mark();
    zhangWs.send({ type: 'invite_reply', inviteId: invite2.id, accept: true });

    const accNotice = await liangWs.waitFor(
      (m) => m.type === 'invite_notice' && typeof m.message === 'string' && m.message.length > 0,
      { from: liangMarkAcc, label: 'liang accept notice' }
    );
    assert.ok(accNotice.message.length > 0);

    const zhangLobbyState = await zhangWs.waitFor(
      (m) => m.type === 'state' && m.phase === 'lobby' && m.game === null && m.lobby.mySeat >= 0 && m.lobby.humanCount === 2,
      { from: zhangMarkAcc, label: 'zhang seated in public lobby' }
    );
    const liangLobbyState = await liangWs.waitFor(
      (m) => m.type === 'state' && m.phase === 'lobby' && m.game === null && m.lobby.mySeat >= 0 && m.lobby.humanCount === 2,
      { from: liangMarkAcc, label: 'liang seated in public lobby' }
    );

    assert.equal(zhangLobbyState.phase, 'lobby');
    assert.equal(liangLobbyState.phase, 'lobby');
    assert.notEqual(liangLobbyState.lobby.mySeat, zhangLobbyState.lobby.mySeat);

    const liangSocialSeated = await liangWs.waitFor(
      (m) => m.type === 'social' && m.outgoing === null && m.incoming === null && m.players[0]?.status === 'seated',
      { from: liangMarkAcc, label: 'liang sees zhang seated' }
    );
    assert.equal(liangSocialSeated.players[0].id, zhang.user.id);

    const zhangSocialSeated = await zhangWs.waitFor(
      (m) => m.type === 'social' && m.incoming === null && m.outgoing === null && m.players[0]?.status === 'seated',
      { from: zhangMarkAcc, label: 'zhang sees liang seated' }
    );
    assert.equal(zhangSocialSeated.players[0].id, liang.user.id);
  });
});

test('非受邀方伪造 invite_reply 无法代为入座，且受邀方接受时保留邀请方已有座位', async () => {
  await withServer(async ({ app, liang, zhang, connect }) => {
    const liangWs = await connect(liang.token);
    const zhangWs = await connect(zhang.token);

    await liangWs.waitFor((m) => m.type === 'social' && m.players.length === 1, { label: 'liang social' });
    await zhangWs.waitFor((m) => m.type === 'social' && m.players.length === 1, { label: 'zhang social' });

    // 亮哥先在公共大厅入座 2 号位
    const liangMarkSit = liangWs.mark();
    liangWs.send({ type: 'sit', seatIndex: 2 });
    await liangWs.waitFor(
      (m) => m.type === 'state' && m.phase === 'lobby' && m.lobby.mySeat === 2,
      { from: liangMarkSit, label: 'liang sat at seat 2' }
    );

    // 亮哥邀请张老板
    const zhangMarkInv = zhangWs.mark();
    liangWs.send({ type: 'invite', targetId: zhang.user.id });
    const zhangSocialInv = await zhangWs.waitFor(
      (m) => m.type === 'social' && m.incoming?.fromId === liang.user.id,
      { from: zhangMarkInv, label: 'zhang incoming invite' }
    );
    const inviteId = zhangSocialInv.incoming.id;

    // 亮哥（邀请发起者而非受邀者）尝试发送 invite_reply accept: true
    const liangMarkSpoof = liangWs.mark();
    liangWs.send({ type: 'invite_reply', inviteId, accept: true });
    await liangWs.sync();
    await zhangWs.sync();

    const spoofFeedback = liangWs.messages
      .slice(liangMarkSpoof)
      .find((m) => m.type === 'error' || m.type === 'invite_notice');
    assert.ok(spoofFeedback, 'unauthorized invite_reply should be rejected');

    // 张老板未被入座，邀请仍保持待处理状态
    const zhangSnap = app.room.getSnapshotFor(zhang.user.id);
    assert.equal(zhangSnap.phase, 'lobby');
    assert.equal(zhangSnap.lobby.mySeat, -1);
    assert.equal(zhangSnap.lobby.humanCount, 1);
    assert.equal(zhangWs.latest('social')?.incoming?.id, inviteId);

    // 由真正的受邀者张老板接受邀请 -> 亮哥保持原座位 2，张老板入座空位且不自动开局
    const liangMarkAcc = liangWs.mark();
    const zhangMarkAcc = zhangWs.mark();
    zhangWs.send({ type: 'invite_reply', inviteId, accept: true });

    const liangSeated = await liangWs.waitFor(
      (m) => m.type === 'state' && m.phase === 'lobby' && m.lobby.mySeat === 2 && m.lobby.humanCount === 2,
      { from: liangMarkAcc, label: 'liang keeps seat 2' }
    );
    const zhangSeated = await zhangWs.waitFor(
      (m) => m.type === 'state' && m.phase === 'lobby' && m.lobby.mySeat >= 0 && m.lobby.humanCount === 2,
      { from: zhangMarkAcc, label: 'zhang seated alongside liang' }
    );

    assert.equal(liangSeated.lobby.mySeat, 2);
    assert.ok(zhangSeated.lobby.mySeat === 0 || zhangSeated.lobby.mySeat === 1);
    assert.equal(zhangSeated.phase, 'lobby');
  });
});

test('断线后自动清理待处理邀请并从在线列表中移除，重连后可正常再次邀请', async () => {
  await withServer(async ({ liang, zhang, connect }) => {
    const liangWs = await connect(liang.token);
    const zhangWs = await connect(zhang.token);

    await liangWs.waitFor((m) => m.type === 'social' && m.players.length === 1, { label: 'liang social' });
    await zhangWs.waitFor((m) => m.type === 'social' && m.players.length === 1, { label: 'zhang social' });

    const zhangMarkInv = zhangWs.mark();
    liangWs.send({ type: 'invite', targetId: zhang.user.id });
    await zhangWs.waitFor(
      (m) => m.type === 'social' && m.incoming?.fromId === liang.user.id,
      { from: zhangMarkInv, label: 'zhang incoming invite before disconnect' }
    );

    // 亮哥断线 -> 张老板收到待处理邀请清空且在线列表移除亮哥
    const zhangMarkDisc = zhangWs.mark();
    await liangWs.close();

    const zhangAfterDisc = await zhangWs.waitFor(
      (m) => m.type === 'social' && m.incoming === null && m.players.length === 0,
      { from: zhangMarkDisc, label: 'zhang social after liang disconnect' }
    );
    assert.equal(zhangAfterDisc.incoming, null);
    assert.equal(zhangAfterDisc.outgoing, null);
    assert.deepEqual(zhangAfterDisc.players, []);

    // 亮哥重连 -> 双方均无残留邀请，恢复可邀请状态
    const zhangMarkReconn = zhangWs.mark();
    const liangWs2 = await connect(liang.token);

    const liangReconn = await liangWs2.waitFor(
      (m) => m.type === 'social' && m.players.length === 1,
      { label: 'liang social after reconnect' }
    );
    assert.equal(liangReconn.incoming, null);
    assert.equal(liangReconn.outgoing, null);
    assertSocialPlayer(liangReconn.players[0], zhang.user, 'lobby', true);

    const zhangReconn = await zhangWs.waitFor(
      (m) => m.type === 'social' && m.players.length === 1,
      { from: zhangMarkReconn, label: 'zhang social after liang reconnect' }
    );
    assertSocialPlayer(zhangReconn.players[0], liang.user, 'lobby', true);
  });
});
