import type { Account } from './accounts.ts';
import { assertStudent, isoDate } from './school-scope.ts';

type Row = Record<string, string | null>;
function decode(rows: Row[], json: string[], dates: string[] = []) {
  return rows.map(row => {
    const decoded: Record<string, unknown> = { ...row };
    for (const field of json) decoded[field] = JSON.parse(row[field] ?? 'null');
    for (const field of dates) decoded[field] = isoDate(row[field]);
    return decoded;
  });
}
const named = (alias: string) => "CASE WHEN " + alias + ".id IS NOT NULL THEN json_object('fullName'," + alias + '.fullName) END';

export async function studentHistory(db: D1Database, actor: Account, id: string) {
  await assertStudent(db, actor, id);
  const [memberships, suspensions, evaluations, exams, attendance, recitations, summons] = await db.batch<Row>([
    db.prepare("SELECT m.*,json_object('id',c.id,'name',c.name,'code',c.code) AS circle FROM circle_memberships m" +
      ' JOIN circles c ON c.id=m.circleId WHERE m.studentId=? ORDER BY m.startedAt DESC,m.id').bind(id),
    db.prepare('SELECT r.*,' + named('u') + ' AS requestedBy,' + named('d') + ' AS decidedBy FROM suspension_requests r' +
      ' JOIN users u ON u.id=r.requestedById LEFT JOIN users d ON d.id=r.decidedById WHERE r.studentId=? ORDER BY r.createdAt DESC,r.id').bind(id),
    db.prepare('SELECT e.*,' + named('u') + ' AS author FROM student_evaluations e LEFT JOIN users u ON u.id=e.authorId' +
      ' WHERE e.studentId=? ORDER BY e.createdAt DESC,e.id LIMIT 20').bind(id),
    db.prepare("SELECT e.*,json_object('name',s.name,'order',s.\"order\") AS section," +
      " (SELECT json_group_array(json_object('section',json_object('name',es.name,'order',es.\"order\"))) FROM exam_sections_on_exams x" +
      ' JOIN exam_sections es ON es.id=x.sectionId WHERE x.examId=e.id) AS sections FROM exams e JOIN exam_sections s ON s.id=e.sectionId' +
      ' WHERE e.studentId=? ORDER BY e.scheduledAt DESC,e.id').bind(id),
    db.prepare('SELECT * FROM attendance WHERE studentId=? ORDER BY date(date) DESC,id LIMIT 100').bind(id),
    db.prepare('SELECT * FROM recitations WHERE studentId=? AND deletedAt IS NULL ORDER BY date(date) DESC,createdAt DESC,id LIMIT 100').bind(id),
    db.prepare('SELECT g.*,' + named('u') + ' AS issuedBy,CASE WHEN g.smsMessageId IS NOT NULL THEN coalesce(m.status,\'UNKNOWN\') END AS smsStatus' +
      ' FROM guardian_summons g JOIN users u ON u.id=g.issuedById LEFT JOIN sms_messages m ON m.id=g.smsMessageId' +
      ' WHERE g.studentId=? ORDER BY g.createdAt DESC,g.id').bind(id),
  ]);
  return { memberships: decode(memberships.results, ['circle']), suspensions: decode(suspensions.results, ['requestedBy', 'decidedBy'], ['startDate', 'endDate']),
    evaluations: decode(evaluations.results, ['author']), exams: decode(exams.results, ['section', 'sections', 'grading']),
    attendance: decode(attendance.results, ['scoringSnapshot'], ['date']),
    recitations: decode(recitations.results, ['typeCounters', 'wordErrors', 'gradingSnapshot'], ['date']),
    summons: decode(summons.results, ['issuedBy']) };
}
