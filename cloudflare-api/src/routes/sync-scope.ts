import { Hono } from 'hono';
import { requireAccount } from '../middleware/access.ts';
import { legacyChanges, readChanges, readScope, snapshot, watermark } from '../repositories/sync-read.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';
import { replayAttendance } from '../services/sync-replay.ts';
import { bodyLimit } from 'hono/body-limit';

export const syncScope = new Hono<ApiEnv>();
export const syncWatermark = new Hono<ApiEnv>();
const auth = requireAccount();

function pageSize(input: string | undefined, strictlyDigits = false) {
  if (strictlyDigits && input !== undefined && !/^\d+$/.test(input)) throw badRequest();
  const size = Number(input ?? '200');
  if (!Number.isInteger(size) || size < 1 || size > 200) throw badRequest('حجم الصفحة غير صالح');
  return size;
}

syncScope.get('/scope', auth, async c => c.json(await readScope(c.env.DB, c.get('account'))));
syncScope.get('/snapshot', auth, async c => c.json(await snapshot(c.env.DB, c.get('account'), c.req.query('cursor'), pageSize(c.req.query('limit')))));
syncScope.get('/changes', auth, async c => {
  const since = c.req.query('since') ?? '0';
  if (!/^(0|[1-9]\d*)$/.test(since) || since.length > 19 || BigInt(since) > 9223372036854775807n) {
    throw badRequest('مؤشر المزامنة غير صالح');
  }
  return c.json(await readChanges(c.env.DB, c.get('account'), since, pageSize(c.req.query('limit'), true)));
});
syncWatermark.get('/watermark', auth, async c => c.json({ cursor: await watermark(c.env.DB) }));

syncScope.post('/push', auth, bodyLimit({ maxSize: 2097152 }), async c =>
  c.json(await replayAttendance(c.env.DB, c.get('account'), await jsonBody(c.req.raw)), 201));

export const legacySync = new Hono<ApiEnv>();
function legacyLimit(value: string | undefined) {
  const requested = Number(value ?? '200');
  return Number.isFinite(requested) ? Math.min(200, Math.max(1, Math.floor(requested))) : 200;
}

legacySync.get('/bootstrap', auth, async c => {
  const { asOfSeq: _seq, scopeVersion: _scope, ...page } =
    await snapshot(c.env.DB, c.get('account'), c.req.query('cursor'), legacyLimit(c.req.query('limit')));
  return c.json(page);
});

legacySync.get('/changes', auth, async c => c.json(await legacyChanges(c.env.DB, c.get('account'),
  c.req.query('studentCursor'), c.req.query('circleCursor'), legacyLimit(c.req.query('limit')))));
