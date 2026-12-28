import { attendanceBundle, attendanceSheet, attendanceHistory, attendanceHistoryDetail, attendanceCircleSummary } from '../repositories/attendance-history.ts';
import { createAbsence, createSummons, decideAbsence, listAbsence, listSummons } from '../repositories/absence-permissions.ts';
import { Hono } from 'hono';
import { requireAccount } from '../middleware/access.ts';
import { pageOptions, pageResult, type Scalar } from '../repositories/query.ts';
import { assertCircle, assertStudent, isoDate, studentScope } from '../repositories/school-scope.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';
import { correctCircleAttendance, recordCircleAttendance } from '../services/circle-attendance.ts';
import { deliverNotices } from '../services/realtime-delivery.ts';
import { bodyLimit } from 'hono/body-limit';

export const attendance = new Hono<ApiEnv>();
const access = requireAccount(['ADMIN', 'SUPERVISOR', 'TEACHER', 'STUDENT']);
const statuses = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'];
const emptyCounts = () => ({ PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0 });
type Status = keyof ReturnType<typeof emptyCounts>;

async function filters(db: D1Database, user: ApiEnv['Variables']['account'], query: Record<string, string>, stats: boolean) {
  if (query.status && !statuses.includes(query.status)) throw badRequest();
  if (query.circleId) await assertCircle(db, user, query.circleId);
  if (query.studentId) await assertStudent(db, user, query.studentId);
  const scope = await studentScope(db, user);
  const terms = ['s.deletedAt IS NULL', scope.sql];
  const args: Scalar[] = [...scope.args];
  for (const [key, value] of [['circleId', query.circleId], ['studentId', query.studentId], ['status', stats ? null : query.status]]) {
    if (value) { terms.push('a.' + key + ' = ?'); args.push(value); }
  }
  for (const [operator, value] of [['>=', query.from], ['<=', query.to]]) {
    if (!value) continue;
    if (!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) || !Number.isFinite(Date.parse(value))) throw badRequest();
    terms.push('date(a.date) ' + operator + ' ?');
    args.push(new Date(value).toISOString().slice(0, 10));
  }
  return { where: ' FROM attendance a JOIN students s ON s.id = a.studentId WHERE ' + terms.join(' AND '), args };
}

attendance.get('/', access, async c => {
  const query = c.req.query();
  const { limit, page, offset } = pageOptions(query);
  const db = c.env.DB;
  const { where, args } = await filters(db, c.get('account'), query, false);
  const source = where.replace(' WHERE ', ' JOIN circles ci ON ci.id = a.circleId LEFT JOIN users u ON u.id = a.recordedById WHERE ');
  const [rows, counts] = await db.batch<{ date: string; student: string; circle: string; recordedBy: string | null; scoringSnapshot: string | null; total: number }>([
    db.prepare("SELECT a.*, json_object('id',s.id,'code',s.code,'fullName',s.fullName) AS student," +
      " json_object('id',ci.id,'name',ci.name,'code',ci.code) AS circle," +
      " CASE WHEN u.id IS NOT NULL THEN json_object('id',u.id,'fullName',u.fullName) END AS recordedBy" +
      source + ' ORDER BY date(a.date) DESC,a.createdAt DESC,a.id LIMIT ? OFFSET ?').bind(...args, limit, offset),
    db.prepare('SELECT count(*) AS total' + where).bind(...args),
  ]);
  return c.json(pageResult(rows.results.map(row => ({ ...row, date: isoDate(row.date), student: JSON.parse(row.student),
    circle: JSON.parse(row.circle), scoringSnapshot: JSON.parse(row.scoringSnapshot ?? 'null'), recordedBy: JSON.parse(row.recordedBy ?? 'null') })), counts.results[0].total, page, limit));
});

attendance.get('/stats', access, async c => {
  const db = c.env.DB;
  const { where, args } = await filters(db, c.get('account'), c.req.query(), true);
  const [totals, daily] = await db.batch<{ status: Status; count: number; day: string }>([
    db.prepare('SELECT a.status,count(*) AS count' + where + ' GROUP BY a.status').bind(...args),
    db.prepare('SELECT a.status,date(a.date) AS day,count(*) AS count' + where + ' GROUP BY date(a.date),a.status ORDER BY day DESC LIMIT 120').bind(...args),
  ]);
  const counts = emptyCounts();
  for (const row of totals.results) counts[row.status] = row.count;
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const trend = new Map<string, ReturnType<typeof emptyCounts>>();
  for (const row of daily.results) {
    const day = trend.get(row.day) ?? emptyCounts();
    day[row.status] = row.count;
    trend.set(row.day, day);
  }
  return c.json({ total, counts,
    attendanceRate: total ? Math.round((counts.PRESENT + counts.LATE) / total * 100) : 0,
    absenceRate: total ? Math.round((counts.ABSENT + counts.EXCUSED) / total * 100) : 0,
    trend: [...trend].sort(([a], [b]) => a.localeCompare(b)).slice(-30).map(([date, values]) => ({ date, ...values })),
  });
});

const writeAccess = requireAccount(['ADMIN', 'SUPERVISOR', 'TEACHER']);
attendance.get('/offline-bundle', writeAccess, async c => c.json(await attendanceBundle(c.env.DB, c.get('account'),
  c.req.query('cursor'), Number(c.req.query('limit') ?? 500))));
attendance.get('/sheet', writeAccess, async c => {
  const { circleId, date } = c.req.query();
  if (!circleId || !date) throw badRequest();
  return c.json(await attendanceSheet(c.env.DB, c.get('account'), circleId, date));
});
attendance.get('/history', writeAccess, async c => c.json(await attendanceHistory(c.env.DB, c.get('account'), c.req.query())));
attendance.get('/history/:date/:circleId', writeAccess, async c => c.json(await attendanceHistoryDetail(c.env.DB,
  c.get('account'), c.req.param('date'), c.req.param('circleId'))));
attendance.get('/circle/:circleId/summary', writeAccess, async c => c.json(await attendanceCircleSummary(c.env.DB,
  c.get('account'), c.req.param('circleId'), c.req.query('from'), c.req.query('to'))));
attendance.post('/', writeAccess, bodyLimit({ maxSize: 262144 }), async c => {
  const { notices, ...result } = await recordCircleAttendance(c.env.DB, c.get('account'), await jsonBody(c.req.raw));
  deliverNotices(c, notices);
  return c.json(result, 201);
});
const absenceAccess = requireAccount(['ADMIN', 'SUPERVISOR', 'TEACHER', 'STUDENT', 'SUPPORT', 'EXAM_COMMITTEE']);
const admin = requireAccount(['ADMIN']);
const smallBody = bodyLimit({ maxSize: 65536 });
attendance.get('/absence-permissions', absenceAccess, async c => c.json(await listAbsence(c.env.DB, c.get('account'))));
attendance.post('/absence-permissions', absenceAccess, smallBody, async c => {
  const { value, notices } = await createAbsence(c.env.DB, c.get('account'), await jsonBody(c.req.raw));
  deliverNotices(c, notices);
  return c.json(value, 201);
});
for (const decision of ['approve', 'reject'] as const) {
  attendance.patch('/absence-permissions/:id/' + decision, admin, smallBody, async c => {
    const { value, notices } = await decideAbsence(c.env.DB, c.get('account'), c.req.param('id')!, decision === 'approve',
      c.req.header('Content-Type') ? await jsonBody(c.req.raw) : {});
    deliverNotices(c, notices);
    return c.json(value);
  });
}
attendance.get('/summons', admin, async c => c.json(await listSummons(c.env.DB)));
attendance.post('/summons', admin, smallBody, async c => {
  const { value, notices } = await createSummons(c.env.DB, c.get('account'), await jsonBody(c.req.raw));
  deliverNotices(c, notices);
  return c.json(value, 201);
});
attendance.patch('/:id', writeAccess, bodyLimit({ maxSize: 8192 }), async c => {
  const { notices, ...result } = await correctCircleAttendance(c.env.DB, c.get('account'), c.req.param('id'), await jsonBody(c.req.raw));
  deliverNotices(c, notices);
  return c.json(result);
});
