import { HTTPException } from 'hono/http-exception';
import type { Account } from '../repositories/accounts.ts';
import { assignments, insertRow, type Scalar } from '../repositories/query.ts';
import { notFound } from '../repositories/school-scope.ts';
import { badRequest } from '../validators/accounts.ts';

function text(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length > max) throw badRequest();
  return value;
}

export function courseDate(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) || !Number.isFinite(Date.parse(value))) throw badRequest();
  return new Date(value).toISOString().slice(0, 10);
}

function courseFields(body: Record<string, unknown>, create: boolean) {
  const fields: Record<string, Scalar> = {};
  if (create || body.name != null) {
    const name = text(body.name, 150);
    if (!name.length) throw badRequest();
    fields.name = name.trim();
  }
  if (create || body.type != null) {
    if (body.type !== 'TAJWEED' && body.type !== 'SHARIA') throw badRequest();
    fields.type = body.type;
  }
  if (body.code != null) fields.code = text(body.code, 20).trim();
  for (const [key, length] of [['description', 1000], ['instructorName', 150], ['location', 150]] as const) {
    if (body[key] !== undefined) fields[key] = body[key] == null ? null : text(body[key], length) || null;
  }
  if (body.instructorId !== undefined) {
    const id = body.instructorId;
    if (id !== null && (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) throw badRequest();
    fields.instructorId = id;
  }
  for (const key of ['startDate', 'endDate']) {
    if (body[key] !== undefined) fields[key] = body[key] === null ? null : courseDate(body[key]);
  }
  for (const key of ['startTime', 'endTime']) {
    if (body[key] !== undefined) {
      const value = body[key];
      if (value !== null && (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))) throw badRequest();
      fields[key] = value;
    }
  }
  if (body.scheduleDays != null) {
    if (!Array.isArray(body.scheduleDays) || body.scheduleDays.some(day => typeof day !== 'string')) throw badRequest();
    fields.scheduleDays = JSON.stringify(body.scheduleDays);
  }
  if (body.capacity != null) {
    if (!['string', 'number'].includes(typeof body.capacity)) throw badRequest();
    const capacity = Number(body.capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) throw badRequest();
    fields.capacity = capacity;
  }
  if (body.isActive != null) {
    if (typeof body.isActive !== 'boolean') throw badRequest();
    fields.isActive = Number(body.isActive);
  }
  return fields;
}

function conflict(error: unknown): never {
  if (String(error).includes('UNIQUE constraint failed: courses.code')) {
    throw new HTTPException(409, { message: 'رمز الدورة مستخدم مسبقًا' });
  }
  throw error;
}

async function instructor(db: D1Database, id: Scalar | undefined) {
  if (id && !await db.prepare('SELECT id FROM users WHERE id = ? AND deletedAt IS NULL').bind(id).first()) {
    throw badRequest('المحاضر المحدد غير موجود');
  }
}

function log(db: D1Database, actor: Account, action: string, id: string, summary: string) {
  return insertRow(db, 'activity_logs', { id: crypto.randomUUID(), userId: actor.id, action,
    entityId: id, entityType: 'Course', summary });
}

export async function saveCourse(db: D1Database, actor: Account, body: Record<string, unknown>, id?: string) {
  const data = courseFields(body, !id);
  await instructor(db, data.instructorId);
  const now = new Date().toISOString();
  if (id) {
    const before = await db.prepare('SELECT name,startDate,endDate,updatedAt FROM courses WHERE id = ? AND deletedAt IS NULL')
      .bind(id).first<{ name: string; startDate: string | null; endDate: string | null; updatedAt: string }>();
    if (!before) throw notFound();
    const start = 'startDate' in data ? data.startDate : before.startDate?.slice(0, 10);
    const end = 'endDate' in data ? data.endDate : before.endDate?.slice(0, 10);
    if (start && end && start > end) throw badRequest();
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(before.updatedAt) + 1)).toISOString();
    const fields = { ...data, updatedAt };
    try {
      const [changed] = await db.batch([
        db.prepare('UPDATE courses SET ' + assignments(fields) + ' WHERE id = ? AND updatedAt = ? AND deletedAt IS NULL')
          .bind(...Object.values(fields), id, before.updatedAt),
        db.prepare("INSERT INTO activity_logs (id,userId,action,entityType,entityId,summary)" +
          " SELECT ?,?,'COURSE_UPDATE','Course',id,name FROM courses WHERE id = ? AND changes() = 1")
          .bind(crypto.randomUUID(), actor.id, id),
      ]);
      if (!changed.meta.changes) throw new HTTPException(409, { message: 'تغيّرت بيانات الدورة، أعد المحاولة' });
    } catch (error) { conflict(error); }
    return id;
  }
  if (data.startDate && data.endDate && data.startDate > data.endDate) throw badRequest();
  const newId = crypto.randomUUID();
  const row = { ...data, id: newId, updatedAt: now };
  const prefix = data.type === 'SHARIA' ? 'SHR-' : 'TJW-';
  const keys = Object.keys(row).filter(key => key !== 'code');
  const insert = data.code ? insertRow(db, 'courses', row) : db.prepare(
    'INSERT INTO courses (' + keys.join(', ') + ',code) SELECT ' + keys.map(() => '?').join(', ') +
    ", ? || printf('%04d', COALESCE((SELECT max(CAST(substr(code,5) AS INTEGER)) FROM courses WHERE substr(code,1,4)=?),0)+1)",
  ).bind(...keys.map(key => (row as Record<string, Scalar>)[key]), prefix, prefix);
  try {
    await db.batch([insert, log(db, actor, 'COURSE_CREATE', newId, String(data.name))]);
  } catch (error) { conflict(error); }
  return newId;
}

export async function removeCourse(db: D1Database, actor: Account, id: string) {
  const now = new Date().toISOString();
  const [result] = await db.batch([
    db.prepare('UPDATE courses SET deletedAt = ?,updatedAt = ?,isActive = 0 WHERE id = ? AND deletedAt IS NULL').bind(now, now, id),
    db.prepare("INSERT INTO activity_logs (id,userId,action,entityType,entityId,summary)" +
      " SELECT ?,?,'COURSE_DELETE','Course',id,name FROM courses WHERE id = ? AND changes() = 1").bind(crypto.randomUUID(), actor.id, id),
  ]);
  if (!result.meta.changes) throw notFound();
  return { message: 'تم حذف الدورة' };
}

export async function removeCourses(db: D1Database, actor: Account, input: unknown) {
  if (!Array.isArray(input) || !input.length || input.length > 200 || input.some(id => typeof id !== 'string')) throw badRequest();
  const now = new Date().toISOString();
  const event = crypto.randomUUID();
  const [, archived] = await db.batch([
    db.prepare("INSERT INTO activity_logs (id,userId,action,entityType,summary,metadata)" +
      " SELECT ?,?,'COURSE_BULK_DELETE','Course',?||count(*)||?,json_object('ids',json_group_array(id))" +
      ' FROM courses WHERE deletedAt IS NULL AND id IN (SELECT value FROM json_each(?)) HAVING count(*)>0')
      .bind(event, actor.id, 'حذف ', ' دورة', JSON.stringify(input)),
    db.prepare('UPDATE courses SET deletedAt=?,updatedAt=?,isActive=0 WHERE id IN (' +
      "SELECT j.value FROM activity_logs l,json_each(l.metadata,'$.ids') j WHERE l.id=?)").bind(now, now, event),
  ]);
  const deleted = archived.meta.changes;
  return { deleted, message: deleted ? 'تم حذف ' + deleted + ' دورة' : 'لا توجد سجلات للحذف' };
}
