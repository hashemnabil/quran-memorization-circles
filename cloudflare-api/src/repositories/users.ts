import { HTTPException } from 'hono/http-exception';
import { type Account, teacherProfile } from './accounts.ts';
import { badRequest } from '../validators/accounts.ts';

export const roles = ['FOUNDER', 'ADMIN', 'SUPERVISOR', 'TEACHER', 'EXAM_COMMITTEE', 'PARENT', 'STUDENT', 'SUPPORT'];
const staffRoles = ['ADMIN', 'SUPERVISOR', 'TEACHER', 'SUPPORT'];
const columns = ['id', 'username', 'fullName', 'role', 'email', 'phone', 'jobTitle', 'specialization',
  'avatarUrl', 'isActive', 'lastLoginAt', 'createdAt', 'updatedAt'];
export const projection = columns.map(column => 'u."' + column + '"').join(', ');
export const userMissing = () => new HTTPException(404, { message: 'المستخدم غير موجود' });
type UserRow = Record<string, unknown> & { id: string; isActive: number };

export function userResponse(row: UserRow) {
  return { ...row, isActive: !!row.isActive };
}

export async function userRow(db: D1Database, id: string) {
  const row = await db.prepare('SELECT ' + projection + ' FROM users u WHERE id = ? AND deletedAt IS NULL AND role <> ?')
    .bind(id, 'PARENT').first<UserRow>();
  if (!row) throw userMissing();
  return userResponse(row);
}

export async function details(db: D1Database, id: string) {
  const user = await userRow(db, id);
  const [teacher, { results: circles }] = await Promise.all([
    teacherProfile(db, id),
    db.prepare('SELECT id, name, code, isActive FROM circles WHERE supervisorId = ? AND deletedAt IS NULL')
      .bind(id).all<Record<string, unknown>>(),
  ]);
  return { ...user, teacher, supervisedCircles: circles.map(circle => ({ ...circle, isActive: !!circle.isActive })) };
}

const staffDetails = ", " + [
  "CASE WHEN t.id IS NOT NULL THEN json_object('id', t.id, 'nationalId', t.nationalId, 'qualification', t.qualification, " +
    "'specialization', t.specialization, 'employmentType', t.employmentType, 'hireDate', t.hireDate, 'memorizedParts', t.memorizedParts, " +
    "'circleRoles', json((SELECT json_group_array(json_object('role', link.role, 'circle', " +
    "json_object('id', c.id, 'name', c.name, 'code', c.code))) FROM circle_teachers link JOIN circles c ON c.id = link.circleId " +
    "WHERE link.teacherId = t.id AND link.endedAt IS NULL AND c.deletedAt IS NULL))) END AS teacher",
  "(SELECT json_group_array(json_object('id', c.id, 'name', c.name, 'code', c.code)) FROM circles c " +
    "WHERE c.supervisorId = u.id AND c.deletedAt IS NULL) AS supervisedCircles",
  "(SELECT json_group_array(json_object('id', c.id, 'name', c.name, 'type', c.type)) FROM courses c " +
    "WHERE c.instructorId = u.id AND c.deletedAt IS NULL AND c.isActive = 1) AS coursesInstructed",
].join(', ');

type Circle = { id: string; name: string; code: string };
function expandStaff(row: UserRow & { teacher: string | null; supervisedCircles: string; coursesInstructed: string }) {
  const teacher = row.teacher ? JSON.parse(row.teacher) as { circleRoles: { role: string; circle: Circle }[] } : null;
  const supervisedCircles: Circle[] = JSON.parse(row.supervisedCircles);
  return {
    ...userResponse(row), teacher, supervisedCircles, coursesInstructed: JSON.parse(row.coursesInstructed),
    circles: [
      ...(teacher?.circleRoles ?? []).map(link => ({ ...link.circle, relation: link.role })),
      ...supervisedCircles.map(circle => ({ ...circle, relation: 'SUPERVISOR' })),
    ],
  };
}

export async function listUsers(db: D1Database, query: Record<string, string>, staff: boolean) {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 20);
  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset) || !Number.isInteger(page) || page < 1 ||
      !Number.isInteger(limit) || limit < 1 || limit > 200 ||
      (query.sortOrder && !['asc', 'desc'].includes(query.sortOrder)) ||
      (query.role && (!roles.includes(query.role) || query.role === 'PARENT'))) throw badRequest();

  const source = ' FROM users u LEFT JOIN teacher_profiles t ON t.userId = u.id WHERE ';
  const clauses = ['u.deletedAt IS NULL'];
  const bindings: (string | number)[] = [];
  if (staff) {
    clauses.push('u.role IN (' + staffRoles.map(() => '?').join(', ') + ')');
    bindings.push(...staffRoles);
  } else {
    clauses.push("u.role NOT IN ('PARENT', 'EXAM_COMMITTEE')");
  }
  if (query.role && (!staff || staffRoles.includes(query.role))) {
    clauses.push('u.role = ?');
    bindings.push(query.role);
  }
  if (query.isActive !== undefined) {
    clauses.push('u.isActive = ?');
    bindings.push(query.isActive === 'true' ? 1 : 0);
  }
  const search = query.search?.trim();
  if (search) {
    const fields = staff ? ['u.fullName', 'u.username', 'u.phone', 'u.jobTitle', 'u.specialization', 't.nationalId']
      : ['u.fullName', 'u.username', 'u.email', 'u.phone', 't.nationalId'];
    clauses.push('(' + fields.map(field => 'instr(lower(' + field + '), lower(?)) > 0').join(' OR ') + ')');
    bindings.push(...fields.map(() => search));
  }
  const sortFields = staff ? ['fullName', 'role', 'createdAt'] : ['fullName', 'username', 'email', 'role', 'createdAt', 'lastLoginAt'];
  const sort = sortFields.includes(query.sortBy) ? query.sortBy : 'createdAt';
  const direction = sortFields.includes(query.sortBy) && query.sortOrder === 'asc' ? 'ASC' : 'DESC';
  const scope = source + clauses.join(' AND ');
  const [rows, count] = await db.batch<UserRow & { teacher: string | null; supervisedCircles: string; coursesInstructed: string; total: number }>([
    db.prepare('SELECT ' + projection + (staff ? staffDetails : '') + scope +
      ' ORDER BY u."' + sort + '" ' + direction + ', u.id ASC LIMIT ? OFFSET ?').bind(...bindings, limit, offset),
    db.prepare('SELECT count(*) AS total' + scope).bind(...bindings),
  ]);
  const total = count.results[0].total;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return { data: rows.results.map(staff ? expandStaff : userResponse),
    meta: { total, page, limit, totalPages, hasNextPage: page < totalPages, hasPreviousPage: page > 1 } };
}

export async function stats(db: D1Database) {
  const { results } = await db.prepare('SELECT role, count(*) AS count, sum(isActive) AS active FROM users WHERE deletedAt IS NULL GROUP BY role')
    .all<{ role: string; count: number; active: number }>();
  const total = results.reduce((sum, row) => sum + row.count, 0);
  const active = results.reduce((sum, row) => sum + row.active, 0);
  return { total, active, inactive: total - active, byRole: results.map(({ role, count }) => ({ role, count })) };
}

export async function directory(db: D1Database, actor: Account, search?: string) {
  let filter = '';
  const args: (string | null)[] = [actor.id];
  if (actor.role === 'TEACHER' || actor.role === 'SUPERVISOR') {
    filter = " AND (u.role IN ('FOUNDER', 'ADMIN', 'TEACHER') OR (u.role = 'STUDENT' AND EXISTS (" +
      "SELECT 1 FROM students s JOIN circles c ON c.id = s.circleId WHERE s.userId = u.id AND s.deletedAt IS NULL " +
      "AND c.deletedAt IS NULL AND (c.supervisorId = ? OR EXISTS (SELECT 1 FROM circle_teachers t " +
      "WHERE t.circleId = c.id AND t.teacherId = ? AND t.endedAt IS NULL)))))";
    args.push(actor.role === 'SUPERVISOR' ? actor.id : null, actor.teacherActive && !actor.teacherDeletedAt ? actor.teacherId : null);
  } else if (actor.role === 'STUDENT') {
    filter = " AND (u.role IN ('FOUNDER', 'ADMIN') OR EXISTS (SELECT 1 FROM students s JOIN circles c ON c.id = s.circleId " +
      "WHERE s.userId = ? AND s.deletedAt IS NULL AND c.deletedAt IS NULL AND " +
      "((u.role = 'SUPERVISOR' AND c.supervisorId = u.id) OR (u.role = 'TEACHER' AND EXISTS (" +
      "SELECT 1 FROM circle_teachers t JOIN teacher_profiles p ON p.id = t.teacherId " +
      "WHERE p.userId = u.id AND t.circleId = c.id AND t.endedAt IS NULL)))))";
    args.push(actor.id);
  } else if (!['ADMIN', 'FOUNDER', 'SUPPORT'].includes(actor.role)) {
    return [];
  }
  if (search) args.push(search, search);
  return (await db.prepare('SELECT id, fullName, role, avatarUrl, jobTitle FROM users u ' +
    "WHERE u.deletedAt IS NULL AND u.isActive = 1 AND u.role <> 'PARENT' AND u.id <> ?" + filter +
    (search ? ' AND (instr(lower(fullName), lower(?)) > 0 OR instr(lower(username), lower(?)) > 0)' : '') +
    ' ORDER BY fullName ASC' + (search ? ' LIMIT 50' : '')).bind(...args).all()).results;
}
