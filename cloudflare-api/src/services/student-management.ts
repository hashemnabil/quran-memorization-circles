import { HTTPException } from 'hono/http-exception';
import { forbidden } from '../middleware/access.ts';
import type { Account } from '../repositories/accounts.ts';
import { assignments, type Scalar } from '../repositories/query.ts';
import { assertCircle, assertStudent, notFound } from '../repositories/school-scope.ts';
import { badRequest } from '../validators/accounts.ts';
import { courseDate } from './course-management.ts';

const teacherFields = new Set(['phone', 'address', 'notes', 'currentSurah', 'currentPage', 'memorizedParts', 'photoUrl']);
const adminFields = new Set([...teacherFields, 'fullName','code','birthDate','gender','nationalId','fatherNationalId',
  'guardianName','guardianPhone','guardianRelation','circleId','enrollmentDate','status','registrationTrack','courseId',
  'createAccount','accountPassword']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = ['ACTIVE', 'SUSPENDED', 'ACTIVITY', 'GRADUATED', 'WITHDRAWN'];
const rating = ['EXCELLENT', 'VERY_GOOD', 'GOOD', 'ACCEPTABLE', 'UNSATISFACTORY'];

function studentFields(input: Record<string, unknown>, actor: Account) {
  const data: Record<string, Scalar> = {};
  if (actor.role === 'TEACHER' && Object.keys(input).some(key => adminFields.has(key) && !teacherFields.has(key))) throw forbidden();
  for (const [key, max] of Object.entries({ fullName: 150, nationalId: 30, fatherNationalId: 30, address: 250,
    guardianName: 150, guardianRelation: 40, notes: 2000, currentSurah: 80 })) {
    const value = input[key];
    if (value === undefined || (value === null && key === 'fullName')) continue;
    if (value !== null && (typeof value !== 'string' || value.length > max || (key === 'fullName' && !value.length))) throw badRequest();
    data[key] = value === '' && key.endsWith('Id') ? null : value;
  }
  for (const key of ['phone', 'guardianPhone']) {
    const value = input[key];
    if (value === null) { data[key] = null; continue; }
    if (value === undefined) continue;
    if (typeof value !== 'string') throw badRequest();
    if (!value.trim()) continue;
    let phone = value.replace(/[\s\-()]/g, '').replace(/^\+/, '').replace(/^(00966|966)/, '');
    if (/^5\d{8}$/.test(phone)) phone = '0' + phone;
    if (!/^05\d{8}$/.test(phone)) throw badRequest();
    data[key] = phone;
  }
  for (const key of ['birthDate', 'enrollmentDate']) if (input[key]) data[key] = courseDate(input[key]);
  for (const [key, choices] of [['status', statuses], ['gender', ['MALE', 'FEMALE']]] as const) {
    const value = input[key];
    if (value != null) {
      if (typeof value !== 'string' || !(choices as readonly string[]).includes(value)) throw badRequest();
      data[key] = value;
    }
  }
  if (input.code != null) {
    if (typeof input.code !== 'string' || !/^\d{1,9}$/.test(input.code.trim())) throw badRequest();
    data.code = input.code.trim();
  }
  if (input.memorizedParts != null) {
    const value = Number(input.memorizedParts);
    if (!['string', 'number'].includes(typeof input.memorizedParts) || !Number.isFinite(value) ||
        value < 0 || value > 30 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-8) throw badRequest();
    data.memorizedParts = value;
  }
  if (input.currentPage != null) {
    const value = Number(input.currentPage);
    if (!['string', 'number'].includes(typeof input.currentPage) || !Number.isInteger(value) || value < 1 || value > 604) throw badRequest();
    data.currentPage = value;
  } else if (input.currentPage === null) data.currentPage = null;
  if (input.circleId !== undefined) {
    if (input.circleId !== null && (typeof input.circleId !== 'string' || !uuid.test(input.circleId))) throw badRequest();
    data.circleId = input.circleId as string | null;
  }
  return data;
}

function statementLog(db: D1Database, actor: string, id: string, action: string) {
  return db.prepare("INSERT INTO activity_logs (id,userId,entityType,entityId,action,summary)" +
    " SELECT ?,?,'Student',id,?,fullName FROM students WHERE id=? AND changes() > 0")
    .bind(crypto.randomUUID(), actor, action, id);
}

export async function updateStudent(db: D1Database, actor: Account, id: string, input: Record<string, unknown>) {
  await assertStudent(db, actor, id);
  const before = await db.prepare('SELECT status,circleId,updatedAt FROM students WHERE id=? AND deletedAt IS NULL')
    .bind(id).first<{ status: string; circleId: string | null; updatedAt: string }>();
  if (!before) throw notFound();
  const fields = studentFields(input, actor);
  const enteringActivity = fields.status === 'ACTIVITY' && before.status !== 'ACTIVITY';
  if (fields.circleId && fields.circleId !== before.circleId && (enteringActivity ||
    before.status === 'ACTIVITY' && fields.status !== 'ACTIVE')) throw badRequest('الطالب في برنامج النشاط');
  if (enteringActivity && before.circleId) fields.circleId = null;
  const moving = 'circleId' in fields && fields.circleId !== before.circleId;
  const destination = moving && typeof fields.circleId === 'string' ? fields.circleId : null;
  if (destination) await assertCircle(db, actor, destination);
  const now = new Date(Math.max(Date.now(), Date.parse(before.updatedAt) + 1)).toISOString();
  const row = { ...fields, updatedAt: now };
  const scope = 'SELECT 1 FROM students WHERE id=? AND updatedAt=?';
  const clauses = ['id=?', 'updatedAt=?', 'deletedAt IS NULL'];
  const args: Scalar[] = [id, before.updatedAt];
  if (destination) {
    clauses.push('EXISTS (SELECT 1 FROM circles c WHERE c.id=? AND c.isActive=1 AND c.deletedAt IS NULL' +
      ' AND (SELECT count(*) FROM students s WHERE s.circleId=c.id AND s.deletedAt IS NULL)<c.capacity)');
    args.push(destination);
  }
  if (fields.nationalId) {
    clauses.push('NOT EXISTS (SELECT 1 FROM students s WHERE s.nationalId=? AND s.deletedAt IS NULL AND s.id<>?)');
    args.push(fields.nationalId, id);
  }
  const steps = [db.prepare('UPDATE students SET ' + assignments(row) + ' WHERE ' + clauses.join(' AND '))
    .bind(...Object.values(row), ...args), statementLog(db, actor.id, id, 'STUDENT_UPDATE')];
  if (moving) {
    const reason = enteringActivity ? 'التحويل إلى برنامج النشاط' : 'نقل إداري';
    steps.push(db.prepare('UPDATE circle_memberships SET endedAt=?,reason=? WHERE studentId=? AND endedAt IS NULL AND EXISTS (' + scope + ') AND changes()=1')
      .bind(now, reason, id, id, now));
    if (destination) steps.push(db.prepare('INSERT INTO circle_memberships (id,studentId,circleId,reason)' +
      ' SELECT ?,?,?,? WHERE EXISTS (' + scope + ' AND circleId=?) AND NOT EXISTS' +
      ' (SELECT 1 FROM circle_memberships WHERE studentId=? AND circleId=? AND endedAt IS NULL)')
      .bind(crypto.randomUUID(), id, destination, reason, id, now, destination, id, destination));
  }
  try {
    const [changed] = await db.batch(steps);
    if (!changed.meta.changes) throw new HTTPException(409, { message: 'تغيّرت البيانات أو اكتملت سعة الحلقة أو تكرر رقم الهوية' });
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed: students.code')) throw new HTTPException(409, { message: 'رقم الطالب مستخدم مسبقًا' });
    throw error;
  }
}

export async function setStudentStatus(db: D1Database, actor: Account, id: string, input: Record<string, unknown>, approval: boolean) {
  await assertStudent(db, actor, id);
  const now = new Date().toISOString();
  if (approval) {
    if (typeof input.isApproved !== 'boolean') throw badRequest();
    await db.batch([
      db.prepare('UPDATE students SET isApproved=?,updatedAt=? WHERE id=? AND deletedAt IS NULL').bind(Number(input.isApproved), now, id),
      statementLog(db, actor.id, id, 'STUDENT_APPROVAL'),
    ]);
  } else {
    if (typeof input.evaluation !== 'string' || !rating.includes(input.evaluation) ||
        (input.note != null && (typeof input.note !== 'string' || input.note.length > 500))) throw badRequest();
    await db.batch([
      db.prepare('UPDATE students SET evaluation=?,evaluationNote=?,evaluatedAt=?,updatedAt=? WHERE id=? AND deletedAt IS NULL')
        .bind(input.evaluation, input.note ?? null, now, now, id),
      db.prepare('INSERT INTO student_evaluations (id,studentId,evaluation,note,authorId) SELECT ?,?,?,?,? WHERE changes()=1')
        .bind(crypto.randomUUID(), id, input.evaluation, input.note ?? null, actor.id),
      statementLog(db, actor.id, id, 'STUDENT_EVALUATION'),
    ]);
  }
}
