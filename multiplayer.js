const TOKEN_KEY = 'pdk_mp_token';

export function getSavedToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function saveToken(token) {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

async function apiRequest(url, options = {}) {
  const token = getSavedToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

export async function apiLogin(phone, password) {
  const data = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone, password }),
  });
  saveToken(data.token);
  return data;
}

export async function apiRegister({ phone, nickname, gender, password }) {
  const data = await apiRequest('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ phone, nickname, gender, password }),
  });
  saveToken(data.token);
  return data;
}

export async function apiFetchMe() {
  const token = getSavedToken();
  if (!token) return null;
  try {
    const data = await apiRequest('/api/auth/me', { method: 'GET' });
    return data.user || null;
  } catch {
    saveToken('');
    return null;
  }
}

export async function apiLogout() {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST', body: '{}' });
  } catch {
    // ignore logout error
  }
  saveToken('');
}

export async function apiUpdateProfile({ nickname, gender }) {
  return apiRequest('/api/profile', {
    method: 'PUT',
    body: JSON.stringify({ nickname, gender }),
  });
}

export async function apiUploadAvatarDataUrl(dataUrl) {
  return apiRequest('/api/avatar', {
    method: 'POST',
    body: JSON.stringify({ dataUrl }),
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

function compressAvatarImage(dataUrl, maxSize = 256) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(dataUrl);
          return;
        }
        const side = Math.min(maxSize, Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = side;
        canvas.height = side;
        const ctx = canvas.getContext('2d');
        // Center-crop square avatar
        const minDim = Math.min(w, h);
        const sx = (w - minDim) / 2;
        const sy = (h - minDim) / 2;
        ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, side, side);
        const out = canvas.toDataURL('image/webp', 0.88);
        resolve(out.startsWith('data:image/webp') ? out : canvas.toDataURL('image/png'));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function apiUploadAvatar(file) {
  if (!file) throw new Error('请选择图片文件');
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('原始图片过大，请选择 8MB 以内的图片');
  }
  const rawDataUrl = await readFileAsDataUrl(file);
  const dataUrl = await compressAvatarImage(rawDataUrl, 256);
  return apiRequest('/api/avatar', {
    method: 'POST',
    body: JSON.stringify({ dataUrl }),
  });
}

export class MultiplayerClient {
  constructor({ onState, onSocial, onInviteNotice, onError, onStatusChange, onUnauthorized } = {}) {
    this.onState = onState || (() => {});
    this.onSocial = onSocial || (() => {});
    this.onInviteNotice = onInviteNotice || (() => {});
    this.onError = onError || (() => {});
    this.onStatusChange = onStatusChange || (() => {});
    this.onUnauthorized = onUnauthorized || (() => {});
    this.ws = null;
    this.token = '';
    this.connected = false;
    this.manualClose = false;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
  }

  connect(token) {
    this.token = token || getSavedToken();
    if (!this.token) return;
    this.manualClose = false;
    this._clearReconnect();
    this._openSocket();
  }

  disconnect() {
    this.manualClose = true;
    this._clearReconnect();
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client disconnect');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.connected = false;
    this.onStatusChange(false);
  }

  _clearReconnect() {
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _openSocket() {
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(this.token)}`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      this.connected = true;
      this.reconnectAttempt = 0;
      this.onStatusChange(true);
    };

    ws.onmessage = (evt) => {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (msg.type === 'state') {
        this.onState(msg);
      } else if (msg.type === 'social') {
        this.onSocial(msg);
      } else if (msg.type === 'invite_notice') {
        this.onInviteNotice(msg);
      } else if (msg.type === 'error') {
        if (msg.code === 'UNAUTHORIZED') {
          this.manualClose = true;
          saveToken('');
          this.onUnauthorized(msg.message || '登录已失效');
        } else {
          this.onError(msg.message || '操作失败');
        }
      }
    };

    ws.onclose = (evt) => {
      this.connected = false;
      this.onStatusChange(false);
      if (evt.code === 4001) {
        this.manualClose = true;
        saveToken('');
        this.onUnauthorized('登录已失效，请重新登录');
        return;
      }
      if (!this.manualClose && this.token) {
        this.reconnectAttempt += 1;
        const delay = Math.min(4000, 600 * this.reconnectAttempt);
        this.reconnectTimer = window.setTimeout(() => this._openSocket(), delay);
      }
    };

    ws.onerror = () => {
      // handled in onclose
    };
  }

  _send(payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.onError('联机连接尚未就绪，正在重连…');
      return false;
    }
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  sit(seatIndex) {
    return this._send({ type: 'sit', seatIndex });
  }

  leaveSeat() {
    return this._send({ type: 'leaveSeat' });
  }

  kickOffline(seatIndex) {
    return this._send({ type: 'kickOffline', seatIndex });
  }

  setDifficulty(difficulty) {
    return this._send({ type: 'setDifficulty', difficulty: Number(difficulty) });
  }

  startGame() {
    return this._send({ type: 'start' });
  }

  startSpectator({ botDifficulties, watchSeat, botSpeedMs, revealAllHands = false } = {}) {
    return this._send({
      type: 'start_spectator',
      botDifficulties,
      watchSeat,
      botSpeedMs,
      revealAllHands: Boolean(revealAllHands),
    });
  }

  setWatchSeat(seatIndex) {
    return this._send({ type: 'watch_seat', seatIndex: Number(seatIndex) });
  }

  setRevealAll(revealAllHands) {
    return this._send({ type: 'set_reveal_all', revealAllHands: Boolean(revealAllHands) });
  }

  setBotSpeed(botSpeedMs) {
    return this._send({ type: 'set_bot_speed', botSpeedMs: Number(botSpeedMs) });
  }

  play(cardIds) {
    return this._send({ type: 'play', cardIds });
  }

  pass() {
    return this._send({ type: 'pass' });
  }

  nextRound() {
    return this._send({ type: 'nextRound' });
  }

  rematch() {
    return this._send({ type: 'rematch' });
  }

  returnToLobby() {
    return this._send({ type: 'returnToLobby' });
  }

  sendInvite(targetId) {
    return this._send({ type: 'invite', targetId });
  }

  replyInvite(inviteId, accept) {
    return this._send({ type: 'invite_reply', inviteId, accept: Boolean(accept) });
  }
}
