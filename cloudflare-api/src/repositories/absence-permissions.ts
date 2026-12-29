import { HTTPException } from 'hono/http-exception';
import type { Account } from './accounts.ts';
import { notFound } from './school-scope.ts';
import { badRequest, requiredText } from '../validators/accounts.ts';
import type { LiveNotice } from '../services/realtime-delivery.ts';

const conflict = (message: string) => new HTTPException(409, { message });
const noticeId = "lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))";
const recorded = 'EXISTS (SELECT 1 FROM activity_logs WHERE id=?)';
const relations = ' LEFT JOIN students s ON s.id=r.studentId JOIN users u ON u.id=r.requesterId LEFT JOIN users d ON d.id=r.decidedById';
type RequestRow = { date: string; endDate: string | null; student: string | null; requester: string; decidedBy: string | null; status: string };
const timestamps = (row: RequestRow) => ({ ...row, date: new Date(row.date).toISOString(), endDate: row.endDate ? new Date(row.endDate).toISOString() : null });

function dateOnly(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw badRequest();
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) throw badRequest();
  return time;
}

export async function listAbsence(db: D1Database, actor: Account) {
  const admin = actor.role === 'ADMIN';
  const { results } = await db.prepare("SELECT r.*,CASE WHEN s.id IS NOT NULL THEN json_object('id',s.id,'fullName',s.fullName,'code',s.code,'circleId',s.circleId) END AS student," +
    " json_object('id',u.id,'fullName',u.fullName,'role',u.role) AS requester,CASE WHEN d.id IS NOT NULL THEN json_object('fullName',d.fullName) END AS decidedBy" +
    ' FROM absence_permission_requests r' + relations + (admin ? '' : ' WHERE r.requesterId=?') +
    " ORDER BY CASE r.status WHEN 'PENDING' THEN 0 WHEN 'APPROVED' THEN 1 WHEN 'REJECTED' THEN 2 ELSE 3 END,r.createdAt DESC,r.id LIMIT 500")
    .bind(...(admin ? [] : [actor.id])).all<RequestRow>();
  return results.map(({ student, requester, decidedBy, ...row }) => ({ ...timestamps({ ...row, student, requester, decidedBy }),
    student: JSON.parse(student ?? 'null'), requester: JSON.parse(requester), decidedBy: JSON.parse(decidedBy ?? 'null') }));
}

export async function createAbsence(db: D1Database, actor: Account, input: Record<string, unknown>) {
  if (input.requesterId && input.requesterId !== actor.id) throw badRequest();
  const start = dateOnly(input.date);
  const days = input.durationMinutes ?? 1;
  if (!input.endDate && (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 366)) throw badRequest();
  const end = input.endDate ? dateOnly(input.endDate) : start + (Number(days) - 1) * 86400000;
  const duration = (end - start) / 86400000 + 1;
  if (duration < 1 || duration > 366) throw badRequest();
  const date = new Date(start).toISOString().slice(0, 10);
  const endDate = new Date(end).toISOString().slice(0, 10);
  if (date < new Date().toISOString().slice(0, 10)) throw badRequest();
  const reason = requiredText(input.reason, 500);
  if (input.note != null && (typeof input.note !== 'string' || input.note.length > 1000)) throw badRequest();
  const note = typeof input.note === 'string' ? input.note.trim() || null : null;
  const student = actor.role === 'STUDENT' ? await db.prepare('SELECT id,circleId FROM students WHERE userId=? AND deletedAt IS NULL')
    .bind(actor.id).first<{ id: string; circleId: string | null }>() : null;
  if (actor.role === 'STUDENT' && !student) throw notFound();
  if ((student && !student.circleId) || (input.studentId && input.studentId !== student?.id)) throw badRequest();
  const id = crypto.randomUUID();
  const [created, , notices, saved] = await db.batch<RequestRow & LiveNotice>([
    db.prepare('INSERT INTO absence_permission_requests (id,studentId,requesterId,date,endDate,durationMinutes,reason,note,updatedAt)' +
      " SELECT ?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM absence_permission_requests WHERE requesterId=? AND status IN ('PENDING','APPROVED')" +
      ' AND date(date)<=? AND date(coalesce(endDate,date))>=?)')
      .bind(id, student?.id ?? null, actor.id, date, endDate, duration, reason, note, new Date().toISOString(), actor.id, endDate, date),
    db.prepare('INSERT INTO activity_logs (id,userId,action,summary,entityType,entityId)' +
      " SELECT ?,?,'ABSENCE_PERMISSION_REQUEST',?,'AbsencePermissionRequest',id FROM absence_permission_requests WHERE id=?")
      .bind(crypto.randomUUID(), actor.id, 'طلب إذن غياب شخصي: ' + actor.fullName, id),
    db.prepare('INSERT INTO notifications (id,userId,type,title,body,link,data) SELECT ' + noticeId +
      ",id,'ATTENDANCE',?,?,'/absence-permissions',? FROM users WHERE role IN ('ADMIN','FOUNDER') AND isActive=1 AND deletedAt IS NULL" +
      ' AND EXISTS (SELECT 1 FROM absence_permission_requests WHERE id=?) RETURNING *')
      .bind('طلب إذن غياب جديد', actor.fullName + ' — ' + date + ' إلى ' + endDate, JSON.stringify({ absencePermissionId: id }), id),
    db.prepare("SELECT r.*,CASE WHEN s.id IS NOT NULL THEN json_object('id',s.id,'fullName',s.fullName,'code',s.code) END AS student," +
      " json_object('fullName',u.fullName) AS requester FROM absence_permission_requests r" + relations + ' WHERE r.id=?').bind(id),
  ]);
  if (!created.meta.changes) throw conflict('لديك طلب إذن قائم يتداخل مع هذه الفترة');
  const row = saved.results[0];
  return { value: { ...timestamps(row), student: JSON.parse(row.student ?? 'null'), requester: JSON.parse(row.requester) }, notices: notices.results };
}

export async function decideAbsence(db: D1Database, actor: Account, id: string, approve: boolean, input: Record<string, unknown>) {
  if (input.decisionNote != null && typeof input.decisionNote !== 'string') throw badRequest();
  const note = typeof input.decisionNote === 'string' ? input.decisionNote.trim() || null : null;
  const claim = crypto.randomUUID();
  const now = new Date().toISOString();
  const title = approve ? 'تمت الموافقة على إذن الغياب' : 'تم رفض إذن الغياب';
  const body = note ?? (approve ? 'سُجّل الغياب بعذر في الحضور.' : 'راجع الإدارة لمعرفة التفاصيل.');
  const finalDay = "date(coalesce(r.endDate,date(r.date,printf('+%d days',r.durationMinutes-1))))";
  const valid = '(r.studentId IS NULL OR s.circleId IS NOT NULL)' +
    ' AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.studentId=r.studentId AND date(a.date) BETWEEN date(r.date) AND ' + finalDay + ')' +
    ' AND NOT EXISTS (SELECT 1 FROM staff_attendance a WHERE r.studentId IS NULL AND a.userId=r.requesterId AND date(a.date) BETWEEN date(r.date) AND ' + finalDay + ')';
  const dates = 'WITH RECURSIVE days(day,lastDay) AS (SELECT date(r.date),' + finalDay + ' FROM absence_permission_requests r WHERE r.id=? AND ' + recorded +
    " UNION ALL SELECT date(day,'+1 day'),lastDay FROM days WHERE day<lastDay)";
  const steps = [
    db.prepare('INSERT INTO activity_logs (id,userId,action,summary,entityType,entityId) SELECT ?,?,?,?||r.requesterId,' +
      "'AbsencePermissionRequest',r.id FROM absence_permission_requests r LEFT JOIN students s ON s.id=r.studentId WHERE r.id=? AND r.status='PENDING'" +
      (approve ? ' AND ' + valid : '')).bind(claim, actor.id, approve ? 'ABSENCE_PERMISSION_APPROVE' : 'ABSENCE_PERMISSION_REJECT', title + ': ', id),
    db.prepare('UPDATE absence_permission_requests SET status=?,decidedById=?,decidedAt=?,decisionNote=?,updatedAt=? WHERE id=? AND ' + recorded)
      .bind(approve ? 'APPROVED' : 'REJECTED', actor.id, now, note, now, id, claim),
  ];
  if (approve) steps.push(
    db.prepare(dates + ' INSERT INTO attendance (id,studentId,circleId,date,status,note,recordedById,updatedAt) SELECT ' + noticeId +
      ",r.studentId,s.circleId,days.day,'EXCUSED',r.reason,?,? FROM days JOIN absence_permission_requests r ON r.id=? JOIN students s ON s.id=r.studentId")
      .bind(id, claim, actor.id, now, id),
    db.prepare(dates + ' INSERT INTO staff_attendance (id,userId,date,status,note,recordedById,updatedAt) SELECT ' + noticeId +
      ",r.requesterId,days.day,'EXCUSED',r.reason,?,? FROM days JOIN absence_permission_requests r ON r.id=? WHERE r.studentId IS NULL")
      .bind(id, claim, actor.id, now, id),
  );
  const [noticeResult, rowResult] = (await db.batch<RequestRow & LiveNotice & { currentCircle: string | null; claimed: number; hasStudent: number }>([
    ...steps,
    db.prepare('INSERT INTO notifications (id,userId,type,title,body,link,data) SELECT ' + noticeId +
      ",CASE WHEN r.studentId IS NULL THEN r.requesterId ELSE s.userId END,'ATTENDANCE',?,?,CASE WHEN r.studentId IS NULL THEN '/absence-permissions' ELSE '/student' END," +
      " CASE WHEN r.studentId IS NULL THEN json_object('absencePermissionId',r.id) ELSE json_object('absencePermissionId',r.id,'studentId',r.studentId) END" +
      ' FROM absence_permission_requests r LEFT JOIN students s ON s.id=r.studentId WHERE r.id=? AND ' + recorded +
      ' AND (r.studentId IS NULL OR s.userId IS NOT NULL) RETURNING *').bind(title, body, id, claim),
    db.prepare('SELECT r.*,s.circleId AS currentCircle,r.studentId IS NOT NULL AS hasStudent,' + recorded +
      ' AS claimed FROM absence_permission_requests r LEFT JOIN students s ON s.id=r.studentId WHERE r.id=?').bind(claim, id),
  ])).slice(-2);
  const row = rowResult.results[0];
  if (!row) throw notFound();
  const { currentCircle, claimed, hasStudent, ...saved } = row;
  if (!claimed) {
    if (row.status === 'PENDING' && hasStudent && !currentCircle) throw badRequest('الطالب لم يعد مرتبطًا بحلقة');
    throw conflict(row.status === 'PENDING' ? 'يوجد سجل حضور خلال الفترة؛ لم يتم اعتماد الطلب' : 'تم اتخاذ قرار بهذا الطلب مسبقًا');
  }
  return { value: timestamps(saved), notices: noticeResult.results };
}

export async function listSummons(db: D1Database) {
  const { results } = await db.prepare("SELECT g.*, json_object('fullName',s.fullName,'code',s.code,'guardianName',s.guardianName,'guardianPhone',s.guardianPhone) AS student," +
    " json_object('fullName',u.fullName) AS issuedBy FROM guardian_summons g JOIN students s ON s.id=g.studentId JOIN users u ON u.id=g.issuedById" +
    ' ORDER BY g.createdAt DESC,g.id LIMIT 500').all<{ student: string; issuedBy: string }>();
  return results.map(row => ({ ...row, student: JSON.parse(row.student), issuedBy: JSON.parse(row.issuedBy) }));
}

export async function createSummons(db: D1Database, actor: Account, input: Record<string, unknown>) {
  const studentId = requiredText(input.studentId, 128);
  const title = requiredText(input.title, 1000);
  const body = requiredText(input.body, 10000);
  const id = crypto.randomUUID();
  const [saved, notices] = await db.batch<LiveNotice>([
    db.prepare("INSERT INTO guardian_summons (id,studentId,issuedById,title,body,channel) SELECT ?,id,?,?,?,'APP' FROM students WHERE id=? RETURNING *")
      .bind(id, actor.id, title, body, studentId),
    db.prepare('INSERT INTO notifications (id,userId,type,title,body,link,data) SELECT ' + noticeId +
      ",s.userId,'ATTENDANCE',g.title,g.body,'/student',json_object('studentId',s.id,'guardianSummonsId',g.id,'warning',json('true'))" +
      ' FROM guardian_summons g JOIN students s ON s.id=g.studentId WHERE g.id=? AND s.userId IS NOT NULL RETURNING *').bind(id),
    db.prepare('INSERT INTO activity_logs (id,userId,action,summary,entityType,entityId)' +
      " SELECT ?,?,'GUARDIAN_SUMMON_ISSUED',?||s.fullName,'GuardianSummon',g.id FROM guardian_summons g JOIN students s ON s.id=g.studentId WHERE g.id=?")
      .bind(crypto.randomUUID(), actor.id, 'إرسال استدعاء للطالب ', id),
  ]);
  if (!saved.results.length) throw notFound();
  return { value: saved.results[0], notices: notices.results };
}
