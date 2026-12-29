import { HTTPException } from 'hono/http-exception';
import { forbidden } from '../middleware/access.ts';
import type { Account } from './accounts.ts';

export const notFound = () => new HTTPException(404, { message: 'السجل غير موجود' });

export async function accessibleCircleIds(db: D1Database, user: Account): Promise<string[] | null> {
  if (['ADMIN', 'FOUNDER'].includes(user.role)) return null;
  if (!['SUPERVISOR', 'TEACHER'].includes(user.role)) return [];
  const teacher = user.teacherActive && !user.teacherDeletedAt ? user.teacherId : null;
  const { results } = await db.prepare('SELECT c.id FROM circles c WHERE c.deletedAt IS NULL AND (c.supervisorId = ? OR ' +
    'EXISTS (SELECT 1 FROM circle_teachers t WHERE t.circleId = c.id AND t.teacherId = ? AND t.endedAt IS NULL))')
    .bind(user.role === 'SUPERVISOR' ? user.id : null, teacher).all<{ id: string }>();
  return results.map(row => row.id);
}

export async function assertCircle(db: D1Database, user: Account, id: string) {
  if (!await db.prepare('SELECT id FROM circles WHERE id = ? AND deletedAt IS NULL').bind(id).first()) throw notFound();
  const allowed = await accessibleCircleIds(db, user);
  if (allowed !== null && !allowed.includes(id)) throw forbidden();
}

export async function studentScope(db: D1Database, user: Account) {
  if (user.role === 'STUDENT') return { sql: 's.userId = ?', args: [user.id] };
  const allowed = await accessibleCircleIds(db, user);
  return allowed === null ? { sql: '1 = 1', args: [] } :
    { sql: 's.circleId IN (SELECT value FROM json_each(?))', args: [JSON.stringify(allowed)] };
}

export async function assertStudent(db: D1Database, user: Account, id: string) {
  const scoped = await studentScope(db, user);
  if (await db.prepare('SELECT s.id FROM students s WHERE s.id = ? AND s.deletedAt IS NULL AND ' + scoped.sql)
    .bind(id, ...scoped.args).first()) return;
  if (await db.prepare('SELECT id FROM students WHERE id = ? AND deletedAt IS NULL').bind(id).first()) throw forbidden();
  throw notFound();
}

export function isoDate(value: string | null) {
  return value ? new Date(value).toISOString() : null;
}
