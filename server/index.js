import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db.js';
import { createRoom } from './room.js';
import { createSocial } from './social.js';
import { attachWebSocketServer } from './ws.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.ico': 'image/x-icon',
};

const ALLOWED_AVATAR_MIMES = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 3 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('BODY_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function getBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

function serveStaticFile(res, filePath, cacheControl = 'public, max-age=3600') {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return false;
  }
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

export function createMultiplayerServer({
  dbPath = path.join(ROOT, 'data', 'paodekuai.db'),
  uploadsDir = path.join(ROOT, 'data', 'uploads'),
  distDir = path.join(ROOT, 'dist'),
  aiDelayMs = 820,
  trickResetDelayMs = 1050,
  settleDelayMs = 780,
  inviteTtlMs = 60_000,
} = {}) {
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = createDatabase(dbPath);
  let social = null;
  const room = createRoom({
    db,
    aiDelayMs,
    trickResetDelayMs,
    settleDelayMs,
    onStateChange: () => social?.refresh(),
  });
  social = createSocial({ room, db, inviteTtlMs });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = decodeURIComponent(url.pathname);

      // Health check
      if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/healthz') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(req.method === 'HEAD' ? undefined : 'ok');
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          usersCount: db.listUsers().length,
          phase: room.getDebugState().phase,
        });
      }

      // Auth: Login
      if (req.method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req, 64 * 1024);
        const result = db.authenticate(body.phone, body.password);
        if (result.error) return sendJson(res, 401, { error: result.error });
        return sendJson(res, 200, result);
      }

      // Auth: Register (已关闭注册)
      if (req.method === 'POST' && pathname === '/api/auth/register') {
        return sendJson(res, 403, { error: '当前仅支持已有账号登录，已关闭注册' });
      }

      // Auth: Me
      if (req.method === 'GET' && pathname === '/api/auth/me') {
        const token = getBearerToken(req);
        const user = db.getUserByToken(token);
        if (!user) return sendJson(res, 401, { error: '登录已失效，请重新登录' });
        return sendJson(res, 200, { user });
      }

      // Auth: Logout（若在对局中，room.leaveSeat 会将其转为电脑接管而非中断牌局）
      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        const token = getBearerToken(req);
        const user = db.getUserByToken(token);
        if (user) {
          room.leaveSeat(user.id);
        }
        db.logout(token);
        social.handleLogout(token);
        return sendJson(res, 200, { ok: true });
      }

      // Profile: Update nickname & gender
      if ((req.method === 'PUT' || req.method === 'POST') && pathname === '/api/profile') {
        const token = getBearerToken(req);
        const user = db.getUserByToken(token);
        if (!user) return sendJson(res, 401, { error: '请先登录后再修改资料' });

        const body = await readJsonBody(req, 64 * 1024);
        const result = db.updateUserProfile(user.id, {
          nickname: body.nickname,
          gender: body.gender,
        });
        if (result.error) return sendJson(res, 400, { error: result.error });
        room.syncUserProfile(result.user);
        social.syncUserProfile(result.user);
        return sendJson(res, 200, { user: result.user });
      }

      // Avatar upload (JSON with dataUrl)
      if (req.method === 'POST' && pathname === '/api/avatar') {
        const token = getBearerToken(req);
        const user = db.getUserByToken(token);
        if (!user) return sendJson(res, 401, { error: '请先登录后再上传头像' });

        const body = await readJsonBody(req, 4 * 1024 * 1024);
        const dataUrl = String(body.dataUrl || '');
        const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl);
        if (!match) {
          return sendJson(res, 400, { error: '头像格式无效，请上传 PNG/JPG/WebP/GIF 图片' });
        }
        const mime = match[1].toLowerCase();
        const ext = ALLOWED_AVATAR_MIMES[mime];
        if (!ext) {
          return sendJson(res, 400, { error: '不支持的图片格式，仅支持 PNG/JPG/WebP/GIF' });
        }
        const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
        if (buf.length === 0 || buf.length > MAX_AVATAR_BYTES) {
          return sendJson(res, 400, { error: '头像图片大小不能超过 2MB' });
        }

        const filename = `avatar-${user.id}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
        const destPath = path.join(uploadsDir, filename);
        fs.writeFileSync(destPath, buf);

        // Clean up previous avatar file if it lived in uploadsDir
        if (user.avatarUrl && user.avatarUrl.startsWith('/uploads/')) {
          const oldName = path.basename(user.avatarUrl);
          const oldPath = path.join(uploadsDir, oldName);
          if (oldPath !== destPath && fs.existsSync(oldPath)) {
            try { fs.unlinkSync(oldPath); } catch { /* ignore */ }
          }
        }

        const avatarUrl = `/uploads/${filename}`;
        const updatedUser = db.updateUserAvatar(user.id, avatarUrl);
        room.syncUserProfile(updatedUser);
        social.syncUserProfile(updatedUser);
        return sendJson(res, 200, { user: updatedUser, avatarUrl });
      }

      // Serve uploaded avatars
      if (req.method === 'GET' && pathname.startsWith('/uploads/')) {
        const safeName = path.basename(pathname);
        if (!safeName || safeName === '.' || safeName === '..') {
          res.writeHead(400);
          return res.end('Bad Request');
        }
        const filePath = path.join(uploadsDir, safeName);
        if (serveStaticFile(res, filePath, 'public, max-age=86400')) return;
        res.writeHead(404);
        return res.end('Not Found');
      }

      // Serve built frontend static files (when dist/ exists)
      if (req.method === 'GET' && fs.existsSync(distDir)) {
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const resolved = path.resolve(distDir, rel);
        if (resolved.startsWith(path.resolve(distDir))) {
          if (serveStaticFile(res, resolved, rel === 'index.html' ? 'no-cache' : 'public, max-age=3600')) {
            return;
          }
        }
        // SPA fallback
        const fallback = path.join(distDir, 'index.html');
        if (!pathname.startsWith('/api/') && serveStaticFile(res, fallback, 'no-cache')) {
          return;
        }
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    } catch (err) {
      if (err?.message === 'BODY_TOO_LARGE') {
        return sendJson(res, 413, { error: '请求体过大' });
      }
      if (err?.message === 'INVALID_JSON') {
        return sendJson(res, 400, { error: '请求 JSON 格式错误' });
      }
      console.error('[server error]', err);
      return sendJson(res, 500, { error: '服务器内部错误' });
    }
  });

  const wsServer = attachWebSocketServer(server, {
    pathPrefix: '/ws',
    onConnection(ws, _req, url) {
      const token = url.searchParams.get('token') || '';
      const user = db.getUserByToken(token);
      if (!user) {
        ws.send({ type: 'error', code: 'UNAUTHORIZED', message: '登录凭证无效，请重新登录' });
        ws.close(4001, 'Unauthorized');
        return;
      }

      room.addConnection(ws, user);
      social.addConnection(ws, user, token);

      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          ws.send({ type: 'error', message: '消息格式错误' });
          return;
        }
        const latestUser = db.getUserByToken(token);
        if (!latestUser) {
          ws.send({ type: 'error', code: 'UNAUTHORIZED', message: '登录凭证无效，请重新登录' });
          ws.close(4001, 'Unauthorized');
          return;
        }
        let res = { ok: true };
        switch (msg.type) {
          case 'sit':
            res = room.sit(latestUser, msg.seatIndex);
            break;
          case 'leaveSeat':
            res = room.leaveSeat(latestUser.id);
            break;
          case 'kickOffline':
            res = room.kickOfflineSeat(msg.seatIndex, latestUser.id);
            break;
          case 'setDifficulty':
            res = room.setDifficulty(msg.difficulty, latestUser.id);
            break;
          case 'start':
            res = room.startGame(latestUser.id);
            break;
          case 'start_spectator':
            res = room.startSpectatorGame(latestUser.id, {
              botDifficulties: msg.botDifficulties,
              watchSeat: msg.watchSeat,
              botSpeedMs: msg.botSpeedMs,
              revealAllHands: Boolean(msg.revealAllHands),
            });
            break;
          case 'watch_seat':
            res = room.setWatchSeat(latestUser.id, msg.seatIndex);
            break;
          case 'set_reveal_all':
            res = room.setRevealAll(latestUser.id, msg.revealAllHands);
            break;
          case 'set_bot_speed':
            res = room.setBotSpeed(msg.botSpeedMs, latestUser.id);
            break;
          case 'play':
            res = room.play(latestUser.id, msg.cardIds);
            break;
          case 'pass':
            res = room.pass(latestUser.id);
            break;
          case 'nextRound':
            res = room.nextRound(latestUser.id);
            break;
          case 'rematch':
            res = room.rematch(latestUser.id);
            break;
          case 'returnToLobby':
            res = room.returnToLobby(latestUser.id);
            break;
          case 'invite':
            res = social.invite(latestUser, msg.targetId);
            break;
          case 'invite_reply':
            res = social.replyInvite(latestUser, msg.inviteId, msg.accept);
            break;
          case 'ping':
            ws.send({ type: 'pong', t: Date.now() });
            return;
          default:
            res = { error: `未知指令: ${msg.type}` };
        }
        if (res && res.error) {
          ws.send({ type: 'error', message: res.error });
        }
      });

      ws.on('close', () => {
        room.removeConnection(ws);
        social.removeConnection(ws);
      });
    },
  });

  return {
    server,
    db,
    room,
    social,
    wsServer,
    listen(port = Number(process.env.PORT || 3001), host = process.env.HOST || '0.0.0.0') {
      return new Promise((resolve) => {
        server.listen(port, host, () => {
          const addr = server.address();
          resolve(addr);
        });
      });
    },
    close() {
      social.destroy();
      room.destroy();
      wsServer.close();
      return new Promise((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      });
    },
  };
}

// Direct CLI or PM2 entrypoint
const currentFile = path.resolve(fileURLToPath(import.meta.url));
const isMain =
  (process.argv[1] && path.resolve(process.argv[1]) === currentFile) ||
  (process.env.pm_exec_path && path.resolve(process.env.pm_exec_path) === currentFile);
if (isMain) {
  const port = Number(process.env.PORT || 3001);
  const host = process.env.HOST || '0.0.0.0';
  const app = createMultiplayerServer();
  app.listen(port, host).then((addr) => {
    console.log(`跑得快多人联机服务已启动: http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${addr.port}`);
    console.log(`SQLite 数据库: ${path.join(ROOT, 'data', 'paodekuai.db')}`);
  });
  const shutdown = () => {
    app.close().then(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
