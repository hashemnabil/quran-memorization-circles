import { HTTPException } from 'hono/http-exception';
import { forbidden } from '../middleware/access.ts';
import type { Account } from '../repositories/accounts.ts';
import { notFound } from '../repositories/school-scope.ts';
import { badRequest } from '../validators/accounts.ts';
import { absenceAlerts } from './circle-attendance.ts';
import { tokenHash } from './sessions.ts';

type ObjectData = Record<string, unknown>;
type Outcome = { opId: string; status: 'applied' | 'conflict' | 'rejected'; code?: string; message?: string; data?: ObjectData; replayed?: boolean };
type Operation = ObjectData & { opId: string; entity: string };
type Ledger = { fingerprint: string; outcome: Outcome; nonce?: string };
const ids = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statusValues = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'];
const isRecord = (value: unknown): value is ObjectData => !!value && typeof value === 'object' && !Array.isArray(value);
function allowKeys(value: ObjectData, allowed: string[]) {
  if (Object.keys(value).some(key => !allowed.includes(key))) throw badRequest('حقول غير مدعومة في العملية');
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (isRecord(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
function validId(value: unknown): value is string { return typeof value === 'string' && ids.test(value); }
function fields(value: unknown, field: 'studentId' | 'id') {
  if (!isRecord(value)) throw badRequest();
  allowKeys(value, [field, 'status', 'note', 'customStatus']);
  const { status, note, customStatus } = value;
  const id = value[field];
  if (!validId(id) || typeof status !== 'string' || !statusValues.includes(status) ||
      (note != null && (typeof note !== 'string' || note.length > 300)) ||
      (customStatus != null && (typeof customStatus !== 'string' || !/^[-a-zA-Z0-9_]{1,60}$/.test(customStatus)))) throw badRequest();
  return { id: id.toLowerCase(), status, customStatus: customStatus as string | undefined ?? null,
    note: status === 'EXCUSED' ? note as string | undefined ?? null : null };
}

// The ledger claim, data changes, alerts, and final result share one D1 batch.
// A nonce makes every write a no-op for a retry or a reused operation ID.
const owned = "EXISTS (SELECT 1 FROM processed_operations p WHERE p.opId=? AND p.accountId=? AND json_extract(p.result,'$.nonce')=?)";
const circleAccess = "(?='ADMIN' OR EXISTS (SELECT 1 FROM circle_teachers ct JOIN teacher_profiles t ON t.id=ct.teacherId" +
  " WHERE ct.circleId=c.id AND ct.endedAt IS NULL AND t.userId=? AND t.deletedAt IS NULL AND t.isActive=1) OR (?='SUPERVISOR' AND c.supervisorId=?))";
const accessArgs = (actor: Account) => [actor.role, actor.id, actor.role, actor.id];
const claimStart = 'INSERT INTO processed_operations (opId,accountId,result)';
const claimEnd = ' ON CONFLICT(opId,accountId) DO NOTHING';
const standardOutcome = { conflictPolicy: 'present-wins-otherwise-first-saved' };
const cannotApply = (opId: string, code: string): Outcome => ({ opId, status: 'rejected', code });

function storedResult(row: { result: string } | undefined, fingerprint: string, applied: boolean, opId: string): Outcome {
  if (!row) return cannotApply(opId, 'INVALID_DATA');
  const record: Ledger = JSON.parse(row.result);
  if (record.fingerprint !== fingerprint || !record.outcome) return cannotApply(opId, 'OP_ID_REUSED');
  return applied ? record.outcome : { ...record.outcome, replayed: true };
}

function audit(db: D1Database, actor: Account, action: string, type: string, id: string, message: string) {
  return db.prepare('INSERT INTO activity_logs (id,userId,action,entityType,entityId,summary) SELECT ?,?,?,?,?,? WHERE changes()>0')
    .bind(crypto.randomUUID(), actor.id, action, type, id, message);
}

const ledgerResult = (db: D1Database, nonceArgs: string[]) => db.prepare(
  "UPDATE processed_operations SET result=json_remove(result,'$.nonce') WHERE " +
  "opId=? AND accountId=? AND json_extract(result,'$.nonce')=? RETURNING result",
).bind(...nonceArgs);

const ledgerRead = (db: D1Database, op: Operation, actor: Account) =>
  db.prepare('SELECT result FROM processed_operations WHERE opId=? AND accountId=?').bind(op.opId, actor.id);

async function record(db: D1Database, actor: Account, op: Operation, data: ObjectData, fingerprint: string) {
  allowKeys(data, ['circleId', 'date', 'entries']);
  const day = data.date;
  const rawCircle = data.circleId;
  if (op.baseUpdatedAt !== undefined || !validId(rawCircle) || typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10) !== day ||
      day > new Date().toISOString().slice(0,10) || !Array.isArray(data.entries) ||
      data.entries.length < 1 || data.entries.length > 500) throw badRequest();
  const circle = rawCircle.toLowerCase();
  const entries = data.entries.map(value => {
    const { id: studentId, ...entry } = fields(value, 'studentId');
    return { ...entry, studentId, id: crypto.randomUUID() };
  });
  if (new Set(entries.map(entry => entry.studentId)).size !== entries.length) throw badRequest('طالب مكرر في كشف الحضور');
  const now = new Date().toISOString();
  const nonce = [op.opId, actor.id, crypto.randomUUID()];
  const payload = JSON.stringify(entries);
  const access = 'SELECT 1 FROM circles c WHERE c.id=? AND c.deletedAt IS NULL AND ' + circleAccess;
  const projection = "SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.studentId') AS studentId," +
    "json_extract(value,'$.status') AS status,json_extract(value,'$.customStatus') AS customStatus,json_extract(value,'$.note') AS note FROM json_each(?)";
  const plan = 'WITH input AS (' + projection + '), existing AS (' +
    ' SELECT i.*,a.status AS saved,a.circleId AS oldCircle FROM input i LEFT JOIN attendance a ON a.studentId=i.studentId AND date(a.date)=?' +
    '), state AS (SELECT EXISTS (' + access + ') AS allowed,' +
    ' NOT EXISTS (SELECT 1 FROM input i WHERE NOT EXISTS (SELECT 1 FROM students s WHERE s.id=i.studentId AND s.circleId=? AND s.deletedAt IS NULL)) AS roster,' +
    ' NOT EXISTS (SELECT 1 FROM existing e WHERE e.oldCircle<>?) AS sameCircle)';
  const conflictRows = "COALESCE((SELECT json_group_array(json_object('studentId',e.studentId,'requested',e.status,'saved'," +
    " CASE WHEN e.saved='PRESENT' OR e.status='PRESENT' THEN 'PRESENT' ELSE e.saved END)) FROM existing e" +
    " WHERE e.saved IS NOT NULL AND e.saved<>e.status),'[]')";
  const outcome = "CASE WHEN allowed=0 THEN json_object('opId',?,'status','rejected','code','FORBIDDEN')" +
    " WHEN roster=0 THEN json_object('opId',?,'status','rejected','code','INVALID_DATA')" +
    " WHEN sameCircle=0 THEN json_object('opId',?,'status','conflict','code','ATTENDANCE_OTHER_CIRCLE')" +
    " ELSE json_object('opId',?,'status','applied','data',json_object('circleId',?,'date',?,'changedCount'," +
    " (SELECT count(*) FROM existing e WHERE e.saved IS NULL OR (e.saved<>'PRESENT' AND e.status='PRESENT'))," +
    " 'conflicts',json(" + conflictRows + "),'conflictPolicy',?)) END";
  const useClaim = owned + " AND EXISTS (SELECT 1 FROM processed_operations WHERE opId=? AND accountId=? AND json_extract(result,'$.outcome.status')='applied')";
  const [claim, , , , finalized, saved] = await db.batch<{ result: string }>([
    db.prepare(plan + ' ' + claimStart + " SELECT ?,?,json_object('fingerprint',?,'nonce',?,'outcome',json(" +
      outcome + ')) FROM state WHERE 1=1' + claimEnd).bind(payload, day, circle, ...accessArgs(actor), circle, circle,
      op.opId, actor.id, fingerprint, nonce[2], op.opId, op.opId, op.opId, op.opId, circle, day, standardOutcome.conflictPolicy),
    db.prepare('WITH input AS (' + projection + ') INSERT INTO attendance (id,studentId,circleId,date,status,customStatus,note,recordedById,updatedAt)' +
      ' SELECT i.id,i.studentId,?,COALESCE((SELECT a.date FROM attendance a WHERE a.studentId=i.studentId AND date(a.date)=? LIMIT 1),?),' +
      ' i.status,i.customStatus,i.note,?,? FROM input i WHERE ' + useClaim +
      " ON CONFLICT(studentId,date) DO UPDATE SET status=excluded.status,customStatus=excluded.customStatus,note=NULL," +
      "recordedById=excluded.recordedById,updatedAt=excluded.updatedAt WHERE attendance.circleId=excluded.circleId" +
      " AND attendance.status<>'PRESENT' AND excluded.status='PRESENT'")
      .bind(payload,circle,day,day,actor.id,now,...nonce,op.opId,actor.id),
    audit(db, actor, 'ATTENDANCE_RECORD', 'Circle', circle, 'تسجيل حضور عبر المزامنة'),
    absenceAlerts(db, day, "SELECT studentId FROM attendance WHERE status='ABSENT' AND id IN (SELECT value FROM json_each(?))",
      [JSON.stringify(entries.map(row => row.id))]),
    ledgerResult(db, nonce), ledgerRead(db, op, actor),
  ]);
  return storedResult(finalized.results[0] ?? saved.results[0], fingerprint, claim.meta.changes === 1, op.opId);
}

async function correct(db: D1Database, actor: Account, op: Operation, data: ObjectData, fingerprint: string) {
  const entry = fields(data, 'id');
  const version = op.baseUpdatedAt;
  if (typeof version !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(version) ||
      !Number.isFinite(Date.parse(version))) throw badRequest();
  const now = new Date(Math.max(Date.now(), Date.parse(version) + 1)).toISOString();
  const nonce = [op.opId, actor.id, crypto.randomUUID()];
  const candidate = 'SELECT a.id,a.date,a.status,a.updatedAt, s.id AS studentId, s.circleId AS liveCircle,a.circleId,' +
    ' EXISTS (SELECT 1 FROM circles c WHERE c.id=a.circleId AND c.deletedAt IS NULL AND ' + circleAccess + ') AS oldScope,' +
    ' EXISTS (SELECT 1 FROM circles c WHERE c.id=s.circleId AND c.deletedAt IS NULL AND ' + circleAccess + ') AS liveScope' +
    ' FROM attendance a JOIN students s ON s.id=a.studentId AND s.deletedAt IS NULL WHERE a.id=?';
  const normalizedVersion = "substr(updatedAt,1,23) || 'Z'";
  const claim = "WITH candidate AS (" + candidate + "), evaluated AS (SELECT * FROM candidate UNION ALL SELECT null,null,null,null,null,null,null,0,0 WHERE NOT EXISTS (SELECT 1 FROM candidate)) " +
    claimStart + " SELECT ?,?,json_object('fingerprint',?,'nonce',?,'day',date(date),'wasAbsent',status='ABSENT','outcome'," +
    "json(CASE WHEN id IS NULL THEN json_object('opId',?,'status','rejected','code','NOT_FOUND')" +
    " WHEN oldScope=0 OR (liveScope=0 AND ?<>'ADMIN') THEN json_object('opId',?,'status','rejected','code','FORBIDDEN')" +
    " WHEN " + normalizedVersion + "<>? THEN json_object('opId',?,'status','conflict','code','STALE_VERSION')" +
    " ELSE json_object('opId',?,'status','applied','data',json_object('id',id)) END)) FROM evaluated WHERE 1=1" + claimEnd;
  const useClaim = owned + " AND EXISTS (SELECT 1 FROM processed_operations WHERE opId=? AND accountId=? AND json_extract(result,'$.outcome.status')='applied')";
  const steps: D1PreparedStatement[] = [
    db.prepare(claim).bind(...accessArgs(actor), ...accessArgs(actor), entry.id, op.opId, actor.id, fingerprint, nonce[2],
      op.opId, actor.role, op.opId, version, op.opId, op.opId),
    db.prepare('UPDATE attendance SET status=?,customStatus=?,note=?,recordedById=?,updatedAt=? WHERE id=? AND ' + useClaim)
      .bind(entry.status, entry.customStatus, entry.note, actor.id, now, entry.id, ...nonce, op.opId, actor.id),
    audit(db, actor, 'ATTENDANCE_UPDATE', 'Attendance', entry.id, 'تصحيح سجل الحضور عبر المزامنة'),
  ];
  if (entry.status === 'ABSENT') {
    const day = await db.prepare('SELECT date(date) AS day FROM attendance WHERE id=?').bind(entry.id).first<string>('day');
    if (day) steps.push(absenceAlerts(db, day,
      "SELECT studentId FROM attendance WHERE id=? AND updatedAt=? AND " + useClaim +
      " AND EXISTS (SELECT 1 FROM processed_operations WHERE opId=? AND accountId=? AND json_extract(result,'$.wasAbsent')=0)",
      [entry.id, now, ...nonce, op.opId, actor.id, op.opId, actor.id]));
  }
  const [started, ...results] = await db.batch<{ result: string }>([...steps, ledgerResult(db, nonce), ledgerRead(db, op, actor)]);
  return storedResult(results.at(-2)?.results[0] ?? results.at(-1)?.results[0], fingerprint, started.meta.changes === 1, op.opId);
}

export async function replayAttendance(db: D1Database, actor: Account, body: unknown) {
  if (!isRecord(body)) throw badRequest();
  allowKeys(body, ['accountId', 'operations']);
  if (body.accountId !== undefined && body.accountId !== actor.id) throw forbidden();
  if (!Array.isArray(body.operations) || !body.operations.length || body.operations.length > 100) throw badRequest();
  const operations = body.operations.map(value => {
    if (!isRecord(value) || typeof value.opId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value.opId) ||
        typeof value.entity !== 'string' || !value.entity.trim()) throw badRequest();
    return value as Operation;
  });
  if (new Set(operations.map(value => value.opId)).size !== operations.length) throw badRequest('معرّف العملية مكرر');
  const results: Outcome[] = [];
  for (const op of operations) {
    if (op.entity !== 'attendance' || (op.kind !== 'record' && op.kind !== 'correct')) {
      results.push(cannotApply(op.opId, 'UNSUPPORTED_OPERATION'));
      continue;
    }
    if (!['ADMIN','SUPERVISOR','TEACHER'].includes(actor.role)) {
      results.push(cannotApply(op.opId, 'FORBIDDEN'));
      continue;
    }
    try {
      allowKeys(op, ['opId', 'entity', 'kind', 'data', 'baseUpdatedAt']);
      if (!isRecord(op.data)) throw badRequest();
      const hash = await tokenHash(canonical(op));
      results.push(op.kind === 'record' ? await record(db, actor, op, op.data, hash) :
        await correct(db, actor, op, op.data, hash));
    } catch (error) {
      if (!(error instanceof HTTPException) || error.status >= 500) throw error;
      results.push({ ...cannotApply(op.opId, error.status === 403 ? 'FORBIDDEN' : 'INVALID_DATA'), message: error.message });
    }
  }
  return { version: 1, accountId: actor.id, results };
}
