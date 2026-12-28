import type { Account } from './accounts.ts';
import { pageOptions, pageResult, type Scalar } from './query.ts';
import { accessibleCircleIds, assertCircle, isoDate } from './school-scope.ts';
import { badRequest } from '../validators/accounts.ts';

const circleColumns = 'id,name,code,scheduleDays,startTime';
const circleBrief = 'id,name,code';
const roster = 's.id,s.code,s.fullName,s.status';
const activeRoster = "s.deletedAt IS NULL AND s.status IN ('ACTIVE','SUSPENDED')";
const recorder = "CASE WHEN u.id IS NOT NULL THEN json_object('id',u.id,'fullName',u.fullName) END AS recordedBy";
type Circle = { id: string; name: string; code: string; scheduleDays: string; startTime: string | null };
type CircleBrief = Pick<Circle, 'id' | 'name' | 'code'>;
type Entry = { id: string; studentId: string; status: string; note: string | null; customStatus: string | null;
  scoringSnapshot: string | null; createdAt: string; updatedAt: string; date: string; recordedBy: string | null; student: string };
type Group = { present: number; absent: number; excused: number; total: number };
const schedule = (circle: Circle) => ({ ...circle, scheduleDays: JSON.parse(circle.scheduleDays ?? '[]') });
const parse = (value: string | null) => JSON.parse(value ?? 'null');
const rate = (group: Group) => ({ ...group, attendanceRate: group.total ? Math.round(group.present * 100 / group.total) : 0 });

function day(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) || !Number.isFinite(Date.parse(value))) throw badRequest();
  const normalized = new Date(value).toISOString().slice(0, 10);
  if (value.length === 10 && value !== normalized) throw badRequest();
  return normalized;
}

function dateRange(from?: string, to?: string) {
  const args: Scalar[] = [];
  let sql = '';
  if (from) { sql += ' AND date(a.date)>=?'; args.push(day(from)); }
  if (to) { sql += ' AND date(a.date)<=?'; args.push(day(to)); }
  return { sql, args };
}

export async function attendanceBundle(db: D1Database, actor: Account, cursor: string | undefined, requested: number) {
  const limit = Number.isFinite(requested) ? Math.min(500, Math.max(1, Math.floor(requested))) : 500;
  const allowed = await accessibleCircleIds(db, actor);
  const scope = allowed === null ? '' : ' AND c.id IN (SELECT value FROM json_each(?))';
  const args = allowed === null ? [] : [JSON.stringify(allowed)];
  const where = 'c.deletedAt IS NULL AND c.isActive=1' + scope;
  const [circles, students] = await db.batch<Circle>([
    db.prepare('SELECT ' + circleColumns + ' FROM circles c WHERE ' + where + ' ORDER BY c.id').bind(...args),
    db.prepare('SELECT ' + roster + ',s.circleId,s.evaluation FROM students s JOIN circles c ON c.id=s.circleId WHERE ' +
      where + ' AND ' + activeRoster + ' AND (? IS NULL OR s.id>?) ORDER BY s.id LIMIT ?').bind(...args, cursor || null, cursor || null, limit + 1),
  ]);
  const rows = students.results.slice(0, limit);
  const more = students.results.length > limit;
  return { version: 1, generatedAt: new Date().toISOString(), accountId: actor.id, circles: circles.results.map(schedule),
    students: rows, nextCursor: more ? rows.at(-1)?.id ?? null : null, complete: !more, pageSize: limit };
}

export async function attendanceSheet(db: D1Database, actor: Account, circleId: string, date: string) {
  await assertCircle(db, actor, circleId);
  const [circle, students, entries] = await db.batch<Circle & Entry>([
    db.prepare('SELECT ' + circleColumns + ' FROM circles WHERE id=?').bind(circleId),
    db.prepare('SELECT ' + roster + ',s.evaluation FROM students s WHERE s.circleId=? AND ' + activeRoster + ' ORDER BY s.fullName,s.id').bind(circleId),
    db.prepare('SELECT a.studentId,a.status,a.customStatus,a.scoringSnapshot,a.note,a.createdAt,' + recorder +
      ' FROM attendance a LEFT JOIN users u ON u.id=a.recordedById WHERE a.circleId=? AND date(a.date)=? ORDER BY a.createdAt,a.id').bind(circleId, day(date)),
  ]);
  const records = entries.results.map(row => ({ ...row, scoringSnapshot: parse(row.scoringSnapshot), recordedBy: parse(row.recordedBy) }));
  const byStudent = new Map(records.map(row => [row.studentId, row]));
  const alreadyRecorded = students.results.length > 0 && students.results.every(row => byStudent.has(row.id));
  return { circle: schedule(circle.results[0]), date, alreadyRecorded, canSubmit: !alreadyRecorded,
    submittedAt: records[0]?.createdAt ?? null, submittedBy: records[0]?.recordedBy ?? null,
    students: students.results.map(row => ({ ...row, attendance: byStudent.get(row.id) ?? null })) };
}

export async function attendanceHistory(db: D1Database, actor: Account, query: Record<string, string>) {
  const { page, limit, offset } = pageOptions(query);
  const allowed = await accessibleCircleIds(db, actor);
  if (!allowed?.length && allowed !== null) return pageResult([], 0, page, limit);
  if (query.circleId) await assertCircle(db, actor, query.circleId);
  const range = dateRange(query.from, query.to);
  const args: Scalar[] = [...range.args];
  let where = ' WHERE 1=1' + range.sql;
  if (query.circleId) { where += ' AND a.circleId=?'; args.push(query.circleId); }
  if (allowed !== null) { where += ' AND a.circleId IN (SELECT value FROM json_each(?))'; args.push(JSON.stringify(allowed)); }
  const [entries, counts] = await db.batch<Group & { date: string; circleId: string; name: string; code: string; createdAt: string; recordedBy: string | null }>([
    db.prepare("WITH scoped AS (SELECT a.*,date(a.date) AS day FROM attendance a" + where + '),' +
      ' days AS (SELECT DISTINCT day FROM scoped ORDER BY day DESC LIMIT ? OFFSET ?),' +
      ' grouped AS (SELECT day,circleId,count(*) AS total,sum(status IN (\'PRESENT\',\'LATE\')) AS present,' +
      " sum(status='ABSENT') AS absent,sum(status='EXCUSED') AS excused FROM scoped WHERE day IN (SELECT day FROM days) GROUP BY day,circleId)," +
      ' firsts AS (SELECT *,row_number() OVER (PARTITION BY day,circleId ORDER BY createdAt,id) AS pos FROM scoped WHERE day IN (SELECT day FROM days))' +
      ' SELECT g.day AS date,g.circleId,g.total,g.present,g.absent,g.excused,c.name,c.code,f.createdAt,' + recorder +
      ' FROM grouped g JOIN firsts f ON f.day=g.day AND f.circleId=g.circleId AND f.pos=1' +
      ' LEFT JOIN circles c ON c.id=g.circleId LEFT JOIN users u ON u.id=f.recordedById ORDER BY g.day DESC,g.circleId')
      .bind(...args, limit, offset),
    db.prepare('SELECT count(DISTINCT date(a.date)) AS total FROM attendance a' + where).bind(...args),
  ]);
  const days = new Map<string, Array<ReturnType<typeof rate> & { circle: CircleBrief; submittedAt: string; submittedBy: unknown }>>();
  for (const { date, circleId, name, code, createdAt, recordedBy, ...totals } of entries.results) {
    const circles = days.get(date) ?? [];
    circles.push({ ...rate(totals), circle: { id: circleId, name: name ?? '—', code: code ?? '—' },
      submittedAt: createdAt, submittedBy: parse(recordedBy) });
    days.set(date, circles);
  }
  return pageResult([...days].map(([date, circles]) => {
    const totals = circles.reduce((sum, row) => ({ present: sum.present + row.present, absent: sum.absent + row.absent,
      excused: sum.excused + row.excused, total: sum.total + row.total }), { present: 0, absent: 0, excused: 0, total: 0 });
    return { date, circlesCount: circles.length, ...rate(totals), circles: circles.sort((a, b) => a.circle.name.localeCompare(b.circle.name, 'ar')) };
  }), counts.results[0].total, page, limit);
}

export async function attendanceHistoryDetail(db: D1Database, actor: Account, date: string, circleId: string) {
  await assertCircle(db, actor, circleId);
  const [circle, entries] = await db.batch<CircleBrief & Entry>([
    db.prepare('SELECT ' + circleBrief + ' FROM circles WHERE id=?').bind(circleId),
    db.prepare("SELECT a.*,json_object('id',s.id,'code',s.code,'fullName',s.fullName,'status',s.status) AS student," + recorder +
      ' FROM attendance a JOIN students s ON s.id=a.studentId LEFT JOIN users u ON u.id=a.recordedById' +
      ' WHERE a.circleId=? AND date(a.date)=? ORDER BY s.fullName,s.id').bind(circleId, day(date)),
  ]);
  const records = entries.results.map(row => ({ ...row, date: isoDate(row.date), student: parse(row.student),
    recordedBy: parse(row.recordedBy), scoringSnapshot: parse(row.scoringSnapshot) }));
  const counts = (status: string) => records.filter(row => row.status === status).length;
  return { date, circle: circle.results[0], submittedAt: records[0]?.createdAt ?? null, submittedBy: records[0]?.recordedBy ?? null,
    totals: rate({ total: records.length, present: counts('PRESENT') + counts('LATE'), absent: counts('ABSENT'), excused: counts('EXCUSED') }), records };
}

export async function attendanceCircleSummary(db: D1Database, actor: Account, circleId: string, from?: string, to?: string) {
  await assertCircle(db, actor, circleId);
  const range = dateRange(from, to);
  const { results } = await db.prepare('WITH counts AS (SELECT a.studentId,' +
    " sum(a.status='PRESENT') AS present,sum(a.status='ABSENT') AS absent,sum(a.status='EXCUSED') AS excused FROM attendance a" +
    ' WHERE a.circleId=?' + range.sql + ' GROUP BY a.studentId) SELECT ' + roster +
    ',coalesce(c.present,0) AS present,coalesce(c.absent,0) AS absent,coalesce(c.excused,0) AS excused ' +
    'FROM students s LEFT JOIN counts c ON c.studentId=s.id WHERE s.circleId=? AND s.deletedAt IS NULL ORDER BY s.fullName,s.id')
    .bind(circleId, ...range.args, circleId).all<{ present: number; absent: number; excused: number }>();
  return results.map(({ present, absent, excused, ...row }) => ({ ...row, ...rate({ present, absent, excused, total: present + absent + excused }) }));
}
