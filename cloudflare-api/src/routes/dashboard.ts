import { Hono } from 'hono';
import { forbidden, requireAccount } from '../middleware/access.ts';
import { pageOptions, pageResult, type Scalar } from '../repositories/query.ts';
import { accessibleCircleIds } from '../repositories/school-scope.ts';
import type { ApiEnv } from '../types/env.ts';
import { dashboardOverview } from '../services/dashboard-overview.ts';
import { badRequest } from '../validators/accounts.ts';

export const dashboard = new Hono<ApiEnv>();
const signedIn = requireAccount();
type Actor = ApiEnv['Variables']['account'];
async function honorCircleIds(db: D1Database, user: Actor) {
  if (user.role !== 'STUDENT') return accessibleCircleIds(db, user);
  const id = await db.prepare('SELECT circleId FROM students WHERE userId = ? AND deletedAt IS NULL').bind(user.id).first<string>('circleId');
  return id ? [id] : [];
}

function periodStart(period: string | undefined, now: Date) {
  const local = new Date(now.getTime() + 3 * 3600000);
  if (period === 'week') local.setUTCDate(local.getUTCDate() - local.getUTCDay());
  else if (period === 'month') local.setUTCDate(1);
  else return null;
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - 3 * 3600000).toISOString();
}

async function ranked(db: D1Database, query: { circleId?: string; period?: string }, top: boolean) {
  const now = new Date();
  const { circleId, period } = query;
  const filtered = !!(circleId || period);
  const start = periodStart(period, now);
  const args: Scalar[] = [];
  function scores(table: string, date: string, extra: string, scoped: boolean) {
    const filters = ['r.studentId = s.id'];
    if (extra) filters.push(extra);
    if (circleId && scoped) { filters.push('r.circleId = ?'); args.push(circleId); }
    if (start) {
      filters.push('julianday(r.' + date + ') BETWEEN julianday(?) AND julianday(?)');
      args.push(start, now.toISOString());
    }
    return '(SELECT COALESCE(sum(r.points),0) FROM ' + table + ' r WHERE ' + filters.join(' AND ') + ')';
  }
  const points = filtered ? '0 AS points,' + scores('recitations', 'date', 'r.deletedAt IS NULL', true) + ' AS recitation,' +
    scores('attendance', 'date', '', true) + ' AS attendance,' + scores('surah_completions', 'completedAt', '', false) + ' AS achievement'
    : 's.totalPoints AS points';
  const names = "(SELECT json_group_array(fullName) FROM (SELECT u.fullName FROM circle_teachers ct" +
    " JOIN teacher_profiles t ON t.id = ct.teacherId JOIN users u ON u.id = t.userId WHERE ct.circleId = ci.id" +
    " AND ct.endedAt IS NULL AND t.deletedAt IS NULL AND t.isActive = 1 AND u.deletedAt IS NULL AND u.isActive = 1" +
    " ORDER BY CASE ct.role WHEN 'PRIMARY' THEN 0 ELSE 1 END,ct.startedAt,ct.id)) AS teachers";
  if (circleId) args.push(circleId);
  const { results } = await db.prepare('SELECT s.id,s.fullName,ci.name AS circleName,' + points + ',' + names +
    ' FROM students s LEFT JOIN circles ci ON ci.id = s.circleId WHERE s.deletedAt IS NULL' +
    (top ? " AND s.status = 'ACTIVE' AND ci.deletedAt IS NULL AND ci.isActive = 1" : '') +
    (circleId ? ' AND s.circleId = ?' : '') +
    (!filtered ? (top ? ' AND s.totalPoints > 0' : '') + ' ORDER BY s.totalPoints DESC,s.fullName,s.id' + (top ? ' LIMIT 10' : '') : ''))
    .bind(...args).all<{ id: string; fullName: string; points: number; circleName: string | null; teachers: string;
      recitation?: number; attendance?: number; achievement?: number }>();
  const students = results.map(row => {
    const sources = { recitation: row.recitation ?? 0, attendance: row.attendance ?? 0, achievement: row.achievement ?? 0 };
    return { id: row.id, fullName: row.fullName, points: filtered ? Math.round((sources.recitation + sources.attendance + sources.achievement) * 100) / 100 : row.points,
      rank: 0, circleName: row.circleName ?? 'غير مسجل في حلقة', teacherName: [...new Set<string>(JSON.parse(row.teachers))].join('، ') || null,
      ...(filtered ? { sources } : {}) };
  }).filter(row => !top || row.points > 0);
  if (filtered) students.sort((a,b) => b.points - a.points || a.fullName.localeCompare(b.fullName, 'ar') || a.id.localeCompare(b.id));
  let rank = 0;
  students.forEach((row, index) => { if (!index || row.points !== students[index - 1].points) rank = index + 1; row.rank = rank; });
  return { updatedAt: now.toISOString(), ...(filtered ? { period: period ?? 'all' } : {}), students: top ? students.slice(0, 10) : students };
}

function rankingQuery(query: Record<string, string>) {
  if ((query.period && !['all','week','month'].includes(query.period)) || (query.circleId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(query.circleId))) throw badRequest();
  return query;
}

dashboard.get('/honor-roll', signedIn, async c => c.json(await ranked(c.env.DB, rankingQuery(c.req.query()), true)));
dashboard.get('/student-ranking', signedIn, async c => c.json(await ranked(c.env.DB, rankingQuery(c.req.query()), false)));
dashboard.get('/honor-roll/circles', signedIn, async c => {
  const db = c.env.DB;
  const ids = await honorCircleIds(db, c.get('account'));
  const { results } = await db.prepare('SELECT id,name FROM circles WHERE deletedAt IS NULL AND isActive = 1' +
    ' AND (? IS NULL OR id IN (SELECT value FROM json_each(?))) ORDER BY name,id')
    .bind(ids === null ? null : 1, JSON.stringify(ids)).all();
  return c.json(results);
});
dashboard.get('/honor-roll/circle', signedIn, async c => {
  const db = c.env.DB;
  const ids = await honorCircleIds(db, c.get('account'));
  const selected = c.req.query('circleId') || (ids?.length === 1 ? ids[0] : undefined);
  if (!selected) return c.json({ updatedAt: new Date().toISOString(), students: [] });
  if (ids !== null && !ids.includes(selected)) throw forbidden();
  if (!await db.prepare('SELECT id FROM circles WHERE id = ? AND deletedAt IS NULL AND isActive = 1').bind(selected).first()) {
    return c.json({ updatedAt: new Date().toISOString(), students: [] });
  }
  return c.json(await ranked(db, { circleId: selected, period: 'all' }, true));
});
dashboard.get('/activity', requireAccount(['ADMIN']), async c => {
  const db = c.env.DB;
  const query = c.req.query();
  const { page, limit, offset } = pageOptions({ limit: '200', ...query });
  const search = query.search?.trim();
  const args = search ? [search, search, search] : [];
  const source = ' FROM activity_logs a LEFT JOIN users u ON u.id = a.userId' + (search ?
    ' WHERE instr(lower(a.summary),lower(?)) > 0 OR instr(lower(a.action),lower(?)) > 0 OR instr(lower(u.fullName),lower(?)) > 0' : '');
  const direction = query.sortOrder === 'asc' ? 'ASC' : 'DESC';
  const [rows, count] = await db.batch<{ user: string | null; metadata: string | null; total: number }>([
    db.prepare("SELECT a.*, CASE WHEN u.id IS NOT NULL THEN json_object('id',u.id,'fullName',u.fullName,'role',u.role) END AS user" +
      source + ' ORDER BY a.createdAt ' + direction + ',a.id ' + direction + ' LIMIT ? OFFSET ?').bind(...args, limit, offset),
    db.prepare('SELECT count(*) AS total' + source).bind(...args),
  ]);
  return c.json(pageResult(rows.results.map(row => ({ ...row, user: JSON.parse(row.user ?? 'null'), metadata: JSON.parse(row.metadata ?? 'null') })),
    count.results[0].total, page, limit));
});

dashboard.get('/overview', signedIn, async c => c.json(await dashboardOverview(c.env.DB, c.get('account'))));
