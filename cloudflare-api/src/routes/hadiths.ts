import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireAccount } from '../middleware/access.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody, requiredText } from '../validators/accounts.ts';

const groups = ['faith', 'worship', 'quran', 'manners', 'family', 'charity', 'dua', 'patience', 'trust', 'daily', 'dealings'];
const field = (value: unknown, max: number) => requiredText(typeof value === 'string' ? value.trim() : value, max);
export const hadiths = new Hono<ApiEnv>();
hadiths.get('/', requireAccount(), async c => c.json((await c.env.DB.prepare('SELECT * FROM hadiths ORDER BY createdAt DESC,id DESC').all()).results));
hadiths.post('/', requireAccount(['ADMIN', 'FOUNDER']), bodyLimit({ maxSize: 65536 }), async c => {
  const body = await jsonBody(c.req.raw);
  if (typeof body.group !== 'string' || !groups.includes(body.group)) throw badRequest();
  const row = await c.env.DB.prepare('INSERT INTO hadiths (id,"group",title,quote,narrator,source,meaning) VALUES (?,?,?,?,?,?,?) RETURNING *')
    .bind(crypto.randomUUID(), body.group, field(body.title, 120), field(body.quote, 10000),
      field(body.narrator, 160), field(body.source, 200), field(body.meaning, 5000)).first();
  return c.json(row, 201);
});
