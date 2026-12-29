import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireAccount } from '../middleware/access.ts';
import { fcmReady, validAndroidChannel } from '../services/push.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';

export const push = new Hono<ApiEnv>();
push.use('*', requireAccount(), bodyLimit({ maxSize: 8192 }));
const installation = /^[\da-f-]{36}$/i;
push.get('/config', c => c.json({ android: fcmReady(c.env), ios: false }));
push.post('/devices', async c => {
  const data = await jsonBody(c.req.raw);
  const { installationId, token, platform, notificationChannelId, hidePreview } = data;
  if (typeof installationId !== 'string' || !installation.test(installationId) || typeof token !== 'string' ||
      token.length < 20 || token.length > 4096 || !['android', 'ios'].includes(String(platform)) ||
      (platform === 'ios' && !/^[a-f\d]+$/i.test(token)) ||
      (notificationChannelId !== undefined && !validAndroidChannel(notificationChannelId)) ||
      (hidePreview !== undefined && typeof hidePreview !== 'boolean')) throw badRequest();
  if (platform !== 'android' || !fcmReady(c.env)) throw badRequest('خدمة إشعارات الجوال غير مهيأة بعد');
  const db = c.env.DB;
  const user = c.get('account').id;
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE push_deliveries SET status='SKIPPED',leaseId=NULL WHERE status IN ('PENDING','SENDING') AND deviceId IN" +
      ' (SELECT id FROM push_devices WHERE (token=? AND installationId<>?) OR (installationId=? AND (userId<>? OR token<>?)))')
      .bind(token, installationId, installationId, user, token),
    db.prepare("UPDATE push_devices SET enabled=0,token='retired:' || id || ':' || ?,updatedAt=? WHERE token=? AND installationId<>?")
      .bind(crypto.randomUUID(), now, token, installationId),
    db.prepare('INSERT INTO push_devices (id,installationId,userId,platform,token,notificationChannelId,hidePreview,updatedAt)' +
      ' VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(installationId) DO UPDATE SET userId=excluded.userId,platform=excluded.platform,' +
      ' token=excluded.token,enabled=1,notificationChannelId=excluded.notificationChannelId,hidePreview=excluded.hidePreview,' +
      ' updatedAt=excluded.updatedAt,createdAt=CASE WHEN push_devices.userId<>excluded.userId OR push_devices.token<>excluded.token' +
      ' THEN excluded.updatedAt ELSE push_devices.createdAt END')
      .bind(crypto.randomUUID(), installationId, user, platform, token, notificationChannelId ?? null, Number(hidePreview ?? true), now),
  ]);
  return c.json({ registered: true }, 201);
});
push.delete('/devices', async c => {
  const { installationId } = await jsonBody(c.req.raw);
  if (typeof installationId !== 'string' || !installation.test(installationId)) throw badRequest();
  await c.env.DB.prepare('UPDATE push_devices SET enabled=0,updatedAt=? WHERE installationId=? AND userId=?')
    .bind(new Date().toISOString(), installationId, c.get('account').id).run();
  return c.json({ registered: false });
});
