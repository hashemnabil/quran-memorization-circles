import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireAccount } from '../middleware/access.ts';
import type { ApiEnv } from '../types/env.ts';
import { assignments, type Scalar } from '../repositories/query.ts';
import { mediaUpload } from '../services/media-storage.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';

const defaultName = 'مدرسة عبدالله بن عمر لتعليم القران الكريم والسنة النبوية';
const oldNames = ['مدرسة عبدالله بن عمر لتعلم القرآن الكريم والسنة النبوية', 'مدرسة عبدالله بن عمر',
  'مدرسة عبدالله بن عمر لتحفيظ القرآن الكريم', 'مدرسة عبدالله بن عمر لتحفيظ القرآن الكريم والسنة النبوية'];
const branding = { name: 150, mosqueName: 150, logoUrl: 500, address: 300, about: 2000, phone: 30, email: 254,
  facebook: 300, twitter: 300, instagram: 300, youtube: 300, telegram: 300, whatsapp: 30, website: 300 };
const donationText = { donationTitle: 150, donationDescription: 2000, donationCurrency: 12, donationMethod: 500,
  donationLink: 500, donationBankPalestine: 120, donationIslamicBank: 120, donationJawwal: 120, donationPalPay: 120 };
const amounts = ['donationGoalAmount', 'donationRaisedAmount'];
const donationKeys = ['donationsEnabled', ...amounts, ...Object.keys(donationText)];
const patchText = { ...branding, ...donationText, academicYear: 40 };
const pick = (row: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.map(key => [key, row[key]]));

function normalize(row: Record<string, Scalar>, origin: string, normalizeName = true) {
  const { name, logoUrl } = row as { name: string; logoUrl: string | null };
  const absoluteLogo = logoUrl && (/^https?:\/\//i.test(logoUrl) || logoUrl.startsWith('data:') ? logoUrl : origin + '/' + logoUrl.replace(/^\/+/, ''));
  return { ...row, name: normalizeName && oldNames.includes(name.trim()) ? defaultName : name,
    logoUrl: absoluteLogo || null, donationsEnabled: Boolean(row.donationsEnabled) };
}

function initialize(db: D1Database, now: string) {
  return db.prepare("INSERT INTO school_settings (id,name,updatedAt) VALUES ('default',?,?) ON CONFLICT(id) DO NOTHING").bind(defaultName, now);
}

async function read(db: D1Database, origin: string) {
  const [, result] = await db.batch<Record<string, Scalar>>([
    initialize(db, new Date().toISOString()), db.prepare("SELECT * FROM school_settings WHERE id='default'"),
  ]);
  return normalize(result.results[0], origin);
}

async function update(db: D1Database, actor: string, origin: string, fields: Record<string, Scalar>) {
  const now = new Date().toISOString();
  const data = { ...fields, updatedAt: now };
  const [, updated] = await db.batch<Record<string, Scalar>>([
    initialize(db, now),
    db.prepare('UPDATE school_settings SET ' + assignments(data) + " WHERE id='default' RETURNING *").bind(...Object.values(data)),
    db.prepare('INSERT INTO activity_logs (id,userId,action,summary,entityType,entityId)' +
      " VALUES (?,?,'SETTINGS_UPDATE',?,'SchoolSettings','default')").bind(crypto.randomUUID(), actor, 'تحديث إعدادات المدرسة'),
  ]);
  return normalize(updated.results[0], origin, false);
}

function patchFields(body: Record<string, unknown>) {
  const fields: Record<string, Scalar> = {};
  for (const [key, max] of Object.entries(patchText)) {
    const value = body[key];
    if (value === undefined) continue;
    if (value !== null && (typeof value !== 'string' || [...value].length > max)) throw badRequest();
    fields[key] = typeof value === 'string' && value.trim() ? value : null;
  }
  if ('name' in fields && !fields.name) fields.name = defaultName;
  if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(fields.email))) throw badRequest();
  if (fields.donationLink && !/^https?:\/\//i.test(String(fields.donationLink))) throw badRequest();
  if (body.donationsEnabled !== undefined) {
    if (typeof body.donationsEnabled !== 'boolean') throw badRequest();
    fields.donationsEnabled = Number(body.donationsEnabled);
  }
  for (const key of amounts) {
    const value = body[key];
    if (value === undefined) continue;
    const number = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
    if (value !== null && (!Number.isInteger(number) || number < 0 || number > 1_000_000_000)) throw badRequest();
    fields[key] = value === null ? null : number;
  }
  return fields;
}

export const settings = new Hono<ApiEnv>();
const admin = requireAccount(['ADMIN', 'FOUNDER']);
const auth = requireAccount();
const limit = 5 * 1024 * 1024;

settings.get('/public', async c => c.json(pick(await read(c.env.DB, new URL(c.req.url).origin), [...Object.keys(branding), ...donationKeys])));
settings.get('/donations', auth, async c => c.json(pick(await read(c.env.DB, new URL(c.req.url).origin), donationKeys)));
settings.get('/', auth, async c => c.json(await read(c.env.DB, new URL(c.req.url).origin)));
settings.patch('/', admin, bodyLimit({ maxSize: 65536 }), async c =>
  c.json(await update(c.env.DB, c.get('account').id, new URL(c.req.url).origin, patchFields(await jsonBody(c.req.raw)))));
settings.post('/logo', admin, bodyLimit({ maxSize: limit + 65536 }), async c => {
  const file = await mediaUpload(c.req.raw, limit);
  const key = 'logos/logo-' + crypto.randomUUID().replaceAll('-', '') + '.' + file.extension;
  const url = new URL('/api/uploads/public-r2/' + key, c.req.url);
  await c.env.SCHOOL_STORAGE.put('public/' + key, file.bytes, { httpMetadata: { contentType: file.mime } });
  const result = await update(c.env.DB, c.get('account').id, url.origin, { logoUrl: url.href });
  return c.json({ logoUrl: result.logoUrl, provider: 'r2' }, 201);
});
settings.delete('/logo', admin, async c => {
  await update(c.env.DB, c.get('account').id, new URL(c.req.url).origin, { logoUrl: null });
  return c.json({ logoUrl: null });
});
