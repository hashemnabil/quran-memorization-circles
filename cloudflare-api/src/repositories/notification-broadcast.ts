import { badRequest, requiredText } from '../validators/accounts.ts';
import type { LiveNotice } from '../services/realtime-delivery.ts';

const audiences = {
  ALL: "u.role<>'PARENT'",
  STAFF: "u.role IN ('FOUNDER','ADMIN','TEACHER','SUPERVISOR','EXAM_COMMITTEE')",
  ADMIN: "u.role IN ('FOUNDER','ADMIN')",
  TEACHER: "u.role='TEACHER'",
  STUDENT: "u.role='STUDENT'",
  CIRCLE: "u.role='STUDENT' AND EXISTS (SELECT 1 FROM students s JOIN circles c ON c.id=s.circleId" +
    ' WHERE s.userId=u.id AND s.deletedAt IS NULL AND c.deletedAt IS NULL AND c.id=?)',
} as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function recipientDirectory(db: D1Database) {
  const [users, circles, students] = await db.batch([
    db.prepare('SELECT u.id,u.fullName,u.username,u.role,s.circleId FROM users u LEFT JOIN students s ON s.userId=u.id' +
      " WHERE u.deletedAt IS NULL AND u.isActive=1 AND u.role<>'PARENT' AND s.deletedAt IS NULL ORDER BY u.fullName,u.id"),
    db.prepare('SELECT id,name FROM circles WHERE deletedAt IS NULL ORDER BY name,id'),
    db.prepare('SELECT id,fullName,circleId FROM students WHERE deletedAt IS NULL AND userId IS NULL ORDER BY fullName,id'),
  ]);
  return { users: users.results, circles: circles.results, studentsWithoutAccounts: students.results };
}

export async function broadcast(db: D1Database, actorId: string, input: Record<string, unknown>) {
  const title = requiredText(input.title, 160);
  const body = requiredText(input.body, 3000);
  const { audience, selection, circleId, userIds } = input;
  if (typeof audience !== 'string' || !Object.hasOwn(audiences, audience) ||
      (selection !== 'ALL' && selection !== 'SELECTED') || !Array.isArray(userIds) || userIds.length > 5000 ||
      userIds.some(id => typeof id !== 'string' || !uuid.test(id)) || new Set(userIds).size !== userIds.length ||
      (selection === 'SELECTED') !== Boolean(userIds.length) ||
      (audience === 'CIRCLE' ? typeof circleId !== 'string' || !uuid.test(circleId) : circleId != null)) throw badRequest();

  const eligible = 'SELECT u.id FROM users u WHERE u.isActive=1 AND u.deletedAt IS NULL AND ' +
    audiences[audience as keyof typeof audiences] +
    (selection === 'SELECTED' ? ' AND u.id IN (SELECT value FROM json_each(?))' : '');
  const args = [...(typeof circleId === 'string' ? [circleId] : []), ...(selection === 'SELECTED' ? [JSON.stringify(userIds)] : [])];
  const id = "lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))";
  const { results } = await db.prepare('WITH eligible AS (' + eligible + ')' +
    ' INSERT INTO notifications (id,userId,type,title,body,data) SELECT ' + id +
    ",eligible.id,'ANNOUNCEMENT',?,?,? FROM eligible WHERE (?=0 OR (SELECT count(*) FROM eligible)=?) RETURNING *")
    .bind(...args, title, body, JSON.stringify({ sentBy: actorId, source: 'ADMIN_BROADCAST' }), userIds.length, userIds.length).all<LiveNotice>();
  if (!results.length) throw badRequest('راجع المستلمين؛ بعض الحسابات غير نشطة أو خارج الفئة المحددة');
  return results;
}
