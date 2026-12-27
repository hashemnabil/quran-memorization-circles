import { Hono } from 'hono';
import { requireAccount } from '../middleware/access.ts';
import { pageOptions, pageResult } from '../repositories/query.ts';
import { assertCircle, isoDate, studentScope } from '../repositories/school-scope.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest } from '../validators/accounts.ts';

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
