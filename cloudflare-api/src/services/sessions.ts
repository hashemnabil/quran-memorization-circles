import { sign, verify } from 'hono/jwt';
import type { Bindings } from '../types/env.ts';
import { eligible, type Account } from '../repositories/accounts.ts';
import type { Database } from '../db/compat.ts';
import { asDatabase } from '../db/compat.ts';

const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');

export async function tokenHash(token: string) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}

function secret(env: Bindings) {
  if (!env.JWT_ACCESS_SECRET?.trim()) throw new Error('Missing JWT_ACCESS_SECRET');
  return env.JWT_ACCESS_SECRET;
}

function accessLifetime(value = '30m') {
  const duration = /^(\d+)\s*(s|m|h|d|w)$/i.exec(value);
  const units: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
  const seconds = duration && Number(duration[1]) * units[duration[2].toLowerCase()];
  if (!seconds || !Number.isSafeInteger(seconds)) throw new Error('Invalid JWT_ACCESS_EXPIRES_IN');
  return seconds;
}

export async function sessionClaims(env: Bindings, token: string) {
  const key = secret(env);
  try {
    const claims = await verify(token, key, 'HS256');
    if (typeof claims.exp === 'number' && typeof claims.sub === 'string' && typeof claims.sid === 'string') {
      return { userId: claims.sub, sessionId: claims.sid, expiresAt: claims.exp * 1000 };
    }
  } catch {
    return null;
  }
  return null;
}

export async function issueSession(env: Bindings, user: Account, userAgent?: string, previousHash?: string) {
  const db = asDatabase(env.DB);
  const sid = crypto.randomUUID();
  const refreshToken = hex(crypto.getRandomValues(new Uint8Array(48)));
  const hash = await tokenHash(refreshToken);
  const now = new Date();
  // The legacy setting interprets the numeric prefix as days.
  const days = Number.parseInt(env.JWT_REFRESH_EXPIRES_IN ?? '7d', 10) || 7;
  if (days < 1) throw new Error('Invalid JWT_REFRESH_EXPIRES_IN');
  const expiresAt = new Date(now.getTime() + days * 86400000).toISOString();
  const iat = Math.floor(now.getTime() / 1000);
  const accessToken = await sign({
    sub: user.id, username: user.username, role: user.role, sid, iat,
    exp: iat + accessLifetime(env.JWT_ACCESS_EXPIRES_IN),
  }, secret(env), 'HS256');

  // Insert the replacement only if the old session is still live. The following
  // statement revokes the old session only when this batch inserted its successor.
  const insert = `INSERT INTO refresh_tokens (id, userId, tokenHash, expiresAt, userAgent)
    SELECT ?, u.id, ?, ?, ? FROM users u LEFT JOIN teacher_profiles t ON t.userId = u.id
    WHERE u.id = ? AND u.passwordHash = ? AND ${eligible}`;
  const args = [sid, hash, expiresAt, userAgent?.slice(0, 250) ?? null, user.id, user.passwordHash];
  const [created] = previousHash
    ? await db.batch([
        db.prepare(insert + ` AND EXISTS (SELECT 1 FROM refresh_tokens s WHERE s.userId = u.id
          AND s.tokenHash = ? AND s.revokedAt IS NULL AND julianday(s.expiresAt) > julianday('now'))`)
          .bind(...args, previousHash),
        db.prepare(`UPDATE refresh_tokens SET revokedAt = ? WHERE tokenHash = ? AND userId = ?
          AND EXISTS (SELECT 1 FROM refresh_tokens WHERE id = ?)`)
          .bind(now.toISOString(), previousHash, user.id, sid),
      ])
    : await db.batch([
        db.prepare(insert).bind(...args),
        db.prepare(`UPDATE users SET lastLoginAt = ?, updatedAt = ? WHERE id = ?
          AND EXISTS (SELECT 1 FROM refresh_tokens WHERE id = ?)`).bind(now.toISOString(), now.toISOString(), user.id, sid),
        db.prepare(`INSERT INTO activity_logs (id, userId, action, entityType, entityId, summary)
          SELECT ?, userId, 'LOGIN', 'User', userId, ? FROM refresh_tokens WHERE id = ?`)
          .bind(crypto.randomUUID(), 'تسجيل دخول: ' + user.fullName, sid),
      ]);
  return created.meta.changes === 1 ? { accessToken, refreshToken, expiresAt } : null;
}

export async function revokeSessions(db: Database, userId: string, refreshToken?: string) {
  const now = new Date().toISOString();
  const sql = 'UPDATE refresh_tokens SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL';
  await (refreshToken ? db.prepare(sql + ' AND tokenHash = ?').bind(now, userId, await tokenHash(refreshToken))
    : db.prepare(sql).bind(now, userId)).run();
}
