import { Hono } from 'hono';
import { credentialLimit } from '../middleware/credential-limit.ts';
import type { ApiEnv } from '../types/env.ts';
import { requireAccount, unauthorized } from '../middleware/access.ts';
import { activity, byRefreshHash, byUsername, canSignIn, publicAccount, teacherProfile } from '../repositories/accounts.ts';
import { asDatabase } from '../db/compat.ts';
import { issueSession, revokeSessions, tokenHash } from '../services/sessions.ts';
import { hashPassword, verifyPassword } from '../services/passwords.ts';
import { badRequest, jsonBody, newPassword, profileFields, requiredText } from '../validators/accounts.ts';

export const auth = new Hono<ApiEnv>();
const sessionAction = requireAccount([], true, true);
const profileAccess = requireAccount([], false, true);

auth.post('/login', async context => {
  const { DB } = context.env;
  const body = await jsonBody(context.req.raw);
  const username = requiredText(typeof body.username === 'string' ? body.username.trim().toLowerCase() : body.username, 32);
  const limit = await credentialLimit(asDatabase(DB), context.req.header('CF-Connecting-IP'), username);
  const password = requiredText(body.password, 128);
  const user = await byUsername(DB, username);
  const matches = await verifyPassword(password, user?.passwordHash);
  if (!matches || !canSignIn(user)) throw unauthorized();
  const tokens = await issueSession(context.env, user, context.req.header('User-Agent'));
  if (!tokens) throw unauthorized();
  await limit.release();
  return context.json({ ...tokens, user: publicAccount(user) });
});

auth.post('/refresh', async context => {
  const body = await jsonBody(context.req.raw);
  const previousHash = await tokenHash(requiredText(body.refreshToken, 512));
  const user = await byRefreshHash(context.env.DB, previousHash);
  if (!user) throw unauthorized();
  const tokens = await issueSession(context.env, user, context.req.header('User-Agent'), previousHash);
  if (!tokens) throw unauthorized();
  return context.json({ ...tokens, user: publicAccount(user) });
});

auth.post('/logout', sessionAction, async context => {
  const body = await jsonBody(context.req.raw, true);
  const token = body.refreshToken == null || body.refreshToken === '' ? undefined : requiredText(body.refreshToken, 512);
  await revokeSessions(asDatabase(context.env.DB), context.get('account').id, token);
  return context.json({ message: 'تم تسجيل الخروج بنجاح' });
});

export async function currentProfile(db: D1Database, user: ApiEnv['Variables']['account']) {
  const [profile, supervisedCircles] = await Promise.all([
    teacherProfile(db, user.id),
    user.role === 'SUPERVISOR' ? db.prepare('SELECT count(*) AS total FROM circles WHERE supervisorId = ? AND deletedAt IS NULL')
      .bind(user.id).first<number>('total') : 0,
  ]);
  return { ...publicAccount(user), jobTitle: user.jobTitle, specialization: user.specialization,
    lastLoginAt: user.lastLoginAt, teacherProfile: profile, supervisedCircles };
}

auth.get('/me', sessionAction, async context => context.json(await currentProfile(context.env.DB, context.get('account'))));

auth.patch('/profile', profileAccess, async context => {
  const user = context.get('account');
  const db = context.env.DB;
  const fields = profileFields(await jsonBody(context.req.raw));
  if (['STUDENT', 'TEACHER'].includes(user.role) && ['fullName', 'phone', 'email'].some(key => key in fields)) {
    throw badRequest('يرجى إرسال تعديل البيانات من صفحة التحقق لمراجعة الإدارة');
  }
  if (fields.email && await db.prepare('SELECT id FROM users WHERE email = ? AND id <> ? AND deletedAt IS NULL')
    .bind(fields.email, user.id).first()) throw badRequest('البريد الإلكتروني مستخدم مسبقًا');
  const keys = Object.keys(fields);
  try {
    await db.batch([
      db.prepare(`UPDATE users SET ${[...keys.map(key => '"' + key + '" = ?'), 'updatedAt = ?'].join(', ')}
        WHERE id = ? AND deletedAt IS NULL`).bind(...Object.values(fields), new Date().toISOString(), user.id),
      activity(db, user.id, user.id, 'PROFILE_UPDATE', 'تحديث الملف الشخصي: ' + user.fullName),
    ]);
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed: users.email')) throw badRequest('البريد الإلكتروني مستخدم مسبقًا');
    throw error;
  }
  return context.json(publicAccount({ ...user, ...fields }));
});

auth.patch('/change-password', sessionAction, async context => {
  const user = context.get('account');
  const db = context.env.DB;
  const body = await jsonBody(context.req.raw);
  const limit = await credentialLimit(asDatabase(db), context.req.header('CF-Connecting-IP'), user.id);
  const current = requiredText(body.currentPassword, 128);
  const replacement = newPassword(body.newPassword);
  if (!await verifyPassword(current, user.passwordHash)) throw badRequest('كلمة المرور الحالية غير صحيحة');
  if (current === replacement) throw badRequest('كلمة المرور الجديدة يجب أن تختلف عن الحالية');
  const hash = await hashPassword(context.env, replacement);
  const now = new Date().toISOString();
  const [changed] = await db.batch([
    db.prepare('UPDATE users SET passwordHash = ?, mustChangePassword = 0, updatedAt = ? WHERE id = ? AND passwordHash = ? AND deletedAt IS NULL')
      .bind(hash, now, user.id, user.passwordHash),
    db.prepare(`UPDATE refresh_tokens SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL
      AND EXISTS (SELECT 1 FROM users WHERE id = ? AND passwordHash = ?)`).bind(now, user.id, user.id, hash),
    db.prepare(`INSERT INTO activity_logs (id, userId, action, entityType, entityId, summary)
      SELECT ?, id, 'CHANGE_PASSWORD', 'User', id, ? FROM users WHERE id = ? AND passwordHash = ?`)
      .bind(crypto.randomUUID(), 'تغيير كلمة المرور: ' + user.fullName, user.id, hash),
  ]);
  if (changed.meta.changes !== 1) throw badRequest('تغيّرت بيانات الحساب، سجّل الدخول مجددًا');
  await limit.release();
  return context.json({ message: 'تم تغيير كلمة المرور بنجاح، يرجى تسجيل الدخول مجددًا' });
});
