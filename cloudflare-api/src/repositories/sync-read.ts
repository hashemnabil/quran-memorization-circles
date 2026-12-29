import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { Account } from './accounts.ts';
import { badRequest } from '../validators/accounts.ts';
import { tokenHash } from '../services/sessions.ts';

type Circle = { id: string; name: string; code: string; scheduleDays: string | null; startTime: string | null; isActive: number; updatedAt: string };
type Student = { id: string; circleId: string | null; code: string; fullName: string; status: string; isApproved: number; evaluation: string | null;
  memorizedParts: number; currentSurah: string | null; currentPage: number | null; updatedAt: string };
type Journal = { seq: string; entity: string; entityId: string; operation: string; payload: string | null };
export type ScopeShape = { role: string; circles: { id: string }[]; students: { id: string; circleId: string | null }[] };

const circlesProjection = 'c.id,c.name,c.code,c.scheduleDays,c.startTime,c.isActive,c.updatedAt';
const studentsProjection = 's.id,s.circleId,s.code,s.fullName,s.status,s.isApproved,s.evaluation,s.memorizedParts,s.currentSurah,s.currentPage,s.updatedAt';
const staffRoles = ['ADMIN', 'FOUNDER', 'SUPERVISOR', 'TEACHER'];

function scope(actor: Account) {
  if (['ADMIN', 'FOUNDER'].includes(actor.role)) return { circle: '1 = 1', student: '1 = 1', args: [] };
  if (actor.role === 'STUDENT') return { circle: '0 = 1', student: 's.userId = ?', args: [actor.id] };
  if (!staffRoles.includes(actor.role)) return { circle: '0 = 1', student: '0 = 1', args: [] };
  const circle = '(c.supervisorId = ? OR EXISTS (SELECT 1 FROM circle_teachers ct JOIN teacher_profiles tp ON tp.id = ct.teacherId' +
    ' WHERE ct.circleId=c.id AND ct.endedAt IS NULL AND tp.userId = ? AND tp.isActive = 1 AND tp.deletedAt IS NULL))';
  return { circle, student: 'EXISTS (SELECT 1 FROM circles c WHERE c.id=s.circleId AND c.deletedAt IS NULL AND ' + circle + ')',
    args: [actor.role === 'SUPERVISOR' ? actor.id : null, actor.id] };
}

function circleContext(actor: Account) {
  return actor.role === 'STUDENT' ? [] : scope(actor).args;
}

const journalWatermark = sql`SELECT CAST(COALESCE(max(seq),0) AS TEXT) AS cursor FROM sync_changes`;
export async function watermark(db: D1Database) {
  const [row] = await drizzle(db).all<{ cursor: string }>(journalWatermark);
  return row.cursor;
}

export async function readScope(db: D1Database, actor: Account) {
  const where = scope(actor);
  const [circles, students] = await db.batch<{ id: string; circleId: string | null }>([
    db.prepare('SELECT c.id FROM circles c WHERE c.deletedAt IS NULL AND ' + where.circle + ' ORDER BY c.id').bind(...circleContext(actor)),
    db.prepare('SELECT s.id,s.circleId FROM students s WHERE s.deletedAt IS NULL AND ' + where.student + ' ORDER BY s.id').bind(...where.args),
  ]);
  return { version: 1, accountId: actor.id,
    scopeVersion: await tokenHash(JSON.stringify({ role: actor.role, circles: circles.results, students: students.results })) };
}

export async function snapshot(db: D1Database, actor: Account, cursor: string | undefined, limit: number) {
  if (cursor !== undefined && !cursor.trim()) throw badRequest();
  const where = scope(actor);
  const [fence, circles, studentPage, scopedStudents, known] = await db.batch<Circle & Student & { cursor: string }>([
    db.prepare('SELECT CAST(COALESCE(max(seq),0) AS TEXT) AS cursor FROM sync_changes'),
    db.prepare('SELECT ' + circlesProjection + ' FROM circles c WHERE c.deletedAt IS NULL AND ' + where.circle +
      ' ORDER BY c.id').bind(...circleContext(actor)),
    db.prepare('SELECT ' + studentsProjection + ' FROM students s WHERE s.deletedAt IS NULL AND ' + where.student +
      ' AND (? IS NULL OR s.id > ?) ORDER BY s.id LIMIT ?').bind(...where.args, cursor ?? null, cursor ?? null, limit + 1),
    db.prepare('SELECT s.id,s.circleId FROM students s WHERE s.deletedAt IS NULL AND ' + where.student +
      ' ORDER BY s.id').bind(...where.args),
    db.prepare('SELECT s.id FROM students s WHERE s.deletedAt IS NULL AND ' + where.student + ' AND s.id = ?')
      .bind(...where.args, cursor ?? null),
  ]);
  if (cursor && [...staffRoles, 'STUDENT'].includes(actor.role) && !known.results.length) throw badRequest('مؤشر الصفحة غير صالح');
  const hasMore = studentPage.results.length > limit;
  const students = studentPage.results.slice(0, limit).map(row => ({ ...row, isApproved: !!row.isApproved }));
  const scopeVersion = await tokenHash(JSON.stringify({ role: actor.role, circles: circles.results.map(row => ({ id: row.id })),
    students: scopedStudents.results }));
  return { version: 1, accountId: actor.id, generatedAt: new Date().toISOString(), pageSize: limit, complete: !hasMore,
    asOfSeq: fence.results[0].cursor, scopeVersion, nextCursor: hasMore ? students.at(-1)?.id ?? null : null,
    circles: circles.results.map(row => ({ ...row, scheduleDays: JSON.parse(row.scheduleDays ?? '[]'), isActive: !!row.isActive })), students };
}

export async function readChanges(db: D1Database, actor: Account, since: string, limit: number) {
  const where = scope(actor);
  // Fetch scoped IDs and the global page serially in a single D1 transaction.
  const [page, circles, students] = await db.batch<Journal & { id: string }>([
    db.prepare('SELECT CAST(seq AS TEXT) AS seq,entity,entityId,operation,payload FROM sync_changes' +
      ' WHERE seq>CAST(? AS INTEGER) ORDER BY seq LIMIT ?').bind(since, limit + 1),
    db.prepare('SELECT c.id FROM circles c WHERE ' + where.circle +
      (['ADMIN', 'FOUNDER'].includes(actor.role) ? '' : ' AND c.deletedAt IS NULL')).bind(...circleContext(actor)),
    db.prepare('SELECT s.id FROM students s WHERE ' + where.student).bind(...where.args),
  ]);
  const circleIds = new Set(circles.results.map(row => row.id));
  const studentIds = new Set(students.results.map(row => row.id));
  const admin = ['ADMIN', 'FOUNDER'].includes(actor.role);
  const scopedRows = page.results.slice(0, limit);
  const visible: { seq: string; entity: string; id: string; operation: string; data: unknown }[] = [];
  for (const row of scopedRows) {
    const payload = row.payload ? JSON.parse(row.payload) as Record<string, unknown> | null : null;
    const deleted = row.operation === 'DELETE';
    let data: unknown;
    if (row.entity === 'circles' && staffRoles.includes(actor.role) && (admin || circleIds.has(row.entityId))) {
      data = deleted || !payload ? null : { id: row.entityId, name: payload.name, code: payload.code,
        scheduleDays: payload.scheduleDays, startTime: payload.startTime, isActive: payload.isActive, updatedAt: payload.updatedAt };
      visible.push({ seq: row.seq, entity: 'circle', id: row.entityId, operation: row.operation, data });
    }
    if (row.entity === 'students' && payload && [...staffRoles, 'STUDENT'].includes(actor.role)) {
      const historicalCircle = typeof payload.circleId === 'string' ? payload.circleId : null;
      if (!studentIds.has(row.entityId) && !(deleted && (admin || !!historicalCircle && circleIds.has(historicalCircle) ||
        actor.role === 'STUDENT' && payload.userId === actor.id))) continue;
      if (!admin && actor.role !== 'STUDENT' && historicalCircle && !circleIds.has(historicalCircle)) continue;
      data = deleted ? null : { id: row.entityId, circleId: historicalCircle, code: payload.code, fullName: payload.fullName,
        status: payload.status, isApproved: payload.isApproved, evaluation: payload.evaluation, memorizedParts: payload.memorizedParts,
        currentSurah: payload.currentSurah, currentPage: payload.currentPage, updatedAt: payload.updatedAt };
      visible.push({ seq: row.seq, entity: 'student', id: row.entityId, operation: row.operation, data });
    }
  }
  return { version: 1, accountId: actor.id, since, nextSeq: scopedRows.at(-1)?.seq ?? since,
    hasMore: page.results.length > limit, changes: visible };
}

function decodeLegacyCursor(input: string | undefined) {
  if (input === undefined) return null;
  try {
    if (!/^[A-Za-z0-9_-]{1,2048}$/.test(input)) throw badRequest();
    const bytes = Uint8Array.from(atob(input.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
    const { id, updatedAt } = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
    if (typeof id !== 'string' || !id || typeof updatedAt !== 'string') throw badRequest();
    return { id, updatedAt: new Date(updatedAt).toISOString() };
  } catch {
    throw badRequest('مؤشر المزامنة غير صالح');
  }
}

function legacyCursor(row: { id: string; updatedAt: string } | undefined, previous: string | undefined) {
  if (!row) return previous ?? null;
  const bytes = new TextEncoder().encode(JSON.stringify({ updatedAt: new Date(row.updatedAt).toISOString(), id: row.id }));
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function legacyChanges(db: D1Database, actor: Account, studentCursor: string | undefined, circleCursor: string | undefined, limit: number) {
  const student = decodeLegacyCursor(studentCursor);
  const circle = decodeLegacyCursor(circleCursor);
  const where = scope(actor);
  const after = (alias: 's' | 'c') => ' AND (? IS NULL OR (julianday(' + alias + '.updatedAt),' + alias +
    '.id) > (julianday(?),?)) ORDER BY julianday(' + alias + '.updatedAt),' + alias + '.id LIMIT ?';
  const args = (cursor: ReturnType<typeof decodeLegacyCursor>) => [cursor?.updatedAt ?? null, cursor?.updatedAt ?? null, cursor?.id ?? null, limit + 1];
  const [studentRows, circleRows] = await db.batch<Circle & Student & { deletedAt: string | null }>([
    db.prepare('SELECT ' + studentsProjection + ',s.deletedAt FROM students s WHERE ' + where.student + after('s')).bind(...where.args, ...args(student)),
    db.prepare('SELECT ' + circlesProjection + ',c.deletedAt FROM circles c WHERE ' + where.circle + after('c')).bind(...circleContext(actor), ...args(circle)),
  ]);
  const students = studentRows.results.slice(0, limit).map(row => ({ ...row, isApproved: !!row.isApproved }));
  const circles = circleRows.results.slice(0, limit).map(row => ({ ...row, scheduleDays: JSON.parse(row.scheduleDays ?? '[]'), isActive: !!row.isActive }));
  return { version: 1, accountId: actor.id, generatedAt: new Date().toISOString(), students, circles,
    nextStudentCursor: legacyCursor(students.at(-1), studentCursor), nextCircleCursor: legacyCursor(circles.at(-1), circleCursor),
    hasMoreStudents: studentRows.results.length > limit, hasMoreCircles: circleRows.results.length > limit, pageSize: limit };
}
