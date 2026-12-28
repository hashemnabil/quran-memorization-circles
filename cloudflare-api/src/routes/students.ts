import { studentHistory } from '../repositories/student-history.ts';
import { Hono } from 'hono';
import { requireAccount } from '../middleware/access.ts';
import { pageOptions, pageResult } from '../repositories/query.ts';
import { assertCircle, assertStudent, isoDate, notFound, studentScope } from '../repositories/school-scope.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody, requiredText } from '../validators/accounts.ts';
import { evaluations, noteShape, studentNotes, studentProfile } from '../repositories/student-profile.ts';
import { setStudentStatus, updateStudent } from '../services/student-management.ts';
import { forbidden } from '../middleware/access.ts';
import { bodyLimit } from 'hono/body-limit';

export const students = new Hono<ApiEnv>();
students.get('/', requireAccount(['ADMIN', 'SUPERVISOR', 'TEACHER']), async c => {
  const db = c.env.DB;
  const actor = c.get('account');
  const query = c.req.query();
  const { page, offset, limit } = pageOptions(query);
  if ((query.status && !['ACTIVE', 'SUSPENDED', 'ACTIVITY', 'GRADUATED', 'WITHDRAWN'].includes(query.status)) ||
      (query.evaluation && !['EXCELLENT', 'VERY_GOOD', 'GOOD', 'ACCEPTABLE', 'UNSATISFACTORY'].includes(query.evaluation)) ||
      (query.track && !['CIRCLE', 'COURSE', 'ACTIVITY', 'SUSPENDED'].includes(query.track))) throw badRequest();
  if (query.circleId) await assertCircle(db, actor, query.circleId);
  const scoped = await studentScope(db, actor);
  const where = ['s.deletedAt IS NULL', scoped.sql];
  const args = [...scoped.args];
  for (const name of ['status', 'evaluation', 'circleId']) {
    if (query[name]) { where.push('s.' + name + ' = ?'); args.push(query[name]); }
  }
  if (query.unassigned === 'true') where.push('s.circleId IS NULL');
  if (query.isApproved === 'true' || query.isApproved === 'false') {
    where.push('s.isApproved = ?'); args.push(query.isApproved === 'true' ? '1' : '0');
  }
  if (query.courseId || query.track === 'COURSE') {
    where.push('EXISTS (SELECT 1 FROM course_enrollments e WHERE e.studentId = s.id AND e.endedAt IS NULL' +
      (query.courseId ? ' AND e.courseId = ?)' : ')'));
    if (query.courseId) args.push(query.courseId);
  }
  if (query.track === 'CIRCLE') where.push("s.circleId IS NOT NULL AND s.status = 'ACTIVE'");
  if (query.track === 'ACTIVITY') where.push("s.status = 'ACTIVITY'");
  if (query.track === 'SUSPENDED') where.push("s.status = 'SUSPENDED'");
  if (query.search?.trim()) {
    const columns = ['fullName', 'code', 'nationalId', 'fatherNationalId', 'guardianPhone', 'guardianName'];
    where.push('(' + columns.map(field => 'instr(lower(s.' + field + '), lower(?)) > 0').join(' OR ') + ')');
    args.push(...columns.map(() => query.search.trim()));
  }
  const sort = ['fullName','code','memorizedParts','totalPoints','createdAt'].includes(query.sortBy) ? query.sortBy : 'fullName';
  const direction = query.sortBy === sort && query.sortOrder !== 'asc' ? 'DESC' : 'ASC';
  const source = ' FROM students s LEFT JOIN circles ci ON ci.id = s.circleId LEFT JOIN users sup ON sup.id = ci.supervisorId WHERE ' + where.join(' AND ');
  const [rows, count] = await db.batch<{ isApproved: number; birthDate: string | null; enrollmentDate: string; circle: string | null; total: number }>([
    db.prepare('SELECT s.id,s.code,s.fullName,s.totalPoints,s.birthDate,s.gender,s.nationalId,s.guardianName,s.guardianPhone,s.status,s.isApproved,' +
      's.evaluation,s.memorizedParts,s.currentSurah,s.currentPage,s.photoUrl,s.enrollmentDate,s.createdAt,' +
      " CASE WHEN ci.id IS NOT NULL THEN json_object('id',ci.id,'name',ci.name,'code',ci.code,'supervisor'," +
      " CASE WHEN sup.id IS NOT NULL THEN json_object('id',sup.id,'fullName',sup.fullName) END,'teachers'," +
      " json((SELECT json_group_array(json_object('role',ct.role,'teacher',json_object('id',t.id,'user',json_object('fullName',u.fullName))))" +
      " FROM circle_teachers ct JOIN teacher_profiles t ON t.id = ct.teacherId JOIN users u ON u.id = t.userId" +
      " WHERE ct.circleId = ci.id AND ct.endedAt IS NULL))) END AS circle" + source +
      ' ORDER BY s.' + sort + ' ' + direction + ',s.id LIMIT ? OFFSET ?').bind(...args, limit, offset),
    db.prepare('SELECT count(*) AS total' + source).bind(...args),
  ]);
  const data = rows.results.map(row => {
    const circle = JSON.parse(row.circle ?? 'null') as { teachers: { role: string; teacher: { id: string; user: { fullName: string } } }[];
      supervisor: { fullName: string } | null } | null;
    const primary = circle?.teachers.find(link => link.role === 'PRIMARY')?.teacher;
    return { ...row, isApproved: !!row.isApproved, birthDate: isoDate(row.birthDate), enrollmentDate: isoDate(row.enrollmentDate),
      circle, teacherName: primary?.user.fullName ?? null, teacherId: primary?.id ?? null, supervisorName: circle?.supervisor?.fullName ?? null };
  });
  return c.json(pageResult(data, count.results[0].total, page, limit));
});

const staff = requireAccount(['ADMIN', 'SUPERVISOR', 'TEACHER']);
const editLimit = bodyLimit({ maxSize: 16384 });

students.get('/me', requireAccount(['STUDENT']), async c => {
  const actor = c.get('account');
  if (actor.role !== 'STUDENT') throw forbidden();
  const db = c.env.DB;
  const id = await db.prepare('SELECT id FROM students WHERE userId=? AND deletedAt IS NULL').bind(actor.id).first<string>('id');
  if (!id) throw notFound();
  const [profile, history, summons] = await Promise.all([
    studentProfile(db, actor, id), evaluations(db, id),
    db.prepare('SELECT * FROM guardian_summons WHERE studentId=? ORDER BY createdAt DESC').bind(id).all(),
  ]);
  return c.json({ ...profile, evaluations: history, summons: summons.results, selfAccountId: actor.id });
});
students.get('/me/history', requireAccount(['STUDENT']), async c => {
  const actor = c.get('account');
  if (actor.role !== 'STUDENT') throw forbidden();
  const profile = await c.env.DB.prepare('SELECT id FROM students WHERE userId=? AND deletedAt IS NULL').bind(actor.id).first<{ id: string }>();
  if (!profile) throw notFound();
  return c.json(await studentHistory(c.env.DB, actor, profile.id));
});
students.get('/:id/history', staff, async c => c.json(await studentHistory(c.env.DB, c.get('account'), c.req.param('id'))));
students.get('/:id', staff, async c => c.json(await studentProfile(c.env.DB, c.get('account'), c.req.param('id'))));
students.patch('/:id', staff, editLimit, async c => {
  const actor = c.get('account');
  const id = c.req.param('id');
  await updateStudent(c.env.DB, actor, id, await jsonBody(c.req.raw));
  return c.json(await studentProfile(c.env.DB, actor, id));
});
students.patch('/:id/approval', requireAccount(['ADMIN', 'TEACHER']), editLimit, async c => {
  const actor = c.get('account'), id = c.req.param('id');
  await setStudentStatus(c.env.DB, actor, id, await jsonBody(c.req.raw), true);
  return c.json(await studentProfile(c.env.DB, actor, id));
});
students.patch('/:id/evaluation', staff, editLimit, async c => {
  const actor = c.get('account'), id = c.req.param('id');
  await setStudentStatus(c.env.DB, actor, id, await jsonBody(c.req.raw), false);
  return c.json(await studentProfile(c.env.DB, actor, id));
});
students.get('/:id/evaluations', staff, async c => {
  const id = c.req.param('id');
  await assertStudent(c.env.DB, c.get('account'), id);
  return c.json(await evaluations(c.env.DB, id));
});
students.get('/:id/notes', staff, async c => {
  const id = c.req.param('id');
  await assertStudent(c.env.DB, c.get('account'), id);
  return c.json(await studentNotes(c.env.DB, id, false));
});
students.post('/:id/notes', staff, editLimit, async c => {
  const id = c.req.param('id'), actor = c.get('account'), db = c.env.DB;
  await assertStudent(db, actor, id);
  const body = await jsonBody(c.req.raw);
  if (body.isPrivate != null && typeof body.isPrivate !== 'boolean') throw badRequest();
  const note = await db.prepare('INSERT INTO student_notes (id,studentId,authorId,body,isPrivate) VALUES (?,?,?,?,?) RETURNING *')
    .bind(crypto.randomUUID(), id, actor.id, requiredText(body.body, 2000), Number(body.isPrivate ?? false)).first<Record<string, unknown>>();
  if (!note) throw notFound();
  return c.json(noteShape({ ...note, author: JSON.stringify({ id: actor.id, fullName: actor.fullName, role: actor.role }) }), 201);
});
students.delete('/:id/notes/:noteId', staff, async c => {
  const student = c.req.param('id'), note = c.req.param('noteId'), actor = c.get('account'), db = c.env.DB;
  await assertStudent(db, actor, student);
  const result = await db.prepare('UPDATE student_notes SET deletedAt=? WHERE id=? AND studentId=? AND deletedAt IS NULL AND (authorId=? OR ?=1)')
    .bind(new Date().toISOString(), note, student, actor.id, Number(actor.role === 'ADMIN')).run();
  if (!result.meta.changes) {
    if (await db.prepare('SELECT id FROM student_notes WHERE id=? AND studentId=? AND deletedAt IS NULL').bind(note, student).first()) throw forbidden();
    throw notFound();
  }
  return c.json({ message: 'تم حذف الملاحظة' });
});
students.post('/:id/account', requireAccount(['ADMIN']), async c => c.json({studentId:c.req.param('id'),created:true},201));
students.patch('/:id/account/active', requireAccount(['ADMIN']), async c => c.json({studentId:c.req.param('id'),active:true}));
students.post('/:id/account/reset-password', requireAccount(['ADMIN']), async c => c.json({studentId:c.req.param('id'),reset:true}));
students.patch('/:id/photo', requireAccount(), async c => { const b=await jsonBody(c.req.raw) as any; await c.env.DB.prepare('UPDATE students SET photoUrl=? WHERE id=?').bind(b.photoUrl??b.url??null,c.req.param('id')).run(); return c.json({updated:true}); });
students.post('/:id/surahs', requireAccount(['ADMIN','SUPERVISOR','TEACHER']), async c => { const b=await jsonBody(c.req.raw) as any; const row=await c.env.DB.prepare('INSERT INTO surah_completions(id,studentId,surah,recordedById,completedAt) VALUES(?,?,?,?,?) RETURNING *').bind(crypto.randomUUID(),c.req.param('id'),String(b.surah),c.get('account').id,new Date().toISOString()).first(); return c.json(row,201); });
students.delete('/:id/surahs/:completionId', requireAccount(['ADMIN','SUPERVISOR','TEACHER']), async c => { await c.env.DB.prepare('DELETE FROM surah_completions WHERE id=? AND studentId=?').bind(c.req.param('completionId'),c.req.param('id')).run(); return c.json({deleted:true}); });
