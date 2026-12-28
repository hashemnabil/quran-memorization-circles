import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireAccount } from '../middleware/access.ts';
import { assignments, type Scalar } from '../repositories/query.ts';
import { notFound } from '../repositories/school-scope.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';

const admin = requireAccount(['ADMIN']);
const inputLimit = bodyLimit({ maxSize: 2097152 });

function text(value: unknown, max: number, optional = false) {
  if (optional && (value == null || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw badRequest();
  return value.trim();
}

function date(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) || !Number.isFinite(Date.parse(value))) throw badRequest();
  const iso = new Date(value).toISOString();
  if (iso.slice(0, 10) !== value.slice(0, 10)) throw badRequest();
  return iso;
}

function meetingFields(body: Record<string, unknown>) {
  if (!Array.isArray(body.attendees) || body.attendees.length > 500 || !Array.isArray(body.sections) || body.sections.length > 100) throw badRequest();
  return {
    title: text(body.title, 200), heldAt: date(body.heldAt), notes: text(body.notes, 10000, true),
    attendees: JSON.stringify(body.attendees.map(value => text(value, 150))),
    sections: JSON.stringify(body.sections.map(row => ({ title: text(row?.title, 200),
      description: text(row?.description, 10000, true), speaker: text(row?.speaker, 200, true) }))),
  };
}

function committeeFields(body: Record<string, unknown>) {
  if (!Array.isArray(body.members) || !body.members.length || body.members.length > 50) throw badRequest();
  const members = body.members.map(row => ({ name: text(row?.name, 150), userId: row?.userId ? text(row.userId, 36) : null }));
  if (new Set(members.map(row => row.userId)).size !== members.length) throw badRequest();
  return {
    number: text(body.number, 80), heldAt: date(body.heldAt), location: text(body.location, 200), notes: text(body.notes, 10000, true),
    members: JSON.stringify(members),
  };
}

const activeMembers = "SELECT count(*) FROM users u JOIN teacher_profiles t ON t.userId=u.id WHERE u.role='TEACHER'" +
  " AND u.isActive=1 AND u.deletedAt IS NULL AND t.isActive=1 AND t.deletedAt IS NULL AND u.id IN" +
  " (SELECT json_extract(value,'$.userId') FROM json_each(?))";
type Operation = Record<string, Scalar> & { deletedAt: string | null };

function routes(kind: 'meeting' | 'committee') {
  const app = new Hono<ApiEnv>();
  const isCommittee = kind === 'committee';
  const table = isCommittee ? 'exam_committees' : 'meetings';
  const fields = isCommittee ? committeeFields : meetingFields;
  const shape = ({ deletedAt: _deleted, ...row }: Operation) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, ['members', 'attendees', 'sections'].includes(key) ? JSON.parse(String(value ?? 'null')) : value]));
  const read = isCommittee ? requireAccount(['ADMIN', 'SUPERVISOR', 'TEACHER']) : admin;
  app.get('/', read, async c => {
    const actor = c.get('account');
    const filter = isCommittee && actor.role !== 'ADMIN';
    const { results } = await c.env.DB.prepare('SELECT * FROM ' + table + ' WHERE deletedAt IS NULL' +
      (filter ? " AND EXISTS (SELECT 1 FROM json_each(members) WHERE json_extract(value,'$.userId')=?)" : '') +
      ' ORDER BY julianday(heldAt) DESC,id').bind(...(filter ? [actor.id] : [])).all<Operation>();
    return c.json(results.map(shape));
  });
  const save = async (db: D1Database, input: Record<string, unknown>, actorId: string, id?: string) => {
    const data: Record<string, Scalar> = { ...fields(input), updatedAt: new Date().toISOString() };
    const conditions = isCommittee ? '(' + activeMembers + ')=json_array_length(?)' : '1=1';
    const guard = typeof data.members === 'string' ? [data.members, data.members] : [];
    const current = id
      ? db.prepare('UPDATE ' + table + ' SET ' + assignments(data) + ' WHERE id=? AND deletedAt IS NULL AND ' + conditions + ' RETURNING *')
        .bind(...Object.values(data), id, ...guard)
      : db.prepare('INSERT INTO ' + table + ' (id,createdById,' + Object.keys(data).join(',') + ') SELECT ?,?,' +
        Object.keys(data).map(() => '?').join(',') + ' WHERE ' + conditions + ' RETURNING *')
        .bind(crypto.randomUUID(), actorId, ...Object.values(data), ...guard);
    const row = (await current.all<Operation>()).results[0];
    if (!row) {
      if (id && !await db.prepare('SELECT id FROM ' + table + ' WHERE id=? AND deletedAt IS NULL').bind(id).first()) throw notFound();
      throw badRequest('اختر محفّظين نشطين للجنة');
    }
    return shape(row);
  };
  app.post('/', admin, inputLimit, async c => c.json(await save(c.env.DB, await jsonBody(c.req.raw), c.get('account').id), 201));
  app.patch('/:id', admin, inputLimit, async c => c.json(await save(c.env.DB, await jsonBody(c.req.raw), c.get('account').id, c.req.param('id'))));
  app.delete('/:id', admin, async c => {
    const db = c.env.DB, id = c.req.param('id');
    const [updated, found] = await db.batch([
      db.prepare('UPDATE ' + table + ' SET deletedAt=? WHERE id=? AND deletedAt IS NULL' +
        (isCommittee ? ' AND NOT EXISTS (SELECT 1 FROM exams WHERE committeeId=exam_committees.id)' : '')).bind(new Date().toISOString(), id),
      db.prepare('SELECT id FROM ' + table + ' WHERE id=? AND deletedAt IS NULL').bind(id),
    ]);
    if (!updated.meta.changes) {
      if (!found.results.length) throw notFound();
      throw badRequest('لا يمكن حذف لجنة مرتبطة باختبارات؛ احتفظ بسجلها');
    }
    return c.json({ id });
  });
  return app;
}

export const meetings = routes('meeting');
export const examCommittees = routes('committee');
