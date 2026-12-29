import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { requireAccount } from '../middleware/access.ts';
import { assignments, type Scalar } from '../repositories/query.ts';
import type { ApiEnv } from '../types/env.ts';
import { badRequest, jsonBody } from '../validators/accounts.ts';

export const schoolContent = new Hono<ApiEnv>();
const kinds = ['NEWS', 'EVENT', 'ALBUM', 'RESOURCE', 'PROGRAM', 'STAFF', 'ACHIEVEMENT', 'GAME', 'CAMPAIGN', 'PAYMENT', 'PROFILE', 'STAT', 'PRIVACY'];
const idPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const uuid = new RegExp('^' + idPattern + '$', 'i');
const sectionId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const mediaFile = new RegExp('^/api/school-media/files/(' + idPattern + ')$', 'i');
const admissionsPath = new RegExp('^/website/apply-form\\?id=' + idPattern + '$', 'i');
const missing = () => new HTTPException(404, { message: 'المحتوى غير موجود' });
const totals = {
  students: "SELECT count(*) AS total FROM students WHERE deletedAt IS NULL AND isApproved = 1 AND status = 'ACTIVE'",
  teachers: "SELECT count(*) AS total FROM users u JOIN teacher_profiles t ON t.userId = u.id WHERE u.deletedAt IS NULL AND u.isActive = 1 AND u.role = 'TEACHER' AND t.isActive = 1 AND t.deletedAt IS NULL",
  circles: 'SELECT count(*) AS total FROM circles WHERE deletedAt IS NULL AND isActive = 1',
  attendance: "SELECT count(*) AS total FROM attendance WHERE status IN ('PRESENT', 'LATE')",
  achievements: "SELECT count(*) AS total FROM school_content WHERE kind = 'ACHIEVEMENT' AND published = 1",
  applications: 'SELECT count(*) AS total FROM school_admission_applications',
};
type Content = { id: string; kind: string; category: string; summary: string; images: string | null;
  questions: string | null; published: number; resourceUrl: string | null; statisticSource: keyof typeof totals | null };

function recordId(id: string) {
  if (!uuid.test(id)) throw badRequest();
  return id.toLowerCase();
}

function trimmed(value: unknown, max: number, min = 0) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) throw badRequest();
  return value.trim();
}

function mediaUrl(value: unknown, program = false) {
  if (typeof value !== 'string' || value.length > 2048 || /\s/.test(value)) throw badRequest();
  if (mediaFile.test(value) || (program && admissionsPath.test(value))) return value;
  try {
    const url = new URL(value);
    if (/^https:\/\//i.test(value) && !url.username && !url.password &&
      (url.hostname.includes('.') || url.hostname.startsWith('['))) return value;
  } catch {
    // Report invalid URLs through the content validation contract.
  }
  throw badRequest('Use an HTTPS URL or a file from the school media library');
}

function integer(value: unknown, max: number) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) throw badRequest();
  return value;
}

function contentData(input: Record<string, unknown>) {
  const kind = input.kind;
  if (typeof kind !== 'string' || !kinds.includes(kind) || typeof input.published !== 'boolean') throw badRequest();
  const title = trimmed(input.title, 160, 1);
  const summary = trimmed(input.summary, 500, 1);
  const body = trimmed(input.body, 12000);
  const category = trimmed(input.category, 80, 1);
  const staffCount = input.staffCount == null ? null : integer(input.staffCount, 100000);
  const statisticValue = input.statisticValue == null ? null : integer(input.statisticValue, 2147483647);
  const statisticSource = input.statisticSource ?? null;
  if (statisticSource !== null && (typeof statisticSource !== 'string' || !Object.hasOwn(totals, statisticSource))) throw badRequest();
  if (kind === 'STAT' && statisticSource === null && statisticValue === null) throw badRequest('A manual statistic requires a numeric value');
  const date = input.startsAt;
  if ((kind === 'EVENT' || date != null) && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(date) ||
    !Number.isFinite(Date.parse(date)) || new Date(date.slice(0, 10)).toISOString().slice(0, 10) !== date.slice(0, 10))) {
    throw badRequest('A valid start date is required for events');
  }
  const imageUrl = input.imageUrl == null ? null : mediaUrl(input.imageUrl);
  const resourceUrl = input.resourceUrl == null ? null : mediaUrl(input.resourceUrl, kind === 'PROGRAM');
  const rawImages = input.images ?? [];
  if (!Array.isArray(rawImages) || rawImages.length > 30) throw badRequest();
  const images = rawImages.map(item => mediaUrl(item));
  const rawQuestions = input.questions ?? [];
  if (!Array.isArray(rawQuestions) || rawQuestions.length > 30) throw badRequest();
  const questions = rawQuestions.map(question => {
    if (!question || typeof question !== 'object' || !Array.isArray(question.choices) || question.choices.length !== 3) throw badRequest();
    return { prompt: trimmed(question.prompt, 300, 1), choices: question.choices.map((choice: unknown) => {
      if (typeof choice !== 'string' || !choice.length || choice.length > 200) throw badRequest();
      return choice;
    }), correct: integer(question.correct, 2) };
  });
  if (kind === 'GAME' && input.published && !questions.length) throw badRequest('Add at least one question before publishing the game');
  return {
    kind, title, summary, body, category, published: Number(input.published),
    startsAt: typeof date === 'string' ? new Date(date).toISOString() : null,
    statisticSource: kind === 'STAT' ? statisticSource as string | null : null,
    imageUrl: kind === 'STAFF' ? null : imageUrl,
    resourceUrl: kind === 'STAFF' ? null : resourceUrl,
    images: JSON.stringify(kind === 'STAFF' ? [] : images),
    questions: kind === 'GAME' ? JSON.stringify(questions) :
      kind === 'STAFF' && staffCount !== null ? JSON.stringify({ staffCount }) :
      kind === 'STAT' && statisticSource === null ? JSON.stringify({ statisticValue }) : null,
    updatedAt: new Date().toISOString(),
  };
}

function sectionSql(drafts: boolean) {
  const field = drafts ? 'draft' : 'published';
  return 'EXISTS (SELECT 1 FROM school_site_configuration c, json_each(c.' + field +
    ", '$.sections') s WHERE c.id = 1 AND json_extract(s.value, '$.id') = ?" +
    (drafts ? '' : " AND json_type(s.value, '$.visible') = 'true'") + ')';
}
function sectionExists(db: D1Database, id: string, drafts: boolean) {
  return db.prepare('SELECT ' + sectionSql(drafts) + ' AS found').bind(id).first<number>('found');
}

async function shape(db: D1Database, items: Content[]) {
  const sources = [...new Set(items.flatMap(item => item.kind === 'STAT' && item.statisticSource &&
    Object.hasOwn(totals, item.statisticSource) ? [item.statisticSource] : []))];
  const counts = sources.length ? await db.batch<{ total: number }>(sources.map(source => db.prepare(totals[source]))) : [];
  const values = new Map(sources.map((source, index) => [source, counts[index].results[0].total]));
  return items.map(row => {
    const questions = row.questions ? JSON.parse(row.questions) : null;
    const result = { ...row, published: !!row.published, images: row.images ? JSON.parse(row.images) : [], questions };
    if (row.kind !== 'STAT') return result;
    const summary = row.summary.trim().replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
    const manual = typeof questions?.statisticValue === 'number' ? questions.statisticValue : /^\d+$/.test(summary) ? Number(summary) : null;
    return { ...result, statisticValue: row.statisticSource ? values.get(row.statisticSource) ?? null :
      (typeof manual === 'number' && Number.isSafeInteger(manual) && manual >= 0 && manual <= 2147483647 ? manual : null) };
  });
}

async function list(db: D1Database, query: Record<string, string>, drafts: boolean) {
  const { kind, section } = query;
  if (!kinds.includes(kind) || (section != null && !sectionId.test(section))) throw badRequest();
  const category = trimmed(query.category ?? '', 80);
  const q = trimmed(query.q ?? '', 160);
  if (section && (kind !== 'NEWS' || !await sectionExists(db, section, drafts))) return { items: [], categories: [] };
  const args = [kind];
  let where = ' WHERE kind = ?' + (drafts ? '' : ' AND published = 1');
  if (kind === 'NEWS') {
    where += section ? ' AND category = ?' : " AND category NOT LIKE 'section:%'";
    if (section) args.push('section:' + section);
  }
  const terms = [...args];
  let filter = '';
  if (category && !section) { filter += ' AND category = ?'; terms.push(category); }
  if (q) { filter += ' AND (instr(lower(title), lower(?)) > 0 OR instr(lower(summary), lower(?)) > 0)'; terms.push(q, q); }
  const [items, categories] = await db.batch<Content>([
    db.prepare('SELECT * FROM school_content' + where + filter + ' ORDER BY createdAt DESC,id LIMIT 100').bind(...terms),
    db.prepare('SELECT DISTINCT category FROM school_content' + where + ' ORDER BY category').bind(...args),
  ]);
  return { items: await shape(db, items.results), categories: categories.results.map(row => row.category) };
}

async function save(db: D1Database, data: ReturnType<typeof contentData>, id: string, update: boolean) {
  const imageIds = [...new Set([data.imageUrl, ...JSON.parse(data.images)].flatMap(value => {
    const match = typeof value === 'string' && mediaFile.exec(value);
    return match ? [match[1].toLowerCase()] : [];
  }))];
  const resourceId = data.resourceUrl?.match(mediaFile)?.[1].toLowerCase() ?? null;
  const checkMedia = !!data.published && (imageIds.length > 0 || !!resourceId);
  const guards: string[] = [];
  const args: Scalar[] = [];
  if (data.category.startsWith('section:')) {
    if (data.kind !== 'NEWS') throw badRequest('Content section not found');
    guards.push(sectionSql(true));
    args.push(data.category.slice(8));
  }
  if (checkMedia) {
    guards.push("(SELECT count(*) FROM school_media WHERE id IN (SELECT value FROM json_each(?)) AND deletedAt IS NULL AND mime LIKE 'image/%') = ?");
    args.push(JSON.stringify(imageIds), imageIds.length);
    if (resourceId) {
      guards.push('EXISTS (SELECT 1 FROM school_media WHERE id = ? AND deletedAt IS NULL)');
      args.push(resourceId);
    }
  }
  const guard = guards.length ? ' AND ' + guards.join(' AND ') : '';
  const row = { id, ...data };
  const statement = update
    ? db.prepare('UPDATE school_content SET ' + assignments(data) + ' WHERE id = ? AND kind = ?' + guard + ' RETURNING *')
      .bind(...Object.values(data), id, data.kind, ...args)
    : db.prepare('INSERT INTO school_content (' + Object.keys(row).join(', ') + ') SELECT ' +
      Object.keys(row).map(() => '?').join(', ') + ' WHERE 1 = 1' + guard + ' RETURNING *').bind(...Object.values(row), ...args);
  const steps = [statement];
  if (checkMedia) steps.push(db.prepare(
    'UPDATE school_media SET published = 1, updatedAt = ? WHERE changes() = 1 AND id IN (SELECT value FROM json_each(?))',
  ).bind(data.updatedAt, JSON.stringify([...imageIds, ...(resourceId ? [resourceId] : [])])));
  const [result] = await db.batch<Content>(steps);
  const saved = result.results[0];
  if (!saved) {
    if (update && !await db.prepare('SELECT id FROM school_content WHERE id = ? AND kind = ?').bind(id, data.kind).first()) throw missing();
    if (data.category.startsWith('section:') && !await sectionExists(db, data.category.slice(8), true)) throw badRequest('Content section not found');
    throw badRequest('An image or attachment is unavailable in the media library');
  }
  return saved;
}

schoolContent.get('/published', async c => c.json(await list(c.env.DB, c.req.query(), false)));
schoolContent.get('/published/:id', async c => {
  const db = c.env.DB;
  const row = await db.prepare('SELECT * FROM school_content WHERE id = ? AND published = 1')
    .bind(recordId(c.req.param('id'))).first<Content>();
  if (!row || (row.kind === 'NEWS' && row.category.startsWith('section:') && !await sectionExists(db, row.category.slice(8), false))) throw missing();
  const [content] = await shape(db, [row]);
  const id = row.resourceUrl?.match(mediaFile)?.[1];
  const resourceMime = id ? await db.prepare('SELECT mime FROM school_media WHERE id = ? AND published = 1 AND deletedAt IS NULL')
    .bind(id.toLowerCase()).first<string>('mime') : null;
  return c.json({ ...content, ...(resourceMime ? { resourceMime } : {}) });
});
schoolContent.use('/manage/*', requireAccount(['ADMIN', 'FOUNDER']), bodyLimit({ maxSize: 262144 }));
schoolContent.get('/manage', async c => c.json(await list(c.env.DB, c.req.query(), true)));
schoolContent.post('/manage', async c => {
  const row = await save(c.env.DB, contentData(await jsonBody(c.req.raw)), crypto.randomUUID(), false);
  return c.json({ ...row, published: !!row.published, images: JSON.parse(row.images ?? '[]'), questions: JSON.parse(row.questions ?? 'null') }, 201);
});
schoolContent.patch('/manage/:id', async c => {
  const id = recordId(c.req.param('id'));
  await save(c.env.DB, contentData(await jsonBody(c.req.raw)), id, true);
  return c.json({ id });
});
schoolContent.delete('/manage/:id', async c => {
  const result = await c.env.DB.prepare('DELETE FROM school_content WHERE id = ?').bind(recordId(c.req.param('id'))).run();
  if (!result.meta.changes) throw missing();
  return c.body(null, 204);
});
