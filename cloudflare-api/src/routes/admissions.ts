import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { requireAccount } from '../middleware/access.ts';
import { assignments, insertRow } from '../repositories/query.ts';
import { tokenHash } from '../services/sessions.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';
import { checkAttachment, label, parseAdmissionAnswers, parseAdmissionForm, statuses, type Field } from '../validators/admissions.ts';

export const admissions = new Hono<ApiEnv>();
const admin = requireAccount(['FOUNDER', 'ADMIN']);
const missing = () => new HTTPException(404, { message: 'السجل غير موجود' });
const conflict = (message: string) => new HTTPException(409, { message });
const visible = "open = 1 AND (opensOn IS NULL OR date(opensOn) <= date('now')) AND (closesOn IS NULL OR date(closesOn) >= date('now'))";
const publicFields = 'id,title,summary,kind,opensOn,closesOn,open';
const v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function uuid(value: string, version4 = false) {
  if (!(version4 ? v4 : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).test(value)) throw badRequest();
  return value.toLowerCase();
}

type Form = { open: number; waitlist?: number; fields?: string; opensOn: string | null; closesOn: string | null };
function shape({ open, waitlist, fields, opensOn, closesOn, ...row }: Form) {
  return { ...row, open: !!open, opensOn: opensOn ? new Date(opensOn).toISOString() : null,
    closesOn: closesOn ? new Date(closesOn).toISOString() : null,
    ...(waitlist === undefined ? {} : { waitlist: !!waitlist }),
    ...(fields === undefined ? {} : { fields: JSON.parse(fields) }) };
}

async function rateLimit(db: D1Database, ip: string, operation: string, max: number) {
  const window = Math.floor(Date.now() / 60000);
  const key = await tokenHash(operation + ':' + ip);
  const count = await db.prepare(
    'INSERT INTO admission_request_limits (key, window, attempts) VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET ' +
    'attempts = CASE WHEN window = excluded.window THEN MIN(31, attempts + 1) ELSE 1 END, window = excluded.window RETURNING attempts',
  ).bind(key, window).first<number>('attempts');
  if (count === 1) await db.prepare('DELETE FROM admission_request_limits WHERE window < ?').bind(window - 1).run();
  if (count === null || count > max) throw new HTTPException(429, { message: 'حاول مرة أخرى لاحقًا' });
}

async function getForm(db: D1Database, id: string, published: boolean) {
  const result = await db.prepare('SELECT ' + (published ? publicFields + ',fields' : '*') +
    ' FROM school_admission_forms WHERE id = ?' + (published ? ' AND ' + visible : '')).bind(id).first<Form>();
  if (!result) throw missing();
  return result;
}

function formData(input: Record<string, unknown>) {
  const parsed = parseAdmissionForm(input);
  return { ...parsed, open: Number(parsed.open), waitlist: Number(parsed.waitlist),
    fields: JSON.stringify(parsed.fields), updatedAt: new Date().toISOString() };
}

function pdf(value: unknown) {
  const limit = 2 * 1024 * 1024;
  if (typeof value !== 'string' || value.length > Math.ceil(limit / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw badRequest('Invalid attachment');
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(value), byte => byte.charCodeAt(0)); }
  catch { throw badRequest('Invalid attachment'); }
  if (bytes.length > limit || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') {
    throw badRequest('Attachment must be a PDF of at most 2 MiB');
  }
  return bytes;
}

admissions.get('/forms', async c => {
  const { results } = await c.env.DB.prepare('SELECT ' + publicFields + ' FROM school_admission_forms WHERE ' +
    visible + ' ORDER BY createdAt DESC LIMIT 100').all<Form>();
  return c.json(results.map(shape));
});
admissions.get('/forms/:id', async c => c.json(shape(await getForm(c.env.DB, uuid(c.req.param('id')), true))));

admissions.post('/apply/:id', bodyLimit({ maxSize: 3 * 1024 * 1024 }), async c => {
  const id = uuid(c.req.param('id'), true);
  const db = c.env.DB;
  await rateLimit(db, c.req.header('CF-Connecting-IP') ?? 'local', 'apply', 8);
  const body = await jsonBody(c.req.raw);
  if (body.consent !== true) throw badRequest('الموافقة على معالجة البيانات مطلوبة');
  const form = await getForm(db, id, true);
  const fields: Field[] = JSON.parse(form.fields!);
  checkAttachment(fields, body.attachment !== undefined);
  const answers = parseAdmissionAnswers(fields, body.answers);
  const receipt = crypto.randomUUID();
  const attachmentKey = body.attachment === undefined ? null : receipt + '.pdf';
  if (attachmentKey) {
    await c.env.SCHOOL_STORAGE.put(attachmentKey, pdf(body.attachment), { httpMetadata: { contentType: 'application/pdf' } });
  }
  let inserted = false;
  try {
    const result = await db.prepare("INSERT INTO school_admission_applications (id, formId, answers, attachmentKey, attachmentStorage, updatedAt)" +
      " SELECT ?, f.id, ?, ?, ?, ? FROM school_admission_forms f WHERE f.id = ? AND f.fields = ? AND " + visible +
      " AND (f.capacity IS NULL OR f.waitlist = 1 OR (SELECT count(*) FROM school_admission_applications a" +
      " WHERE a.formId = f.id AND a.status <> 'REJECTED') < f.capacity)")
      .bind(receipt, JSON.stringify(answers), attachmentKey, attachmentKey ? 'r2' : null, new Date().toISOString(), id, form.fields).run();
    inserted = result.meta.changes === 1;
    if (!inserted) {
      const current = await getForm(db, id, true);
      throw conflict(current.fields === form.fields ? 'اكتملت سعة النموذج' : 'تغيّر النموذج، أعد فتحه');
    }
    return c.json({ receipt }, 201);
  } catch (error) {
    // Do not remove a file if the DB commit succeeded but its response was lost.
    if (attachmentKey && !inserted) {
      const persisted = await db.prepare('SELECT id FROM school_admission_applications WHERE id = ?').bind(receipt).first()
        .catch(() => undefined);
      if (persisted === null) await c.env.SCHOOL_STORAGE.delete(attachmentKey).catch(() => undefined);
    }
    throw error;
  }
});

admissions.post('/track', bodyLimit({ maxSize: 4096 }), async c => {
  const db = c.env.DB;
  await rateLimit(db, c.req.header('CF-Connecting-IP') ?? 'local', 'track', 30);
  const id = label((await jsonBody(c.req.raw)).receipt, 40).toLowerCase();
  if (!v4.test(id)) throw missing();
  const result = await db.prepare('SELECT status,instruction FROM school_admission_applications WHERE id = ?').bind(id).first();
  if (!result) throw missing();
  return c.json(result);
});

admissions.use('/manage/*', admin, bodyLimit({ maxSize: 65536 }));
admissions.get('/manage/forms', async c => {
  const { results } = await c.env.DB.prepare('SELECT * FROM school_admission_forms ORDER BY createdAt DESC LIMIT 100').all<Form>();
  return c.json(results.map(shape));
});
admissions.get('/manage/forms/:id', async c => c.json(shape(await getForm(c.env.DB, uuid(c.req.param('id')), false))));
admissions.post('/manage/forms', async c => {
  const id = crypto.randomUUID();
  await insertRow(c.env.DB, 'school_admission_forms', { ...formData(await jsonBody(c.req.raw)), id }).run();
  return c.json({ id }, 201);
});
admissions.patch('/manage/forms/:id', async c => {
  const id = uuid(c.req.param('id'));
  const data = formData(await jsonBody(c.req.raw));
  const result = await c.env.DB.prepare('UPDATE school_admission_forms SET ' + assignments(data) + ' WHERE id = ?')
    .bind(...Object.values(data), id).run();
  if (!result.meta.changes) throw missing();
  return c.json({ id });
});
admissions.delete('/manage/forms/:id', async c => {
  const id = uuid(c.req.param('id'));
  const db = c.env.DB;
  const [removed, current] = await db.batch([
    db.prepare('DELETE FROM school_admission_forms WHERE id = ? AND NOT EXISTS (SELECT 1 FROM school_admission_applications WHERE formId = ?)').bind(id, id),
    db.prepare('SELECT id FROM school_admission_forms WHERE id = ?').bind(id),
  ]);
  if (removed.meta.changes) return c.body(null, 204);
  if (!current.results.length) throw missing();
  throw conflict('أغلق النموذج للاحتفاظ بطلبات الالتحاق السابقة');
});

const applicationsJoin = ' FROM school_admission_applications a JOIN school_admission_forms f ON f.id = a.formId';
admissions.get('/manage/applications', async c => {
  const status = c.req.query('status') ?? '';
  const term = label(c.req.query('q') ?? '', 160, false);
  if (status && !(statuses as readonly string[]).includes(status)) throw badRequest();
  const db = c.env.DB;
  const [items, counts] = await db.batch<{ status: string; total: number }>([
    db.prepare('SELECT a.id,a.formId,f.title,a.status,a.createdAt' + applicationsJoin +
      " WHERE (? = '' OR a.status = ?) AND (? = '' OR instr(lower(f.title),lower(?)) > 0 OR a.id = ?)" +
      ' ORDER BY a.createdAt DESC,a.id LIMIT 100').bind(status, status, term, term, term),
    db.prepare('SELECT status,count(*) AS total FROM school_admission_applications GROUP BY status'),
  ]);
  return c.json({ items: items.results, counts: Object.fromEntries(counts.results.map(row => [row.status, row.total])) });
});

admissions.get('/manage/applications/:id', async c => {
  const row = await c.env.DB.prepare('SELECT a.id,a.formId,a.answers,a.status,a.instruction,a.internalNote,a.createdAt,' +
    '(a.attachmentKey IS NOT NULL) AS hasAttachment,f.title' + applicationsJoin + ' WHERE a.id = ?')
    .bind(uuid(c.req.param('id'))).first<{ answers: string; hasAttachment: number }>();
  if (!row) throw missing();
  return c.json({ ...row, answers: JSON.parse(row.answers), hasAttachment: !!row.hasAttachment });
});
admissions.patch('/manage/applications/:id', async c => {
  const id = uuid(c.req.param('id'));
  const { status, instruction, internalNote } = await jsonBody(c.req.raw);
  if (typeof status !== 'string' || !(statuses as readonly string[]).includes(status)) throw badRequest();
  const note = label(instruction, 1000, false);
  if (status === 'ACCEPTED' && !note) throw badRequest('اكتب ملاحظة للمتقدم قبل القبول');
  const db = c.env.DB;
  const [updated, current] = await db.batch([
    db.prepare("UPDATE school_admission_applications AS a SET status = ?, instruction = ?, internalNote = ?, updatedAt = ?" +
      " WHERE id = ? AND (? <> 'ACCEPTED' OR EXISTS (SELECT 1 FROM school_admission_forms f WHERE f.id = a.formId AND" +
      " (f.capacity IS NULL OR (SELECT count(*) FROM school_admission_applications b WHERE b.formId = f.id AND b.id <> a.id" +
      " AND b.status = 'ACCEPTED') < f.capacity)))")
      .bind(status, note, label(internalNote ?? '', 2000, false), new Date().toISOString(), id, status),
    db.prepare('SELECT id FROM school_admission_applications WHERE id = ?').bind(id),
  ]);
  if (updated.meta.changes) return c.json({ id });
  if (!current.results.length) throw missing();
  throw conflict('اكتملت المقاعد المقبولة في النموذج');
});

admissions.get('/manage/applications/:id/attachment', async c => {
  const row = await c.env.DB.prepare('SELECT attachmentKey, attachmentStorage FROM school_admission_applications WHERE id = ? AND attachmentKey IS NOT NULL')
    .bind(uuid(c.req.param('id'))).first<{ attachmentKey: string; attachmentStorage: string }>();
  if (!row) throw missing();
  if (row.attachmentStorage !== 'r2') throw new HTTPException(503, { message: 'المرفق القديم غير متاح في التخزين الحالي' });
  const file = await c.env.SCHOOL_STORAGE.get(row.attachmentKey);
  if (!file) throw missing();
  return c.body(file.body, 200, { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/pdf',
    'Content-Disposition': 'attachment; filename="admission-document.pdf"', 'X-Content-Type-Options': 'nosniff' });
});
