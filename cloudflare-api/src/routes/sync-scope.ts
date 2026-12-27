import { Hono } from 'hono';
import { requireAccount } from '../middleware/access.ts';
import { accessibleCircleIds, studentScope } from '../repositories/school-scope.ts';
import { tokenHash } from '../services/sessions.ts';
import type { ApiEnv } from '../types/env.ts';

export const syncScope = new Hono<ApiEnv>();
export const syncWatermark = new Hono<ApiEnv>();
syncScope.get('/scope', requireAccount(), async c => {
  const account = c.get('account');
  const db = c.env.DB;
  const ids = await accessibleCircleIds(db, account);
  const scoped = await studentScope(db, account);
  const [circles, students] = await db.batch([
    db.prepare('SELECT id FROM circles WHERE deletedAt IS NULL AND (? IS NULL OR id IN (SELECT value FROM json_each(?))) ORDER BY id')
      .bind(ids === null ? null : 1, JSON.stringify(ids)),
    db.prepare('SELECT s.id,s.circleId FROM students s WHERE s.deletedAt IS NULL AND ' + scoped.sql + ' ORDER BY s.id')
      .bind(...scoped.args),
  ]);
  const scopeVersion = await tokenHash(JSON.stringify({ role: account.role, circles: circles.results, students: students.results }));
  return c.json({ version: 1, accountId: account.id, scopeVersion });
});
syncWatermark.get('/watermark', requireAccount(), async c => {
  const cursor = await c.env.DB.prepare('SELECT CAST(COALESCE(max(seq),0) AS TEXT) AS cursor FROM sync_changes').first<string>('cursor');
  return c.json({ cursor: cursor ?? '0' });
});
