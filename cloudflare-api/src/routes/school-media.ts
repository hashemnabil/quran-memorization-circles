import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { sign, verify } from 'hono/jwt';
import { requireAccount } from '../middleware/access.ts';
import { bySession } from '../repositories/accounts.ts';
import { insertRow } from '../repositories/query.ts';
import { notFound } from '../repositories/school-scope.ts';
import { mediaUpload, readStoredMedia } from '../services/media-storage.ts';
import type { ApiEnv, Bindings } from '../types/env.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';

export const schoolMedia = new Hono<ApiEnv>();
const admin = requireAccount(['ADMIN', 'FOUNDER']);
const maxSize = 10 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Medium = { id: string; name: string; mime: string; published: number; storage: string; objectKey: string; updatedAt: string };
function idValue(value: string) {
  if (!uuid.test(value)) throw badRequest();
  return value.toLowerCase();
}

function signingKey(env: Bindings) {
  if (!env.MEDIA_LINK_SECRET || env.MEDIA_LINK_SECRET === env.JWT_ACCESS_SECRET) {
    throw new HTTPException(503, { message: 'روابط الملفات الموقعة غير مهيأة' });
  }
  return env.MEDIA_LINK_SECRET;
}

async function lookup(db: D1Database, id: string, publicOnly: boolean) {
  const row = await db.prepare('SELECT * FROM school_media WHERE id = ? AND deletedAt IS NULL' +
    (publicOnly ? ' AND published = 1' : '')).bind(id).first<Medium>();
  if (!row) throw notFound();
  return row;
}

async function send(context: Context<ApiEnv>, item: Medium, publicOnly: boolean) {
  const thumbnail = publicOnly && context.req.query('size') === 'thumb';
  const cache = publicOnly && item.mime.startsWith('image/') ? 'public, max-age=0, must-revalidate' : 'private, no-store';
  const headers: Record<string, string> = { 'Cache-Control': cache, 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff' };
  if (cache.startsWith('public')) {
    const etag = '"school-' + item.id + '-' + new Date(item.updatedAt).getTime() + '-' + (thumbnail ? 'thumb' : 'full') + '"';
    headers.ETag = 'W/' + etag;
    const matches = context.req.header('If-None-Match')?.split(',').some(candidate =>
      candidate.trim() === '*' || candidate.trim().replace(/^W\//, '') === etag);
    if (matches) return context.body(null, 304, headers);
  }
  const stored = await readStoredMedia(context.env.SCHOOL_STORAGE, item.storage, item.objectKey,
    publicOnly ? context.env.CLOUDINARY_CLOUD_NAME : undefined, thumbnail && item.mime === 'image/webp');
  if (stored.location) return context.body(null, 302, { ...headers, Location: stored.location });
  if (!stored.file) throw notFound();
  const mime = stored.thumbnail ? 'image/webp' : item.mime;
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf', 'video/mp4'].includes(mime)) throw notFound();
  if (mime === 'application/pdf') {
    headers['Content-Disposition'] = "attachment; filename=\"document.pdf\"; filename*=UTF-8''" +
      encodeURIComponent(item.name).replace(/['()]/g, character => '%' + character.charCodeAt(0).toString(16));
  }
  return context.body(stored.file.body, 200, { ...headers, 'Content-Type': mime });
}

schoolMedia.get('/files/:id', async c => send(c, await lookup(c.env.DB, idValue(c.req.param('id')), true), true));

schoolMedia.get('/signed/:id', async c => {
  const id = idValue(c.req.param('id'));
  const token = c.req.query('token');
  if (!token || token.length > 2048) throw notFound();
  const key = signingKey(c.env);
  const claims = await verify(token, key, 'HS256').catch(() => null);
  if (!claims || claims.aud !== 'school-private-media' || claims.sub !== id ||
    typeof claims.userId !== 'string' || typeof claims.sid !== 'string' || typeof claims.exp !== 'number') throw notFound();
  const user = await bySession(c.env.DB, claims.userId, claims.sid);
  if (!user || user.mustChangePassword || !['ADMIN', 'FOUNDER'].includes(user.role)) throw notFound();
  return send(c, await lookup(c.env.DB, id, false), false);
});

schoolMedia.use('/manage/*', admin);
schoolMedia.get('/manage', async c => {
  const query = (c.req.query('q') ?? '').trim();
  if (query.length > 160) throw badRequest();
  const { results } = await c.env.DB.prepare('SELECT id,name,alt,mime,size,published FROM school_media WHERE deletedAt IS NULL' +
    " AND (? = '' OR instr(lower(name),lower(?)) > 0 OR instr(lower(alt),lower(?)) > 0)" +
    ' ORDER BY createdAt DESC,id LIMIT 200').bind(query, query, query).all<{ published: number }>();
  return c.json(results.map(row => ({ ...row, published: !!row.published })));
});
schoolMedia.post('/manage', bodyLimit({ maxSize: maxSize + 65536 }), async c => {
  const file = await mediaUpload(c.req.raw, maxSize, true);
  const id = crypto.randomUUID();
  const objectKey = id + '.' + file.extension;
  const name = file.name || objectKey;
  const size = file.bytes.length;
  await c.env.SCHOOL_STORAGE.put(objectKey, file.bytes, { httpMetadata: { contentType: file.mime } });
  await insertRow(c.env.DB, 'school_media', { id, objectKey, name, mime: file.mime, size,
    storage: 'r2', updatedAt: new Date().toISOString() }).run();
  return c.json({ id, name, alt: '', mime: file.mime, size, published: false }, 201);
});
schoolMedia.patch('/manage/:id', bodyLimit({ maxSize: 4096 }), async c => {
  const id = idValue(c.req.param('id'));
  const path = '/api/school-media/files/' + id;
  const body = await jsonBody(c.req.raw);
  if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 180 ||
      typeof body.alt !== 'string' || body.alt.trim().length > 180 || typeof body.published !== 'boolean') throw badRequest();
  const [updated, exists] = await c.env.DB.batch([
    c.env.DB.prepare('UPDATE school_media SET name = ?,alt = ?,published = ?,updatedAt = ? WHERE id = ? AND deletedAt IS NULL AND' +
      " (? = 1 OR (NOT EXISTS (SELECT 1 FROM school_content s WHERE imageUrl = ? OR resourceUrl = ? OR EXISTS" +
      " (SELECT 1 FROM json_each(s.images) WHERE value = ?)) AND NOT EXISTS (SELECT 1 FROM school_site_configuration b WHERE" +
      " json_extract(b.draft, '$.logoMediaId') = ? OR json_extract(b.draft, '$.heroMediaId') = ? OR" +
      " json_extract(b.published, '$.logoMediaId') = ? OR json_extract(b.published, '$.heroMediaId') = ?)))")
      .bind(body.name.trim(), body.alt.trim(), Number(body.published), new Date().toISOString(), id, Number(body.published),
        path, path, path, id, id, id, id),
    c.env.DB.prepare('SELECT id FROM school_media WHERE id = ? AND deletedAt IS NULL').bind(id),
  ]);
  if (updated.meta.changes) return c.json({ id });
  if (!exists.results.length) throw notFound();
  throw new HTTPException(409, { message: 'Remove website references before unpublishing this file' });
});
schoolMedia.get('/manage/:id/file', async c => send(c, await lookup(c.env.DB, idValue(c.req.param('id')), false), false));
schoolMedia.post('/manage/:id/signed-link', async c => {
  const id = idValue(c.req.param('id'));
  const item = await lookup(c.env.DB, id, false);
  if (item.storage !== 'r2') throw new HTTPException(503, { message: 'الملف يحتاج إلى نقل موثّق' });
  const exp = Math.floor(Date.now() / 1000) + 120;
  const token = await sign({ sub: id, aud: 'school-private-media', userId: c.get('account').id,
    sid: c.get('sessionId'), exp }, signingKey(c.env), 'HS256');
  const url = new URL('/api/school-media/signed/' + id, c.req.url);
  url.searchParams.set('token', token);
  return c.json({ url: url.href, expiresAt: new Date(exp * 1000).toISOString() }, 201);
});
