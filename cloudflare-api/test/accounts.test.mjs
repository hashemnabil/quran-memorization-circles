import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import bcrypt from 'bcryptjs';
import { decode, sign } from 'hono/jwt';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import app from '../src/index.ts';

const secret = crypto.randomUUID();
const password = crypto.randomUUID();
const fixtures = [
  ['owner', 'FOUNDER'], ['admin-one', 'ADMIN'], ['supervisor-one', 'SUPERVISOR'],
  ['teacher-one', 'TEACHER'], ['student-one', 'STUDENT'], ['student-other', 'STUDENT'],
  ['parent-one', 'PARENT'], ['committee-one', 'EXAM_COMMITTEE'], ['support-one', 'SUPPORT'],
];
let runtime;
let db;
let hash;

before(async () => {
  runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: 'export default { fetch() { return new Response() } };',
    d1Databases: ['DB'],
  }));
  db = await runtime.getD1Database('DB');
  hash = await bcrypt.hash(password, 4);
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    const sql = readFileSync(new URL(name, migrations), 'utf8').replace(/^--.*$/gm, '');
    await db.batch(sql.split(/;\s*(?:\n|$)/).filter(statement => statement.trim()).map(statement => db.prepare(statement)));
  }
});

beforeEach(async () => {
  await db.batch([
    ...['students', 'circles', 'users', 'login_limits', 'activity_logs'].map(table => db.prepare('DELETE FROM ' + table)),
    ...fixtures.map(([id, role]) => db.prepare('INSERT INTO users (id, username, fullName, role, passwordHash, updatedAt) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, id, id, role, hash, new Date().toISOString())),
    db.prepare("INSERT INTO teacher_profiles (id, userId, updatedAt) VALUES ('profile-one', 'teacher-one', ?)").bind(new Date().toISOString()),
  ]);
});

after(async () => { await runtime?.dispose(); });

async function request(path, { method = 'GET', body, token, ip = '127.0.0.1', bindings = {} } = {}) {
  const response = await app.request('/api' + path, {
    method,
    headers: {
      'CF-Connecting-IP': ip,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { DB: db, JWT_ACCESS_SECRET: secret, ...bindings });
  return { status: response.status, data: await response.json(), headers: response.headers };
}

const login = (username, given = password, options) =>
  request('/auth/login', { method: 'POST', body: { username, password: given }, ...options });
const refresh = refreshToken => request('/auth/refresh', { method: 'POST', body: { refreshToken } });
const access = async username => {
  const result = await login(username);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.accessToken;
};

test('health probes real local D1 and both self-profile routes preserve the JWT contract', async () => {
  assert.deepEqual((await request('/health')).data, { status: 'ok' });
  const result = await login('  TEACHER-ONE  ');
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.match(result.data.refreshToken, /^[a-f0-9]{96}$/);
  const { payload } = decode(result.data.accessToken);
  assert.equal(payload.sub, 'teacher-one');
  assert.equal(payload.role, 'TEACHER');
  assert.equal(payload.exp - payload.iat, 1800);
  const stored = await db.prepare('SELECT tokenHash FROM refresh_tokens WHERE id = ?').bind(payload.sid).first('tokenHash');
  assert.match(stored, /^[a-f0-9]{64}$/);
  assert.notEqual(stored, result.data.refreshToken);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM activity_logs WHERE action = 'LOGIN'").first('n'), 1);
  const profile = await request('/auth/me', { token: result.data.accessToken });
  assert.equal(profile.data.teacherProfile.id, 'profile-one');
  assert.ok(profile.data.lastLoginAt);
  assert.deepEqual((await request('/users/me', { token: result.data.accessToken })).data, profile.data);
  assert.equal('passwordHash' in profile.data, false);
});

test('wrong credentials and ineligible accounts return the same response', async () => {
  const wrong = await login('teacher-one', 'wrong');
  const unknown = await login('unknown');
  assert.equal(wrong.status, 401);
  assert.equal(unknown.data.message, wrong.data.message);
  assert.equal((await login('parent-one')).status, 401);
  assert.equal((await login('committee-one')).status, 401);
  await db.prepare("UPDATE teacher_profiles SET isActive = 0 WHERE id = 'profile-one'").run();
  assert.equal((await login('teacher-one')).status, 401);
  assert.equal((await login('', '')).status, 400);
});

test('login rate limit is persisted and isolated by IP', async () => {
  for (let attempt = 0; attempt < 8; attempt++) assert.equal((await login('teacher-one', 'wrong')).status, 401);
  const limited = await login('teacher-one');
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get('retry-after'));
  assert.equal((await login('teacher-one', password, { ip: '127.0.0.2' })).status, 200);
});

test('refresh rotates atomically and rejects replay, expired refresh, and revoked access', async () => {
  const original = (await login('admin-one')).data;
  const results = await Promise.all([refresh(original.refreshToken), refresh(original.refreshToken)]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 401]);
  const next = results.find(result => result.status === 200).data;
  assert.equal((await request('/auth/me', { token: original.accessToken })).status, 401);
  assert.equal((await request('/auth/me', { token: next.accessToken })).status, 200);
  assert.equal((await refresh(original.refreshToken)).status, 401);
  await db.prepare("UPDATE refresh_tokens SET expiresAt = '2000-01-01T00:00:00.000Z' WHERE revokedAt IS NULL").run();
  assert.equal((await refresh(next.refreshToken)).status, 401);
  assert.equal((await request('/auth/me', { token: next.accessToken })).status, 401);
});

test('protected routes verify signature, expiry, session ownership, and the current role', async () => {
  assert.equal((await request('/users')).status, 401);
  const token = await access('teacher-one');
  const { payload } = decode(token);
  assert.equal((await request('/users', { token })).status, 403);
  await db.prepare("UPDATE users SET role = 'ADMIN' WHERE id = 'teacher-one'").run();
  assert.equal((await request('/users', { token })).status, 200);
  const expired = await sign({ ...payload, exp: 1, iat: 1 }, secret, 'HS256');
  const foreignSid = await sign({ ...payload, sub: 'admin-one' }, secret, 'HS256');
  const wrongKey = await sign(payload, crypto.randomUUID(), 'HS256');
  for (const invalid of [expired, foreignSid, wrongKey]) assert.equal((await request('/auth/me', { token: invalid })).status, 401);
  await db.prepare("UPDATE users SET isActive = 0 WHERE id = 'teacher-one'").run();
  assert.equal((await request('/auth/me', { token })).status, 401);
});

test('logout only revokes sessions belonging to the caller and supports logging out everywhere', async () => {
  const first = (await login('admin-one')).data;
  const second = (await login('admin-one')).data;
  const other = (await login('teacher-one')).data;
  const logout = (token, body) => request('/auth/logout', { method: 'POST', token, body });
  assert.equal((await logout(first.accessToken, { refreshToken: other.refreshToken })).status, 200);
  assert.equal((await request('/auth/me', { token: other.accessToken })).status, 200);
  assert.equal((await logout(first.accessToken, { refreshToken: first.refreshToken })).status, 200);
  assert.equal((await request('/auth/me', { token: first.accessToken })).status, 401);
  assert.equal((await logout(second.accessToken)).status, 200);
  assert.equal((await refresh(second.refreshToken)).status, 401);
});

test('profile restrictions and password reset require changing the temporary password', async () => {
  const admin = await access('admin-one');
  const teacher = await access('teacher-one');
  assert.equal((await request('/auth/profile', { method: 'PATCH', token: teacher, body: { fullName: 'Other' } })).status, 400);
  assert.equal((await request('/auth/profile', { method: 'PATCH', token: teacher, body: { avatarUrl: 'https://example.invalid/avatar' } })).status, 200);
  const temporary = crypto.randomUUID();
  assert.equal((await request('/users/teacher-one/reset-password', {
    method: 'PATCH', token: admin, body: { newPassword: temporary },
  })).status, 200);
  assert.equal((await request('/auth/me', { token: teacher })).status, 401);
  const token = (await login('teacher-one', temporary)).data.accessToken;
  assert.equal((await request('/auth/me', { token })).data.mustChangePassword, true);
  assert.equal((await request('/users/directory', { token })).status, 403);
  const replacement = crypto.randomUUID();
  assert.equal((await request('/auth/change-password', { method: 'PATCH', token,
    body: { currentPassword: temporary, newPassword: replacement } })).status, 200);
  assert.equal((await request('/auth/me', { token })).status, 401);
  assert.equal((await login('teacher-one', replacement)).data.user.mustChangePassword, false);
});

test('admin user lifecycle preserves directory, staff, stats, and last-admin protections', async () => {
  const owner = await access('owner');
  const supervisor = await access('supervisor-one');
  const student = await access('student-one');
  assert.equal((await request('/users/stats', { token: supervisor })).status, 403);
  assert.equal((await request('/users/staff', { token: student })).status, 403);
  const staff = await request('/users/staff', { token: supervisor });
  assert.equal(staff.status, 200, JSON.stringify(staff.data));
  assert.ok(staff.data.data.some(row => row.teacher?.id === 'profile-one'));
  assert.equal((await request('/users/stats', { token: owner })).data.total, fixtures.length);
  assert.deepEqual((await request('/users/directory', { token: student })).data.map(row => row.id).sort(), ['admin-one', 'owner']);
  const post = body => request('/users', { method: 'POST', token: owner, body });
  assert.equal((await post({ username: 'new-owner', role: 'FOUNDER', fullName: 'Name', password })).status, 403);
  const created = await post({ username: 'new-teacher', role: 'TEACHER', fullName: 'Name', password });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.id;
  assert.equal('passwordHash' in created.data, false);
  assert.equal((await post({ username: 'new-teacher', role: 'TEACHER', fullName: 'Name', password })).status, 409);
  const detail = await request('/users/' + id, { token: owner });
  assert.equal(detail.data.teacher.userId, id);
  assert.equal((await request('/users?search=New-Teacher&limit=1', { token: owner })).data.meta.total, 1);
  const teacher = await access('new-teacher');
  const patch = (path, body) => request('/users/' + path, { method: 'PATCH', token: owner, body });
  assert.equal((await patch(id, { jobTitle: 'Staff' })).data.jobTitle, 'Staff');
  assert.equal((await patch(id + '/deactivate')).data.isActive, false);
  assert.equal((await request('/auth/me', { token: teacher })).status, 401);
  assert.equal((await patch(id + '/activate')).data.isActive, true);
  assert.equal((await patch('admin-one/deactivate')).status, 400);
  assert.equal((await patch('admin-one', { role: 'SUPPORT' })).status, 400);
  assert.equal((await request('/users/owner', { method: 'DELETE', token: owner })).status, 403);
  assert.equal((await request('/users/' + id, { method: 'DELETE', token: owner })).status, 200);
  assert.equal((await request('/users/' + id, { token: owner })).status, 404);
});

test('bulk soft delete preserves the founder, archived parent, self, and last administrator', async () => {
  const owner = await access('owner');
  const result = await request('/users/bulk-delete', { method: 'POST', token: owner,
    body: { ids: ['owner', 'parent-one', 'support-one', 'admin-one', 'support-one'] } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(result.data.deleted, 1);
  assert.equal(result.data.skipped.length, 3);
  assert.ok(await db.prepare("SELECT deletedAt FROM users WHERE id = 'support-one'").first('deletedAt'));
  assert.equal(await db.prepare("SELECT deletedAt FROM users WHERE id = 'admin-one'").first('deletedAt'), null);
});

test('directory visibility follows live circle membership and staff circle relations', async () => {
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO circles (id, code, name, supervisorId, updatedAt) VALUES ('c1', 'C1', 'Circle', 'supervisor-one', ?)").bind(now),
    db.prepare("INSERT INTO circle_teachers (id, circleId, teacherId, role) VALUES ('l1', 'c1', 'profile-one', 'PRIMARY')"),
    db.prepare("INSERT INTO students (id, code, fullName, userId, circleId, updatedAt) VALUES ('s1', 'S1', 'Student', 'student-one', 'c1', ?)").bind(now),
  ]);
  const student = await access('student-one');
  const teacher = await access('teacher-one');
  const supervisor = await access('supervisor-one');
  const names = async token => (await request('/users/directory', { token })).data.map(row => row.id).sort();
  assert.deepEqual(await names(student), ['admin-one', 'owner', 'supervisor-one', 'teacher-one']);
  assert.deepEqual(await names(teacher), ['admin-one', 'owner', 'student-one']);
  assert.equal((await request('/auth/me', { token: supervisor })).data.supervisedCircles, 1);
  assert.deepEqual((await request('/users/staff?role=TEACHER', { token: supervisor })).data.data[0].circles,
    [{ id: 'c1', name: 'Circle', code: 'C1', relation: 'PRIMARY' }]);
  await db.prepare("UPDATE circles SET deletedAt = ? WHERE id = 'c1'").bind(now).run();
  assert.deepEqual(await names(student), ['admin-one', 'owner']);
});

test('concurrent administrator removals cannot remove the last active admin', async () => {
  const token = await access('owner');
  await db.prepare("INSERT INTO users (id, username, fullName, role, passwordHash, updatedAt) VALUES ('admin-two', 'admin-two', 'Admin', 'ADMIN', ?, ?)")
    .bind(hash, new Date().toISOString()).run();
  const remove = id => request('/users/' + id, { method: 'DELETE', token });
  const outcomes = await Promise.all([remove('admin-one'), remove('admin-two')]);
  assert.deepEqual(outcomes.map(outcome => outcome.status).sort(), [200, 400]);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM users WHERE role = 'ADMIN' AND isActive = 1 AND deletedAt IS NULL").first('n'), 1);
});

test('role changes provision a teacher profile and revoke previous sessions', async () => {
  const token = await access('admin-one');
  const old = (await login('support-one')).data;
  const updated = await request('/users/support-one', { method: 'PATCH', token, body: { role: 'TEACHER' } });
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal((await refresh(old.refreshToken)).status, 401);
  const teacher = (await login('support-one')).data;
  assert.equal(teacher.user.role, 'TEACHER');
  assert.ok(teacher.user.teacherId);
});
