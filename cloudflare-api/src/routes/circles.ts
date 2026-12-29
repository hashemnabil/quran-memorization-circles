import { Hono } from 'hono';
import { requireAccount } from '../middleware/access.ts';
import { pageOptions, pageResult, type Scalar } from '../repositories/query.ts';
import { accessibleCircleIds, assertCircle, notFound } from '../repositories/school-scope.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';
import { assignSupervisor, changeAssignment, saveCircle } from '../services/circle-management.ts';
import { deliverNotices } from '../services/realtime-delivery.ts';
import { bodyLimit } from 'hono/body-limit';
import type { ApiEnv } from '../types/env.ts';

export const circles = new Hono<ApiEnv>();
const schoolRoles = requireAccount(['ADMIN', 'SUPERVISOR', 'TEACHER']);

const linkSource = ' FROM circle_teachers l JOIN teacher_profiles t ON t.id = l.teacherId JOIN users u ON u.id = t.userId';
const links = "(SELECT json_group_array(json_object('id',l.id,'role',l.role,'startedAt',l.startedAt,'teacher'," +
  " json_object('id',t.id,'isActive',t.isActive,'user',json_object('id',u.id,'fullName',u.fullName,'phone',u.phone,'avatarUrl',u.avatarUrl))))" +
  linkSource + ' WHERE l.circleId = c.id AND l.endedAt IS NULL) AS teachers';
type Row = { id: string; isActive: number; scheduleDays: string | null; supervisor: string | null;
  teachers: string; studentsCount: number; total: number };
type Link = { id: string; role: string; startedAt: string; teacher: { isActive: number | boolean } };
function shape({ studentsCount, ...row }: Row, list: boolean) {
  const teachers: Link[] = JSON.parse(row.teachers);
  for (const link of teachers) link.teacher.isActive = !!link.teacher.isActive;
  const primary = teachers.find(link => link.role === 'PRIMARY');
  const info = (link: Link) => ({ linkId: link.id, ...link.teacher, startedAt: link.startedAt });
  return { ...row, isActive: !!row.isActive, scheduleDays: JSON.parse(row.scheduleDays ?? '[]'),
    supervisor: JSON.parse(row.supervisor ?? 'null'), teachers, primaryTeacher: primary ? info(primary) : null,
    assistantTeachers: teachers.filter(link => link.role === 'ASSISTANT').map(info),
    ...(list ? { _count: { students: studentsCount } } : {}), studentsCount };
}
const base = ' FROM circles c LEFT JOIN users u ON u.id = c.supervisorId';
const teachersCount = '(SELECT count(*) FROM students s WHERE s.circleId = c.id AND s.deletedAt IS NULL) AS studentsCount';
const supervisor = (detail: boolean) => "CASE WHEN u.id IS NOT NULL THEN json_object('id',u.id,'fullName',u.fullName,'phone',u.phone" +
  (detail ? ",'email',u.email" : '') + ') END AS supervisor';

circles.get('/options', requireAccount(), async c => {
  const db = c.env.DB;
  const allowed = await accessibleCircleIds(db, c.get('account'));
  const { results } = await db.prepare("SELECT c.id,c.name,c.code,(SELECT json_group_array(json_object('teacher'," +
    " json_object('user',json_object('fullName',u.fullName))))" + linkSource +
    ' WHERE l.circleId = c.id AND l.endedAt IS NULL) AS teachers FROM circles c' +
    ' WHERE c.deletedAt IS NULL AND c.isActive = 1 AND (? IS NULL OR c.id IN (SELECT value FROM json_each(?))) ORDER BY c.name')
    .bind(allowed === null ? null : 1, JSON.stringify(allowed)).all<Row>();
  return c.json(results.map(row => ({ ...row, teachers: JSON.parse(row.teachers) })));
});

circles.get('/', schoolRoles, async c => {
  const query = c.req.query();
  const { page, limit, offset } = pageOptions(query);
  const db = c.env.DB;
  const allowed = await accessibleCircleIds(db, c.get('account'));
  const clauses = ['c.deletedAt IS NULL'];
  const args: Scalar[] = [];
  if (allowed !== null) { clauses.push('c.id IN (SELECT value FROM json_each(?))'); args.push(JSON.stringify(allowed)); }
  if (query.isActive !== undefined) { clauses.push('c.isActive = ?'); args.push(Number(query.isActive === 'true')); }
  if (query.supervisorId) { clauses.push('c.supervisorId = ?'); args.push(query.supervisorId); }
  if (query.teacherId) {
    clauses.push('EXISTS (SELECT 1 FROM circle_teachers t WHERE t.circleId = c.id AND t.endedAt IS NULL AND t.teacherId = ?)');
    args.push(query.teacherId);
  }
  if (query.search?.trim()) {
    clauses.push('(instr(lower(c.name),lower(?)) > 0 OR instr(lower(c.code),lower(?)) > 0 OR instr(lower(c.location),lower(?)) > 0)');
    args.push(query.search.trim(), query.search.trim(), query.search.trim());
  }
  const from = base + ' WHERE ' + clauses.join(' AND ');
  const sort = query.sortBy === 'name' ? 'name' : 'createdAt';
  const direction = query.sortOrder === 'asc' ? 'ASC' : 'DESC';
  const [rows, total] = await db.batch<Row>([
    db.prepare('SELECT c.*,' + supervisor(false) + ',' + links + ',' + teachersCount + from +
      ' ORDER BY c.' + sort + ' ' + direction + ',c.id LIMIT ? OFFSET ?').bind(...args, limit, offset),
    db.prepare('SELECT count(*) AS total' + from).bind(...args),
  ]);
  return c.json(pageResult(rows.results.map(row => shape(row, true)), total.results[0].total, page, limit));
});

async function circleDetail(db: D1Database, actor: ApiEnv['Variables']['account'], id: string) {
  await assertCircle(db, actor, id);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Gaza', calendar: 'gregory',
    numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).map(part => [part.type, part.value]));
  const date = parts.year + '-' + parts.month + '-' + parts.day;
  const [circle, students, attendance, recitations] = await db.batch<Row & { status: string }>([
    db.prepare('SELECT c.*,' + supervisor(true) + ',' + links + ',' + teachersCount + base + ' WHERE c.id = ? AND c.deletedAt IS NULL').bind(id),
    db.prepare('SELECT id,code,fullName,status,evaluation,memorizedParts,guardianPhone FROM students WHERE circleId = ? AND deletedAt IS NULL ORDER BY fullName').bind(id),
    db.prepare('SELECT status,count(*) AS count FROM attendance WHERE circleId = ? AND date(date) = ? GROUP BY status').bind(id, date),
    db.prepare("SELECT count(*) AS total FROM recitations WHERE circleId = ? AND date(date) >= date(?, '-7 days') AND deletedAt IS NULL").bind(id, date),
  ]);
  return { ...shape(circle.results[0], false), students: students.results, stats: { attendanceToday: attendance.results,
    recitationsThisWeek: recitations.results[0].total, activeStudents: students.results.filter(row => row.status === 'ACTIVE').length,
    suspendedStudents: students.results.filter(row => row.status === 'SUSPENDED').length } };
}
circles.get('/:id', schoolRoles, async c => c.json(await circleDetail(c.env.DB, c.get('account'), c.req.param('id'))));

circles.get('/:id/history', schoolRoles, async c => {
  const db = c.env.DB;
  const id = c.req.param('id');
  await assertCircle(db, c.get('account'), id);
  const [teachers, students] = await db.batch<{ teacher?: string; student?: string }>([
    db.prepare("SELECT l.id,l.role,l.startedAt,l.endedAt,l.note,json_object('id',t.id,'user',json_object('fullName',u.fullName)) AS teacher" +
      linkSource + ' WHERE l.circleId = ? ORDER BY l.startedAt DESC').bind(id),
    db.prepare("SELECT m.id,m.startedAt,m.endedAt,m.reason,json_object('id',s.id,'fullName',s.fullName,'code',s.code) AS student" +
      ' FROM circle_memberships m JOIN students s ON s.id = m.studentId WHERE m.circleId = ? ORDER BY m.startedAt DESC LIMIT 100').bind(id),
  ]);
  return c.json({ teachers: teachers.results.map(row => ({ ...row, teacher: JSON.parse(row.teacher!) })),
    students: students.results.map(row => ({ ...row, student: JSON.parse(row.student!) })) });
});

const admin = requireAccount(['ADMIN']);
const manage = requireAccount(['ADMIN', 'SUPERVISOR']);
const limitBody = bodyLimit({ maxSize: 16384 });
circles.post('/', admin, limitBody, async c => {
  const actor = c.get('account');
  const { id, notices } = await saveCircle(c.env.DB, actor, await jsonBody(c.req.raw));
  deliverNotices(c, notices);
  return c.json(await circleDetail(c.env.DB, actor, id), 201);
});
circles.patch('/:id', manage, limitBody, async c => {
  const actor = c.get('account');
  const { id, notices } = await saveCircle(c.env.DB, actor, await jsonBody(c.req.raw), c.req.param('id'));
  deliverNotices(c, notices);
  return c.json(await circleDetail(c.env.DB, actor, id));
});
circles.patch('/:id/supervisor', admin, limitBody, async c => {
  const actor = c.get('account'), id = c.req.param('id');
  deliverNotices(c, await assignSupervisor(c.env.DB, actor, id, (await jsonBody(c.req.raw)).supervisorId));
  return c.json(await circleDetail(c.env.DB, actor, id));
});
circles.patch('/:id/primary-teacher', admin, limitBody, async c => {
  const actor = c.get('account'), id = c.req.param('id');
  const body = await jsonBody(c.req.raw);
  deliverNotices(c, await changeAssignment(c.env.DB, actor, id, body.teacherId, 'PRIMARY', body.note));
  return c.json(await circleDetail(c.env.DB, actor, id));
});
circles.post('/:id/assistants', manage, limitBody, async c => {
  const actor = c.get('account'), id = c.req.param('id');
  const body = await jsonBody(c.req.raw);
  deliverNotices(c, await changeAssignment(c.env.DB, actor, id, body.teacherId, 'ASSISTANT', body.note));
  return c.json(await circleDetail(c.env.DB, actor, id), 201);
});
circles.delete('/:id/teachers/:teacherId', manage, async c => {
  const actor = c.get('account'), id = c.req.param('id');
  deliverNotices(c, await changeAssignment(c.env.DB, actor, id, c.req.param('teacherId'), 'END'));
  return c.json(await circleDetail(c.env.DB, actor, id));
});

circles.delete('/:id', admin, async c => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const event = crypto.randomUUID();
  const now = new Date().toISOString();
  const guard = 'EXISTS (SELECT 1 FROM activity_logs WHERE id=?)';
  const [claimed, , , current] = await db.batch([
    db.prepare("INSERT INTO activity_logs (id,userId,action,entityType,entityId,summary)" +
      " SELECT ?,?,'CIRCLE_DELETE','Circle',id,?||name FROM circles c WHERE c.id=? AND c.deletedAt IS NULL" +
      ' AND NOT EXISTS (SELECT 1 FROM students s WHERE s.circleId=c.id AND s.deletedAt IS NULL)')
      .bind(event, c.get('account').id, 'حذف الحلقة: ', id),
    db.prepare('UPDATE circle_teachers SET endedAt=?,note=? WHERE circleId=? AND endedAt IS NULL AND ' + guard)
      .bind(now, 'حذف الحلقة', id, event),
    db.prepare('UPDATE circles SET deletedAt=?,updatedAt=?,isActive=0 WHERE id=? AND ' + guard).bind(now, now, id, event),
    db.prepare('SELECT id FROM circles WHERE id=? AND deletedAt IS NULL').bind(id),
  ]);
  if (!claimed.meta.changes) {
    if (!current.results.length) throw notFound();
    throw badRequest('لا يمكن حذف الحلقة لوجود طلاب مسجلين بها، يرجى نقلهم أولاً');
  }
  return c.json({ message: 'تم حذف الحلقة' });
});
