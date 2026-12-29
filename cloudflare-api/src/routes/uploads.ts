import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireAccount } from '../middleware/access.ts';
import { assertStudent, notFound } from '../repositories/school-scope.ts';
import type { ApiEnv } from '../types/env.ts';
import { imageTypes, mediaUpload, readStoredMedia } from '../services/media-storage.ts';

export const uploads = new Hono<ApiEnv>();
const authenticated = requireAccount();
const maxSize = 5 * 1024 * 1024;
const multipart = bodyLimit({ maxSize: maxSize + 65536 });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const avatar = /^avatar-([a-zA-Z0-9_-]+)-[a-f0-9]{32}\.(png|jpe?g|webp|gif)$/;
const group = /^[a-f0-9]{32}\.(png|jpe?g|webp|gif)$/;
const publicImage = /^(?:logos\/logo|courses\/course)-[a-zA-Z0-9_-]+\.(png|jpe?g|webp|gif)$/;

function imageMime(ext: string) {
  return /^jpe?g$/.test(ext) ? 'image/jpeg' : 'image/' + ext;
}

async function membership(db: D1Database, id: string, userId: string) {
  if (!uuid.test(id)) throw notFound();
  const row = await db.prepare("SELECT m.isAdmin FROM conversation_members m JOIN conversations c ON c.id = m.conversationId" +
    " WHERE c.type = 'GROUP' AND c.id = ? AND m.userId = ? AND m.leftAt IS NULL")
    .bind(id, userId).first<{ isAdmin: number }>();
  if (!row) throw notFound();
  return row;
}

uploads.post('/avatar', authenticated, multipart, async c => {
  const actor = c.get('account');
  const file = await mediaUpload(c.req.raw, maxSize);
  const name = 'avatar-' + actor.id + '-' + crypto.randomUUID().replaceAll('-', '') + '.' + file.extension;
  await c.env.SCHOOL_STORAGE.put('personal/' + name, file.bytes, { httpMetadata: { contentType: file.mime } });
  return c.json({ url: new URL('/api/uploads/private-r2/' + name, c.req.url).href, provider: 'r2' }, 201);
});

uploads.post('/image', authenticated, multipart, async c => {
  const actor = c.get('account');
  const file = await mediaUpload(c.req.raw, maxSize);
  const key = 'courses/course-' + actor.id + '-' + crypto.randomUUID().replaceAll('-', '') + '.' + file.extension;
  await c.env.SCHOOL_STORAGE.put('public/' + key, file.bytes, { httpMetadata: { contentType: file.mime } });
  return c.json({ url: new URL('/api/uploads/public-r2/' + key, c.req.url).href, provider: 'r2' }, 201);
});

uploads.post('/group-r2/:conversationId', authenticated, multipart, async c => {
  const actor = c.get('account');
  const id = c.req.param('conversationId').toLowerCase();
  const access = await membership(c.env.DB, id, actor.id);
  if (!access.isAdmin && !['ADMIN', 'FOUNDER'].includes(actor.role)) throw notFound();
  const file = await mediaUpload(c.req.raw, maxSize);
  const name = crypto.randomUUID().replaceAll('-', '') + '.' + file.extension;
  await c.env.SCHOOL_STORAGE.put('groups/' + id + '/' + name, file.bytes, { httpMetadata: { contentType: file.mime } });
  return c.json({ url: new URL('/api/uploads/group-r2/' + id + '/' + name, c.req.url).href, provider: 'r2' }, 201);
});

uploads.get('/private-r2/:filename', authenticated, async c => {
  const actor = c.get('account');
  const filename = c.req.param('filename');
  const match = avatar.exec(filename);
  if (!match) throw notFound();
  // Match the complete path across the old and new API origins.
  const path = '/api/uploads/private-r2/' + filename;
  const db = c.env.DB;
  const student = await db.prepare('SELECT id FROM students WHERE substr(photoUrl, -length(?)) = ?')
    .bind(path, path).first<{ id: string }>();
  if (student) await assertStudent(db, actor, student.id);
  else if (match[1] !== actor.id && !await db.prepare(
    'SELECT id FROM users WHERE id = ? AND substr(avatarUrl, -length(?)) = ? AND isActive = 1 AND deletedAt IS NULL',
  ).bind(match[1], path, path).first()) throw notFound();
  const file = await c.env.SCHOOL_STORAGE.get('personal/' + filename);
  if (!file) throw notFound();
  return c.body(file.body, 200, { 'Content-Type': imageMime(match[2]), 'Cache-Control': 'private, no-store' });
});

uploads.get('/group-r2/:conversationId/:filename', authenticated, async c => {
  const id = c.req.param('conversationId').toLowerCase();
  const filename = c.req.param('filename');
  const match = group.exec(filename);
  if (!match) throw notFound();
  await membership(c.env.DB, id, c.get('account').id);
  const file = await c.env.SCHOOL_STORAGE.get('groups/' + id + '/' + filename);
  if (!file) throw notFound();
  return c.body(file.body, 200, { 'Content-Type': imageMime(match[1]), 'Cache-Control': 'private, no-store' });
});

uploads.get('/public-r2/:folder/:filename', async c => {
  const path = c.req.param('folder') + '/' + c.req.param('filename');
  const match = publicImage.exec(path);
  if (!match) throw notFound();
  const item = await readStoredMedia(c.env.SCHOOL_STORAGE, 'r2', 'public/' + path, undefined, c.req.query('size') === 'thumb');
  if (!item.file) throw notFound();
  const type = item.file.httpMetadata?.contentType ?? imageMime(match[1]);
  if (!imageTypes.includes(type)) throw notFound();
  return c.body(item.file.body, 200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=3600' });
});
