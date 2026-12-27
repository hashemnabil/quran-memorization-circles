export interface Account {
  id: string;
  username: string;
  email: string | null;
  passwordHash: string;
  fullName: string;
  role: string;
  phone: string | null;
  avatarUrl: string | null;
  jobTitle: string | null;
  specialization: string | null;
  isActive: number;
  mustChangePassword: number;
  lastLoginAt: string | null;
  teacherId: string | null;
  teacherActive: number | null;
  teacherDeletedAt: string | null;
}

const accountSelect = `SELECT u.*, t.id AS teacherId, t.isActive AS teacherActive,
  t.deletedAt AS teacherDeletedAt FROM users u LEFT JOIN teacher_profiles t ON t.userId = u.id`;

export const eligible = `u.deletedAt IS NULL AND u.isActive = 1
  AND u.role NOT IN ('PARENT', 'EXAM_COMMITTEE')
  AND (u.role <> 'TEACHER' OR (t.id IS NOT NULL AND t.isActive = 1 AND t.deletedAt IS NULL))`;

export function canSignIn(account: Account | null): account is Account {
  return !!account?.isActive && !['PARENT', 'EXAM_COMMITTEE'].includes(account.role) &&
    (account.role !== 'TEACHER' || !!account.teacherActive && !account.teacherDeletedAt);
}

export function byUsername(db: D1Database, username: string) {
  return db.prepare(accountSelect + ' WHERE u.username = ? AND u.deletedAt IS NULL')
    .bind(username).first<Account>();
}

export function bySession(db: D1Database, id: string, session: string) {
  return db.prepare(accountSelect + ` JOIN refresh_tokens s ON s.userId = u.id
    WHERE u.id = ? AND s.id = ? AND s.revokedAt IS NULL
    AND julianday(s.expiresAt) > julianday('now') AND ${eligible}`)
    .bind(id, session).first<Account>();
}

export function byRefreshHash(db: D1Database, hash: string) {
  return db.prepare(accountSelect + ` JOIN refresh_tokens s ON s.userId = u.id
    WHERE s.tokenHash = ? AND s.revokedAt IS NULL
    AND julianday(s.expiresAt) > julianday('now') AND ${eligible}`)
    .bind(hash).first<Account>();
}

export function activity(db: D1Database, actor: string, id: string, action: string, summary: string) {
  return db.prepare(`INSERT INTO activity_logs (id, userId, action, entityType, entityId, summary)
    VALUES (?, ?, ?, 'User', ?, ?)`).bind(crypto.randomUUID(), actor, action, id, summary);
}

export function publicAccount(user: Account) {
  return {
    id: user.id, username: user.username, email: user.email, fullName: user.fullName,
    role: user.role, avatarUrl: user.avatarUrl, phone: user.phone,
    isActive: !!user.isActive, mustChangePassword: !!user.mustChangePassword, teacherId: user.teacherId,
  };
}

export async function teacherProfile(db: D1Database, id: string) {
  const teacher = await db.prepare('SELECT * FROM teacher_profiles WHERE userId = ?').bind(id)
    .first<Record<string, unknown>>();
  return teacher && { ...teacher, isActive: !!teacher.isActive };
}
