import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_USERS = [
  { phone: '15073160182', gender: '男', nickname: '亮哥', password: '0182' },
  { phone: '13873397756', gender: '女', nickname: '张老板', password: '7756' },
];

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password, salt, expectedHash) {
  try {
    const derived = crypto.scryptSync(String(password), salt, 32);
    const expected = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function toPublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    phone: row.phone,
    nickname: row.nickname,
    gender: row.gender,
    avatarUrl: row.avatar_url || '',
    gamesPlayed: row.games_played || 0,
    gamesWon: row.games_won || 0,
  };
}

export function createDatabase(dbPath) {
  if (dbPath && dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath || ':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT UNIQUE NOT NULL,
      nickname TEXT NOT NULL,
      gender TEXT NOT NULL DEFAULT '男',
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      avatar_url TEXT NOT NULL DEFAULT '',
      games_played INTEGER NOT NULL DEFAULT 0,
      games_won INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  const findByPhoneStmt = db.prepare('SELECT * FROM users WHERE phone = ?');
  const findByIdStmt = db.prepare('SELECT * FROM users WHERE id = ?');
  const insertUserStmt = db.prepare(`
    INSERT INTO users (phone, nickname, gender, password_salt, password_hash, avatar_url)
    VALUES (?, ?, ?, ?, ?, '')
  `);
  const insertSessionStmt = db.prepare(`
    INSERT INTO sessions (token, user_id, created_at)
    VALUES (?, ?, ?)
  `);
  const findSessionStmt = db.prepare(`
    SELECT u.* FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `);
  const deleteSessionStmt = db.prepare('DELETE FROM sessions WHERE token = ?');
  const updateAvatarStmt = db.prepare(`
    UPDATE users SET avatar_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `);
  const updateProfileStmt = db.prepare(`
    UPDATE users SET nickname = ?, gender = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `);
  const incPlayedStmt = db.prepare(`
    UPDATE users SET games_played = games_played + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `);
  const incWonStmt = db.prepare(`
    UPDATE users SET games_won = games_won + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `);
  const listUsersStmt = db.prepare('SELECT * FROM users ORDER BY id ASC');

  // Seed default players idempotently
  for (const seed of DEFAULT_USERS) {
    const existing = findByPhoneStmt.get(seed.phone);
    if (!existing) {
      const { salt, hash } = hashPassword(seed.password);
      insertUserStmt.run(seed.phone, seed.nickname, seed.gender, salt, hash);
    }
  }

  function createSession(userId) {
    const token = crypto.randomBytes(24).toString('hex');
    insertSessionStmt.run(token, userId, Date.now());
    return token;
  }

  return {
    db,

    authenticate(phone, password) {
      const cleanPhone = String(phone || '').trim();
      const cleanPwd = String(password || '');
      if (!cleanPhone || !cleanPwd) {
        return { error: '请输入手机号和密码' };
      }
      const row = findByPhoneStmt.get(cleanPhone);
      if (!row || !verifyPassword(cleanPwd, row.password_salt, row.password_hash)) {
        return { error: '手机号或密码错误' };
      }
      const token = createSession(row.id);
      return { token, user: toPublicUser(row) };
    },

    register({ phone, nickname, gender, password }) {
      const cleanPhone = String(phone || '').trim();
      const cleanName = String(nickname || '').trim();
      const cleanGender = gender === '女' ? '女' : '男';
      const cleanPwd = String(password || '');

      if (!/^1\d{10}$/.test(cleanPhone)) {
        return { error: '请输入有效的 11 位手机号码' };
      }
      if (cleanName.length < 1 || cleanName.length > 12) {
        return { error: '昵称长度需在 1 至 12 个字符之间' };
      }
      if (cleanPwd.length < 4 || cleanPwd.length > 32) {
        return { error: '密码长度需在 4 至 32 位之间' };
      }
      if (findByPhoneStmt.get(cleanPhone)) {
        return { error: '该手机号已注册，请直接登录' };
      }

      const { salt, hash } = hashPassword(cleanPwd);
      const result = insertUserStmt.run(cleanPhone, cleanName, cleanGender, salt, hash);
      const row = findByIdStmt.get(Number(result.lastInsertRowid));
      const token = createSession(row.id);
      return { token, user: toPublicUser(row) };
    },

    getUserByToken(token) {
      if (!token) return null;
      const row = findSessionStmt.get(String(token));
      return toPublicUser(row);
    },

    getUserById(userId) {
      const row = findByIdStmt.get(userId);
      return toPublicUser(row);
    },

    updateUserAvatar(userId, avatarUrl) {
      updateAvatarStmt.run(String(avatarUrl || ''), userId);
      return toPublicUser(findByIdStmt.get(userId));
    },

    updateUserProfile(userId, { nickname, gender }) {
      const current = findByIdStmt.get(userId);
      if (!current) return { error: '用户不存在' };
      const cleanName = nickname !== undefined ? String(nickname).trim() : current.nickname;
      const cleanGender = gender === '女' ? '女' : gender === '男' ? '男' : current.gender;
      if (cleanName.length < 1 || cleanName.length > 12) {
        return { error: '昵称长度需在 1 至 12 个字符之间' };
      }
      updateProfileStmt.run(cleanName, cleanGender, userId);
      return { user: toPublicUser(findByIdStmt.get(userId)) };
    },

    recordMatchResult(participantUserIds, winnerUserIds) {
      const uniqueParticipants = Array.from(new Set(participantUserIds.filter(Number.isInteger)));
      const uniqueWinners = Array.from(new Set(winnerUserIds.filter(Number.isInteger)));
      for (const uid of uniqueParticipants) incPlayedStmt.run(uid);
      for (const uid of uniqueWinners) incWonStmt.run(uid);
    },

    logout(token) {
      if (!token) return;
      deleteSessionStmt.run(String(token));
    },

    listUsers() {
      return listUsersStmt.all().map(toPublicUser);
    },

    close() {
      db.close();
    },
  };
}
