import { Hono } from 'hono';
import { Client } from 'pg';
import type { ApiEnv } from '../types/env.ts';

export const healthDb = new Hono<ApiEnv>();

healthDb.get('/', async c => {
  if (!c.env.HYPERDRIVE) return c.json({ status: 'unavailable', reason: 'HYPERDRIVE binding missing' }, 503);
  const client = new Client({ connectionString: c.env.HYPERDRIVE.connectionString });
  try {
    await client.connect();
    const result = await client.query<{ ok: number }>('SELECT 1 AS ok');
    return c.json({ status: 'ok', database: 'neon', result: result.rows[0]?.ok ?? null });
  } finally {
    await client.end().catch(() => undefined);
  }
});
