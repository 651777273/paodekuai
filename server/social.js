import crypto from 'node:crypto';

const DEFAULT_INVITE_TTL_MS = 60_000;

function pickPublicUser(user) {
  return {
    id: user.id,
    nickname: String(user.nickname || ''),
    avatarUrl: String(user.avatarUrl || ''),
  };
}

export function createSocial({ room, db, inviteTtlMs = DEFAULT_INVITE_TTL_MS } = {}) {
  const connections = new Map(); // ws -> { userId, token, lastSocialJson }
  const userSockets = new Map(); // userId -> Set<ws>
  const tokenSockets = new Map(); // token -> Set<ws>
  const users = new Map(); // userId -> { id, nickname, avatarUrl }
  const invites = new Map(); // inviteId -> { id, fromId, toId, expiresAt, timer }
  const userInvite = new Map(); // userId -> inviteId
  let suspendRefresh = false;

  function isOnline(userId) {
    const set = userSockets.get(userId);
    return Boolean(set && set.size > 0);
  }

  function getUserInfo(userId) {
    const cached = users.get(userId);
    if (cached) return cached;
    const fromDb = db?.getUserById?.(userId);
    if (fromDb) {
      const info = pickPublicUser(fromDb);
      users.set(userId, info);
      return info;
    }
    return { id: userId, nickname: `玩家${userId}`, avatarUrl: '' };
  }

  function sendToUser(userId, payload) {
    const set = userSockets.get(userId);
    if (!set || set.size === 0) return;
    for (const ws of set) {
      ws.send(payload);
    }
  }

  function sendNotice(userId, message) {
    if (!message || !isOnline(userId)) return;
    sendToUser(userId, { type: 'invite_notice', message });
  }

  function getPublicState() {
    return room.getDebugState(-1);
  }

  function isUserSpectating(userId) {
    const state = room.getDebugState(userId);
    return Boolean(state && state.spectatorMode && state.phase !== 'lobby');
  }

  function getUserStatus(userId, publicState) {
    if (isUserSpectating(userId)) return 'spectating';
    const seated =
      Array.isArray(publicState?.seats) &&
      publicState.seats.some((s) => s && s.type === 'human' && s.userId === userId);
    if (publicState?.phase === 'playing') return seated ? 'playing' : 'lobby';
    if (publicState?.phase === 'settled') return seated ? 'settled' : 'lobby';
    return seated ? 'seated' : 'lobby';
  }

  function checkInviteEligibility(fromId, toId, publicState = getPublicState()) {
    if (fromId === toId) {
      return { ok: false, error: '不能邀请自己' };
    }
    if (!isOnline(fromId)) {
      return { ok: false, error: '邀请方当前不在线' };
    }
    if (!isOnline(toId)) {
      return { ok: false, error: '对方当前不在线' };
    }
    if (!publicState || publicState.phase !== 'lobby') {
      return { ok: false, error: '公共牌桌正在对局中，暂不可邀请入座' };
    }
    if (isUserSpectating(fromId)) {
      return { ok: false, error: '观战学习中无法发起邀请，请先返回大厅' };
    }
    const toStatus = getUserStatus(toId, publicState);
    if (toStatus !== 'lobby' && toStatus !== 'seated' && toStatus !== 'spectating') {
      return { ok: false, error: '对方当前状态无法接受邀请' };
    }
    const seats = Array.isArray(publicState.seats) ? publicState.seats : [];
    const fromSeated = seats.some((s) => s && s.type === 'human' && s.userId === fromId);
    const toSeated = seats.some((s) => s && s.type === 'human' && s.userId === toId);
    const needed = (fromSeated ? 0 : 1) + (toSeated ? 0 : 1);
    const emptyCount = seats.filter((s) => s === null).length;
    if (emptyCount < needed) {
      return { ok: false, error: '大厅空位不足，无法同时入座' };
    }
    return { ok: true };
  }

  function clearInvite(inviteId) {
    const inv = invites.get(inviteId);
    if (!inv) return null;
    clearTimeout(inv.timer);
    invites.delete(inviteId);
    if (userInvite.get(inv.fromId) === inviteId) userInvite.delete(inv.fromId);
    if (userInvite.get(inv.toId) === inviteId) userInvite.delete(inv.toId);
    return inv;
  }

  function expireInvite(inviteId) {
    const inv = clearInvite(inviteId);
    if (!inv) return;
    const fromInfo = getUserInfo(inv.fromId);
    const toInfo = getUserInfo(inv.toId);
    sendNotice(inv.fromId, `对 ${toInfo.nickname} 的邀请已超时`);
    sendNotice(inv.toId, `来自 ${fromInfo.nickname} 的邀请已过期`);
    refresh();
  }

  function cancelInviteForOfflineUser(userId) {
    const invId = userInvite.get(userId);
    if (!invId) return;
    const inv = clearInvite(invId);
    if (!inv) return;
    const offlineInfo = getUserInfo(userId);
    const otherId = inv.fromId === userId ? inv.toId : inv.fromId;
    sendNotice(otherId, `${offlineInfo.nickname} 已离线，邀请已取消`);
  }

  function buildPayloadFor(viewerId, onlineIds, statusByUser, publicState) {
    const viewerBusy = userInvite.has(viewerId);
    const players = [];
    for (const uid of onlineIds) {
      if (uid === viewerId) continue;
      const info = getUserInfo(uid);
      const canInvite =
        !viewerBusy &&
        !userInvite.has(uid) &&
        checkInviteEligibility(viewerId, uid, publicState).ok;
      players.push({
        id: info.id,
        nickname: info.nickname,
        avatarUrl: info.avatarUrl,
        status: statusByUser.get(uid) || 'lobby',
        canInvite,
      });
    }

    let incoming = null;
    let outgoing = null;
    const invId = userInvite.get(viewerId);
    if (invId) {
      const inv = invites.get(invId);
      if (inv) {
        if (inv.toId === viewerId) {
          const fromInfo = getUserInfo(inv.fromId);
          incoming = {
            id: inv.id,
            fromId: inv.fromId,
            nickname: fromInfo.nickname,
            expiresAt: inv.expiresAt,
          };
        } else if (inv.fromId === viewerId) {
          const toInfo = getUserInfo(inv.toId);
          outgoing = {
            id: inv.id,
            toId: inv.toId,
            nickname: toInfo.nickname,
            expiresAt: inv.expiresAt,
          };
        }
      }
    }

    return {
      type: 'social',
      players,
      incoming,
      outgoing,
    };
  }

  function refresh() {
    if (suspendRefresh || connections.size === 0) return;
    const publicState = getPublicState();
    for (const inv of Array.from(invites.values())) {
      const elig = checkInviteEligibility(inv.fromId, inv.toId, publicState);
      if (!elig.ok) {
        clearInvite(inv.id);
        const fromInfo = getUserInfo(inv.fromId);
        const toInfo = getUserInfo(inv.toId);
        sendNotice(inv.fromId, `对 ${toInfo.nickname} 的邀请已失效：${elig.error}`);
        sendNotice(inv.toId, `来自 ${fromInfo.nickname} 的邀请已失效：${elig.error}`);
      }
    }
    const onlineIds = Array.from(userSockets.keys()).sort((a, b) => a - b);
    const statusByUser = new Map();
    for (const uid of onlineIds) {
      statusByUser.set(uid, getUserStatus(uid, publicState));
    }

    for (const uid of onlineIds) {
      const sockets = userSockets.get(uid);
      if (!sockets || sockets.size === 0) continue;
      const payload = buildPayloadFor(uid, onlineIds, statusByUser, publicState);
      const serialized = JSON.stringify(payload);
      for (const ws of sockets) {
        const meta = connections.get(ws);
        if (!meta || meta.lastSocialJson === serialized) continue;
        meta.lastSocialJson = serialized;
        ws.send(serialized);
      }
    }
  }

  function removeSocketInternal(ws, { skipRefresh = false } = {}) {
    const meta = connections.get(ws);
    if (!meta) return false;
    connections.delete(ws);

    if (meta.token) {
      const tSet = tokenSockets.get(meta.token);
      if (tSet) {
        tSet.delete(ws);
        if (tSet.size === 0) tokenSockets.delete(meta.token);
      }
    }

    const uSet = userSockets.get(meta.userId);
    let wentOffline = false;
    if (uSet) {
      uSet.delete(ws);
      if (uSet.size === 0) {
        userSockets.delete(meta.userId);
        wentOffline = true;
      }
    }

    if (wentOffline) {
      cancelInviteForOfflineUser(meta.userId);
    }

    if (!skipRefresh) {
      refresh();
    }
    return true;
  }

  function seatPlayerInPublicLobby(userId) {
    const state = getPublicState();
    if (!state || state.phase !== 'lobby') {
      return { error: '公共牌桌已不在大厅状态，无法入座' };
    }
    const existingIdx = state.seats.findIndex((s) => s && s.type === 'human' && s.userId === userId);
    if (existingIdx >= 0) {
      return { ok: true, seatIndex: existingIdx };
    }
    const emptyIdx = state.seats.findIndex((s) => s === null);
    if (emptyIdx < 0) {
      return { error: '大厅空位不足，无法入座' };
    }
    const fullUser = db?.getUserById?.(userId) || getUserInfo(userId);
    return room.sit(fullUser, emptyIdx);
  }

  return {
    addConnection(ws, user, token = '') {
      if (!ws || !user) return;
      users.set(user.id, pickPublicUser(user));
      connections.set(ws, { userId: user.id, token: String(token || ''), lastSocialJson: null });

      let uSet = userSockets.get(user.id);
      if (!uSet) {
        uSet = new Set();
        userSockets.set(user.id, uSet);
      }
      uSet.add(ws);

      if (token) {
        const cleanToken = String(token);
        let tSet = tokenSockets.get(cleanToken);
        if (!tSet) {
          tSet = new Set();
          tokenSockets.set(cleanToken, tSet);
        }
        tSet.add(ws);
      }

      refresh();
    },

    removeConnection(ws) {
      removeSocketInternal(ws);
    },

    handleLogout(token) {
      const cleanToken = String(token || '');
      if (!cleanToken) {
        refresh();
        return;
      }
      const sockets = tokenSockets.get(cleanToken);
      if (!sockets || sockets.size === 0) {
        refresh();
        return;
      }
      for (const ws of Array.from(sockets)) {
        removeSocketInternal(ws, { skipRefresh: true });
        ws.close(4001, 'Logged out');
      }
      refresh();
    },

    syncUserProfile(updatedUser) {
      if (!updatedUser) return;
      users.set(updatedUser.id, pickPublicUser(updatedUser));
      refresh();
    },

    invite(fromUser, rawTargetId) {
      if (!fromUser) return { error: '请先登录' };
      const fromId = fromUser.id;
      users.set(fromId, pickPublicUser(fromUser));

      const targetId = Number(rawTargetId);
      if (!Number.isInteger(targetId)) {
        return { error: '目标玩家无效' };
      }
      if (fromId === targetId) {
        return { error: '不能邀请自己' };
      }
      if (!isOnline(fromId)) {
        return { error: '当前连接未就绪' };
      }
      if (!isOnline(targetId)) {
        return { error: '对方当前不在线' };
      }
      if (userInvite.has(fromId)) {
        return { error: '你当前已有待处理的邀请' };
      }
      if (userInvite.has(targetId)) {
        return { error: '对方当前已有待处理的邀请' };
      }

      const elig = checkInviteEligibility(fromId, targetId);
      if (!elig.ok) {
        return { error: elig.error };
      }

      const id = crypto.randomUUID
        ? crypto.randomUUID()
        : crypto.randomBytes(12).toString('hex');
      const expiresAt = Date.now() + inviteTtlMs;
      const timer = setTimeout(() => expireInvite(id), inviteTtlMs);
      timer.unref?.();

      invites.set(id, { id, fromId, toId: targetId, expiresAt, timer });
      userInvite.set(fromId, id);
      userInvite.set(targetId, id);

      refresh();
      return { ok: true, inviteId: id, expiresAt };
    },

    replyInvite(user, inviteId, accept) {
      if (!user) return { error: '请先登录' };
      users.set(user.id, pickPublicUser(user));

      if (typeof accept !== 'boolean') {
        return { error: '无效的邀请回复' };
      }
      if (typeof inviteId !== 'string' || !inviteId) {
        return { error: '邀请标识无效' };
      }
      const inv = invites.get(inviteId);
      if (!inv) {
        return { error: '该邀请已失效或不存在' };
      }
      if (inv.toId !== user.id) {
        return { error: '无权处理该邀请' };
      }
      if (Date.now() > inv.expiresAt) {
        expireInvite(inv.id);
        return { error: '该邀请已过期' };
      }

      const fromInfo = getUserInfo(inv.fromId);
      const toInfo = getUserInfo(inv.toId);

      if (!accept) {
        clearInvite(inv.id);
        sendNotice(inv.fromId, `${toInfo.nickname} 拒绝了你的对局邀请`);
        sendNotice(inv.toId, `已拒绝 ${fromInfo.nickname} 的对局邀请`);
        refresh();
        return { ok: true, accepted: false };
      }

      const publicState = getPublicState();
      const elig = checkInviteEligibility(inv.fromId, inv.toId, publicState);
      if (!elig.ok) {
        clearInvite(inv.id);
        sendNotice(inv.fromId, `邀请未能生效：${elig.error}`);
        refresh();
        return { error: elig.error };
      }

      clearInvite(inv.id);

      let fromSeatRes;
      let toSeatRes;
      suspendRefresh = true;
      try {
        if (isUserSpectating(inv.toId)) {
          room.returnToLobby(inv.toId);
        }
        fromSeatRes = seatPlayerInPublicLobby(inv.fromId);
        if (!fromSeatRes?.error) {
          toSeatRes = seatPlayerInPublicLobby(inv.toId);
        }
      } finally {
        suspendRefresh = false;
      }

      if (fromSeatRes?.error) {
        sendNotice(inv.fromId, `入座失败：${fromSeatRes.error}`);
        refresh();
        return { error: fromSeatRes.error };
      }
      if (toSeatRes?.error) {
        sendNotice(inv.fromId, `对方入座失败：${toSeatRes.error}`);
        refresh();
        return { error: toSeatRes.error };
      }

      sendNotice(inv.fromId, `${toInfo.nickname} 已接受邀请，双方已入座`);
      sendNotice(inv.toId, `已接受 ${fromInfo.nickname} 的邀请，双方已入座`);
      refresh();
      return { ok: true, accepted: true };
    },

    refresh,

    destroy() {
      for (const inv of invites.values()) {
        clearTimeout(inv.timer);
      }
      invites.clear();
      userInvite.clear();
      connections.clear();
      userSockets.clear();
      tokenSockets.clear();
      users.clear();
    },
  };
}
