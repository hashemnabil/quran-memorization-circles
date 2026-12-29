import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireAccount } from '../middleware/access.ts';
import { pageOptions, pageResult, type Scalar } from '../repositories/query.ts';
import { isoDate } from '../repositories/school-scope.ts';
import { courseDate } from '../services/course-management.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';

const staffRoleSql = "('ADMIN','SUPERVISOR','TEACHER','SUPPORT')";
const roles = ['FOUNDER', 'ADMIN', 'SUPERVISOR', 'TEACHER', 'SUPPORT', 'EXAM_COMMITTEE', 'STUDENT', 'PARENT'];
const statuses = ['PRESENT', 'ABSENT', 'EXCUSED', 'LATE'];
const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const rolesWhere = (role?: string) => role ? 'u.role=?' : 'u.role IN ' + staffRoleSql;
const active = 'u.deletedAt IS NULL AND u.isActive=1';
const source = ' FROM staff_attendance a JOIN users u ON u.id=a.userId JOIN users r ON r.id=a.recordedById';
const recorder = "json_object('id',r.id,'fullName',r.fullName) AS recordedBy";
const recordProjection = "SELECT a.*,json_object('id',u.id,'fullName',u.fullName,'role',u.role,'jobTitle',u.jobTitle) AS user," + recorder;
const sum = "sum(a.status='PRESENT') AS present,sum(a.status='ABSENT') AS absent,sum(a.status='EXCUSED') AS excused";
type Row = { userId: string; user: string; date: string; recordedBy: string; createdAt: string; total: number };
type Counts = { present: number; absent: number; excused: number };

function staffDay(value: unknown) {
  const result = courseDate(value);
  if (typeof value === 'string' && value.length === 10 && value !== result) throw badRequest();
  return result;
}

function queryScope(query: Record<string, string>, detailed: boolean) {
  if ((query.role && !roles.includes(query.role)) || (query.status && !statuses.includes(query.status)) ||
      (query.userId && !uuid4.test(query.userId))) throw badRequest();
  const clauses: string[] = [];
  const args: Scalar[] = [];
  for (const [clause, value] of [
    ['u.role=?', query.role], ['date(a.date)>=?', query.from ? staffDay(query.from) : undefined],
    ['date(a.date)<=?', query.to ? staffDay(query.to) : undefined],
    ['a.status=?', detailed ? query.status : undefined], ['a.userId=?', detailed ? query.userId : undefined],
  ] as const) {
    if (!value) continue;
    clauses.push(clause);
    args.push(value);
  }
  return { where: clauses.length ? ' WHERE ' + clauses.join(' AND ') : '', args };
}

const project = (row: Row) => ({ ...row, date: isoDate(row.date), user: JSON.parse(row.user), recordedBy: JSON.parse(row.recordedBy) });
function withRate<T extends Counts>(row: T) {
  const total = row.present + row.absent + row.excused;
  return { ...row, total, attendanceRate: total ? Math.round(row.present * 100 / total) : 0 };
}

export const staffAttendance = new Hono<ApiEnv>();
staffAttendance.use('*', requireAccount(['ADMIN', 'SUPERVISOR']));

staffAttendance.get('/sheet', async c => {
  const { date, role } = c.req.query(), db = c.env.DB;
  const day = staffDay(date);
  if (role && !roles.includes(role)) throw badRequest();
  const [staff, records] = await db.batch<Row & { id: string }>([
    db.prepare('SELECT u.id,u.fullName,u.role,u.jobTitle,u.avatarUrl FROM users u WHERE ' + active + ' AND ' + rolesWhere(role) +
      ' ORDER BY u.fullName,u.id').bind(...(role ? [role] : [])),
    db.prepare('SELECT a.userId,a.status,a.note,a.createdAt,' + recorder + source +
      ' WHERE date(a.date)=? ORDER BY a.createdAt,a.id').bind(day),
  ]);
  const rows = records.results.map(row => ({ ...row, recordedBy: JSON.parse(row.recordedBy) }));
  const byId = new Map(rows.map(row => [row.userId, row]));
  return c.json({ date, alreadyRecorded: rows.length > 0, canSubmit: rows.length === 0,
    submittedAt: rows[0]?.createdAt ?? null, submittedBy: rows[0]?.recordedBy ?? null,
    staff: staff.results.map(row => ({ ...row, attendance: byId.get(row.id) ?? null })) });
});

staffAttendance.get('/history', async c => {
  const query = c.req.query(), { where, args } = queryScope(query, false), { page, limit, offset } = pageOptions(query);
  const [records, counts] = await c.env.DB.batch<Row & Counts>([
    c.env.DB.prepare('SELECT date(a.date) AS date,' + sum + source + where +
      ' GROUP BY date(a.date) ORDER BY date DESC LIMIT ? OFFSET ?').bind(...args, limit, offset),
    c.env.DB.prepare('SELECT count(DISTINCT date(a.date)) AS total' + source + where).bind(...args),
  ]);
  return c.json(pageResult(records.results.map(withRate), counts.results[0].total, page, limit));
});

staffAttendance.get('/history/:date', async c => {
  const date = c.req.param('date');
  const { results } = await c.env.DB.prepare(recordProjection + source + ' WHERE date(a.date)=? ORDER BY u.fullName,u.id')
    .bind(staffDay(date)).all<Row>();
  return c.json({ date, records: results.map(project) });
});

staffAttendance.get('/summary', async c => {
  const query = c.req.query(), { where, args } = queryScope(query, false), db = c.env.DB;
  const { results } = await db.prepare('WITH totals AS (SELECT a.userId,' + sum + source + where + ' GROUP BY a.userId)' +
    ' SELECT u.id,u.fullName,u.role,u.jobTitle,coalesce(t.present,0) AS present,coalesce(t.absent,0) AS absent,coalesce(t.excused,0) AS excused' +
    ' FROM users u LEFT JOIN totals t ON t.userId=u.id WHERE ' + active + ' AND ' + rolesWhere(query.role) +
    ' ORDER BY u.fullName,u.id').bind(...args, ...(query.role ? [query.role] : [])).all<Counts>();
  return c.json(results.map(withRate));
});

staffAttendance.get('/', async c => {
  const query = c.req.query(), { where, args } = queryScope(query, true), { page, limit, offset } = pageOptions(query);
  const [records, counts] = await c.env.DB.batch<Row>([
    c.env.DB.prepare(recordProjection + source + where + ' ORDER BY date(a.date) DESC,a.createdAt DESC,a.id LIMIT ? OFFSET ?').bind(...args, limit, offset),
    c.env.DB.prepare('SELECT count(*) AS total' + source + where).bind(...args),
  ]);
  return c.json(pageResult(records.results.map(project), counts.results[0].total, page, limit));
});

staffAttendance.post('/', bodyLimit({ maxSize: 262144 }), async c => {
  const db = c.env.DB, actor = c.get('account'), body = await jsonBody(c.req.raw), day = staffDay(body.date);
  if (day > new Date().toISOString().slice(0, 10) || !Array.isArray(body.entries) || !body.entries.length) throw badRequest();
  const entries = body.entries.map((value: unknown) => {
    if (!value || typeof value !== 'object') throw badRequest();
    const { userId, status, note } = value as Record<string, unknown>;
    if (typeof userId !== 'string' || !uuid4.test(userId) || typeof status !== 'string' || !statuses.includes(status) ||
        (note != null && (typeof note !== 'string' || [...note].length > 300))) throw badRequest();
    return { id: crypto.randomUUID(), userId, status, note: status === 'EXCUSED' ? note ?? null : null };
  });
  const ids = [...new Set(entries.map(entry => entry.userId))];
  const latest = JSON.stringify([...new Map(entries.map(entry => [entry.userId, entry])).values()]);
  const now = new Date().toISOString();
  const [previous, saved] = await db.batch([
    db.prepare('SELECT id FROM staff_attendance WHERE date(date)=? LIMIT 1').bind(day),
    db.prepare("WITH incoming AS (SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.userId') AS userId," +
      "json_extract(value,'$.status') AS status,json_extract(value,'$.note') AS note FROM json_each(?))" +
      ' INSERT INTO staff_attendance (id,userId,date,status,note,recordedById,updatedAt)' +
      ' SELECT i.id,i.userId,coalesce((SELECT a.date FROM staff_attendance a WHERE a.userId=i.userId AND date(a.date)=? LIMIT 1),?),i.status,i.note,?,? FROM incoming i' +
      ' WHERE (SELECT count(*) FROM users WHERE role IN ' + staffRoleSql + ' AND deletedAt IS NULL AND id IN (SELECT value FROM json_each(?)))=?' +
      ' ON CONFLICT(userId,date) DO UPDATE SET status=excluded.status,note=excluded.note,recordedById=excluded.recordedById,updatedAt=excluded.updatedAt')
      .bind(latest, day, day, actor.id, now, JSON.stringify(ids), ids.length),
    db.prepare('INSERT INTO activity_logs (id,userId,action,summary,entityType)' +
      " SELECT ?,?,'STAFF_ATTENDANCE_RECORD',?,'StaffAttendance' WHERE changes()>0")
      .bind(crypto.randomUUID(), actor.id, 'تسجيل حضور ' + entries.length + ' من الكادر بتاريخ ' + day),
  ]);
  if (!saved.meta.changes) throw badRequest('بعض الحسابات المحددة ليست ضمن الكادر');
  return c.json({ message: previous.results.length ? 'تم تعديل سجل الحضور بنجاح' : 'تم حفظ سجل الحضور بنجاح', count: entries.length }, 201);
});
