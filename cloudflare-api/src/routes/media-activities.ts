import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { bodyLimit } from 'hono/body-limit';
import { requireAccount } from '../middleware/access.ts';
import { notFound } from '../repositories/school-scope.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody, requiredText } from '../validators/accounts.ts';

const types = ['REPORT_FILLING', 'PHOTOGRAPHY', 'PUBLISHING', 'EDITING', 'DESIGN'];
type Row = { createdBy: string; deletedAt: string | null };
const projection = "SELECT a.*,json_object('fullName',u.fullName) AS createdBy FROM media_activities a JOIN users u ON u.id=a.createdById";
const response = ({ createdBy, deletedAt: _deleted, ...row }: Row) => ({ ...row, createdBy: JSON.parse(createdBy) });

function activityFields(value: unknown, revision = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw badRequest();
  const { type, title, description, activityDate, workUrl } = value as Record<string, unknown>;
  if (typeof type !== 'string' || !types.includes(type) || typeof title !== 'string' || typeof description !== 'string' ||
      typeof activityDate !== 'string' || !Number.isFinite(Date.parse(activityDate)) || (workUrl != null && typeof workUrl !== 'string')) throw badRequest();
  const url = (revision ? workUrl : workUrl?.trim()) || null;
  if (url && !revision) {
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || /[\u0000-\u0020]/.test(url)) throw badRequest();
    } catch { throw badRequest('الرابط يجب أن يستخدم HTTP أو HTTPS'); }
  }
  return [type, revision ? title : requiredText(title.trim(), 16000), revision ? description : requiredText(description.trim(), 65536),
    new Date(activityDate).toISOString(), url];
}
function dateQuery(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value) throw badRequest();
  return value;
}

export const mediaActivities = new Hono<ApiEnv>();
mediaActivities.use('*', requireAccount(['ADMIN', 'SUPERVISOR']));
const inputLimit = bodyLimit({ maxSize: 262144 });

mediaActivities.get('/', async c => {
  const { from, to } = c.req.query();
  if (from && to && from > to) throw badRequest();
  const conditions = ' WHERE a.deletedAt IS NULL' + (from ? ' AND julianday(a.activityDate)>=julianday(?)' : '') +
    (to ? ' AND julianday(a.activityDate)<=julianday(?)' : '');
  const { results } = await c.env.DB.prepare(projection + conditions + ' ORDER BY julianday(a.activityDate) DESC,a.createdAt DESC,a.id' +
    (!from && !to ? ' LIMIT 500' : '')).bind(...[from, to].filter(Boolean).map(dateQuery)).all<Row>();
  return c.json(results.map(response));
});
mediaActivities.post('/', inputLimit, async c => {
  const fields = activityFields(await jsonBody(c.req.raw));
  const id = crypto.randomUUID();
  const db = c.env.DB;
  const [, result] = await db.batch<Row>([
    db.prepare('INSERT INTO media_activities (id,type,title,description,activityDate,workUrl,createdById) VALUES (?,?,?,?,?,?,?)')
      .bind(id, ...fields, c.get('account').id),
    db.prepare(projection + ' WHERE a.id=?').bind(id),
  ]);
  return c.json(response(result.results[0]), 201);
});
mediaActivities.patch('/:id', inputLimit, async c => {
  const id = c.req.param('id'), db = c.env.DB, body = await jsonBody(c.req.raw);
  const previous = activityFields(body.previous, true), data = activityFields(body);
  const [updated, result] = await db.batch<Row>([
    db.prepare('UPDATE media_activities SET type=?,title=?,description=?,activityDate=?,workUrl=? WHERE id=? AND deletedAt IS NULL' +
      ' AND type=? AND title=? AND description=? AND julianday(activityDate)=julianday(?) AND workUrl IS ?')
      .bind(...data, id, ...previous),
    db.prepare(projection + ' WHERE a.id=?').bind(id),
  ]);
  if (!updated.meta.changes) throw new HTTPException(409, { message: 'تغيّر النشاط أو حُذف من جهاز آخر؛ راجع النسخة الحديثة قبل التعديل' });
  return c.json(response(result.results[0]));
});
mediaActivities.delete('/:id', async c => {
  const { results } = await c.env.DB.prepare('UPDATE media_activities SET deletedAt=? WHERE id=? AND deletedAt IS NULL RETURNING *')
    .bind(new Date().toISOString(), c.req.param('id')).all<{ deletedAt: string | null }>();
  if (!results.length) throw notFound();
  const { deletedAt: _deleted, ...row } = results[0];
  return c.json(row);
});
