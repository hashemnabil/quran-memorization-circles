import { HTTPException } from 'hono/http-exception';
import { forbidden } from '../middleware/access.ts';
import type { Account } from '../repositories/accounts.ts';
import { accessibleCircleIds, isoDate, notFound } from '../repositories/school-scope.ts';
import { badRequest } from '../validators/accounts.ts';
import { courseDate } from './course-management.ts';

const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'];
function fields(raw: unknown) {
  if (!raw || typeof raw !== 'object') throw badRequest();
  const { status, customStatus, note } = raw as Record<string, unknown>;
  if (typeof status !== 'string' || !statuses.includes(status) ||
      (customStatus != null && (typeof customStatus !== 'string' || customStatus.length > 60)) ||
      (note != null && (typeof note !== 'string' || note.length > 300))) throw badRequest();
  return { status, customStatus: customStatus as string | undefined ?? null,
    note: status === 'EXCUSED' ? note as string | undefined ?? null : null };
}

async function authorize(db: D1Database, actor: Account, circle: string) {
  const ids = await accessibleCircleIds(db, actor);
  if (ids !== null && !ids.includes(circle)) throw forbidden();
}

function attendanceAudit(db: D1Database, actor: string, action: string, entity: string, id: string, summary: string, guard = '') {
  return db.prepare("INSERT INTO activity_logs (id,userId,action,entityType,entityId,summary) SELECT ?,?,?,?,?,?" + guard)
    .bind(crypto.randomUUID(), actor, action, entity, id, summary);
}

export function absenceAlerts(db: D1Database, day: string, candidates: string, args: string[]) {
  const date = new Date(day);
  const week = new Date(date);
  week.setUTCDate(week.getUTCDate() - (week.getUTCDay() + 1) % 7);
  const weekStart = week.toISOString().slice(0, 10);
  const month = day.slice(0, 7) + '-01';
  return db.prepare(`WITH target AS (${candidates}), periods AS (SELECT ? AS day,? AS week,? AS month),
    counts AS (
      SELECT s.id,s.fullName,s.userId,p.day,p.week,p.month,
        (SELECT count(*) FROM attendance a WHERE a.studentId=s.id AND a.status='ABSENT'
          AND date(a.date) >= p.week AND date(a.date) < date(p.week,'+7 days')) AS weekly,
        (SELECT count(*) FROM attendance a WHERE a.studentId=s.id AND a.status='ABSENT'
          AND date(a.date) >= p.month AND date(a.date) < date(p.month,'+1 month')) AS monthly
      FROM students s JOIN target t ON t.studentId=s.id CROSS JOIN periods p
    ), alerts AS (
      SELECT c.*, 'day:' || day AS suffix,0 AS review,'تنبيه غياب' AS title,
        'تم تسجيل غياب ' || fullName || ' بتاريخ ' || day || '. يرجى الالتزام بالحضور؛ تكرار الغياب قد يؤدي إلى الفصل بقرار الإدارة.' AS body FROM counts c
      UNION ALL SELECT c.*, 'week:' || week || ':warning',0,'تحذير من الفصل بسبب الغياب',
        'بلغ غياب ' || fullName || ' ' || weekly || ' أيام خلال الأسبوع. استمرار الغياب يعرض الطالب للفصل بقرار الإدارة.' FROM counts c WHERE weekly >= 2
      UNION ALL SELECT c.*, 'month:' || month || ':warning',0,'تحذير من الفصل بسبب الغياب',
        'بلغ غياب ' || fullName || ' ' || monthly || ' أيام خلال الشهر. استمرار الغياب يعرض الطالب للفصل بقرار الإدارة.' FROM counts c WHERE monthly >= 4
      UNION ALL SELECT c.*, 'week:' || week || ':review',1,'مطلوب قرار الإدارة بشأن الغياب',
        'بلغ غياب ' || fullName || ' ' || weekly || ' أيام خلال الأسبوع. يرجى مراجعة السجل واتخاذ قرار الاستمرار أو الفصل.' FROM counts c WHERE weekly >= 3
      UNION ALL SELECT c.*, 'month:' || month || ':review',1,'مطلوب قرار الإدارة بشأن الغياب',
        'بلغ غياب ' || fullName || ' ' || monthly || ' أيام خلال الشهر. يرجى مراجعة السجل واتخاذ قرار الاستمرار أو الفصل.' FROM counts c WHERE monthly >= 5
    ), recipients AS (
      SELECT a.*, u.id AS recipient, 'absence:' || a.id || ':' || a.suffix AS alertKey FROM alerts a
      JOIN users u ON (a.review = 0 AND u.id = a.userId) OR (a.review = 1 AND u.role='ADMIN' AND u.isActive=1 AND u.deletedAt IS NULL)
    )
    INSERT INTO notifications (id,userId,type,title,body,link,data)
    SELECT lower(hex(randomblob(16))),r.recipient,'ATTENDANCE',r.title,r.body,
      CASE WHEN r.review=1 THEN '/students/' || r.id ELSE '/student' END,
      json_object('alertKey',r.alertKey,'studentId',r.id,'date',r.day,'weekly',r.weekly,'monthly',r.monthly,
        'requiresDecision',json(CASE WHEN r.review=1 THEN 'true' ELSE 'false' END))
    FROM recipients r WHERE NOT EXISTS (SELECT 1 FROM notifications n WHERE n.userId=r.recipient
      AND json_extract(n.data,'$.alertKey')=r.alertKey) RETURNING *`).bind(...args, day, weekStart, month);
}

export async function recordCircleAttendance(db: D1Database, actor: Account, raw: Record<string, unknown>) {
  const circle = raw.circleId;
  if (typeof circle !== 'string' || !uuid4.test(circle) || !Array.isArray(raw.entries) || !raw.entries.length) throw badRequest();
  const day = courseDate(raw.date);
  if (day > new Date().toISOString().slice(0, 10)) throw badRequest('لا يمكن تسجيل الحضور لتاريخ مستقبلي');
  await authorize(db, actor, circle);
  const entries = raw.entries.map(entry => {
    if (!entry || typeof entry.studentId !== 'string' || !uuid4.test(entry.studentId)) throw badRequest();
    return { ...fields(entry), studentId: entry.studentId.toLowerCase(), id: crypto.randomUUID() };
  });
  if (new Set(entries.map(entry => entry.studentId)).size !== entries.length) throw badRequest('يوجد طالب مكرر في كشف الحضور');
  const payload = JSON.stringify(entries);
  const ids = JSON.stringify(entries.map(entry => entry.studentId));
  const now = new Date().toISOString();
  const valid = 'SELECT count(*) AS total FROM students WHERE circleId=? AND deletedAt IS NULL AND id IN (SELECT value FROM json_each(?))';
  const allowed = await accessibleCircleIds(db, actor);
  const scope = "EXISTS (SELECT 1 FROM circles WHERE id=? AND deletedAt IS NULL AND (? IS NULL OR id IN (SELECT value FROM json_each(?))))";
  const input = "SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.studentId') AS studentId," +
    "json_extract(value,'$.status') AS status,json_extract(value,'$.customStatus') AS customStatus,json_extract(value,'$.note') AS note FROM json_each(?)";
  const [members, writes, , notices] = await db.batch<{ total: number; userId: string; id: string; isRead: number; data: string | null; count: number }>([
    db.prepare(valid).bind(circle, ids),
    db.prepare('WITH input AS (' + input + ') INSERT INTO attendance (id,studentId,circleId,date,status,customStatus,note,recordedById,updatedAt)' +
      ' SELECT r.id,r.studentId,?,COALESCE((SELECT a.date FROM attendance a WHERE a.studentId=r.studentId AND date(a.date)=? LIMIT 1),?),' +
      'r.status,r.customStatus,r.note,?,? FROM input r WHERE (' + valid + ') = ? AND ' + scope +
      " ON CONFLICT(studentId,date) DO UPDATE SET status=excluded.status,customStatus=excluded.customStatus,note=NULL," +
      "recordedById=excluded.recordedById,updatedAt=excluded.updatedAt WHERE attendance.circleId=excluded.circleId" +
      " AND attendance.status <> 'PRESENT' AND excluded.status='PRESENT'")
      .bind(payload, circle, day, day, actor.id, now, circle, ids, entries.length, circle,
        allowed === null ? null : 1, JSON.stringify(allowed)),
    attendanceAudit(db, actor.id, 'ATTENDANCE_RECORD', 'Circle', circle,
      'تسجيل حضور ' + entries.length + ' طالب بتاريخ ' + String(raw.date), ' WHERE changes() > 0'),
    absenceAlerts(db, day, "SELECT studentId FROM attendance WHERE status='ABSENT' AND id IN (SELECT value FROM json_each(?))",
      [JSON.stringify(entries.map(entry => entry.id))]),
  ]);
  if (members.results[0].total !== entries.length) throw badRequest('بعض الطلاب المحددين لا ينتمون إلى هذه الحلقة');
  if (!writes.meta.changes && !await db.prepare('SELECT id FROM circles WHERE id=? AND deletedAt IS NULL').bind(circle).first()) throw notFound();
  return { notices: notices.results, message: writes.meta.changes ? 'تم حفظ كشف الحضور لهذا اليوم' : 'تمت معالجة كشف الحضور، الحالة المحفوظة هي المعتمدة',
    date: raw.date, circleId: circle, count: entries.length,
    ...(writes.meta.changes ? { presentWinsConflicts: true } : { idempotentReplay: true }) };
}

export async function correctCircleAttendance(db: D1Database, actor: Account, id: string, raw: Record<string, unknown>) {
  const previous = await db.prepare('SELECT circleId,status,date,updatedAt FROM attendance WHERE id=?')
    .bind(id).first<{ circleId: string; status: string; date: string; updatedAt: string }>();
  if (!previous) throw notFound();
  await authorize(db, actor, previous.circleId);
  const entry = fields(raw);
  const now = new Date(Math.max(Date.now(), Date.parse(previous.updatedAt) + 1)).toISOString();
  const steps = [
    db.prepare('UPDATE attendance SET status=?,customStatus=?,note=?,recordedById=?,updatedAt=? WHERE id=? AND updatedAt=?')
      .bind(entry.status, entry.customStatus, entry.note, actor.id, now, id, previous.updatedAt),
    attendanceAudit(db, actor.id, 'ATTENDANCE_UPDATE', 'Attendance', id,
      'تعديل حضور بتاريخ ' + previous.date.slice(0, 10), ' WHERE changes() = 1'),
  ];
  const alert = entry.status === 'ABSENT' && previous.status !== 'ABSENT';
  if (alert) steps.push(absenceAlerts(db, previous.date.slice(0, 10),
    "SELECT studentId FROM attendance WHERE id=? AND updatedAt=? AND status='ABSENT' AND changes() = 1", [id, now]));
  const [changed, , notices] = await db.batch<{ userId: string; id: string; isRead: number; data: string | null; count: number }>(steps);
  if (!changed.meta.changes) throw new HTTPException(409, { message: 'تغيّر سجل الحضور، أعد المحاولة' });
  const row = await db.prepare("SELECT a.*,json_object('id',s.id,'code',s.code,'fullName',s.fullName,'status',s.status) AS student," +
    "json_object('id',u.id,'fullName',u.fullName) AS recordedBy FROM attendance a JOIN students s ON s.id=a.studentId" +
    ' JOIN users u ON u.id=a.recordedById WHERE a.id=?').bind(id)
    .first<{ date: string; student: string; recordedBy: string; scoringSnapshot: string | null }>();
  if (!row) throw notFound();
  return { notices: notices?.results ?? [], message: 'تم تحديث سجل حضور الطالب', record: {
    ...row, date: isoDate(row.date), student: JSON.parse(row.student), recordedBy: JSON.parse(row.recordedBy),
    scoringSnapshot: JSON.parse(row.scoringSnapshot ?? 'null'),
  } };
}
