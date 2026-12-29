import type { Account } from '../repositories/accounts.ts';
import { isoDate, studentScope } from '../repositories/school-scope.ts';

type Row = Record<string, unknown>;
const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Gaza', calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit',
});
function today() {
  const parts = Object.fromEntries(dateFormatter.formatToParts(new Date()).map(part => [part.type, part.value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}

function parse(row: Row, ...jsonKeys: string[]) {
  return { ...row, ...Object.fromEntries(jsonKeys.map(key => [key, JSON.parse(String(row[key] ?? 'null'))])) };
}

const scheduled = "e.status='SCHEDULED' AND julianday(e.scheduledAt)>=julianday('now')";
const rosterCount = '(SELECT count(*) FROM students r WHERE r.circleId=c.id AND r.deletedAt IS NULL)';
const activeStudents = "s.deletedAt IS NULL AND s.status='ACTIVE'";
const suspendedStudents = "s.deletedAt IS NULL AND s.status='SUSPENDED'";
const countQuery = (from: string) => '(SELECT count(*) FROM ' + from + ')';

async function attendanceSummary(db: D1Database, day: string, ids: string[] | null) {
  const { results } = await db.prepare("SELECT date(date) AS day,status,count(*) AS count FROM attendance WHERE date(date)>=date(?,'-13 days')" +
    ' AND (? IS NULL OR circleId IN (SELECT value FROM json_each(?))) GROUP BY date(date),status ORDER BY day')
    .bind(day, ids === null ? null : 1, JSON.stringify(ids)).all<{ day: string; status: 'PRESENT'|'LATE'|'ABSENT'|'EXCUSED'; count: number }>();
  const zero = () => ({ PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0 });
  const days = new Map<string, ReturnType<typeof zero>>();
  for (const row of results) {
    const counts = days.get(row.day) ?? zero();
    counts[row.status] = row.count;
    days.set(row.day, counts);
  }
  const counts = days.get(day) ?? zero();
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return { attendanceToday: { ...counts, total, rate: total ? Math.round((counts.PRESENT + counts.LATE) / total * 100) : 0 },
    weeklyAttendance: Array.from(days, ([date, values]) => ({ date, ...values })) };
}

function exams(db: D1Database, circles: string[] | null) {
  const all = circles === null;
  return db.prepare("SELECT e.*,json_object(" + (all ? '' : "'id',s.id,") + "'fullName',s.fullName) AS student," +
    "json_object('name',sec.name,'order',sec.\"order\") AS section,(SELECT json_group_array(json_object('section'," +
    "json_object('name',x.name,'order',x.\"order\"))) FROM exam_sections_on_exams l JOIN exam_sections x ON x.id=l.sectionId WHERE l.examId=e.id) AS sections" +
    (all ? ",CASE WHEN u.id IS NOT NULL THEN json_object('fullName',u.fullName) END AS examiner" : '') +
    ' FROM exams e JOIN students s ON s.id=e.studentId JOIN exam_sections sec ON sec.id=e.sectionId' +
    (all ? ' LEFT JOIN users u ON u.id=e.examinerId' : '') + ' WHERE ' + scheduled +
    (all ? '' : ' AND s.deletedAt IS NULL AND s.circleId IN (SELECT value FROM json_each(?))') +
    ' ORDER BY e.scheduledAt LIMIT 8').bind(...(all ? [] : [JSON.stringify(circles)])).all<Row>().then(({ results }) =>
    results.map(row => parse(row, 'student', 'section', 'sections', 'grading', ...(all ? ['examiner'] : []))));
}

async function adminOverview(db: D1Database, day: string, schoolStats: { students: number; circles: number }) {
  const metrics = {
    activeStudents: "students s WHERE " + activeStudents,
    suspendedStudents: "students s WHERE " + suspendedStudents,
    unapprovedStudents: 'students WHERE deletedAt IS NULL AND isApproved=0',
    recentWarnings: "guardian_summons WHERE instr(title,'إنذار')>0 AND julianday(createdAt)>=julianday('now','-30 days')",
    teachers: 'teacher_profiles WHERE deletedAt IS NULL AND isActive=1',
    supervisors: "users WHERE deletedAt IS NULL AND role='SUPERVISOR' AND isActive=1",
    activeCircles: 'circles WHERE deletedAt IS NULL AND isActive=1',
    courses: 'courses WHERE isActive=1',
    transfers: "transfer_requests WHERE status='PENDING'",
    suspensions: "suspension_requests WHERE status='PENDING'",
    examRequests: "exam_requests WHERE status='PENDING'",
    upcomingExamsCount: 'exams e WHERE ' + scheduled,
    supportTickets: "support_tickets WHERE deletedAt IS NULL AND status IN ('OPEN','IN_PROGRESS')",
  };
  const [totals, evaluations, recent, topCircles] = await db.batch<Record<keyof typeof metrics, number> & Row>([
    db.prepare('SELECT ' + Object.entries(metrics).map(([key, from]) => countQuery(from) + ' AS ' + key).join(',')),
    db.prepare('SELECT evaluation,count(*) AS count FROM students WHERE deletedAt IS NULL AND evaluation IS NOT NULL GROUP BY evaluation'),
    db.prepare("SELECT a.*,CASE WHEN u.id IS NOT NULL THEN json_object('id',u.id,'fullName',u.fullName,'role',u.role) END AS user" +
      ' FROM activity_logs a LEFT JOIN users u ON u.id=a.userId ORDER BY a.createdAt DESC LIMIT 15'),
    db.prepare('SELECT c.id,c.name,c.code,c.capacity,' + rosterCount + ' AS students FROM circles c WHERE c.deletedAt IS NULL AND c.isActive=1' +
      ' ORDER BY students DESC,c.id LIMIT 6'),
  ]);
  const { transfers, suspensions, examRequests, supportTickets, upcomingExamsCount, ...counts } = totals.results[0];
  const [attendance, nextExams] = await Promise.all([attendanceSummary(db, day, null), exams(db, null)]);
  return { role: 'ADMIN', counts: { ...counts, ...schoolStats }, pending: { transfers, suspensions, examRequests, supportTickets },
    upcomingExamsCount, ...attendance, evaluationBreakdown: evaluations.results, nextExams,
    topCircles: topCircles.results.map(row => ({ ...row, fillRate: Math.round(Number(row.students) / Number(row.capacity) * 100) })),
    activity: recent.results.map(row => parse(row, 'user', 'metadata')) };
}

async function supervisedSuspensions(db: D1Database, user: Account) {
  const scoped = await studentScope(db, user);
  const { results } = await db.prepare("SELECT r.*,json_object('id',s.id,'code',s.code,'fullName',s.fullName,'status',s.status," +
    "'guardianPhone',s.guardianPhone,'circle',CASE WHEN c.id IS NOT NULL THEN json_object('id',c.id,'name',c.name,'code',c.code) END) AS student," +
    "json_object('id',u.id,'fullName',u.fullName,'role',u.role) AS requestedBy," +
    "CASE WHEN d.id IS NOT NULL THEN json_object('id',d.id,'fullName',d.fullName,'role',d.role) END AS decidedBy" +
    ' FROM suspension_requests r JOIN students s ON s.id=r.studentId LEFT JOIN circles c ON c.id=s.circleId' +
    " JOIN users u ON u.id=r.requestedById LEFT JOIN users d ON d.id=r.decidedById WHERE s.deletedAt IS NULL AND r.status='APPROVED'" +
    ' AND r.returnedAt IS NULL AND ' + scoped.sql + ' ORDER BY r.endDate IS NULL,r.endDate').bind(...scoped.args).all<Row>();
  return results.map(row => {
    const endDate = isoDate(row.endDate as string | null);
    const remainingDays = endDate ? Math.max(0, Math.ceil((Date.parse(endDate) - Date.now()) / 86400000)) : null;
    return { ...parse(row, 'student', 'requestedBy', 'decidedBy'), startDate: isoDate(row.startDate as string | null),
      endDate, remainingDays, isActive: endDate === null || (remainingDays ?? 0) > 0 };
  });
}

async function teachingOverview(db: D1Database, actor: Account, day: string, supervisor: boolean) {
  const { results } = await db.prepare('SELECT c.id,c.name,c.code,c.startTime,c.endTime,c.scheduleDays,' + rosterCount + ' AS students,' +
    (supervisor ? "c.isActive,c.capacity,(SELECT json_group_array(json_object('role',l.role,'name',u.fullName)) FROM circle_teachers l" +
      ' JOIN teacher_profiles t ON t.id=l.teacherId JOIN users u ON u.id=t.userId WHERE l.circleId=c.id AND l.endedAt IS NULL) AS teachers' :
      'c.location,EXISTS (SELECT 1 FROM attendance a WHERE a.circleId=c.id AND date(a.date)=?) AS attendanceRecordedToday') +
    ' FROM circles c WHERE c.deletedAt IS NULL AND ' + (supervisor ? 'c.supervisorId=?' :
      'EXISTS (SELECT 1 FROM circle_teachers t WHERE t.circleId=c.id AND t.teacherId=? AND t.endedAt IS NULL)'))
    .bind(...(supervisor ? [actor.id] : [day, actor.teacherId])).all<Row & { id: string; teachers?: string; scheduleDays: string }>();
  const ids = results.map(row => row.id);
  const list = JSON.stringify(ids);
  const contains = ' IN (SELECT value FROM json_each(?))';
  const from = ' FROM students s WHERE s.circleId' + contains;
  const [counts, attendance] = await Promise.all([
    db.prepare('SELECT count(*) AS students,sum(status=\'ACTIVE\') AS activeStudents,sum(status=\'SUSPENDED\') AS suspendedStudents' +
      from + ' AND deletedAt IS NULL').bind(list).first<{ students: number; activeStudents: number | null; suspendedStudents: number | null }>(),
    attendanceSummary(db, day, ids),
  ]);
  const activeCount = counts?.activeStudents ?? 0;
  const suspendedCount = counts?.suspendedStudents ?? 0;
  if (supervisor) {
    const suspendedList = await supervisedSuspensions(db, actor);
    const [teachers, transfers, upcoming] = await db.batch<{ count: number }>([
      db.prepare('SELECT count(DISTINCT teacherId) AS count FROM circle_teachers WHERE endedAt IS NULL AND circleId' + contains).bind(list),
      db.prepare("SELECT count(*) AS count FROM transfer_requests WHERE status='PENDING' AND (fromCircleId" + contains + ' OR toCircleId' + contains + ')').bind(list, list),
      db.prepare('SELECT count(*) AS count FROM exams e JOIN students s ON s.id=e.studentId WHERE ' + scheduled +
        ' AND s.deletedAt IS NULL AND s.circleId' + contains).bind(list),
    ]);
    return { role: 'SUPERVISOR', counts: { circles: ids.length, students: counts?.students ?? 0, activeStudents: activeCount,
      suspendedStudents: suspendedCount, teachers: teachers.results[0].count },
      pending: { transfers: transfers.results[0].count }, upcomingExamsCount: upcoming.results[0].count, ...attendance,
      circles: results.map(({ teachers: raw, ...row }) => {
        const links = JSON.parse(raw ?? '[]') as { role: string; name: string }[];
        return { ...row, scheduleDays: JSON.parse(row.scheduleDays ?? '[]'), isActive: !!row.isActive,
          primaryTeacher: links.find(link => link.role === 'PRIMARY')?.name ?? null,
          assistants: links.filter(link => link.role === 'ASSISTANT').map(link => link.name) };
      }), suspendedList };
  }
  const [recitations, pending, upcomingExams] = await Promise.all([
    db.prepare("SELECT count(*) AS n FROM recitations WHERE teacherId=? AND deletedAt IS NULL AND date(date)>=date(?,'-7 days')")
      .bind(actor.teacherId, day).first<number>('n'),
    db.prepare("SELECT count(*) AS n FROM exam_requests WHERE teacherId=? AND status='PENDING'").bind(actor.teacherId).first<number>('n'),
    exams(db, ids),
  ]);
  return { role: 'TEACHER', counts: { circles: ids.length, students: activeCount, suspendedStudents: suspendedCount,
    recitationsLast7Days: recitations ?? 0, pendingExamRequests: pending ?? 0 }, ...attendance,
    circles: results.map(row => ({ ...row, scheduleDays: JSON.parse(row.scheduleDays ?? '[]'),
      attendanceRecordedToday: !!row.attendanceRecordedToday })), upcomingExams };
}

async function supportOverview(db: D1Database, actor: Account) {
  const [stats, tickets] = await db.batch<Row>([
    db.prepare("SELECT count(*) AS total,COALESCE(sum(status='OPEN'),0) AS open,COALESCE(sum(status='IN_PROGRESS'),0) AS inProgress," +
      "COALESCE(sum(status='RESOLVED'),0) AS resolved,COALESCE(sum(status='CLOSED'),0) AS closed," +
      "COALESCE(sum(assignedToId=? AND status IN ('OPEN','IN_PROGRESS')),0) AS assignedToMe FROM support_tickets WHERE deletedAt IS NULL")
      .bind(actor.id),
    db.prepare("SELECT t.*,json_object('id',u.id,'fullName',u.fullName,'role',u.role) AS createdBy," +
      "CASE WHEN a.id IS NOT NULL THEN json_object('id',a.id,'fullName',a.fullName) END AS assignedTo" +
      " FROM support_tickets t JOIN users u ON u.id=t.createdById LEFT JOIN users a ON a.id=t.assignedToId" +
      " WHERE t.deletedAt IS NULL AND t.status IN ('OPEN','IN_PROGRESS') ORDER BY t.createdAt DESC LIMIT 10"),
  ]);
  return { role: 'SUPPORT', counts: stats.results[0], recentTickets: tickets.results.map(row => parse(row, 'createdBy','assignedTo')) };
}

export async function dashboardOverview(db: D1Database, actor: Account) {
  const day = today();
  const now = new Date().toISOString();
  const expired = "status='APPROVED' AND action='SUSPEND' AND returnedAt IS NULL AND date(endDate) < ?";
  const [, , counts] = await db.batch<{ students: number; circles: number }>([
    db.prepare("UPDATE students SET status='ACTIVE',updatedAt=? WHERE status='SUSPENDED' AND id IN" +
      ' (SELECT studentId FROM suspension_requests WHERE ' + expired + ')').bind(now, day),
    db.prepare("UPDATE suspension_requests SET returnedAt=?,returnedNote='انتهاء المدة تلقائياً',updatedAt=? WHERE " + expired).bind(now, now, day),
    db.prepare('SELECT ' + countQuery('students WHERE deletedAt IS NULL') + ' AS students,' +
      countQuery('circles WHERE deletedAt IS NULL') + ' AS circles'),
  ]);
  const schoolStats = counts.results[0];
  const result = actor.role === 'ADMIN' ? await adminOverview(db, day, schoolStats) :
    actor.role === 'SUPERVISOR' || actor.role === 'TEACHER' ? await teachingOverview(db, actor, day, actor.role === 'SUPERVISOR') :
      actor.role === 'SUPPORT' ? await supportOverview(db, actor) : { role: actor.role };
  return { ...result, schoolStats };
}
