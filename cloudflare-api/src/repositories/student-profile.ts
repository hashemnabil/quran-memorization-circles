import { calculateSurahAchievements, type AchievementRecitation } from '../domain/surah-achievements.ts';
import type { Account } from './accounts.ts';
import { assertStudent, isoDate, notFound } from './school-scope.ts';

const author = "json_object('id',u.id,'fullName',u.fullName,'role',u.role) AS author";
const teacher = "json_object('user',json_object('fullName',u.fullName)) AS teacher";
type Row = Record<string, unknown>;
const unpack = (row: Row, key: string) => ({ ...row, [key]: JSON.parse(String(row[key] ?? 'null')) });

export function noteShape(row: Row) {
  return { ...unpack(row, 'author'), isPrivate: !!row.isPrivate };
}

export async function studentNotes(db: D1Database, id: string, own: boolean, limit?: number) {
  const result = await db.prepare('SELECT n.*,' + author + ' FROM student_notes n JOIN users u ON u.id=n.authorId' +
    ' WHERE n.studentId=? AND n.deletedAt IS NULL' + (own ? ' AND n.isPrivate=0' : '') +
    ' ORDER BY n.createdAt DESC' + (limit ? ' LIMIT 10' : '')).bind(id).all<Row>();
  return result.results.map(noteShape);
}

export async function evaluations(db: D1Database, id: string) {
  const { results } = await db.prepare('SELECT e.*,' + author + ' FROM student_evaluations e JOIN users u ON u.id=e.authorId' +
    ' WHERE e.studentId=? ORDER BY e.createdAt DESC').bind(id).all<Row>();
  return results.map(row => unpack(row, 'author'));
}

export async function studentProfile(db: D1Database, actor: Account, id: string) {
  await assertStudent(db, actor, id);
  const row = await db.prepare("SELECT s.id,s.code,s.fullName,s.totalPoints,s.birthDate,s.gender,s.nationalId,s.guardianName," +
    "s.guardianPhone,s.status,s.isApproved,s.evaluation,s.memorizedParts,s.currentSurah,s.currentPage,s.photoUrl,s.enrollmentDate,s.createdAt," +
    "s.address,s.phone,s.fatherNationalId,s.guardianRelation,s.notes,s.evaluationNote,s.evaluatedAt,s.updatedAt,s.circleId," +
    "CASE WHEN u.id IS NOT NULL THEN json_object('username',u.username,'email',u.email) END AS user," +
    "CASE WHEN c.id IS NOT NULL THEN json_object('id',c.id,'name',c.name,'code',c.code,'supervisor'," +
    "CASE WHEN sup.id IS NOT NULL THEN json_object('id',sup.id,'fullName',sup.fullName) END,'teachers'," +
    "json((SELECT json_group_array(json_object('role',ct.role,'teacher',json_object('id',t.id,'user',json_object('fullName',tu.fullName))))" +
    " FROM circle_teachers ct JOIN teacher_profiles t ON t.id=ct.teacherId JOIN users tu ON tu.id=t.userId" +
    " WHERE ct.circleId=c.id AND ct.endedAt IS NULL))) END AS circle FROM students s" +
    " LEFT JOIN users u ON u.id=s.userId LEFT JOIN circles c ON c.id=s.circleId LEFT JOIN users sup ON sup.id=c.supervisorId" +
    ' WHERE s.id=? AND s.deletedAt IS NULL').bind(id).first<Row>();
  if (!row) throw notFound();
  const [notes, bundle] = await Promise.all([
    studentNotes(db, id, actor.role === 'STUDENT', 10),
    db.batch<Row>([
      db.prepare('SELECT status,count(*) AS count FROM attendance WHERE studentId=? GROUP BY status').bind(id),
      db.prepare('SELECT r.*,' + teacher + ' FROM recitations r JOIN teacher_profiles t ON t.id=r.teacherId JOIN users u ON u.id=t.userId' +
        ' WHERE r.studentId=? AND r.deletedAt IS NULL ORDER BY r.date DESC,r.createdAt DESC LIMIT 1').bind(id),
      db.prepare("SELECT * FROM suspension_requests WHERE studentId=? AND status='APPROVED' AND returnedAt IS NULL AND" +
        " (endDate IS NULL OR date(endDate)>=date('now')) ORDER BY createdAt DESC LIMIT 1").bind(id),
      db.prepare("SELECT e.result,sec.name FROM exams e JOIN exam_sections sec ON sec.id=e.sectionId" +
        " WHERE e.studentId=? AND e.status='COMPLETED' ORDER BY sec.\"order\" DESC").bind(id),
      db.prepare("SELECT e.id AS enrollmentId,e.enrolledAt,e.endedAt,c.id,c.name,c.code,c.type,c.startDate,c.endDate,c.isActive,c.instructorName," +
        "CASE WHEN u.id IS NOT NULL THEN json_object('id',u.id,'fullName',u.fullName) END AS instructor" +
        ' FROM course_enrollments e JOIN courses c ON c.id=e.courseId LEFT JOIN users u ON u.id=c.instructorId' +
        ' WHERE e.studentId=? ORDER BY e.enrolledAt DESC').bind(id),
      db.prepare('SELECT p.*,' + teacher + ' FROM preparation_assignments p JOIN teacher_profiles t ON t.id=p.teacherId JOIN users u ON u.id=t.userId' +
        ' WHERE p.studentId=? ORDER BY p.createdAt DESC LIMIT 10').bind(id),
      db.prepare('SELECT * FROM surah_completions WHERE studentId=? ORDER BY completedAt DESC').bind(id),
      db.prepare('SELECT count(*) AS sessions,COALESCE(sum(points),0) AS points,COALESCE(sum(mistakes),0) AS mistakes,' +
        'COALESCE(sum(warnings),0) AS warnings,COALESCE(sum(versesCount),0) AS verses FROM recitations WHERE studentId=? AND deletedAt IS NULL').bind(id),
      db.prepare("SELECT id,type,fromSurah,fromAyah,toSurah,toAyah,evaluation,date,createdAt,updatedAt FROM recitations" +
        " WHERE studentId=? AND deletedAt IS NULL AND evaluation='EXCELLENT' ORDER BY date,createdAt,id").bind(id),
    ]),
  ]);
  const [attendance, recitation, suspended, exams, courses, preparations, completions, points, achievements] = bundle.map(result => result.results);
  const total = attendance.reduce((sum, item) => sum + Number(item.count), 0);
  const count = (status: string) => Number(attendance.find(item => item.status === status)?.count ?? 0);
  const present = count('PRESENT') + count('LATE');
  const passed = exams.filter(item => item.result === 'PASSED');
  const fromSurahs = completions.reduce((sum, value) => sum + Number(value.points), 0);
  const fromRecitations = Number(points[0].points);
  const dates = (item: Row, ...keys: string[]) => ({ ...item, ...Object.fromEntries(keys.map(key => [key, isoDate(item[key] as string | null)])) });
  const last = recitation[0] ? dates(unpack(unpack(recitation[0], 'teacher'), 'scoringSnapshot'), 'date') : null;
  const active = suspended[0] ? dates(suspended[0], 'startDate', 'endDate') : null;
  const circle = JSON.parse(String(row.circle ?? 'null')) as { teachers: { role: string; teacher: { id: string; user: { fullName: string } } }[];
    supervisor: { fullName: string } | null } | null;
  const primary = circle?.teachers.find(link => link.role === 'PRIMARY')?.teacher;
  const records = achievements.map(item => dates(item, 'date')) as unknown as AchievementRecitation[];
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    ...dates(unpack(row, 'user'), 'birthDate', 'enrollmentDate'), isApproved: !!row.isApproved, circle,
    teacherName: primary?.user.fullName ?? null, teacherId: primary?.id ?? null, supervisorName: circle?.supervisor?.fullName ?? null,
    lastRecitation: last, activeSuspension: active ? { ...active, remainingDays: active.endDate ?
      Math.max(0, Math.ceil((Date.parse(String(active.endDate)) - Date.now()) / 86400000)) : null } : null,
    noteEntries: notes,
    courses: courses.map(item => ({ ...dates(unpack(item, 'instructor'), 'startDate', 'endDate'),
      isActive: !!item.isActive, isCurrent: item.endedAt === null && !!item.isActive })),
    preparations: preparations.map(item => dates(unpack(item, 'teacher'), 'dueDate')),
    surahCompletions: completions, surahAchievements: calculateSurahAchievements(records), achievementRecitations: records,
    points: { total: row.totalPoints, fromRecitations: round(fromRecitations), fromSurahs: round(fromSurahs),
      fromAttendance: round(Number(row.totalPoints) - fromRecitations - fromSurahs), sessions: points[0].sessions,
      verses: points[0].verses, mistakes: points[0].mistakes, warnings: points[0].warnings, surahsCompleted: completions.length },
    attendanceSummary: { total, present, absent: count('ABSENT'), excused: count('EXCUSED'),
      attendanceRate: total ? Math.round(present / total * 100) : 0 },
    examSummary: { passed: passed.length, failed: exams.filter(item => item.result === 'FAILED').length, lastPassedSection: passed[0]?.name ?? null },
  };
}
