import { forbidden } from '../middleware/access.ts';
import type { Account } from '../repositories/accounts.ts';
import { notFound } from '../repositories/school-scope.ts';
import { badRequest } from '../validators/accounts.ts';
import { courseDate } from './course-management.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function studentIds(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 200 ||
      value.some(id => typeof id !== 'string' || !uuid.test(id))) throw badRequest();
  return [...new Set<string>(value.map(id => id.toLowerCase()))];
}

function auditAfter(db: D1Database, actor: Account, operation: string, id: string, summary: string, minimum = 1) {
  return db.prepare("INSERT INTO activity_logs (id,userId,action,entityType,entityId,summary)" +
    " SELECT ?,?,?,'Course',?,? WHERE changes() >= ?")
    .bind(crypto.randomUUID(), actor.id, operation, id, summary, minimum);
}

export async function enrollCourse(db: D1Database, actor: Account, id: string, ids: string[]) {
  const requested = JSON.stringify(ids.map(studentId => ({ studentId, id: crypto.randomUUID() })));
  const input = "SELECT json_extract(value,'$.studentId') AS studentId,json_extract(value,'$.id') AS id FROM json_each(?)";
  const scope = 'c.id = ? AND c.deletedAt IS NULL';
  const stats = 'SELECT c.capacity,(SELECT count(*) FROM course_enrollments WHERE courseId = c.id) AS total,' +
    " (SELECT count(*) FROM requested r JOIN students s ON s.id = r.studentId WHERE s.deletedAt IS NULL) AS valid," +
    ' (SELECT count(*) FROM requested r WHERE NOT EXISTS (SELECT 1 FROM course_enrollments e WHERE e.courseId = c.id AND e.studentId = r.studentId)) AS fresh,' +
    ' (SELECT count(*) FROM requested r JOIN course_enrollments e ON e.studentId = r.studentId WHERE e.courseId = c.id AND e.endedAt IS NOT NULL) AS reactivated' +
    ' FROM courses c WHERE ' + scope;
  const [before, enrolled, , notices] = await db.batch<{ capacity: number; valid: number; total: number; fresh: number; reactivated: number; id: string; userId: string; isRead: number; data: string | null; count: number }>([
    db.prepare('WITH requested AS (' + input + ') ' + stats).bind(requested, id),
    db.prepare('WITH requested AS (' + input + '), allowed AS (' + stats + ')' +
      ' INSERT INTO course_enrollments (id,courseId,studentId) SELECT r.id,?,r.studentId FROM requested r,allowed a' +
      ' WHERE a.valid = ? AND a.total + a.fresh <= a.capacity' +
      ' ON CONFLICT(courseId,studentId) DO UPDATE SET endedAt = NULL').bind(requested, id, id, ids.length),
    auditAfter(db, actor, 'COURSE_ENROLL', id, 'تسجيل ' + ids.length + ' طالب في الدورة', ids.length),
    db.prepare("INSERT INTO notifications (id,userId,type,title,body,link)" +
      " SELECT lower(hex(randomblob(16))),s.userId,'COURSE','تسجيل في دورة','تم تسجيل ' || s.fullName || ' في ' || c.name,'/student'" +
      " FROM students s JOIN courses c ON c.id = ? WHERE changes() = 1 AND s.userId IS NOT NULL" +
      " AND s.id IN (SELECT value FROM json_each(?)) RETURNING *").bind(id, JSON.stringify(ids)),
  ]);
  const course = before.results[0];
  if (!course) throw notFound();
  if (course.valid !== ids.length) throw badRequest('بعض الطلاب المحددين غير موجودين');
  if (enrolled.meta.changes !== ids.length) throw badRequest('سعة الدورة لا تتسع لهذا العدد');
  return { enrolled: course.fresh, reactivated: course.reactivated, notices: notices.results, message: 'تم تسجيل ' + ids.length + ' طالب في الدورة' };
}

export async function endEnrollments(db: D1Database, actor: Account, course: string, ids: string[], single: boolean) {
  const now = new Date().toISOString();
  const [ended] = await db.batch([
    db.prepare('UPDATE course_enrollments SET endedAt = ? WHERE courseId = ? AND studentId IN (SELECT value FROM json_each(?))' +
      (single ? '' : ' AND endedAt IS NULL')).bind(now, course, JSON.stringify(ids)),
    auditAfter(db, actor, single ? 'COURSE_UNENROLL' : 'COURSE_BULK_UNENROLL', course, 'إنهاء تسجيل في الدورة'),
  ]);
  if (single && !ended.meta.changes) throw notFound();
  return { ...(single ? {} : { ended: ended.meta.changes }), message: single ?
    'تم إنهاء تسجيل الطالب في الدورة' : 'تم إنهاء تسجيل ' + ended.meta.changes + ' طالب في الدورة' };
}

export async function recordCourseAttendance(db: D1Database, actor: Account, id: string, body: Record<string, unknown>) {
  const day = courseDate(body.date);
  if (day > new Date().toISOString().slice(0, 10) || !Array.isArray(body.entries) || !body.entries.length) throw badRequest();
  const rows = new Map<string, { id: string; studentId: string; status: string; note: string | null }>();
  for (const entry of body.entries) {
    if (!entry || typeof entry.studentId !== 'string' || !uuid.test(entry.studentId) ||
        !['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'].includes(entry.status) ||
        (entry.note != null && (typeof entry.note !== 'string' || entry.note.length > 300))) throw badRequest();
    const studentId = entry.studentId.toLowerCase();
    rows.set(studentId, { id: crypto.randomUUID(), studentId, status: entry.status,
      note: entry.status === 'EXCUSED' ? entry.note ?? null : null });
  }
  const payload = JSON.stringify([...rows.values()]);
  const now = new Date().toISOString();
  const isTeacher = actor.role === 'TEACHER';
  const scope = 'SELECT id FROM courses WHERE id = ? AND deletedAt IS NULL' + (isTeacher ? ' AND instructorId = ?' : '');
  const accessArgs = isTeacher ? [id, actor.id] : [id];
  const present = 'SELECT 1 FROM course_attendance WHERE courseId = ? AND date(date) = ?';
  const input = "SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.studentId') AS studentId," +
    "json_extract(value,'$.status') AS status,json_extract(value,'$.note') AS note FROM json_each(?)";
  const [allowed, existing, written] = await db.batch([
    db.prepare(scope).bind(...accessArgs),
    db.prepare(present + ' LIMIT 1').bind(id, day),
    db.prepare('WITH requested AS (' + input + ') INSERT INTO course_attendance' +
      ' (id,courseId,studentId,date,status,note,recordedById,updatedAt)' +
      ' SELECT r.id,?,r.studentId,COALESCE((SELECT a.date FROM course_attendance a WHERE a.courseId = ?' +
      ' AND a.studentId = r.studentId AND date(a.date) = ? LIMIT 1),?),r.status,r.note,?,? FROM requested r' +
      ' WHERE EXISTS (' + scope + ') AND NOT EXISTS (SELECT 1 FROM requested q WHERE NOT EXISTS' +
      ' (SELECT 1 FROM course_enrollments e WHERE e.courseId = ? AND e.studentId = q.studentId))' +
      (isTeacher ? ' AND NOT EXISTS (' + present + ')' : '') +
      ' ON CONFLICT(courseId,studentId,date) DO UPDATE SET status=excluded.status,note=excluded.note,recordedById=excluded.recordedById,updatedAt=excluded.updatedAt')
      .bind(payload, id, id, day, day, actor.id, now, ...accessArgs, id, ...(isTeacher ? [id, day] : [])),
    auditAfter(db, actor, 'COURSE_ATTENDANCE', id, 'تسجيل حضور الدورة بتاريخ ' + day, rows.size),
  ]);
  if (!allowed.results.length) throw isTeacher ? forbidden() : notFound();
  if (isTeacher && existing.results.length) throw badRequest('تم تسجيل حضور هذه الدورة لهذا اليوم مسبقًا');
  if (written.meta.changes !== rows.size) throw badRequest('بعض الطلاب المحددين غير مسجلين في هذه الدورة');
  return { count: body.entries.length, message: existing.results.length ? 'تم تعديل سجل الحضور بنجاح' : 'تم حفظ سجل الحضور بنجاح' };
}
