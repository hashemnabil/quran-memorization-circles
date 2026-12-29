import { HTTPException } from 'hono/http-exception';
import { forbidden } from '../middleware/access.ts';
import type { Account } from '../repositories/accounts.ts';
import { assignments, insertRow, type Scalar } from '../repositories/query.ts';
import { assertCircle, notFound } from '../repositories/school-scope.ts';
import { badRequest } from '../validators/accounts.ts';
import type { LiveNotice } from './realtime-delivery.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const recordId = (value: unknown) => {
  if (typeof value !== 'string' || !uuid.test(value)) throw badRequest();
  return value.toLowerCase();
};
const text = (value: unknown, max: number) => {
  if (typeof value !== 'string' || value.length > max) throw badRequest();
  return value;
};

function circleFields(body: Record<string, unknown>, create: boolean) {
  const fields: Record<string, Scalar> = {};
  for (const [key, max] of Object.entries({ name: 120, code: 20, description: 500, location: 120, level: 60 })) {
    if (body[key] == null) {
      if (create && key === 'name') throw badRequest();
      if (body[key] === null && ['description', 'location', 'level'].includes(key)) fields[key] = null;
      continue;
    }
    const value = text(body[key], max);
    if (key === 'name' && !value.length) throw badRequest();
    if (key !== 'code' || !create || value.trim()) fields[key] = key === 'code' && create ? value.trim() : value;
  }
  if (body.capacity != null) {
    if (!['string', 'number'].includes(typeof body.capacity)) throw badRequest();
    const capacity = Number(body.capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200) throw badRequest();
    fields.capacity = capacity;
  }
  if (body.isActive != null) {
    if (typeof body.isActive !== 'boolean') throw badRequest();
    fields.isActive = Number(body.isActive);
  }
  if (body.scheduleDays != null) {
    if (!Array.isArray(body.scheduleDays) || body.scheduleDays.length > 7 ||
      body.scheduleDays.some(value => typeof value !== 'string')) throw badRequest();
    fields.scheduleDays = JSON.stringify(body.scheduleDays);
  }
  for (const field of ['startTime', 'endTime']) {
    if (body[field] !== undefined) {
      const value = body[field];
      if (value !== null && (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))) throw badRequest();
      fields[field] = value;
    }
  }
  if (body.supervisorId !== undefined) fields.supervisorId = body.supervisorId === null ? null : recordId(body.supervisorId);
  return fields;
}

function circleLog(db: D1Database, actor: string, circle: string, action: string) {
  return db.prepare("INSERT INTO activity_logs (id,userId,action,entityType,entityId,summary)" +
    " SELECT ?,?,?,'Circle',id,name FROM circles WHERE id=? AND deletedAt IS NULL")
    .bind(crypto.randomUUID(), actor, action, circle);
}
function circleNotice(db: D1Database, user: string, circle: string, title: string, path = '/circles/' + circle) {
  return db.prepare("INSERT INTO notifications (id,userId,type,title,body,link)" +
    " SELECT ?,?,'SYSTEM',?,name,? FROM circles WHERE id=? AND changes() > 0 RETURNING *")
    .bind(crypto.randomUUID(), user, title, path, circle);
}

async function supervisorExists(db: D1Database, id: Scalar | undefined) {
  if (id && !await db.prepare("SELECT id FROM users WHERE id=? AND deletedAt IS NULL AND role IN ('SUPERVISOR','ADMIN')")
    .bind(id).first()) throw badRequest('المستخدم المحدد ليس مشرفًا');
}

async function teacher(db: D1Database, id: string, fromUser: boolean) {
  const row = await db.prepare('SELECT id,userId FROM teacher_profiles WHERE id=? AND deletedAt IS NULL')
    .bind(id).first<{ id: string; userId: string }>();
  if (row) return { ...row, create: false };
  if (!fromUser) throw notFound();
  await supervisorExists(db, id);
  const existing = await db.prepare('SELECT id,deletedAt FROM teacher_profiles WHERE userId=?')
    .bind(id).first<{ id: string; deletedAt: string | null }>();
  if (existing?.deletedAt) throw badRequest('ملف التحفيظ الخاص بهذا المستخدم موقوف');
  return { id: existing?.id ?? crypto.randomUUID(), userId: id, create: !existing };
}

export async function saveCircle(db: D1Database, actor: Account, body: Record<string, unknown>, id?: string) {
  const create = id === undefined;
  const key = id ?? crypto.randomUUID();
  if (!create) await assertCircle(db, actor, key);
  if (actor.role === 'SUPERVISOR' && ('supervisorId' in body || 'primaryTeacherId' in body)) throw forbidden();
  const fields = circleFields(body, create);
  await supervisorExists(db, fields.supervisorId);
  const now = new Date().toISOString();
  const primary = body.primaryTeacherId == null ? null : await teacher(db, recordId(body.primaryTeacherId), create);
  const steps: D1PreparedStatement[] = [];
  if (create) {
    const row: Record<string, Scalar> = { ...fields, id: key, updatedAt: now };
    const columns = Object.keys(row);
    steps.push(!fields.code ? db.prepare('INSERT INTO circles (' + columns.join(',') + ',code) SELECT ' +
      columns.map(() => '?').join(',') + ", 'C-' || printf('%03d',MAX((SELECT count(*) FROM circles)+1," +
      "COALESCE((SELECT max(CAST(substr(code,3) AS INTEGER)) FROM circles WHERE code LIKE 'C-%'),0)+1))")
      .bind(...Object.values(row)) : insertRow(db, 'circles', row));
  } else {
    const row = { ...fields, updatedAt: now };
    steps.push(db.prepare('UPDATE circles SET ' + assignments(row) + ' WHERE id=? AND deletedAt IS NULL')
      .bind(...Object.values(row), key));
  }
  const noticePositions: number[] = [];
  if (create && fields.supervisorId) {
    noticePositions.push(steps.length);
    steps.push(circleNotice(db, String(fields.supervisorId), key, 'تم إسنادك كمشرف على حلقة'));
  }
  if (primary) {
    if (primary.create) steps.push(db.prepare('INSERT INTO teacher_profiles (id,userId,updatedAt) VALUES (?,?,?) ON CONFLICT(userId) DO NOTHING')
      .bind(primary.id, primary.userId, now));
    if (!create) steps.push(db.prepare("UPDATE circle_teachers SET endedAt=?,note='تغيير المعلم الأساسي' WHERE circleId=? AND endedAt IS NULL AND" +
      " (role='PRIMARY' OR teacherId=?) AND EXISTS (SELECT 1 FROM circles WHERE id=? AND deletedAt IS NULL)").bind(now, key, primary.id, key));
    steps.push(db.prepare("INSERT INTO circle_teachers (id,circleId,teacherId,role) SELECT ?,c.id,t.id,'PRIMARY' FROM circles c" +
      ' JOIN teacher_profiles t ON t.userId=? WHERE c.id=? AND c.deletedAt IS NULL AND t.deletedAt IS NULL')
      .bind(crypto.randomUUID(), primary.userId, key));
    if (!create) {
      noticePositions.push(steps.length);
      steps.push(circleNotice(db, primary.userId, key, 'تم إسنادك معلمًا أساسيًا لحلقة'));
      steps.push(circleLog(db, actor.id, key, 'CIRCLE_SET_PRIMARY_TEACHER'));
    }
  }
  steps.push(circleLog(db, actor.id, key, create ? 'CIRCLE_CREATE' : 'CIRCLE_UPDATE'));
  try {
    const results = await db.batch<LiveNotice>(steps);
    if (!results[0].meta.changes) throw notFound();
    return { id: key, notices: noticePositions.flatMap(position => results[position].results) };
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed: circles.code')) throw new HTTPException(409, { message: 'رمز الحلقة مستخدم مسبقًا' });
    throw error;
  }
}

export async function assignSupervisor(db: D1Database, actor: Account, circle: string, raw: unknown) {
  const id = raw == null ? null : recordId(raw);
  await supervisorExists(db, id);
  const [updated, notice] = await db.batch<LiveNotice>([
    db.prepare('UPDATE circles SET supervisorId=?,updatedAt=? WHERE id=? AND deletedAt IS NULL')
      .bind(id, new Date().toISOString(), circle),
    ...(id ? [circleNotice(db, id, circle, 'تم إسنادك كمشرف على حلقة')] : [db.prepare('SELECT NULL WHERE 0')]),
    circleLog(db, actor.id, circle, 'CIRCLE_SET_SUPERVISOR'),
  ]);
  if (!updated.meta.changes) throw notFound();
  return notice.results;
}

export async function changeAssignment(db: D1Database, actor: Account, circle: string, raw: unknown, action: 'PRIMARY' | 'ASSISTANT' | 'END', note?: unknown) {
  await assertCircle(db, actor, circle);
  const person = await teacher(db, action === 'END' && typeof raw === 'string' ? raw : recordId(raw), false);
  const now = new Date().toISOString();
  const title = action === 'PRIMARY' ? 'تم إسنادك معلمًا أساسيًا لحلقة' :
    action === 'ASSISTANT' ? 'تم إسنادك كمعلم مساعد' : 'تم إنهاء إسنادك للحلقة';
  const operation = action === 'PRIMARY' ? 'CIRCLE_SET_PRIMARY_TEACHER' :
    action === 'ASSISTANT' ? 'CIRCLE_ADD_ASSISTANT' : 'CIRCLE_REMOVE_TEACHER';
  const steps: D1PreparedStatement[] = [];
  if (action === 'PRIMARY') steps.push(
    db.prepare("UPDATE circle_teachers SET endedAt=?,note='تغيير المعلم الأساسي' WHERE circleId=? AND endedAt IS NULL AND (role='PRIMARY' OR teacherId=?)")
      .bind(now, circle, person.id));
  const sql = "INSERT INTO circle_teachers (id,circleId,teacherId,role,note) SELECT ?,id,?,?,? FROM circles c WHERE c.id=? AND c.deletedAt IS NULL" +
    ' AND NOT EXISTS (SELECT 1 FROM circle_teachers t WHERE t.circleId=c.id AND t.teacherId=? AND t.endedAt IS NULL)';
  steps.push(action === 'END' ? db.prepare("UPDATE circle_teachers SET endedAt=?,note='إزالة من الحلقة' WHERE circleId=? AND teacherId=? AND endedAt IS NULL")
    .bind(now, circle, person.id) : db.prepare(sql).bind(crypto.randomUUID(), person.id, action, note == null ? null : text(note, 250), circle, person.id));
  const changedAt = steps.length - 1;
  steps.push(circleNotice(db, person.userId, circle, title, action === 'END' ? '/circles' : undefined), circleLog(db, actor.id, circle, operation));
  const result = await db.batch<LiveNotice>(steps);
  if (!result[changedAt].meta.changes) {
    if (action === 'ASSISTANT') throw new HTTPException(409, { message: 'المعلم مسند لهذه الحلقة بالفعل' });
    throw notFound();
  }
  return result[changedAt + 1].results;
}
