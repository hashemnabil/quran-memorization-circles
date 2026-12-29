import { Hono } from 'hono';
import { forbidden, requireAccount } from '../middleware/access.ts';
import { pageOptions, pageResult, type Scalar } from '../repositories/query.ts';
import { isoDate, notFound } from '../repositories/school-scope.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';
import { endEnrollments, enrollCourse, recordCourseAttendance, studentIds } from '../services/course-register.ts';
import { deliverNotices } from '../services/realtime-delivery.ts';
import { courseDate, removeCourse, removeCourses, saveCourse } from '../services/course-management.ts';

export const courses = new Hono<ApiEnv>();
const instructional = requireAccount(['ADMIN', 'SUPERVISOR', 'TEACHER']);
const management = requireAccount(['ADMIN', 'SUPERVISOR']);
type CourseRow = { startDate: string | null; endDate: string | null; scheduleDays: string | null; isActive: number;
  instructor: string | null; total: number; id: string; type: string; count: number; active: number };

const projection = 'SELECT c.id,c.name,c.code,c.type,c.description,c.instructorName,c.location,c.startDate,c.endDate,c.scheduleDays,' +
  'c.startTime,c.endTime,c.capacity,c.isActive,c.createdAt,' +
  " CASE WHEN u.id IS NOT NULL THEN json_object('id',u.id,'fullName',u.fullName,'avatarUrl',u.avatarUrl) END AS instructor," +
  ' (SELECT count(*) FROM course_enrollments e WHERE e.courseId = c.id) AS studentsCount';
const source = ' FROM courses c LEFT JOIN users u ON u.id = c.instructorId';
const shape = (row: CourseRow) => ({ ...row, startDate: isoDate(row.startDate), endDate: isoDate(row.endDate),
  scheduleDays: JSON.parse(row.scheduleDays ?? '[]'), isActive: !!row.isActive, instructor: JSON.parse(row.instructor ?? 'null') });

courses.get('/', instructional, async c => {
  const query = c.req.query();
  const { page, limit, offset } = pageOptions(query);
  const actor = c.get('account');
  const instructor = actor.role === 'TEACHER' ? actor.id : query.instructorId;
  if (query.type && !['SHARIA', 'TAJWEED'].includes(query.type)) throw badRequest();
  const args: Scalar[] = [];
  const conditions = ['c.deletedAt IS NULL'];
  for (const [field, value] of [['instructorId', instructor], ['type', query.type]]) {
    if (value) { conditions.push('c.' + field + ' = ?'); args.push(value); }
  }
  if (query.isActive !== undefined) { conditions.push('c.isActive = ?'); args.push(Number(query.isActive === 'true')); }
  if (query.studentId) {
    conditions.push('EXISTS (SELECT 1 FROM course_enrollments e WHERE e.courseId = c.id AND e.studentId = ?)');
    args.push(query.studentId);
  }
  if (query.search?.trim()) {
    const fields = ['name', 'code', 'instructorName', 'location'];
    conditions.push('(' + fields.map(key => 'instr(lower(c.' + key + '), lower(?)) > 0').join(' OR ') + ')');
    args.push(...fields.map(() => query.search.trim()));
  }
  const sort = ['name','startDate','createdAt'].includes(query.sortBy) ? query.sortBy : 'createdAt';
  const direction = sort === query.sortBy && query.sortOrder === 'asc' ? 'ASC' : 'DESC';
  const from = source + ' WHERE ' + conditions.join(' AND ');
  const db = c.env.DB;
  const [rows, total] = await db.batch<CourseRow>([
    db.prepare(projection + from + ' ORDER BY c.' + sort + ' ' + direction + ',c.id LIMIT ? OFFSET ?').bind(...args, limit, offset),
    db.prepare('SELECT count(*) AS total' + from).bind(...args),
  ]);
  return c.json(pageResult(rows.results.map(shape), total.results[0].total, page, limit));
});

courses.get('/stats', management, async c => {
  const db = c.env.DB;
  const [types, enrolled] = await db.batch<CourseRow>([
    db.prepare('SELECT type,count(*) AS count,sum(isActive) AS active FROM courses WHERE deletedAt IS NULL GROUP BY type'),
    db.prepare('SELECT count(*) AS total FROM course_enrollments WHERE endedAt IS NULL'),
  ]);
  const total = types.results.reduce((sum, row) => sum + row.count, 0);
  const active = types.results.reduce((sum, row) => sum + row.active, 0);
  return c.json({ total, active, inactive: total - active, enrolledStudents: enrolled.results[0].total,
    byType: types.results.map(({ type, count }) => ({ type, count })) });
});

courses.get('/:id', instructional, async c => {
  const db = c.env.DB;
  const actor = c.get('account');
  const id = c.req.param('id');
  const teacher = actor.role === 'TEACHER';
  const course = await db.prepare(projection + source + ' WHERE c.id = ? AND c.deletedAt IS NULL' +
    (teacher ? ' AND c.instructorId = ?' : '')).bind(...(teacher ? [id, actor.id] : [id])).first<CourseRow>();
  if (!course) throw teacher ? forbidden() : notFound();
  const [students, attendance] = await db.batch<{ endedAt: string | null; birthDate: string | null }>([
    db.prepare('SELECT e.id AS enrollmentId,e.enrolledAt,e.endedAt,s.id,s.code,s.fullName,s.nationalId,' +
      's.phone,s.birthDate,s.status,s.guardianName,s.guardianPhone FROM course_enrollments e JOIN students s ON s.id = e.studentId' +
      ' WHERE e.courseId = ? AND s.deletedAt IS NULL ORDER BY s.fullName').bind(id),
    db.prepare('SELECT date(date) AS date,count(*) AS records FROM course_attendance WHERE courseId = ? GROUP BY date(date) ORDER BY date DESC LIMIT 30').bind(id),
  ]);
  return c.json({ ...shape(course), students: students.results.map(row => ({ ...row, birthDate: isoDate(row.birthDate), isCurrent: row.endedAt === null })),
    attendanceDays: attendance.results });
});

async function detailsAfterWrite(db: D1Database, id: string) {
  const row = await db.prepare(projection + source + ' WHERE c.id = ? AND c.deletedAt IS NULL').bind(id).first<CourseRow>();
  if (!row) throw notFound();
  return shape(row);
}
courses.post('/bulk-delete', requireAccount(['ADMIN']), async c => c.json(await removeCourses(c.env.DB,
  c.get('account'), (await jsonBody(c.req.raw)).ids), 201));
courses.post('/', management, async c => c.json(await detailsAfterWrite(c.env.DB,
  await saveCourse(c.env.DB, c.get('account'), await jsonBody(c.req.raw))), 201));
courses.patch('/:id', management, async c => c.json(await detailsAfterWrite(c.env.DB,
  await saveCourse(c.env.DB, c.get('account'), await jsonBody(c.req.raw), c.req.param('id')))));
courses.delete('/:id', requireAccount(['ADMIN']), async c => c.json(await removeCourse(c.env.DB, c.get('account'), c.req.param('id'))));

async function assertCourseAccess(db: D1Database, actor: ApiEnv['Variables']['account'], id: string) {
  if (actor.role !== 'TEACHER') return;
  if (!await db.prepare('SELECT id FROM courses WHERE id = ? AND instructorId = ? AND deletedAt IS NULL')
    .bind(id, actor.id).first()) throw forbidden();
}

const recorder = "json_object('id',u.id,'fullName',u.fullName) AS recordedBy";
const recorded = ' FROM course_attendance a JOIN users u ON u.id = a.recordedById';

courses.get('/:id/attendance/sheet', instructional, async c => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const date = c.req.query('date');
  const day = courseDate(date);
  await assertCourseAccess(db, c.get('account'), id);
  const [course, enrollments, existing] = await db.batch<{ id: string; studentId: string; scheduleDays: string;
    recordedBy: string; createdAt: string }>([
    db.prepare('SELECT id,name,code,type,scheduleDays,startTime FROM courses WHERE id = ? AND deletedAt IS NULL').bind(id),
    db.prepare('SELECT s.id,s.code,s.fullName,s.status FROM course_enrollments e JOIN students s ON s.id = e.studentId' +
      ' WHERE e.courseId = ? AND e.endedAt IS NULL AND s.deletedAt IS NULL ORDER BY s.fullName').bind(id),
    db.prepare('SELECT a.studentId,a.status,a.note,a.createdAt,' + recorder + recorded +
      ' WHERE a.courseId = ? AND date(a.date) = ?').bind(id, day),
  ]);
  if (!course.results.length) throw notFound();
  const records = existing.results.map(row => ({ ...row, recordedBy: JSON.parse(row.recordedBy) }));
  const byStudent = new Map(records.map(row => [row.studentId, row]));
  const alreadyRecorded = records.length > 0;
  return c.json({ course: { ...course.results[0], scheduleDays: JSON.parse(course.results[0].scheduleDays ?? '[]') },
    date, alreadyRecorded, canSubmit: !alreadyRecorded, submittedAt: records[0]?.createdAt ?? null,
    submittedBy: records[0]?.recordedBy ?? null,
    students: enrollments.results.map(row => ({ ...row, attendance: byStudent.get(row.id) ?? null })) });
});

courses.get('/:id/attendance/history', instructional, async c => {
  const id = c.req.param('id');
  const db = c.env.DB;
  await assertCourseAccess(db, c.get('account'), id);
  const { results } = await db.prepare("SELECT date(date) AS date,sum(status = 'PRESENT') AS present," +
    "sum(status = 'ABSENT') AS absent,sum(status = 'EXCUSED') AS excused" +
    ' FROM course_attendance WHERE courseId = ? GROUP BY date(date) ORDER BY date DESC')
    .bind(id).all<{ date: string; present: number; absent: number; excused: number }>();
  return c.json(results.map(row => {
    const total = row.present + row.absent + row.excused;
    return { ...row, total, attendanceRate: total ? Math.round(row.present / total * 100) : 0 };
  }));
});

courses.get('/:id/attendance/:date', instructional, async c => {
  const id = c.req.param('id');
  const date = c.req.param('date');
  const db = c.env.DB;
  await assertCourseAccess(db, c.get('account'), id);
  const { results } = await db.prepare("SELECT a.*,json_object('id',s.id,'code',s.code,'fullName',s.fullName) AS student," +
    recorder + recorded + ' JOIN students s ON s.id = a.studentId WHERE a.courseId = ? AND date(a.date) = ? ORDER BY s.fullName')
    .bind(id, courseDate(date)).all<{ date: string; student: string; recordedBy: string }>();
  return c.json({ date, records: results.map(row => ({ ...row, date: isoDate(row.date),
    student: JSON.parse(row.student), recordedBy: JSON.parse(row.recordedBy) })) });
});

courses.post('/:id/students', management, async c => {
  const body = await jsonBody(c.req.raw);
  const { notices, ...result } = await enrollCourse(c.env.DB, c.get('account'), c.req.param('id'), studentIds(body.studentIds));
  deliverNotices(c, notices);
  return c.json(result, 201);
});
courses.delete('/:id/students/:studentId', management, async c => c.json(
  await endEnrollments(c.env.DB, c.get('account'), c.req.param('id'), [c.req.param('studentId')], true)));
courses.post('/:id/students/bulk-unenroll', management, async c => {
  const body = await jsonBody(c.req.raw);
  return c.json(await endEnrollments(c.env.DB, c.get('account'), c.req.param('id'), studentIds(body.studentIds), false), 201);
});
courses.post('/:id/attendance', instructional, async c => c.json(
  await recordCourseAttendance(c.env.DB, c.get('account'), c.req.param('id'), await jsonBody(c.req.raw)), 201));
