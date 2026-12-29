import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { forbidden, requireAccount } from '../middleware/access.ts';
import { assignments, insertRow, pageOptions, pageResult, type Scalar } from '../repositories/query.ts';
import { roles } from '../repositories/users.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody, requiredText } from '../validators/accounts.ts';

export const announcements = new Hono<ApiEnv>();
const admins = requireAccount(['ADMIN', 'FOUNDER']);
const missing = () => new HTTPException(404, { message: 'الإعلان غير موجود' });
const source = ' FROM announcements a LEFT JOIN users u ON u.id = a.createdById';
const author = ', u.id AS authorId, u.fullName AS authorName';
type Announcement = { id: string; title: string; isPopup: number; isActive: number; popup: string | null;
  audience: string | null; expiresAt: string | null; authorId: string | null; authorName: string | null };

function withAuthor<T extends { authorId: unknown; authorName: unknown }>({ authorId, authorName, ...row }: T) {
  return { ...row, createdBy: authorId ? { id: authorId, fullName: authorName } : null };
}

function shape(row: Announcement) {
  return { ...withAuthor(row), isPopup: !!row.isPopup, isActive: !!row.isActive, popup: JSON.parse(row.popup ?? 'null'),
    audience: row.audience ? JSON.parse(row.audience) : [] };
}

function fields(body: Record<string, unknown>, create: boolean) {
  const row: Record<string, Scalar> = {};
  if (create || body.title != null) row.title = requiredText(body.title, 200).trim();
  if (body.body !== undefined) row.body = body.body == null || body.body === '' ? null : requiredText(body.body, 2000);
  if (body.link !== undefined) {
    row.link = body.link == null ? null : requiredText(body.link, 500);
    if (row.link && !/^(\/(?!\/)[A-Za-z0-9\-_/?=&.%#]*|https?:\/\/[^\s]+)$/i.test(row.link)) throw badRequest();
  }
  if (body.isActive != null) {
    if (typeof body.isActive !== 'boolean') throw badRequest();
    row.isActive = Number(body.isActive);
  }
  if (body.audience != null) {
    if (!Array.isArray(body.audience) || body.audience.some(role => typeof role !== 'string' ||
      role === 'PARENT' || !roles.includes(role))) throw badRequest();
    row.audience = JSON.stringify(body.audience);
  }
  if (body.expiresAt !== undefined) {
    const value = body.expiresAt;
    if (value === null) row.expiresAt = null;
    else {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) ||
        !Number.isFinite(Date.parse(value)) || new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)) throw badRequest();
      row.expiresAt = new Date(value).toISOString();
    }
  }
  return row;
}

function audit(db: D1Database, actor: string, id: string, title: string, operation: string) {
  return insertRow(db, 'activity_logs', { id: crypto.randomUUID(), userId: actor,
    entityId: id, entityType: 'Announcement', action: 'ANNOUNCEMENT_' + operation, summary: title });
}

async function fetchOne(db: D1Database, id: string) {
  const row = await db.prepare('SELECT a.*' + author + source + ' WHERE a.id = ?').bind(id).first<Announcement>();
  if (!row) throw missing();
  if (row.isPopup) throw forbidden();
  return row;
}

announcements.get('/active', requireAccount(), async c => {
  const { results } = await c.env.DB.prepare('SELECT a.id, a.title, a.body, a.link, a.publishedAt, a.expiresAt' +
    author + source + " WHERE a.isPopup = 0 AND a.isActive = 1 AND julianday(a.publishedAt) <= julianday('now')" +
    " AND (a.expiresAt IS NULL OR julianday(a.expiresAt) > julianday('now'))" +
    ' AND (json_array_length(a.audience) = 0 OR EXISTS (SELECT 1 FROM json_each(a.audience) WHERE value = ?))' +
    ' ORDER BY julianday(a.publishedAt) DESC, a.id LIMIT 10')
    .bind(c.get('account').role).all<Announcement>();
  return c.json(results.map(withAuthor));
});

announcements.get('/', admins, async c => {
  const query = c.req.query();
  const { page, limit, offset } = pageOptions(query);
  const search = query.search?.trim();
  const args: Scalar[] = [];
  let where = ' WHERE a.isPopup = 0';
  if (query.isActive !== undefined) {
    where += ' AND a.isActive = ?';
    args.push(Number(query.isActive === 'true'));
  }
  if (search) {
    where += ' AND (instr(lower(a.title), lower(?)) > 0 OR instr(lower(a.body), lower(?)) > 0)';
    args.push(search, search);
  }
  const db = c.env.DB;
  const [items, count] = await db.batch<Announcement & { total: number }>([
    db.prepare('SELECT a.*' + author + source + where + ' ORDER BY julianday(a.publishedAt) DESC, a.id LIMIT ? OFFSET ?')
      .bind(...args, limit, offset),
    db.prepare('SELECT count(*) AS total' + source + where).bind(...args),
  ]);
  const now = Date.now();
  return c.json(pageResult(items.results.map(row => ({ ...shape(row), isExpired: !!row.expiresAt && Date.parse(row.expiresAt) <= now })),
    count.results[0].total, page, limit));
});

announcements.post('/', admins, async c => {
  const data = fields(await jsonBody(c.req.raw), true);
  const id = crypto.randomUUID();
  const db = c.env.DB;
  const actor = c.get('account').id;
  await db.batch([
    insertRow(db, 'announcements', { ...data, id, createdById: actor, updatedAt: new Date().toISOString() }),
    audit(db, actor, id, String(data.title), 'CREATE'),
  ]);
  return c.json(shape(await fetchOne(db, id)), 201);
});

announcements.patch('/:id', admins, async c => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const current = await fetchOne(db, id);
  const data = { ...fields(await jsonBody(c.req.raw), false), updatedAt: new Date().toISOString() };
  const [result] = await db.batch([
    db.prepare('UPDATE announcements SET ' + assignments(data) + ' WHERE id = ? AND isPopup = 0')
      .bind(...Object.values(data), id),
    db.prepare("INSERT INTO activity_logs (id, userId, entityId, entityType, action, summary) " +
      "SELECT ?, ?, id, 'Announcement', 'ANNOUNCEMENT_UPDATE', title FROM announcements WHERE id = ? AND isPopup = 0")
      .bind(crypto.randomUUID(), c.get('account').id, current.id),
  ]);
  if (!result.meta.changes) throw missing();
  return c.json(shape(await fetchOne(db, id)));
});

announcements.delete('/:id', admins, async c => {
  const db = c.env.DB;
  const id = c.req.param('id');
  await fetchOne(db, id);
  const [, result] = await db.batch([
    db.prepare("INSERT INTO activity_logs (id, userId, entityId, entityType, action, summary) " +
      "SELECT ?, ?, id, 'Announcement', 'ANNOUNCEMENT_DELETE', title FROM announcements WHERE id = ? AND isPopup = 0")
      .bind(crypto.randomUUID(), c.get('account').id, id),
    db.prepare('DELETE FROM announcements WHERE id = ? AND isPopup = 0').bind(id),
  ]);
  if (!result.meta.changes) throw missing();
  return c.json({ message: 'تم حذف الإعلان' });
});
