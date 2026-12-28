import { HTTPException } from 'hono/http-exception';
import { tokenHash } from '../services/sessions.ts';
import type { Database } from '../db/compat.ts';

export async function credentialLimit(db: Database, ip = 'local', identity: string) {
  const duration = 900;
  const now = Math.floor(Date.now() / 1000);
  const window = Math.floor(now / duration);
  const keys = await Promise.all([tokenHash('ip:' + ip), tokenHash('identity:' + ip + ':' + identity)]);
  const increment = `INSERT INTO login_limits (key, window, attempts) VALUES (?, ?, 1)
    ON CONFLICT (key) DO UPDATE SET attempts = MIN(101, CASE WHEN window = excluded.window THEN attempts + 1 ELSE 1 END),
      window = excluded.window RETURNING attempts`;
  const attempts = await db.batch<{ attempts: number }>(keys.map(key => db.prepare<{ attempts: number }>(increment).bind(key, window)));
  if (attempts.some(result => result.results[0].attempts === 1)) {
    await db.prepare('DELETE FROM login_limits WHERE window < ?').bind(window - 2).run();
  }
  if (attempts[0].results[0].attempts > 100 || attempts[1].results[0].attempts > 8) {
    throw new HTTPException(429, { message: 'محاولات كثيرة، حاول لاحقًا', res: new Response(null, {
      status: 429, headers: { 'Retry-After': String(duration - now % duration) },
    }) });
  }
  return {
    async release() {
      // A failed counter update after issuing a session must not hide that session from the client.
      try {
        await db.prepare('UPDATE login_limits SET attempts = MAX(0, attempts - 1) WHERE window = ? AND key IN (?, ?)')
          .bind(window, ...keys).run();
      } catch {
        // The window expires automatically.
      }
    },
  };
}
