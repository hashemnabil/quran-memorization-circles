import { HTTPException } from 'hono/http-exception';
import type { Bindings } from '../types/env.ts';
import { activity, type Account } from '../repositories/accounts.ts';
import { roles, userMissing, userRow } from '../repositories/users.ts';
import { badRequest, newPassword, profileFields, requiredText } from '../validators/accounts.ts';
import { forbidden } from '../middleware/access.ts';
import { hashPassword } from './passwords.ts';

type UserChange = Record<string, string | number | null>;
type ManagedAccount = { id: string; username: string; fullName: string; role: string; passwordHash: string;
  accountRevision: string | null; isActive: number };
const protectedRole = (role?: string) => role === 'FOUNDER' || role === 'PARENT';
const lastAdminMessage = 'يجب أن يبقى مدير عام واحد على الأقل';

function uniqueness(error: unknown): never {
  if (/UNIQUE constraint failed: users\.(username|email)/.test(String(error))) {
    throw new HTTPException(409, { message: 'اسم المستخدم أو البريد الإلكتروني مستخدم مسبقًا' });
  }
  throw error;
}

function accountFields(body: Record<string, unknown>, creating: boolean) {
  const fields: UserChange = profileFields(body);
  if (creating && !fields.fullName) throw badRequest();
  if (body.role != null || creating) {
    const role = requiredText(body.role, 32);
    if (!roles.includes(role) || role === 'PARENT') throw badRequest();
    if (protectedRole(role)) throw forbidden();
    if (['STUDENT', 'EXAM_COMMITTEE'].includes(role)) throw badRequest();
    fields.role = role;
  }
  if (body.username != null || creating) {
    const username = requiredText(body.username, 64).trim().toLowerCase();
    if (username.length < 3 || username.length > 32 || !/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(username)) throw badRequest();
    fields.username = username;
  }
  for (const key of ['jobTitle', 'specialization']) {
    if (body[key] !== undefined) fields[key] = body[key] == null || body[key] === '' ? null : requiredText(body[key], 120);
  }
  if (body.isActive != null) {
    if (typeof body.isActive !== 'boolean') throw badRequest();
    fields.isActive = Number(body.isActive);
  }
  return fields;
}

function checkReserved(username: string | number | null | undefined) {
  if (typeof username === 'string' && ['admin', 'administrator', 'root', 'system', 'support', 'null', 'undefined'].includes(username)) {
    throw new HTTPException(409, { message: 'اسم المستخدم محجوز' });
  }
}

export async function createAccount(env: Bindings, actor: Account, body: Record<string, unknown>) {
  const db = env.DB;
  const fields = accountFields(body, true);
  checkReserved(fields.username);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(env, newPassword(body.password));
  const row = { ...fields, id, passwordHash, updatedAt: now };
  const keys = Object.keys(row);
  const statements = [
    db.prepare('INSERT INTO users (' + keys.map(key => '"' + key + '"').join(', ') + ') VALUES (' +
      keys.map(() => '?').join(', ') + ')').bind(...Object.values(row)),
  ];
  if (fields.role === 'TEACHER') {
    statements.push(db.prepare('INSERT INTO teacher_profiles (id, userId, updatedAt) VALUES (?, ?, ?)')
      .bind(crypto.randomUUID(), id, now));
  }
  statements.push(activity(db, actor.id, id, 'USER_CREATE', 'إنشاء مستخدم: ' + fields.fullName));
  try {
    await db.batch(statements);
  } catch (error) {
    uniqueness(error);
  }
  return userRow(db, id);
}

async function target(db: D1Database, id: string) {
  const user = await db.prepare('SELECT id, username, fullName, role, passwordHash, accountRevision, isActive FROM users WHERE id = ? AND deletedAt IS NULL')
    .bind(id).first<ManagedAccount>();
  if (!user) throw userMissing();
  if (protectedRole(user.role)) throw forbidden();
  return user;
}

interface ChangeOptions {
  action: string;
  revoke?: boolean;
  protectLastAdmin?: boolean;
  newTeacher?: boolean;
  deleteTeacher?: boolean;
}

async function persist(db: D1Database, actor: Account, user: ManagedAccount, fields: UserChange, options: ChangeOptions) {
  const now = new Date().toISOString();
  const revision = crypto.randomUUID();
  const row = { ...fields, updatedAt: now, accountRevision: revision };
  const updated = 'SELECT 1 FROM users WHERE id = ? AND accountRevision = ?';
  const statements = [db.prepare('UPDATE users SET ' + Object.keys(row).map(key => '"' + key + '" = ?').join(', ') +
    ' WHERE id = ? AND accountRevision IS ? AND passwordHash = ? AND deletedAt IS NULL' +
    (options.protectLastAdmin ? " AND EXISTS (SELECT 1 FROM users a WHERE a.id <> users.id AND a.role = 'ADMIN' AND a.isActive = 1 AND a.deletedAt IS NULL)" : ''))
    .bind(...Object.values(row), user.id, user.accountRevision, user.passwordHash)];
  if (options.newTeacher) {
    statements.push(db.prepare(`INSERT INTO teacher_profiles (id, userId, updatedAt)
      SELECT ?, ?, ? WHERE EXISTS (${updated})
      ON CONFLICT(userId) DO UPDATE SET deletedAt = NULL, updatedAt = excluded.updatedAt`)
      .bind(crypto.randomUUID(), user.id, now, user.id, revision));
  }
  if (options.deleteTeacher) {
    statements.push(db.prepare(`UPDATE teacher_profiles SET deletedAt = ?, isActive = 0, updatedAt = ?
      WHERE userId = ? AND EXISTS (${updated})`).bind(now, now, user.id, user.id, revision));
  }
  if (options.revoke) {
    statements.push(db.prepare(`UPDATE refresh_tokens SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL
      AND EXISTS (${updated})`).bind(now, user.id, user.id, revision));
  }
  statements.push(db.prepare(`INSERT INTO activity_logs (id, userId, action, entityType, entityId, summary)
    SELECT ?, ?, ?, 'User', ?, ? WHERE EXISTS (${updated})`)
    .bind(crypto.randomUUID(), actor.id, options.action, user.id, user.fullName, user.id, revision));
  try {
    const [changed] = await db.batch(statements);
    if (!changed.meta.changes) throw badRequest(options.protectLastAdmin ? lastAdminMessage : 'تغيّرت بيانات الحساب، أعد المحاولة');
  } catch (error) {
    uniqueness(error);
  }
}

export async function updateAccount(env: Bindings, actor: Account, id: string, body: Record<string, unknown>) {
  const user = await target(env.DB, id);
  if (user.role === 'EXAM_COMMITTEE') throw badRequest('حسابات اللجنة موقوفة');
  const fields = accountFields(body, false);
  if (fields.username !== user.username) checkReserved(fields.username);
  if (body.password != null) fields.passwordHash = await hashPassword(env, newPassword(body.password));
  const changedRole = fields.role !== undefined && fields.role !== user.role;
  if (fields.isActive === 0 && actor.id === id) throw badRequest('لا يمكنك إيقاف حسابك الشخصي');
  await persist(env.DB, actor, user, fields, {
    action: 'USER_UPDATE', revoke: !!fields.passwordHash || fields.isActive === 0 || changedRole,
    protectLastAdmin: user.role === 'ADMIN' && (changedRole || fields.isActive === 0),
    newTeacher: changedRole && fields.role === 'TEACHER',
  });
  return userRow(env.DB, id);
}

export async function resetPassword(env: Bindings, actor: Account, id: string, password: unknown) {
  const user = await target(env.DB, id);
  await persist(env.DB, actor, user, { passwordHash: await hashPassword(env, newPassword(password)), mustChangePassword: 1 },
    { action: 'USER_RESET_PASSWORD', revoke: true });
  return { message: 'تم إعادة تعيين كلمة المرور بنجاح' };
}

export async function setActive(db: D1Database, actor: Account, id: string, active: boolean) {
  const user = await target(db, id);
  if (user.role === 'EXAM_COMMITTEE') throw badRequest('حسابات اللجنة موقوفة');
  if (!active && id === actor.id) throw badRequest('لا يمكنك إيقاف حسابك الشخصي');
  await persist(db, actor, user, { isActive: Number(active) }, {
    action: active ? 'USER_ACTIVATE' : 'USER_DEACTIVATE', revoke: !active,
    protectLastAdmin: !active && user.role === 'ADMIN',
  });
  return userRow(db, id);
}

export async function deleteAccount(db: D1Database, actor: Account, id: string) {
  const user = await target(db, id);
  if (id === actor.id) throw badRequest('لا يمكنك حذف حسابك الشخصي');
  await persist(db, actor, user, { deletedAt: new Date().toISOString(), isActive: 0 }, {
    action: 'USER_DELETE', revoke: true, protectLastAdmin: user.role === 'ADMIN', deleteTeacher: true,
  });
  return { message: 'تم حذف المستخدم' };
}

export async function bulkDelete(db: D1Database, actor: Account, value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 500 || value.some(id => typeof id !== 'string')) {
    throw badRequest();
  }
  const ids = JSON.stringify([...new Set(value)]);
  const now = new Date().toISOString();
  const revision = crypto.randomUUID();
  const affected = 'SELECT id FROM users WHERE accountRevision = ?';
  const [original, changed] = await db.batch<{ id: string; fullName: string; role: string }>([
    db.prepare('SELECT id, fullName, role FROM users WHERE deletedAt IS NULL AND id IN (SELECT value FROM json_each(?))')
      .bind(ids),
    db.prepare(`WITH targets AS (
      SELECT u.id, u.role, row_number() OVER (PARTITION BY u.role ORDER BY j.key) AS position
      FROM json_each(?) j JOIN users u ON u.id = j.value
      WHERE u.deletedAt IS NULL AND u.id <> ? AND u.role NOT IN ('FOUNDER', 'PARENT')
    ), admin_count AS (SELECT count(*) AS total FROM users WHERE role = 'ADMIN' AND deletedAt IS NULL AND isActive = 1)
    UPDATE users SET deletedAt = ?, isActive = 0, updatedAt = ?, accountRevision = ?
    WHERE id IN (SELECT id FROM targets, admin_count WHERE role <> 'ADMIN' OR position < total)
    RETURNING id`).bind(ids, actor.id, now, now, revision),
    db.prepare(`UPDATE teacher_profiles SET deletedAt = ?, isActive = 0, updatedAt = ? WHERE userId IN (${affected})`)
      .bind(now, now, revision),
    db.prepare(`UPDATE refresh_tokens SET revokedAt = ? WHERE revokedAt IS NULL AND userId IN (${affected})`)
      .bind(now, revision),
    db.prepare(`INSERT INTO activity_logs (id, userId, action, entityType, summary, metadata)
      SELECT ?, ?, 'USER_BULK_DELETE', 'User', 'حذف مجموعة مستخدمين',
      json_object('ids', json_group_array(id)) FROM (${affected}) HAVING count(*) > 0`)
      .bind(crypto.randomUUID(), actor.id, revision),
  ]);
  const removed = new Set(changed.results.map(row => row.id));
  const skipped = original.results.filter(user => !removed.has(user.id)).map(user => ({
    fullName: user.fullName,
    reason: user.role === 'PARENT' ? 'حساب مؤرشف محفوظ للترحيل' :
      user.role === 'FOUNDER' ? 'حساب المؤسس محمي' :
      user.id === actor.id ? 'لا يمكنك حذف حسابك الشخصي' : lastAdminMessage,
  }));
  return { deleted: removed.size, skipped,
    message: 'تم حذف ' + removed.size + ' مستخدم' + (skipped.length ? '، وتم تخطي ' + skipped.length : '') };
}
