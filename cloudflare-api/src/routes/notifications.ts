import { bodyLimit } from 'hono/body-limit';
import { broadcast, recipientDirectory } from '../repositories/notification-broadcast.ts';
import { deliverNotices } from '../services/realtime-delivery.ts';
import { Hono } from 'hono';
import { requireAccount } from '../middleware/access.ts';
import { pageOptions, pageResult } from '../repositories/query.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';

export const notifications = new Hono<ApiEnv>();
export const activityPrivacy = new Hono<ApiEnv>();
const types = ['TRANSFER_REQUEST', 'TRANSFER_DECISION', 'SUSPENSION_REQUEST', 'SUSPENSION_DECISION', 'EXAM_REQUEST',
  'EXAM_SCHEDULED', 'EXAM_RESULT', 'SUPPORT_TICKET', 'SUPPORT_REPLY', 'CHAT_MESSAGE', 'ATTENDANCE', 'ANNOUNCEMENT', 'PREPARATION', 'COURSE', 'SYSTEM'];
const unreadSql = 'SELECT count(*) AS count FROM notifications WHERE userId = ? AND isRead = 0';
type Notice = { userId: string; id: string; isRead: number; data: string | null; count: number };
export const noticeResponse = (row: Notice) => ({ ...row, isRead: !!row.isRead, data: JSON.parse(row.data ?? 'null') });

notifications.use('*', requireAccount());
notifications.get('/recipients', requireAccount(['ADMIN']), async c => c.json(await recipientDirectory(c.env.DB)));
notifications.post('/broadcast', requireAccount(['ADMIN']), bodyLimit({ maxSize: 262144 }), async c => {
  const notices = await broadcast(c.env.DB, c.get('account').id, await jsonBody(c.req.raw));
  deliverNotices(c, notices);
  return c.json({ recipientCount: notices.length }, 201);
});
notifications.delete('/:id', async c => {
  await c.env.DB.prepare('DELETE FROM notifications WHERE id=? AND userId=?').bind(c.req.param('id'), c.get('account').id).run();
  return c.json({ message: 'تم حذف الإشعار' });
});
notifications.get('/', async c => {
  const query = c.req.query();
  if (query.type && !types.includes(query.type)) throw badRequest();
  const { page, limit, offset } = pageOptions(query);
  const db = c.env.DB;
  const id = c.get('account').id;
  const args = query.type ? [id, query.type] : [id];
  const scope = ' FROM notifications WHERE userId = ?' + (query.unreadOnly === 'true' ? ' AND isRead = 0' : '') +
    (query.type ? ' AND type = ?' : '');
  const [rows, count, unread] = await db.batch<Notice>([
    db.prepare('SELECT *' + scope + ' ORDER BY createdAt DESC,id LIMIT ? OFFSET ?').bind(...args, limit, offset),
    db.prepare('SELECT count(*) AS count' + scope).bind(...args),
    db.prepare(unreadSql).bind(id),
  ]);
  return c.json({ ...pageResult(rows.results.map(noticeResponse), count.results[0].count, page, limit), unreadCount: unread.results[0].count });
});
notifications.get('/unread-count', async c => c.json({ count: await c.env.DB.prepare(unreadSql).bind(c.get('account').id).first<number>('count') ?? 0 }));
notifications.patch('/read-all', async c => {
  await c.env.DB.prepare('UPDATE notifications SET isRead = 1,readAt = ? WHERE userId = ? AND isRead = 0')
    .bind(new Date().toISOString(), c.get('account').id).run();
  return c.json({ count: 0 });
});
notifications.patch('/:id/read', async c => {
  const id = c.get('account').id;
  const db = c.env.DB;
  const [, unread] = await db.batch<{ count: number }>([
    db.prepare('UPDATE notifications SET isRead = 1,readAt = ? WHERE id = ? AND userId = ? AND isRead = 0')
      .bind(new Date().toISOString(), c.req.param('id'), id),
    db.prepare(unreadSql).bind(id),
  ]);
  return c.json({ count: unread.results[0].count });
});

activityPrivacy.use('*', requireAccount());
activityPrivacy.get('/privacy', async c => {
  const hidden = await c.env.DB.prepare('SELECT hidden FROM user_activity WHERE userId = ?').bind(c.get('account').id).first<number>('hidden');
  return c.json({ hidden: !!hidden });
});
activityPrivacy.patch('/privacy', async c => {
  const { hidden } = await jsonBody(c.req.raw);
  if (typeof hidden !== 'boolean') throw badRequest('خيار الخصوصية غير صالح');
  await c.env.DB.prepare('INSERT INTO user_activity (userId,hidden) VALUES (?,?) ON CONFLICT(userId) DO UPDATE SET hidden = excluded.hidden')
    .bind(c.get('account').id, Number(hidden)).run();
  return c.json({ hidden });
});
