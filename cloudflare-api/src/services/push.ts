import { sign } from 'hono/jwt';
import type { Bindings } from '../types/env.ts';

const google = 'https://oauth2.googleapis.com/token';
export const validAndroidChannel = (value: unknown): value is string => typeof value === 'string' &&
  (/^school-general-(default|silent|calm|electronic|clear|custom)-v[12](-[a-f0-9]{12})?$/.test(value) ||
    /^school-general-(default|silent|calm|electronic|clear|school|soft|bright|pulse)-v3-b[01]$/.test(value) ||
    /^school-general-custom-v3-[a-f0-9]{12}-b[01]$/.test(value));

export function fcmReady(env: Bindings) {
  return env.PUSH_ENABLED === 'true' && !!(env.FCM_PROJECT_ID && env.FCM_CLIENT_EMAIL && env.FCM_PRIVATE_KEY);
}

export class DeliveryError extends Error {
  readonly code: string;
  readonly invalidToken: boolean;
  constructor(code: string, invalidToken = false) {
    super(code);
    this.code = code;
    this.invalidToken = invalidToken;
  }
}

type Job = { id: string; deviceId: string; notificationId: string; userId: string; token: string;
  hidePreview: number; notificationChannelId: string | null; title: string; body: string | null;
  link: string | null; attempts: number; leaseId: string };

class Fcm {
  private access?: { token: string; expires: number };
  private readonly env: Bindings;
  constructor(env: Bindings) { this.env = env; }

  private async bearer() {
    if (this.access && this.access.expires > Date.now()) return this.access.token;
    const pem = this.env.FCM_PRIVATE_KEY!.replace(/\\n/g, '\n')
      .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
    const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), char => char.charCodeAt(0)),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    const now = Math.floor(Date.now() / 1000);
    const assertion = await sign({ iss: this.env.FCM_CLIENT_EMAIL!, scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: google, iat: now, exp: now + 3600 }, key, 'RS256');
    const response = await fetch(google, { method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
    if (!response.ok) throw new DeliveryError('GOOGLE_AUTH_' + response.status);
    const token = await response.json<{ access_token?: string; expires_in?: number }>();
    if (!token.access_token) throw new DeliveryError('GOOGLE_AUTH_INVALID');
    this.access = { token: token.access_token, expires: Date.now() + Math.min(3300, token.expires_in ?? 3300) * 1000 };
    return this.access.token;
  }

  async send(job: Job) {
    const show = this.env.PUSH_INCLUDE_CONTENT === 'true' && !job.hidePreview;
    const channel = validAndroidChannel(job.notificationChannelId) ? job.notificationChannelId : 'halaqat-updates';
    const mode = channel.split('-')[2];
    const sound = mode === 'silent' ? undefined :
      ['calm', 'electronic', 'clear', 'school', 'soft', 'bright', 'pulse'].includes(mode) ? 'school_' + mode : 'default';
    const response = await fetch('https://fcm.googleapis.com/v1/projects/' +
      encodeURIComponent(this.env.FCM_PROJECT_ID!) + '/messages:send', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + await this.bearer(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { token: job.token, notification: {
        title: show ? job.title.slice(0, 150) : 'حلقات القرآن',
        body: show ? (job.body ?? 'لديك إشعار جديد').slice(0, 400) : 'لديك إشعار جديد، افتح التطبيق للاطلاع عليه',
      }, data: { notificationId: job.notificationId, accountId: job.userId,
        link: job.link && /^\/(?!\/)[a-zA-Z0-9/_?=&%-]*$/.test(job.link) ? job.link : '/notifications' },
        android: { priority: 'HIGH', ttl: '86400s',
          notification: { channel_id: channel, tag: job.notificationId, sound, icon: 'ic_stat_halaqat',
            ...(channel.includes('-v3-') ? { default_vibrate_timings: false,
              vibrate_timings: channel.endsWith('-b1') ? ['0s', '0.14s'] : ['0s', '0s'] } : {}) },
        },
      } }),
    });
    if (response.ok) return;
    if (response.status === 401) this.access = undefined;
    const result = await response.json<{ error?: { details?: { errorCode?: string }[] } }>().catch(() => null);
    const invalid = result?.error?.details?.some(detail => detail.errorCode === 'UNREGISTERED') ?? false;
    throw new DeliveryError(invalid ? 'UNREGISTERED' : 'FCM_' + response.status, invalid);
  }
}

const due = "julianday(nextAttemptAt) <= julianday('now') AND status IN ('PENDING','SENDING')";
const eligible = "n.isRead = 0 AND u.isActive = 1 AND u.deletedAt IS NULL AND u.role NOT IN ('PARENT','EXAM_COMMITTEE')";
const deviceJoin = " JOIN push_devices d ON d.id = p.deviceId JOIN notifications n ON n.id = p.notificationId" +
  ' JOIN users u ON u.id = n.userId';
const deviceScope = "d.enabled = 1 AND d.userId = n.userId AND d.platform = 'android' AND " + eligible;

export async function drainFcm(env: Bindings, deliver?: (job: Job) => Promise<void>) {
  if (!fcmReady(env)) return;
  const db = env.DB;
  const provider = new Fcm(env);
  const send = deliver ?? (job => provider.send(job));
  const now = new Date();
  const sql = "SELECT n.id FROM notifications n JOIN users u ON u.id=n.userId WHERE n.pushQueuedAt IS NULL AND " +
    eligible + " AND julianday(n.createdAt) >= julianday('now','-1 day')" +
    " AND EXISTS (SELECT 1 FROM push_devices z WHERE z.userId=n.userId AND z.platform='android' AND z.enabled=1" +
    " AND julianday(z.createdAt)<=julianday(n.createdAt)) ORDER BY n.createdAt,n.id LIMIT 100";
  await db.batch([
    db.prepare('INSERT INTO push_deliveries (id,notificationId,deviceId)' +
      " SELECT lower(hex(randomblob(16))),n.id,d.id FROM notifications n JOIN push_devices d ON d.userId=n.userId" +
      " WHERE d.platform='android' AND d.enabled=1 AND julianday(d.createdAt)<=julianday(n.createdAt) AND n.id IN (" +
      sql + ') ON CONFLICT(notificationId,deviceId) DO NOTHING'),
    db.prepare('UPDATE notifications SET pushQueuedAt = ? WHERE id IN (' + sql + ')').bind(now.toISOString()),
  ]);
  const { results } = await db.prepare("SELECT id FROM push_deliveries WHERE deviceId IN (SELECT id FROM push_devices WHERE platform='android') AND " + due +
    ' ORDER BY nextAttemptAt,id LIMIT 25').all<{ id: string }>();
  for (const { id } of results) {
    const lease = crypto.randomUUID();
    const [claimed, payload] = await db.batch<Job>([
      db.prepare("UPDATE push_deliveries SET leaseId=?,status='SENDING',attempts=attempts+1,nextAttemptAt=? WHERE id=? AND " + due)
        .bind(lease, new Date(Date.now() + 60000).toISOString(), id),
      db.prepare('SELECT p.*,d.token,d.hidePreview,d.notificationChannelId,n.userId,n.title,n.body,n.link FROM push_deliveries p' +
        deviceJoin + ' WHERE p.id=? AND p.leaseId=? AND ' + deviceScope).bind(id, lease),
    ]);
    if (!claimed.meta.changes) continue;
    const job = payload.results[0];
    if (!job) {
      await db.prepare("UPDATE push_deliveries SET status='SKIPPED',leaseId=NULL WHERE id=? AND leaseId=?").bind(id, lease).run();
      continue;
    }
    // An account switch or a read operation invalidates the send immediately before provider I/O.
    if (!await db.prepare('SELECT 1 AS ready FROM push_deliveries p' + deviceJoin +
        ' WHERE p.id=? AND p.leaseId=? AND d.token=? AND ' + deviceScope).bind(id, lease, job.token).first()) continue;
    try {
      await send(job);
      await db.prepare("UPDATE push_deliveries SET status='SENT',lastError=NULL,leaseId=NULL WHERE id=? AND leaseId=?")
        .bind(id, lease).run();
    } catch (error) {
      const invalid = error instanceof DeliveryError && error.invalidToken;
      await db.batch([
        db.prepare("UPDATE push_deliveries SET status=?,lastError=?,leaseId=NULL,nextAttemptAt=? WHERE id=? AND leaseId=?")
          .bind(invalid || job.attempts >= 8 ? 'FAILED' : 'PENDING', error instanceof DeliveryError ? error.code : 'DELIVERY_UNAVAILABLE',
            new Date(Date.now() + Math.min(3600000, 15000 * 2 ** (job.attempts - 1))).toISOString(), id, lease),
        ...(invalid ? [db.prepare('UPDATE push_devices SET enabled=0 WHERE id=? AND token=? AND userId=? AND changes()=1')
          .bind(job.deviceId, job.token, job.userId)] : []),
      ]);
    }
  }
}
