import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { SURAHS } from '../domain/quran-surahs.ts';
import { requireAccount } from '../middleware/access.ts';
import { assertStudent, isoDate, notFound } from '../repositories/school-scope.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody, requiredText } from '../validators/accounts.ts';

type Scope = { items: number[] } | { surah: number; from: number; to: number };
type Plan = { id: string; unit: string; scope: string | null; archived: number; completed: number; dueAt: string | null };
type Log = { id: string; planId: string; itemIds: string | null };
const units = ['VERSES', 'PAGES', 'SURAHS', 'JUZ', 'TASKS'];
const periods = ['WEEKLY', 'MONTHLY', 'GOAL'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const read = requireAccount();
const write = requireAccount(['ADMIN', 'SUPERVISOR', 'TEACHER']);
const limit = bodyLimit({ maxSize: 32768 });

function scopeInput(raw: unknown, unit: string): Scope | null {
  if (raw == null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw) || unit === 'TASKS') throw badRequest();
  const obj = raw as Record<string, unknown>;
  if (unit === 'VERSES') {
    const [surah, from, to] = [obj.surah, obj.from, obj.to].map(Number);
    if (![surah, from, to].every(Number.isInteger) || !SURAHS[surah - 1] || from < 1 || to < from || to > SURAHS[surah - 1].ayahs) throw badRequest();
    return { surah, from, to };
  }
  const max = unit === 'JUZ' ? 30 : unit === 'SURAHS' ? 114 : 604;
  const items = obj.items;
  if (!Array.isArray(items) || !items.length || items.length > max || items.some(item => !Number.isInteger(item) || item < 1 || item > max) ||
      new Set(items).size !== items.length) throw badRequest();
  return { items: [...items].sort((a, b) => a - b) };
}

function planInput(body: Record<string, unknown>) {
  const title = requiredText(body.title, 160);
  const unit = String(body.unit), period = String(body.period);
  if (!units.includes(unit) || !periods.includes(period)) throw badRequest();
  const scope = scopeInput(body.scope, unit);
  const target = scope ? 'items' in scope ? scope.items.length : scope.to - scope.from + 1 : body.target;
  if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0 || target > 1_000_000) throw badRequest();
  const dueAt = body.dueAt ? Date.parse(String(body.dueAt)) : null;
  if (dueAt !== null && !Number.isFinite(dueAt)) throw badRequest();
  if (body.archived !== undefined && typeof body.archived !== 'boolean') throw badRequest();
  return { title, unit, period, target, dueAt: dueAt === null ? null : new Date(dueAt).toISOString(),
    scope: scope ? JSON.stringify(scope) : null, archived: body.archived === undefined ? null : Number(body.archived) };
}

const publicPlan = (row: Plan) => ({ ...row, archived: !!row.archived, scope: JSON.parse(row.scope ?? 'null'), dueAt: isoDate(row.dueAt) });
const select = 'SELECT * FROM memorization_plans WHERE id=? AND studentId=?';
export const plans = new Hono<ApiEnv>();
plans.get('/:studentId/plans', read, async c => {
  const db = c.env.DB, id = c.req.param('studentId');
  await assertStudent(db, c.get('account'), id);
  const [rows, logs] = await db.batch<Plan & Log>([
    db.prepare('SELECT * FROM memorization_plans WHERE studentId=? ORDER BY archived,createdAt DESC,id LIMIT 200').bind(id),
    db.prepare('SELECT p.id,p.planId,p.amount,p.itemIds,p.versesCount,p.note,p.createdAt,u.fullName AS recorderName' +
      ' FROM memorization_progress p JOIN memorization_plans m ON m.id=p.planId JOIN users u ON u.id=p.recordedById' +
      ' WHERE m.studentId=? ORDER BY p.createdAt DESC,p.id LIMIT 500').bind(id),
  ]);
  const groups = new Map<string, unknown[]>();
  for (const row of logs.results) {
    const group = groups.get(row.planId) ?? [];
    group.push({ ...row, itemIds: JSON.parse(row.itemIds ?? '[]') });
    groups.set(row.planId, group);
  }
  return c.json(rows.results.map(row => ({ ...publicPlan(row), logs: groups.get(row.id) ?? [] })));
});

plans.post('/:studentId/plans', write, limit, async c => {
  const { DB: db } = c.env, id = c.req.param('studentId'), actor = c.get('account');
  await assertStudent(db, actor, id);
  const input = planInput(await jsonBody(c.req.raw));
  const row = await db.prepare('INSERT INTO memorization_plans (id,studentId,createdById,title,unit,period,target,dueAt,scope)' +
    ' VALUES (?,?,?,?,?,?,?,?,?) RETURNING *')
    .bind(crypto.randomUUID(), id, actor.id, input.title, input.unit, input.period, input.target, input.dueAt, input.scope).first<Plan>();
  return c.json(publicPlan(row!), 201);
});

plans.patch('/:studentId/plans/:id', write, limit, async c => {
  const { DB: db } = c.env, { id, studentId } = c.req.param();
  await assertStudent(db, c.get('account'), studentId);
  const input = planInput(await jsonBody(c.req.raw));
  const sameScope = ['items', 'surah', 'from', 'to']
    .map(key => "json_extract(scope,'$." + key + "') IS json_extract(?,'$." + key + "')").join(' AND ');
  const [updated, current] = await db.batch<Plan>([
    db.prepare('UPDATE memorization_plans SET title=?,unit=?,period=?,target=?,dueAt=?,scope=?,archived=coalesce(?,archived)' +
      " WHERE id=? AND studentId=? AND completed<=? AND (completed=0 OR (unit=? AND " + sameScope + ")) RETURNING *")
      .bind(input.title, input.unit, input.period, input.target, input.dueAt, input.scope, input.archived, id, studentId, input.target, input.unit, input.scope, input.scope, input.scope, input.scope),
    db.prepare(select).bind(id, studentId),
  ]);
  if (!current.results[0]) throw notFound();
  if (!updated.results[0]) throw badRequest('لا يمكن تعديل نطاق أو وحدة الخطة بعد تسجيل الإنجاز، أو خفض الهدف دون الإنجاز');
  return c.json(publicPlan(updated.results[0]));
});

plans.post('/:studentId/plans/:id/progress', write, limit, async c => {
  const { DB: db } = c.env, { id, studentId } = c.req.param(), actor = c.get('account');
  await assertStudent(db, actor, studentId);
  const body = await jsonBody(c.req.raw);
  const { requestId, note, versesCount } = body;
  if (typeof requestId !== 'string' || !uuid.test(requestId) || (note !== undefined && (typeof note !== 'string' || note.length > 500)) ||
      (versesCount !== undefined && (typeof versesCount !== 'number' || !Number.isInteger(versesCount) || versesCount < 0 || versesCount > 6236))) throw badRequest();
  const current = await db.prepare(select).bind(id, studentId).first<Plan>();
  if (!current) throw notFound();
  const prior = db.prepare('SELECT id FROM memorization_progress WHERE id=? AND planId=? AND recordedById=?').bind(requestId, id, actor.id);
  if (await prior.first()) return c.json(publicPlan(current), 201);
  const scope = JSON.parse(current.scope ?? 'null') as Scope | null;
  const items = body.itemIds ?? [];
  if (!Array.isArray(items) || items.length > 604 || items.some(item => !Number.isInteger(item))) throw badRequest();
  const scoped = scope && 'items' in scope;
  if (scoped && (!items.length || new Set(items).size !== items.length || items.some(item => !scope.items.includes(item)))) throw badRequest();
  const amount = scoped ? items.length : body.amount;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000 ||
      (scope && 'surah' in scope && !Number.isInteger(amount))) throw badRequest();
  const encoded = JSON.stringify(items);
  const [inserted, , result, replay] = await db.batch<Plan>([
    db.prepare('INSERT INTO memorization_progress (id,planId,recordedById,amount,itemIds,versesCount,note)' +
      ' SELECT ?,id,?,?,?,?,? FROM memorization_plans m WHERE id=? AND studentId=? AND scope IS ? AND unit=? AND archived=0 AND completed+?<=target' +
      ' AND (?=0 OR NOT EXISTS (SELECT 1 FROM memorization_progress p,json_each(p.itemIds) used' +
      ' JOIN json_each(?) next ON next.value=used.value WHERE p.planId=m.id)) ON CONFLICT(id) DO NOTHING')
      .bind(requestId, actor.id, amount, encoded, versesCount ?? (current.unit === 'VERSES' ? amount : 0), typeof note === 'string' ? note.trim() : '',
        id, studentId, current.scope, current.unit, amount, Number(Boolean(scoped)), encoded),
    db.prepare('UPDATE memorization_plans SET completed=completed+? WHERE id=? AND changes()=1').bind(amount, id),
    db.prepare(select).bind(id, studentId),
    prior,
  ]);
  if (!result.results[0]) throw notFound();
  if (!inserted.meta.changes && !replay.results.length) throw badRequest('الإنجاز مكرر أو خارج نطاق الخطة أو يتجاوز المتبقي');
  return c.json(publicPlan(result.results[0]), 201);
});
