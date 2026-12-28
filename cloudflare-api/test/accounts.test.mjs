import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import bcrypt from 'bcryptjs';
import { decode, sign } from 'hono/jwt';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import app from '../src/index.ts';
import { DeliveryError, drainFcm } from '../src/services/push.ts';

const secret = crypto.randomUUID();
const password = crypto.randomUUID();
const fixtures = [
  ['owner', 'FOUNDER'], ['admin-one', 'ADMIN'], ['supervisor-one', 'SUPERVISOR'],
  ['teacher-one', 'TEACHER'], ['student-one', 'STUDENT'], ['student-other', 'STUDENT'],
  ['parent-one', 'PARENT'], ['committee-one', 'EXAM_COMMITTEE'], ['support-one', 'SUPPORT'],
];
let runtime;
let db;
let storage;
let hash;

before(async () => {
  runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: 'export default { fetch() { return new Response() } };',
    d1Databases: ['DB'],
    r2Buckets: ['SCHOOL_STORAGE'],
  }));
  db = await runtime.getD1Database('DB');
  storage = await runtime.getR2Bucket('SCHOOL_STORAGE');
  hash = await bcrypt.hash(password, 4);
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    const sql = readFileSync(new URL(name, migrations), 'utf8').replace(/^--.*$/gm, '');
    await db.batch(sql.split(/;\s*(?:\n|$)/).filter(statement => statement.trim()).map(statement => db.prepare(statement)));
  }
});

beforeEach(async () => {
  await db.batch([
    ...['media_activities', 'exam_committees', 'meetings', 'hadiths', 'sync_changes', 'conversations', 'notifications', 'school_admission_applications', 'school_admission_forms', 'admission_request_limits', 'school_content', 'school_site_configuration', 'school_media', 'announcements', 'courses', 'students', 'circles', 'users', 'login_limits', 'activity_logs'].map(table => db.prepare('DELETE FROM ' + table)),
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
      ...(body !== undefined && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
  }, { DB: db, SCHOOL_STORAGE: storage, JWT_ACCESS_SECRET: secret, ...bindings });
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, data: type.includes('application/json') ? await response.json() : await response.text(), headers: response.headers };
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

test('announcements publish, filter, update and remove while safeguarding founder popups', async () => {
  const admin = await access('admin-one');
  const student = await access('student-one');
  const teacher = await access('teacher-one');
  const call = (path, options) => request('/announcements' + path, options);
  assert.equal((await call('/active')).status, 401);
  assert.equal((await call('', { token: student })).status, 403);
  assert.equal((await call('', { method: 'POST', token: admin, body: { title: 'Bad', link: 'javascript:alert(1)' } })).status, 400);
  const created = await call('', { method: 'POST', token: admin, body: { title: 'Circle news', audience: ['STUDENT'], link: '/courses' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.id;
  assert.equal(created.data.createdBy.id, 'admin-one');
  assert.deepEqual((await call('/active', { token: teacher })).data, []);
  assert.equal((await call('/active', { token: student })).data[0].id, id);
  assert.equal((await call('?search=NEWS&limit=1', { token: admin })).data.meta.total, 1);
  const updated = await call('/' + id, { method: 'PATCH', token: admin, body: { expiresAt: '2000-01-01' } });
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.deepEqual((await call('/active', { token: student })).data, []);
  await db.prepare("INSERT INTO announcements (id,title,isPopup,updatedAt) VALUES ('owner-popup','Popup',1,?)").bind(new Date().toISOString()).run();
  assert.equal((await call('/owner-popup', { method: 'DELETE', token: admin })).status, 403);
  assert.equal((await call('/' + id, { method: 'DELETE', token: admin })).status, 200);
  assert.equal((await call('', { token: admin })).data.meta.total, 0);
});

test('admissions enforce visibility and capacity and serve PDF attachments only to management', async () => {
  const admin = await access('admin-one');
  const student = await access('student-one');
  const call = (path, options) => request('/school-admissions' + path, options);
  const body = { title: 'Admission', summary: 'Description', open: false, capacity: 1, fields: [
    { key: 'name', type: 'text', label: 'Name', required: true },
    { key: 'proof', type: 'attachment', label: 'PDF', required: true },
  ] };
  assert.equal((await call('/manage/forms', { token: student })).status, 403);
  const created = await call('/manage/forms', { method: 'POST', token: admin, body });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.id;
  assert.equal((await call('/manage/forms', { token: admin })).data.length, 1);
  assert.equal((await call('/manage/forms/' + id, { token: admin })).data.open, false);
  assert.deepEqual((await call('/forms')).data, []);
  assert.equal((await call('/forms/' + id)).status, 404);
  assert.equal((await call('/manage/forms/' + id, { method: 'PATCH', token: admin, body: { ...body, open: true } })).status, 200);
  assert.equal((await call('/forms')).data[0].id, id);
  assert.equal((await call('/forms/' + id)).data.fields.length, 2);
  const apply = attachment => call('/apply/' + id, { method: 'POST', body: { consent: true, answers: { name: 'Student' }, attachment } });
  assert.equal((await apply()).status, 400);
  const attachment = btoa('%PDF-1.7 fixture');
  const submissions = await Promise.all([apply(attachment), apply(attachment)]);
  assert.deepEqual(submissions.map(item => item.status).sort(), [201, 409]);
  const receipt = submissions.find(item => item.status === 201).data.receipt;
  assert.deepEqual((await call('/track', { method: 'POST', body: { receipt } })).data, { status: 'NEW', instruction: '' });
  assert.equal((await call('/manage/applications?status=NEW&q=admission', { token: admin })).data.counts.NEW, 1);
  const detail = await call('/manage/applications/' + receipt, { token: admin });
  assert.deepEqual(detail.data.answers, [{ label: 'Name', value: 'Student' }]);
  assert.equal(detail.data.hasAttachment, true);
  const document = '/manage/applications/' + receipt + '/attachment';
  assert.equal((await call(document)).status, 401);
  assert.equal((await call(document, { token: student })).status, 403);
  const download = await call(document, { token: admin });
  assert.equal(download.status, 200);
  assert.equal(download.data, '%PDF-1.7 fixture');
  assert.equal(download.headers.get('content-disposition'), 'attachment; filename="admission-document.pdf"');
  assert.equal((await call('/manage/applications/' + receipt, { method: 'PATCH', token: admin,
    body: { status: 'ACCEPTED', instruction: 'Welcome', internalNote: 'Private' } })).status, 200);
  assert.deepEqual((await call('/track', { method: 'POST', body: { receipt } })).data, { status: 'ACCEPTED', instruction: 'Welcome' });
  assert.equal((await call('/manage/forms/' + id, { method: 'DELETE', token: admin })).status, 409);
  const unused = await call('/manage/forms', { method: 'POST', token: admin, body });
  assert.equal((await call('/manage/forms/' + unused.data.id, { method: 'DELETE', token: admin })).status, 204);
});

test('school content separates drafts and public news sections and publishes valid media references', async () => {
  const admin = await access('admin-one');
  const student = await access('student-one');
  const call = (path, options) => request('/school-content' + path, options);
  const body = { kind: 'NEWS', title: 'News', summary: 'Summary', body: 'Body', category: 'School', published: false };
  assert.equal((await call('/manage?kind=NEWS', { token: student })).status, 403);
  const draft = await call('/manage', { method: 'POST', token: admin, body });
  assert.equal(draft.status, 201, JSON.stringify(draft.data));
  const id = draft.data.id;
  assert.equal((await call('/published/' + id)).status, 404);
  assert.deepEqual((await call('/published?kind=NEWS')).data.items, []);
  assert.equal((await call('/manage?kind=NEWS', { token: admin })).data.items[0].id, id);
  const media = crypto.randomUUID();
  const section = crypto.randomUUID();
  await db.batch([
    db.prepare("INSERT INTO school_media (id,objectKey,storage,name,mime,size,updatedAt) VALUES (?,?, 'r2','photo','image/png',1,?)")
      .bind(media, 'photo', new Date().toISOString()),
    db.prepare('INSERT INTO school_site_configuration (id,draft,published,updatedAt) VALUES (1,?,?,?)')
      .bind(JSON.stringify({ sections: [{ id: section }] }), JSON.stringify({ sections: [{ id: section, visible: true }] }), new Date().toISOString()),
  ]);
  const updated = await call('/manage/' + id, { method: 'PATCH', token: admin, body: {
    ...body, published: true, category: 'section:' + section, resourceUrl: '/api/school-media/files/' + media,
  } });
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(await db.prepare('SELECT published FROM school_media WHERE id = ?').bind(media).first('published'), 1);
  assert.equal((await call('/published/' + id)).data.resourceMime, 'image/png');
  assert.deepEqual((await call('/published?kind=NEWS')).data.items, []);
  assert.equal((await call('/published?kind=NEWS&section=' + section)).data.items[0].id, id);
  assert.equal((await call('/manage/' + id, { method: 'DELETE', token: admin })).status, 204);
  assert.equal((await call('/published/' + id)).status, 404);
});

test('academic read routes respect student, circle, course and reporting scopes', async () => {
  const now = new Date().toISOString();
  const c1 = crypto.randomUUID();
  const c2 = crypto.randomUUID();
  await db.batch([
    ...[c1, c2].map((id, i) => db.prepare('INSERT INTO circles (id, code, name, supervisorId, updatedAt) VALUES (?,?,?,?,?)')
      .bind(id, 'C' + i, 'Circle ' + i, i === 0 ? 'supervisor-one' : null, now)),
    db.prepare("INSERT INTO circle_teachers (id,circleId,teacherId,role) VALUES ('ct1',?,'profile-one','PRIMARY')").bind(c1),
    ...[[c1, 's1', 'student-one'], [c2, 's2', 'student-other']].map(([id, student, user]) =>
      db.prepare('INSERT INTO students (id,code,fullName,userId,circleId,totalPoints,updatedAt) VALUES (?,?,?,?,?,10,?)')
        .bind(student, student, user, user, id, now)),
    db.prepare("INSERT INTO attendance (id,studentId,circleId,date,status,points,recordedById,updatedAt) VALUES ('a1','s1',?,'2026-12-10','PRESENT',2,'teacher-one',?)").bind(c1, now),
    db.prepare("INSERT INTO attendance (id,studentId,circleId,date,status,points,recordedById,updatedAt) VALUES ('a2','s2',?,'2026-12-10','ABSENT',0,'admin-one',?)").bind(c2, now),
    db.prepare("INSERT INTO courses (id,name,code,type,instructorId,updatedAt) VALUES ('course1','Course 1','ONE','TAJWEED','teacher-one',?)").bind(now),
    db.prepare("INSERT INTO courses (id,name,code,type,instructorId,updatedAt) VALUES ('course2','Course 2','TWO','SHARIA','admin-one',?)").bind(now),
    db.prepare("INSERT INTO course_enrollments (id,courseId,studentId) VALUES ('e1','course1','s1')"),
    db.prepare("INSERT INTO course_attendance (id,courseId,studentId,date,status,recordedById,updatedAt) VALUES ('ca1','course1','s1','2026-12-10','PRESENT','teacher-one',?)").bind(now),
  ]);
  const admin = await access('admin-one');
  const teacher = await access('teacher-one');
  const student = await access('student-one');
  async function get(path, token, status = 200) {
    const response = await request(path, { token });
    assert.equal(response.status, status, path + ': ' + JSON.stringify(response.data));
    return response.data;
  }
  assert.deepEqual((await get('/students?track=CIRCLE', teacher)).data.map(row => row.id), ['s1']);
  await get('/students?circleId=' + c2, teacher, 403);
  await get('/students', student, 403);
  assert.deepEqual((await get('/circles/options', teacher)).map(row => row.id), [c1]);
  assert.equal((await get('/circles', teacher)).data[0].primaryTeacher.id, 'profile-one');
  assert.equal((await get('/circles/' + c1, teacher)).students[0].id, 's1');
  await get('/circles/' + c2, teacher, 403);
  assert.equal((await get('/circles/' + c1 + '/history', teacher)).teachers[0].id, 'ct1');
  assert.equal((await get('/attendance?from=2026-12-01', student)).data[0].id, 'a1');
  await get('/attendance?studentId=s2', student, 403);
  assert.equal((await get('/attendance/stats', admin)).attendanceRate, 50);
  assert.equal((await get('/attendance/stats', student)).total, 1);
  assert.deepEqual((await get('/courses', teacher)).data.map(row => row.id), ['course1']);
  assert.equal((await get('/courses/course1', teacher)).instructor.id, 'teacher-one');
  await get('/courses/course2', teacher, 403);
  assert.equal((await get('/courses/course1/attendance/sheet?date=2026-12-10', teacher)).students[0].attendance.status, 'PRESENT');
  assert.equal((await get('/courses/course1/attendance/history', teacher))[0].attendanceRate, 100);
  assert.equal((await get('/courses/course1/attendance/2026-12-10', teacher)).records[0].recordedBy.id, 'teacher-one');
  await get('/courses/course2/attendance/history', teacher, 403);
  assert.equal((await get('/courses/stats', admin)).total, 2);
  await get('/courses/stats', teacher, 403);
  assert.equal((await get('/dashboard/activity', admin)).meta.limit, 200);
  await get('/dashboard/activity', student, 403);
  assert.equal((await get('/dashboard/honor-roll', student)).students.length, 2);
  assert.deepEqual((await get('/dashboard/honor-roll/circles', student)).map(row => row.id), [c1]);
  assert.equal((await get('/dashboard/honor-roll/circle', student)).students[0].sources.attendance, 2);
  await get('/dashboard/honor-roll/circle?circleId=' + c2, student, 403);
  assert.equal((await get('/dashboard/student-ranking?period=all', teacher)).students[0].id, 's1');
});

test('course create, patch and delete validate dates and preserve admin-only deletion', async () => {
  const admin = await access('admin-one');
  const teacher = await access('teacher-one');
  const supervisor = await access('supervisor-one');
  const create = (token, body) => request('/courses', { token, method: 'POST', body });
  const input = { name: 'First course', type: 'SHARIA', startDate: '2026-12-01', endDate: '2026-12-31' };
  assert.equal((await create(teacher, input)).status, 403);
  const [first, second] = await Promise.all([create(admin, input), create(admin, input)]);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(second.status, 201, JSON.stringify(second.data));
  assert.deepEqual([first.data.code, second.data.code].sort(), ['SHR-0001', 'SHR-0002']);
  const id = first.data.id;
  const patch = body => request('/courses/' + id, { token: admin, method: 'PATCH', body });
  assert.equal((await patch({ endDate: '2026-11-30' })).status, 400);
  assert.equal((await patch({ code: second.data.code })).status, 409);
  const updated = await patch({ name: 'Updated', capacity: 10 });
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.name, 'Updated');
  assert.equal(updated.data.capacity, 10);
  const remove = token => request('/courses/' + id, { token, method: 'DELETE' });
  assert.equal((await remove(supervisor)).status, 403);
  assert.equal((await remove(admin)).status, 200);
  assert.equal((await request('/courses/' + id, { token: admin })).status, 404);
});

test('course enrollments, bulk exit and one teacher attendance submission preserve history', async () => {
  const admin = await access('admin-one');
  const teacher = await access('teacher-one');
  const now = new Date().toISOString();
  const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const course = crypto.randomUUID();
  await db.batch([
    db.prepare("INSERT INTO courses (id,name,code,type,capacity,instructorId,updatedAt) VALUES (?,?,?,'SHARIA',2,'teacher-one',?)")
      .bind(course, 'Course', 'CODE', now),
    ...ids.map((id, index) => db.prepare('INSERT INTO students (id,code,fullName,userId,updatedAt) VALUES (?,?,?,?,?)')
      .bind(id, id, 'Student', ['student-one', 'student-other', null][index], now)),
  ]);
  const base = '/courses/' + course;
  const enroll = studentIds => request(base + '/students', { method: 'POST', token: admin, body: { studentIds } });
  const created = await enroll(ids.slice(0, 2));
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.enrolled, 2);
  assert.equal((await enroll([ids[2]])).status, 400);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM notifications WHERE type = 'COURSE'").first('n'), 2);
  const attend = (token, status) => request(base + '/attendance', { method: 'POST', token,
    body: { date: '2026-01-01', entries: ids.slice(0, 2).map(studentId => ({ studentId, status })) } });
  const submissions = await Promise.all([attend(teacher, 'PRESENT'), attend(teacher, 'LATE')]);
  assert.deepEqual(submissions.map(result => result.status).sort(), [201, 400], JSON.stringify(submissions));
  assert.equal((await attend(admin, 'EXCUSED')).status, 201);
  assert.equal((await request(base + '/attendance/2026-01-01', { token: teacher })).data.records[0].status, 'EXCUSED');
  assert.equal((await request(base + '/students/' + ids[0], { method: 'DELETE', token: admin })).status, 200);
  assert.equal((await enroll([ids[0]])).data.reactivated, 1);
  const bulk = await request(base + '/students/bulk-unenroll', { method: 'POST', token: admin, body: { studentIds: ids.slice(0, 2) } });
  assert.equal(bulk.data.ended, 2);
  assert.equal((await request(base, { token: admin })).data.students.every(row => !row.isCurrent), true);
});

test('R2 uploads keep private avatar and group access separate from public files', async () => {
  const admin = await access('admin-one');
  const student = await access('student-one');
  const supervisor = await access('supervisor-one');
  function image() {
    const form = new FormData();
    form.set('file', new Blob([Uint8Array.of(137,80,78,71,13,10,26,10)], { type: 'image/png' }), 'picture.png');
    return form;
  }
  const publicUpload = await request('/uploads/image', { method: 'POST', token: admin, body: image() });
  assert.equal(publicUpload.status, 201, JSON.stringify(publicUpload.data));
  const path = url => new URL(url).pathname.slice(4);
  assert.equal((await request(path(publicUpload.data.url))).headers.get('Content-Type'), 'image/png');
  const personal = await request('/uploads/avatar', { method: 'POST', token: student, body: image() });
  assert.equal(personal.status, 201, JSON.stringify(personal.data));
  const personalPath = path(personal.data.url);
  assert.equal((await request(personalPath)).status, 401);
  assert.equal((await request(personalPath, { token: supervisor })).status, 404);
  assert.equal((await request(personalPath, { token: student })).status, 200);
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare("INSERT INTO conversations (id,type,updatedAt) VALUES (?,'GROUP',?)").bind(id, new Date().toISOString()),
    db.prepare("INSERT INTO conversation_members (id,conversationId,userId,isAdmin) VALUES ('m1',?,'admin-one',1),('m2',?,'student-one',0)").bind(id,id),
  ]);
  const group = '/uploads/group-r2/' + id;
  assert.equal((await request(group, { method: 'POST', token: student, body: image() })).status, 404);
  const uploaded = await request(group, { method: 'POST', token: admin, body: image() });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  const groupPath = path(uploaded.data.url);
  assert.equal((await request(groupPath, { token: student })).status, 200);
  assert.equal((await request(groupPath, { token: supervisor })).status, 404);
});

test('school media checks publication, signed-link path and live session, and legacy Cloudinary origin', async () => {
  const admin = await access('admin-one');
  const student = await access('student-one');
  const settings = { MEDIA_LINK_SECRET: crypto.randomUUID(), CLOUDINARY_CLOUD_NAME: 'schoolfixture' };
  const form = new FormData();
  form.set('file', new Blob(['%PDF-1.7 fixture'], { type: 'application/pdf' }), 'document.pdf');
  const create = await request('/school-media/manage', { method: 'POST', token: admin, body: form });
  assert.equal(create.status, 201, JSON.stringify(create.data));
  const id = create.data.id;
  const publicPath = '/school-media/files/' + id;
  assert.equal((await request(publicPath)).status, 404);
  assert.equal((await request('/school-media/manage', { token: admin })).data[0].id, id);
  const managed = '/school-media/manage/' + id;
  assert.equal((await request(managed + '/file', { token: student })).status, 403);
  assert.equal((await request(managed + '/file', { token: admin })).data, '%PDF-1.7 fixture');
  const signed = await request(managed + '/signed-link', { method: 'POST', token: admin, bindings: settings });
  assert.equal(signed.status, 201, JSON.stringify(signed.data));
  const url = new URL(signed.data.url);
  const temporary = url.pathname.slice(4) + url.search;
  assert.equal((await request(temporary, { bindings: settings })).status, 200);
  assert.equal((await request(temporary.replace(id, crypto.randomUUID()), { bindings: settings })).status, 404);
  assert.equal((await request(managed, { method: 'PATCH', token: admin, body: { name: 'PDF', alt: '', published: true } })).status, 200);
  assert.equal((await request(publicPath)).status, 200);
  const legacy = crypto.randomUUID();
  const original = 'https://res.cloudinary.com/schoolfixture/image/upload/legacy.png';
  await db.prepare("INSERT INTO school_media (id,objectKey,storage,name,mime,size,published,updatedAt) VALUES (?,?,'cloudinary','legacy','image/png',1,1,?)")
    .bind(legacy, original, new Date().toISOString()).run();
  const legacyPath = '/school-media/files/' + legacy;
  const redirect = await request(legacyPath, { bindings: settings });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), original);
  assert.equal((await request(legacyPath, { bindings: { CLOUDINARY_CLOUD_NAME: 'different' } })).status, 404);
  await request('/auth/logout', { method: 'POST', token: admin });
  assert.equal((await request(temporary, { bindings: settings })).status, 404);
});

test('circle attendance preserves PRESENT across replay, supports correction and protects alerts', async () => {
  const teacher = await access('teacher-one');
  const student = await access('student-one');
  const supervisor = await access('supervisor-one');
  const circleId = crypto.randomUUID();
  const studentId = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO circles (id,code,name,updatedAt) VALUES (?,'AT','Attendance',?)").bind(circleId, now),
    db.prepare("INSERT INTO circle_teachers (id,circleId,teacherId,role) VALUES ('teacher-link',?,'profile-one','PRIMARY')").bind(circleId),
    db.prepare("INSERT INTO students (id,code,fullName,circleId,userId,updatedAt) VALUES (?,'AT-1','Student',?,'student-one',?)").bind(studentId, circleId, now),
  ]);
  const record = (token, status) => request('/attendance', { method: 'POST', token, body: {
    circleId, date: '2026-01-03', entries: [{ studentId, status }],
  } });
  assert.equal((await record(supervisor, 'PRESENT')).status, 403);
  const original = await record(teacher, 'ABSENT');
  assert.equal(original.status, 201, JSON.stringify(original.data));
  assert.equal(original.data.presentWinsConflicts, true);
  assert.equal((await record(teacher, 'ABSENT')).data.idempotentReplay, true);
  assert.equal((await request('/notifications/unread-count', { token: student })).data.count, 1);
  assert.equal((await request('/notifications/unread-count', { token: teacher })).data.count, 0);
  const [notice] = (await request('/notifications?type=ATTENDANCE&unreadOnly=true', { token: student })).data.data;
  assert.equal(notice.data.requiresDecision, false);
  assert.equal((await request('/notifications/' + notice.id + '/read', { token: teacher, method: 'PATCH' })).data.count, 0);
  assert.equal((await request('/notifications/unread-count', { token: student })).data.count, 1);
  assert.equal((await request('/notifications/' + notice.id + '/read', { token: student, method: 'PATCH' })).data.count, 0);
  assert.equal((await request('/notifications/read-all', { token: student, method: 'PATCH' })).data.count, 0);
  assert.equal((await record(teacher, 'PRESENT')).status, 201);
  assert.equal((await record(teacher, 'ABSENT')).data.idempotentReplay, true);
  const [entry] = (await request('/attendance', { token: teacher })).data.data;
  assert.equal(entry.status, 'PRESENT');
  const corrected = await request('/attendance/' + entry.id, { token: teacher, method: 'PATCH', body: { status: 'EXCUSED', note: 'Medical' } });
  assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
  assert.equal(corrected.data.record.note, 'Medical');
  const privacy = await request('/activity/privacy', { token: student, method: 'PATCH', body: { hidden: true } });
  assert.deepEqual(privacy.data, { hidden: true });
  assert.deepEqual((await request('/activity/privacy', { token: student })).data, { hidden: true });
});

test('Firebase delivery leases prevent duplicate claims and invalid devices are disabled', async () => {
  const token = await access('student-one');
  const settings = { DB: db, PUSH_ENABLED: 'true', FCM_PROJECT_ID: 'fixture-project',
    FCM_CLIENT_EMAIL: 'fixture@example.invalid', FCM_PRIVATE_KEY: 'fixture-not-a-key' };
  const installationId = crypto.randomUUID();
  const registration = { installationId, platform: 'android', token: crypto.randomUUID(), hidePreview: true };
  assert.deepEqual((await request('/push/config', { token })).data, { android: false, ios: false });
  assert.deepEqual((await request('/push/config', { token, bindings: settings })).data, { android: true, ios: false });
  assert.equal((await request('/push/devices', { method: 'POST', token, body: registration })).status, 400);
  assert.equal((await request('/push/devices', { method: 'POST', token, body: registration, bindings: settings })).status, 201);
  const noticeId = crypto.randomUUID();
  await db.prepare("INSERT INTO notifications (id,userId,type,title) VALUES (?,'student-one','SYSTEM','test')").bind(noticeId).run();
  const jobs = [];
  const send = async job => { jobs.push(job); throw new DeliveryError('UNREGISTERED', true); };
  await Promise.all([drainFcm(settings, send), drainFcm(settings, send)]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].notificationId, noticeId);
  assert.equal(jobs[0].hidePreview, 1);
  assert.equal(await db.prepare('SELECT status FROM push_deliveries WHERE notificationId=?').bind(noticeId).first('status'), 'FAILED');
  assert.equal(await db.prepare('SELECT enabled FROM push_devices WHERE installationId=?').bind(installationId).first('enabled'), 0);
  assert.equal((await request('/push/devices', { method: 'DELETE', token, body: { installationId }, bindings: settings })).status, 200);
});

test('circle management preserves teaching history, rejects duplicate links and limits supervisor writes', async () => {
  const admin = await access('admin-one');
  const supervisor = await access('supervisor-one');
  const u1 = crypto.randomUUID(), u2 = crypto.randomUUID();
  const t1 = crypto.randomUUID(), t2 = crypto.randomUUID(), supervisorId = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.batch([
    ...[[u1,'TEACHER'],[u2,'TEACHER'],[supervisorId,'SUPERVISOR']].map(([id,role]) =>
      db.prepare('INSERT INTO users (id,username,fullName,role,passwordHash,updatedAt) VALUES (?,?,?,?,?,?)')
        .bind(id,id.slice(0, 30),id,role,hash,now)),
    ...[[t1,u1],[t2,u2]].map(([id,user]) =>
      db.prepare('INSERT INTO teacher_profiles (id,userId,updatedAt) VALUES (?,?,?)').bind(id,user,now)),
  ]);
  const created = await request('/circles', { method: 'POST', token: admin, body: { name: 'Managed', primaryTeacherId: t1 } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.primaryTeacher.id, t1);
  const path = '/circles/' + created.data.id;
  assert.equal((await request(path, { method: 'PATCH', token: supervisor, body: { name: 'Forbidden' } })).status, 403);
  assert.equal((await request(path + '/supervisor', { method: 'PATCH', token: admin, body: { supervisorId } })).data.supervisor.id, supervisorId);
  const assigned = await access(supervisorId.slice(0, 30));
  assert.equal((await request(path, { method: 'PATCH', token: assigned, body: { location: 'Room 2' } })).status, 403);
  assert.equal((await request(path, { method: 'PATCH', token: admin, body: { location: 'Room 2' } })).data.location, 'Room 2');
  const add = () => request(path + '/assistants', { method: 'POST', token: admin, body: { teacherId: t2 } });
  assert.equal((await add()).data.assistantTeachers[0].id, t2);
  assert.equal((await add()).status, 409);
  const primary = await request(path + '/primary-teacher', { method: 'PATCH', token: admin, body: { teacherId: t2 } });
  assert.equal(primary.data.primaryTeacher.id, t2);
  assert.equal((await request(path + '/teachers/' + t2, { method: 'DELETE', token: admin })).data.primaryTeacher, null);
  assert.equal((await request(path + '/history', { token: admin })).data.teachers.filter(link => link.endedAt).length, 3);
});

test('student detail and edits preserve role scope, student history, notes and evaluation', async () => {
  const admin = await access('admin-one');
  const teacher = await access('teacher-one');
  const student = await access('student-one');
  const id = crypto.randomUUID(), c1 = crypto.randomUUID(), c2 = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.batch([
    ...[c1,c2].map(id => db.prepare('INSERT INTO circles (id,code,name,updatedAt) VALUES (?,?,?,?)').bind(id,id,id,now)),
    db.prepare("INSERT INTO circle_teachers (id,circleId,teacherId,role) VALUES ('link',?,'profile-one','PRIMARY')").bind(c1),
    db.prepare("INSERT INTO students (id,code,fullName,userId,circleId,updatedAt) VALUES (?,'1','Student','student-one',?,?)").bind(id,c1,now),
    db.prepare("INSERT INTO circle_memberships (id,studentId,circleId) VALUES ('membership',?,?)").bind(id,c1),
  ]);
  const path = '/students/' + id;
  const detail = await request(path, { token: teacher });
  assert.equal(detail.status, 200, JSON.stringify(detail.data));
  assert.equal(detail.data.attendanceSummary.total, 0);
  assert.equal((await request(path, { method: 'PATCH', token: teacher, body: { fullName: 'Unauthorized' } })).status, 403);
  const edited = await request(path, { method: 'PATCH', token: teacher, body: { currentPage: 5 } });
  assert.equal(edited.data.currentPage, 5, JSON.stringify(edited.data));
  assert.equal((await request(path + '/approval', { method: 'PATCH', token: teacher, body: { isApproved: true } })).data.isApproved, true);
  assert.equal((await request(path + '/evaluation', { method: 'PATCH', token: teacher, body: { evaluation: 'EXCELLENT' } })).data.evaluation, 'EXCELLENT');
  assert.equal((await request(path + '/evaluations', { token: teacher })).data[0].author.id, 'teacher-one');
  const note = await request(path + '/notes', { method: 'POST', token: teacher, body: { body: 'Private', isPrivate: true } });
  assert.equal(note.status, 201, JSON.stringify(note.data));
  assert.equal((await request(path + '/notes', { token: teacher })).data.length, 1);
  const own = await request('/students/me', { token: student });
  assert.equal(own.status, 200, JSON.stringify(own.data));
  assert.equal(own.data.selfAccountId, 'student-one');
  assert.equal(own.data.noteEntries.length, 0);
  assert.equal((await request(path + '/notes/' + note.data.id, { method: 'DELETE', token: admin })).status, 200);
  const moved = await request(path, { method: 'PATCH', token: admin, body: { circleId: c2 } });
  assert.equal(moved.data.circleId, c2, JSON.stringify(moved.data));
  assert.equal((await request(path, { token: teacher })).status, 403);
  assert.ok(await db.prepare("SELECT endedAt FROM circle_memberships WHERE id='membership'").first('endedAt'));
  assert.equal(await db.prepare('SELECT circleId FROM circle_memberships WHERE studentId=? AND endedAt IS NULL').bind(id).first('circleId'), c2);
});

test('dashboard overview returns the legacy role-specific shape for active account roles', async () => {
  for (const [account, expected, fields] of [
    ['admin-one','ADMIN',['pending','weeklyAttendance','nextExams']],
    ['owner','ADMIN',['topCircles','counts']],
    ['teacher-one','TEACHER',['circles','attendanceToday','upcomingExams']],
    ['supervisor-one','SUPERVISOR',['suspendedList','pending']],
    ['support-one','SUPPORT',['recentTickets','counts']],
    ['student-one','STUDENT',[]],
  ]) {
    const token = await access(account);
    const result = await request('/dashboard/overview', { token });
    assert.equal(result.status, 200, account + ': ' + JSON.stringify(result.data));
    assert.equal(result.data.role, expected);
    assert.deepEqual(result.data.schoolStats, { students: 0, circles: 0 });
    for (const field of fields) assert.ok(field in result.data, account + ': ' + field);
  }
});

test('offline scope is account-derived and its watermark preserves 64-bit sequence values', async () => {
  const token = await access('teacher-one');
  assert.equal((await request('/sync/scope')).status, 401);
  const before = await request('/sync/scope', { token });
  assert.equal(before.data.accountId, 'teacher-one');
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare("INSERT INTO circles (id,code,name,updatedAt) VALUES (?,'SYNC','Sync',?)").bind(id, new Date().toISOString()),
    db.prepare("INSERT INTO circle_teachers (id,circleId,teacherId) VALUES ('sync-link',?,'profile-one')").bind(id),
    db.prepare("INSERT INTO sync_changes (seq,entity,entityId,operation) VALUES (CAST(? AS INTEGER),'circles',?,'UPSERT')")
      .bind('9007199254740993',id),
  ]);
  const after = await request('/sync/scope?accountId=owner', { token });
  assert.equal(after.data.accountId, 'teacher-one');
  assert.notEqual(after.data.scopeVersion, before.data.scopeVersion);
  assert.deepEqual((await request('/sync-all/watermark', { token })).data, { cursor: '9007199254740993' });
});

test('offline snapshots fence scoped pages and reject foreign cursors; the journal hides private fields', async () => {
  const instructor = await access('teacher-one');
  const learner = await access('student-one');
  const scoped = crypto.randomUUID(), outside = crypto.randomUUID();
  const now = new Date().toISOString();
  // Deliberately choose K-sortable identifiers so the second student has a stable next page.
  const first = 'a-sync-student', next = 'b-sync-student', foreign = 'z-sync-student';
  await db.batch([
    ...[scoped, outside].map(id => db.prepare('INSERT INTO circles (id,code,name,updatedAt) VALUES (?,?,?,?)').bind(id,id,id,now)),
    db.prepare("INSERT INTO circle_teachers (id,circleId,teacherId) VALUES ('sync-teach',?,'profile-one')").bind(scoped),
    ...[[first,scoped,'student-one'],[next,scoped,null],[foreign,outside,'student-other']].map(([id,circle,user]) =>
      db.prepare('INSERT INTO students (id,code,fullName,circleId,userId,nationalId,updatedAt) VALUES (?,?,?,?,?,?,?)')
        .bind(id,id,id,circle,user,'private-fixture-' + id,now)),
  ]);
  const start = await request('/sync/snapshot?limit=1', { token: instructor });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  assert.deepEqual(start.data.circles.map(row => row.id), [scoped]);
  assert.deepEqual(start.data.students.map(row => row.id), [first]);
  assert.equal(start.data.complete, false);
  assert.equal(start.data.nextCursor, first);
  const page = await request('/sync/snapshot?limit=1&cursor=' + first, { token: instructor });
  assert.deepEqual(page.data.students.map(row => row.id), [next]);
  assert.equal(page.data.complete, true);
  assert.equal((await request('/sync/snapshot?cursor=' + foreign, { token: instructor })).status, 400);
  const self = await request('/sync/snapshot', { token: learner });
  assert.deepEqual(self.data.circles, []);
  assert.deepEqual(self.data.students.map(row => row.id), [first]);
  const fence = start.data.asOfSeq;
  await db.batch([
    db.prepare('UPDATE students SET currentPage=17,updatedAt=? WHERE id=?').bind(new Date().toISOString(), first),
    db.prepare('UPDATE students SET currentPage=21,updatedAt=? WHERE id=?').bind(new Date().toISOString(), foreign),
    db.prepare('UPDATE students SET deletedAt=? WHERE id=?').bind(new Date().toISOString(), next),
  ]);
  const changes = await request('/sync/changes?since=' + fence, { token: instructor });
  assert.equal(changes.status, 200, JSON.stringify(changes.data));
  assert.deepEqual(changes.data.changes.map(row => row.id), [first, next]);
  assert.equal(changes.data.changes[0].data.currentPage, 17);
  assert.equal('nationalId' in changes.data.changes[0].data, false);
  assert.equal('userId' in changes.data.changes[0].data, false);
  assert.equal(changes.data.changes[1].operation, 'DELETE');
  assert.equal(changes.data.changes[1].data, null);
  assert.equal((await request('/sync/changes?since=9223372036854775808', { token: instructor })).status, 400);
});

test('offline feed advances the global cursor even when the first page is outside the account scope', async () => {
  const learner = await access('student-one');
  const before = (await request('/sync-all/watermark', { token: learner })).data.cursor;
  await db.prepare("INSERT INTO sync_changes (entity,entityId,operation,payload) VALUES ('students','hidden','UPSERT','{}'),('notifications','private','UPSERT','{}')").run();
  const first = await request('/sync/changes?limit=1&since=' + before, { token: learner });
  assert.deepEqual(first.data.changes, []);
  assert.equal(first.data.hasMore, true);
  assert.ok(BigInt(first.data.nextSeq) > BigInt(before));
  const second = await request('/sync/changes?limit=1&since=' + first.data.nextSeq, { token: learner });
  assert.equal(second.data.hasMore, false);
  assert.deepEqual(second.data.changes, []);
});

test('offline attendance replay commits with its ledger, preserves PRESENT, and detects stale corrections', async () => {
  const teacher = await access('teacher-one');
  const learner = await access('student-one');
  const circleId = crypto.randomUUID(), studentId = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO circles (id,code,name,updatedAt) VALUES (?,'REPLAY','Replay',?)").bind(circleId, now),
    db.prepare("INSERT INTO circle_teachers (id,circleId,teacherId) VALUES ('replay-link',?,'profile-one')").bind(circleId),
    db.prepare("INSERT INTO students (id,code,fullName,circleId,userId,updatedAt) VALUES (?,'REPLAY','Pupil',?,'student-one',?)")
      .bind(studentId, circleId, now),
  ]);
  const post = (token, operations) => request('/sync/push', { token, method: 'POST', body: { operations } });
  const op = { opId: crypto.randomUUID(), entity: 'attendance', kind: 'record',
    data: { circleId, date: '2026-01-05', entries: [{ studentId, status: 'PRESENT' }] } };
  const duplicates = await Promise.all([post(teacher,[op]),post(teacher,[op])]);
  for (const result of duplicates) assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(duplicates.filter(result => result.data.results[0].replayed).length, 1);
  assert.equal(duplicates[0].data.results[0].data.changedCount, 1);
  assert.equal((await post(learner,[op])).data.results[0].code, 'FORBIDDEN');
  const changedOp = { ...op, data: { ...op.data, entries: [{ studentId, status: 'ABSENT' }] } };
  assert.equal((await post(teacher, [changedOp])).data.results[0].code, 'OP_ID_REUSED');
  const conflicts = (await post(teacher,[{ ...changedOp, opId: crypto.randomUUID() }])).data.results[0];
  assert.deepEqual(conflicts.data.conflicts, [{ studentId, requested: 'ABSENT', saved: 'PRESENT' }]);
  assert.equal(conflicts.data.changedCount, 0);
  const [row] = (await request('/attendance', { token: teacher })).data.data;
  const correction = { opId: crypto.randomUUID(), entity: 'attendance', kind: 'correct',
    baseUpdatedAt: row.updatedAt, data: { id: row.id, status: 'ABSENT' } };
  const result = await post(teacher, [correction]);
  assert.equal(result.data.results[0].status, 'applied', JSON.stringify(result.data));
  assert.equal((await post(teacher,[{ ...correction, opId: crypto.randomUUID() }])).data.results[0].code, 'STALE_VERSION');
  assert.equal((await post(teacher,[correction])).data.results[0].replayed, true);
  assert.equal((await request('/notifications/unread-count', { token: learner })).data.count, 1);
});

test('chat direct conversations preserve membership, unread state and message lifecycle', async () => {
  const peer = crypto.randomUUID();
  await db.prepare("INSERT INTO users (id, username, fullName, role, passwordHash, updatedAt) VALUES (?, 'chat-peer', 'Chat Peer', 'ADMIN', ?, ?)")
    .bind(peer, hash, new Date().toISOString()).run();
  const owner = await access('owner');
  const participant = await access('chat-peer');
  const outsider = await access('teacher-one');
  const call = (path, token, method, body) => request('/chat' + path, { token, method, body });
  const pair = await Promise.all(Array.from({ length: 2 }, () => call('/conversations/direct', owner, 'POST', { userId: peer })));
  assert.equal(pair[0].status, 201, JSON.stringify(pair[0].data));
  assert.equal(pair[1].data.id, pair[0].data.id);
  const thread = '/conversations/' + pair[0].data.id;
  assert.equal((await call(thread, outsider)).status, 403);
  assert.equal((await call(thread + '/messages', outsider)).status, 403);
  assert.equal((await call(thread, participant)).data.type, 'DIRECT');
  assert.equal((await call('/conversations', participant)).data.length, 1);
  const sent = await call(thread + '/messages', owner, 'POST', { body: 'hello' });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const message = thread + '/messages/' + sent.data.id;
  assert.equal((await call('/unread-count', participant)).data.count, 1);
  assert.equal((await call(thread + '/messages', participant)).data.data[0].body, 'hello');
  assert.equal((await call(message, participant, 'PATCH', { body: 'not mine' })).status, 403);
  assert.equal((await call(message, owner, 'PATCH', { body: 'updated' })).data.body, 'updated');
  assert.equal((await call(thread + '/read', participant, 'PATCH')).status, 200);
  assert.equal((await call('/unread-count', participant)).data.count, 0);
  assert.equal((await call(message, owner, 'DELETE')).status, 200);
  assert.equal((await call(thread + '/messages', participant)).data.data.length, 0);
  assert.ok(await db.prepare('SELECT deletedAt FROM messages WHERE id=?').bind(sent.data.id).first('deletedAt'));
});

test('chat groups enforce invites, moderation, membership removal and last admin', async () => {
  const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  for (const [index, id] of ids.entries()) {
    const username = 'group-peer-' + index;
    await db.prepare("INSERT INTO users (id, username, fullName, role, passwordHash, updatedAt) VALUES (?, ?, ?, 'ADMIN', ?, ?)")
      .bind(id, username, username, hash, new Date().toISOString()).run();
  }
  const owner = await access('owner');
  const first = await access('group-peer-0');
  const second = await access('group-peer-1');
  const third = await access('group-peer-2');
  const call = (path, token, method, body) => request('/chat' + path, { token, method, body });
  const created = await call('/conversations/group', owner, 'POST', { title: 'Group', memberIds: [ids[0]] });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const thread = '/conversations/' + created.data.id;
  assert.equal((await call(thread + '/members/owner', owner, 'PATCH', { isAdmin: false })).status, 400);
  const invite = await call(thread + '/invite', owner, 'POST', { enabled: true });
  assert.equal(invite.status, 201);
  assert.equal((await call('/join/' + invite.data.inviteCode, second, 'POST')).data.id, created.data.id);
  assert.equal((await call(thread + '/members', owner, 'POST', { memberIds: [ids[2]] })).status, 201);
  assert.equal((await call(thread + '/members/' + ids[0] + '/mute', owner, 'PATCH', { isMuted: true })).status, 200);
  assert.equal((await call(thread + '/messages', first, 'POST', { body: 'muted' })).status, 403);
  assert.equal((await call(thread + '/members/' + ids[1], owner, 'PATCH', { isAdmin: true })).status, 200);
  assert.equal((await call(thread, owner, 'PATCH', { isClosed: true })).data.isClosed, true);
  assert.equal((await call(thread + '/messages', second, 'POST', { body: 'closed' })).status, 400);
  assert.equal((await call(thread + '/members/' + ids[0], owner, 'DELETE')).status, 200);
  assert.equal((await call(thread, first)).status, 403);
  assert.equal((await call(thread + '/members/me', third, 'DELETE')).status, 200);
  assert.equal((await call(thread, third)).status, 403);
});

test('legacy offline sync pages independently, resumes timestamp ties, and preserves tombstones', async () => {
  const timestamp = '2025-01-01T10:00:00.000Z';
  await db.batch([
    db.prepare("INSERT INTO circles (id,name,code,updatedAt) VALUES ('offline-a','A','OFF-A',?),('offline-b','B','OFF-B',?)").bind(timestamp, timestamp),
    db.prepare("INSERT INTO students (id,code,fullName,updatedAt,nationalId,deletedAt) VALUES ('offline-student','OFF-S','S',?,'fixture-private',?)")
      .bind(timestamp, timestamp),
  ]);
  const token = await access('admin-one');
  const bootstrap = await request('/offline-sync/bootstrap?limit=1', { token });
  assert.equal(bootstrap.status, 200, JSON.stringify(bootstrap.data));
  assert.equal(bootstrap.data.circles.length, 2);
  assert.deepEqual(bootstrap.data.students, []);
  assert.equal('asOfSeq' in bootstrap.data, false);
  const first = await request('/offline-sync/changes?limit=1', { token });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.circles[0].id, 'offline-a');
  assert.equal(first.data.hasMoreCircles, true);
  assert.equal(first.data.students[0].deletedAt, timestamp);
  assert.equal('nationalId' in first.data.students[0], false);
  const params = new URLSearchParams({ limit: '1', circleCursor: first.data.nextCircleCursor, studentCursor: first.data.nextStudentCursor });
  const second = await request('/offline-sync/changes?' + params, { token });
  assert.deepEqual(second.data.circles.map(row => row.id), ['offline-b']);
  assert.deepEqual(second.data.students, []);
  assert.equal(second.data.nextStudentCursor, first.data.nextStudentCursor);
  assert.equal((await request('/offline-sync/changes?studentCursor=invalid', { token })).status, 400);
  assert.deepEqual((await request('/offline-sync/changes', { token: await access('teacher-one') })).data.circles, []);
});

test('notification broadcast validates every selected recipient and deletes only the caller’s notice', async () => {
  const id = crypto.randomUUID();
  await db.prepare("INSERT INTO users (id,username,fullName,role,passwordHash,updatedAt) VALUES (?,'broadcast-peer','Peer','ADMIN',?,?)")
    .bind(id, hash, new Date().toISOString()).run();
  const admin = await access('admin-one');
  const teacher = await access('teacher-one');
  const peer = await access('broadcast-peer');
  const uri = '/notifications/broadcast';
  const body = { title: 'Notice', body: 'Test', audience: 'ADMIN', selection: 'SELECTED', userIds: [id] };
  assert.equal((await request('/notifications/recipients', { token: teacher })).status, 403);
  const directory = await request('/notifications/recipients', { token: admin });
  assert.ok(directory.data.users.some(user => user.id === id));
  assert.equal(directory.data.users.some(user => user.role === 'PARENT'), false);
  assert.equal((await request(uri, { method: 'POST', token: teacher, body })).status, 403);
  const rejected = await request(uri, { method: 'POST', token: admin, body: { ...body, userIds: [id, crypto.randomUUID()] } });
  assert.equal(rejected.status, 400, JSON.stringify(rejected.data));
  assert.equal((await request('/notifications/unread-count', { token: peer })).data.count, 0);
  const accepted = await request(uri, { method: 'POST', token: admin, body });
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data));
  assert.deepEqual(accepted.data, { recipientCount: 1 });
  const notice = (await request('/notifications', { token: peer })).data.data[0];
  assert.equal(notice.data.source, 'ADMIN_BROADCAST');
  const path = '/notifications/' + notice.id;
  assert.equal((await request(path, { method: 'DELETE', token: admin })).status, 200);
  assert.equal((await request('/notifications/unread-count', { token: peer })).data.count, 1);
  assert.equal((await request(path, { method: 'DELETE', token: peer })).status, 200);
  assert.equal((await request('/notifications/unread-count', { token: peer })).data.count, 0);
});

test('school settings expose public branding and allow only administrators to update branding and R2 logos', async () => {
  const admin = await access('admin-one');
  const teacher = await access('teacher-one');
  const original = await request('/settings/public');
  assert.equal(original.status, 200);
  assert.equal('examMistakePenalty' in original.data, false);
  assert.equal((await request('/settings')).status, 401);
  assert.equal((await request('/settings/donations')).status, 401);
  assert.equal((await request('/settings', { method: 'PATCH', token: teacher, body: { name: 'Denied' } })).status, 403);
  const patched = await request('/settings', { method: 'PATCH', token: admin, body: { name: 'Fixture', donationsEnabled: true, donationGoalAmount: '100', logoUrl: 'https://res.cloudinary.com/school/image/upload/logo.png' } });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal((await request('/settings/donations', { token: teacher })).data.donationGoalAmount, 100);
  assert.equal((await request('/settings/public')).data.logoUrl, patched.data.logoUrl);
  assert.equal((await request('/settings', { token: teacher })).data.name, 'Fixture');
  const form = new FormData();
  form.set('file', new Blob([Uint8Array.of(137,80,78,71,13,10,26,10)], { type: 'image/png' }), 'picture.png');
  const uploaded = await request('/settings/logo', { method: 'POST', token: admin, body: form });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  assert.equal(uploaded.data.provider, 'r2');
  const path = new URL(uploaded.data.logoUrl).pathname.slice(4);
  assert.equal((await request(path)).headers.get('Content-Type'), 'image/png');
  assert.deepEqual((await request('/settings/logo', { method: 'DELETE', token: admin })).data, { logoUrl: null });
  assert.equal((await request('/settings/public')).data.logoUrl, null);
  assert.equal((await request(path)).status, 200);
});

test('attendance bundle, sheet, history, detail and summary preserve register scopes and counts', async () => {
  const admin = await access('admin-one');
  const teacher = await access('teacher-one');
  const student = await access('student-one');
  const date = '2025-02-03';
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO circles (id,name,code,updatedAt) VALUES ('read-a','Circle A','READ-A',?),('read-b','Circle B','READ-B',?)").bind(now, now),
    db.prepare("INSERT INTO circle_teachers (id,circleId,teacherId) VALUES ('read-link','read-a','profile-one')"),
    db.prepare("INSERT INTO students (id,circleId,code,fullName,status,updatedAt) VALUES " +
      "('read-first','read-a','READ-1','First','ACTIVE',?),('read-second','read-a','READ-2','Second','ACTIVE',?)," +
      "('read-third','read-b','READ-3','Third','ACTIVE',?)").bind(now, now, now),
  ]);
  const call = (path, token = teacher) => request('/attendance' + path, { token });
  const bundle = await call('/offline-bundle?limit=1');
  assert.equal(bundle.status, 200, JSON.stringify(bundle.data));
  assert.deepEqual(bundle.data.circles.map(circle => circle.id), ['read-a']);
  assert.equal(bundle.data.complete, false);
  assert.equal((await call('/offline-bundle?cursor=' + bundle.data.nextCursor)).data.students[0].id, 'read-second');
  const sheet = '/sheet?circleId=read-a&date=' + date;
  assert.equal((await call(sheet)).data.canSubmit, true);
  assert.equal((await call(sheet, student)).status, 403);
  assert.equal((await call('/sheet?circleId=read-b&date=' + date)).status, 403);
  assert.equal((await call('/sheet?circleId=read-a&date=2025-02-31')).status, 400);
  const record = (circleId, studentId, status) => db.prepare('INSERT INTO attendance (id,circleId,studentId,date,status,recordedById,updatedAt)' +
    " VALUES (?,?,?,?,?,'admin-one',?)").bind(crypto.randomUUID(), circleId, studentId, date, status, now).run();
  await record('read-a', 'read-first', 'EXCUSED');
  assert.equal((await call(sheet)).data.canSubmit, true);
  await record('read-a', 'read-second', 'PRESENT');
  await record('read-b', 'read-third', 'ABSENT');
  assert.equal((await call(sheet)).data.alreadyRecorded, true);
  const history = await call('/history?limit=1');
  assert.equal(history.status, 200, JSON.stringify(history.data));
  assert.equal(history.data.data[0].circlesCount, 1);
  assert.equal(history.data.data[0].attendanceRate, 50);
  assert.equal((await call('/history', admin)).data.data[0].circlesCount, 2);
  assert.equal((await call('/history/' + date + '/read-b')).status, 403);
  const detail = await call('/history/' + date + '/read-a');
  assert.equal(detail.status, 200, JSON.stringify(detail.data));
  assert.equal(detail.data.records[0].student.fullName, 'First');
  assert.equal(detail.data.totals.excused, 1);
  const summary = await call('/circle/read-a/summary?from=' + date);
  assert.equal(summary.status, 200, JSON.stringify(summary.data));
  assert.equal(summary.data.find(row => row.id === 'read-second').attendanceRate, 100);
  assert.equal((await call('/circle/read-b/summary')).status, 403);
});

test('absence approvals and guardian summons enforce scopes and persist records atomically', async () => {
  const now = new Date().toISOString();
  const from = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const end = new Date(Date.now() + 172800000).toISOString().slice(0, 10);
  const later = new Date(Date.now() + 345600000).toISOString().slice(0, 10);
  await db.batch([
    db.prepare("INSERT INTO circles (id,code,name,updatedAt) VALUES ('absence-circle','ABS','Absence',?)").bind(now),
    db.prepare("INSERT INTO students (id,code,fullName,circleId,userId,updatedAt) VALUES ('absence-student','ABS-1','Student','absence-circle','student-one',?)").bind(now),
  ]);
  const student = await access('student-one');
  const teacher = await access('teacher-one');
  const admin = await access('admin-one');
  const uri = '/attendance/absence-permissions';
  const apply = (token, date, endDate) => request(uri, { method: 'POST', token, body: { date, endDate, reason: 'Fixture leave' } });
  const applications = await Promise.all([apply(student, from, end), apply(student, from, end)]);
  assert.deepEqual(applications.map(row => row.status).sort(), [201, 409]);
  const id = applications.find(row => row.status === 201).data.id;
  assert.deepEqual((await request(uri, { token: teacher })).data, []);
  assert.equal((await request(uri, { token: admin })).data[0].student.id, 'absence-student');
  const approve = uri + '/' + id + '/approve';
  assert.equal((await request(approve, { method: 'PATCH', token: teacher })).status, 403);
  const decisions = await Promise.all([request(approve, { method: 'PATCH', token: admin }), request(approve, { method: 'PATCH', token: admin })]);
  assert.deepEqual(decisions.map(row => row.status).sort(), [200, 409]);
  assert.deepEqual((await db.prepare("SELECT date,status FROM attendance WHERE studentId='absence-student' ORDER BY date").all()).results,
    [{ date: from, status: 'EXCUSED' }, { date: end, status: 'EXCUSED' }]);
  const staff = await apply(teacher, from, end);
  assert.equal(staff.status, 201, JSON.stringify(staff.data));
  await db.prepare("INSERT INTO staff_attendance (id,userId,date,status,recordedById,updatedAt) VALUES ('overlap','teacher-one',?,'PRESENT','admin-one',?)").bind(end, now).run();
  assert.equal((await request(uri + '/' + staff.data.id + '/approve', { method: 'PATCH', token: admin })).status, 409);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM staff_attendance WHERE userId='teacher-one'").first('n'), 1);
  assert.equal((await request(uri + '/' + staff.data.id + '/reject', { method: 'PATCH', token: admin, body: { decisionNote: '  rejected  ' } })).data.decisionNote, 'rejected');
  const staffLater = await apply(teacher, later);
  assert.equal((await request(uri + '/' + staffLater.data.id + '/approve', { method: 'PATCH', token: admin })).status, 200);
  assert.equal(await db.prepare("SELECT status FROM staff_attendance WHERE userId='teacher-one' AND date=?").bind(later).first('status'), 'EXCUSED');
  const summons = '/attendance/summons';
  assert.equal((await request(summons, { token: teacher })).status, 403);
  const result = await request(summons, { method: 'POST', token: admin, body: { studentId: 'absence-student', title: 'Meeting', body: 'Please attend.' } });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(result.data.channel, 'APP');
  assert.equal((await request(summons, { token: admin })).data[0].student.code, 'ABS-1');
  const notifications = (await request('/notifications', { token: student })).data.data;
  assert.ok(notifications.some(row => row.data.guardianSummonsId === result.data.id));
});

test('course and circle archives keep historical rows and enforce administrator permissions', async () => {
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO circles (id,code,name,updatedAt) VALUES ('archive-a','ARC-A','Empty',?),('archive-b','ARC-B','Occupied',?)").bind(now, now),
    db.prepare("INSERT INTO circle_teachers (id,circleId,teacherId) VALUES ('archive-link','archive-a','profile-one')"),
    db.prepare("INSERT INTO students (id,code,fullName,circleId,updatedAt) VALUES ('archive-student','ARC-1','Student','archive-b',?)").bind(now),
    db.prepare("INSERT INTO courses (id,code,name,type,updatedAt) VALUES ('archive-course','ARC-C','Course','SHARIA',?)").bind(now),
    db.prepare("INSERT INTO course_enrollments (id,courseId,studentId) VALUES ('archive-enrollment','archive-course','archive-student')"),
  ]);
  const admin = await access('admin-one');
  const teacher = await access('teacher-one');
  const del = (id, token = admin) => request('/circles/' + id, { method: 'DELETE', token });
  assert.equal((await del('archive-a', teacher)).status, 403);
  assert.equal((await del('archive-b')).status, 400);
  assert.equal((await del('archive-a')).status, 200);
  assert.equal((await del('archive-a')).status, 404);
  assert.ok(await db.prepare("SELECT endedAt FROM circle_teachers WHERE id='archive-link'").first('endedAt'));
  assert.ok(await db.prepare("SELECT deletedAt FROM circles WHERE id='archive-a'").first('deletedAt'));
  const bulk = token => request('/courses/bulk-delete', { method: 'POST', token, body: { ids: ['archive-course', 'archive-course', 'missing'] } });
  assert.equal((await bulk(teacher)).status, 403);
  const results = await Promise.all([bulk(admin), bulk(admin)]);
  assert.deepEqual(results.map(row => row.status), [201, 201]);
  assert.deepEqual(results.map(row => row.data.deleted).sort(), [0, 1]);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM course_enrollments WHERE id='archive-enrollment'").first('n'), 1);
});

test('student history gives students only their own timeline and hydrates legacy summaries', async () => {
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO circles (id,code,name,updatedAt) VALUES ('history-circle','HIST','History',?)").bind(now),
    db.prepare("INSERT INTO students (id,code,fullName,circleId,userId,updatedAt) VALUES ('history-student','HIST-1','Student','history-circle','student-one',?)").bind(now),
    db.prepare("INSERT INTO circle_memberships (id,circleId,studentId,reason) VALUES ('history-membership','history-circle','history-student','Join')"),
    db.prepare("INSERT INTO guardian_summons (id,studentId,issuedById,title,body,channel,smsMessageId) VALUES ('history-summon','history-student','admin-one','Meeting','Body','SMS','legacy-missing')"),
    db.prepare("INSERT INTO attendance (id,circleId,studentId,date,status,recordedById,updatedAt) VALUES ('history-attendance','history-circle','history-student','2025-01-01','PRESENT','admin-one',?)").bind(now),
  ]);
  const admin = await access('admin-one');
  const student = await access('student-one');
  const outsider = await access('student-other');
  const mine = await request('/students/me/history', { token: student });
  assert.equal(mine.status, 200, JSON.stringify(mine.data));
  assert.equal(mine.data.memberships[0].circle.name, 'History');
  assert.equal(mine.data.attendance[0].date, '2025-01-01T00:00:00.000Z');
  assert.equal(mine.data.summons[0].smsStatus, 'UNKNOWN');
  assert.deepEqual((await request('/students/history-student/history', { token: admin })).data, mine.data);
  assert.equal((await request('/students/history-student/history', { token: outsider })).status, 403);
  assert.equal((await request('/students/me/history', { token: outsider })).status, 404);
});

test('memorization plans restrict writers and replay progress without double counting scoped items', async () => {
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO circles (id,code,name,updatedAt) VALUES ('plan-circle','PLAN','Plans',?)").bind(now),
    db.prepare("INSERT INTO circle_teachers (id,circleId,teacherId) VALUES ('plan-link','plan-circle','profile-one')"),
    db.prepare("INSERT INTO students (id,code,fullName,circleId,userId,updatedAt) VALUES ('plan-student','PLAN-1','Student','plan-circle','student-one',?)").bind(now),
  ]);
  const teacher = await access('teacher-one');
  const owner = await access('student-one');
  const outsider = await access('student-other');
  const path = '/students/plan-student/plans';
  const body = { title: 'Pages', unit: 'PAGES', period: 'WEEKLY', scope: { items: [3, 1] } };
  assert.equal((await request(path, { method: 'POST', token: owner, body })).status, 403);
  const created = await request(path, { method: 'POST', token: teacher, body });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.deepEqual(created.data.scope.items, [1, 3]);
  const uri = path + '/' + created.data.id;
  const record = (itemIds, requestId = crypto.randomUUID()) => request(uri + '/progress', { method: 'POST', token: teacher, body: { requestId, itemIds } });
  const same = crypto.randomUUID();
  const attempts = await Promise.all([record([1], same), record([1], same)]);
  assert.deepEqual(attempts.map(result => result.status), [201, 201]);
  assert.deepEqual(attempts.map(result => result.data.completed), [1, 1]);
  assert.equal((await record([1])).status, 400);
  assert.equal((await record([2])).status, 400);
  assert.equal((await request(uri, { method: 'PATCH', token: teacher, body: { ...body, scope: { items: [1, 2] } } })).status, 400);
  const done = await record([3]);
  assert.equal(done.data.completed, 2);
  const archived = await request(uri, { method: 'PATCH', token: teacher, body: { ...body, archived: true } });
  assert.equal(archived.data.archived, true);
  const list = await request(path, { token: owner });
  assert.equal(list.data[0].logs.length, 2);
  assert.equal(list.data[0].logs[0].recorderName, 'teacher-one');
  assert.equal((await request(path, { token: outsider })).status, 403);
});

test('staff attendance preserves roster scope, atomic validation, dates, summaries and register updates', async () => {
  const peer = crypto.randomUUID();
  const pupil = crypto.randomUUID();
  const date = '2025-02-03';
  await db.batch([
    db.prepare("INSERT INTO users (id,username,fullName,role,passwordHash,updatedAt) VALUES (?, 'staff-register','Staff Fixture','TEACHER',?,datetime('now'))").bind(peer, hash),
    db.prepare("INSERT INTO users (id,username,fullName,role,passwordHash,updatedAt) VALUES (?, 'pupil-register','Pupil Fixture','STUDENT',?,datetime('now'))").bind(pupil, hash),
  ]);
  const admin = await access('admin-one');
  const supervisor = await access('supervisor-one');
  const teacher = await access('teacher-one');
  const uri = '/staff-attendance';
  const sheet = uri + '/sheet?date=' + date + '&role=TEACHER';
  assert.equal((await request(sheet, { token: teacher })).status, 403);
  const initial = await request(sheet, { token: supervisor });
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  assert.ok(initial.data.staff.some(row => row.id === peer));
  assert.equal(initial.data.staff.some(row => row.id === pupil), false);
  assert.equal(initial.data.canSubmit, true);
  const record = (entries, token = admin) => request(uri, { token, method: 'POST', body: { date, entries } });
  assert.equal((await record([{ userId: peer, status: 'PRESENT' }], supervisor)).status, 403);
  assert.equal((await record([{ userId: peer, status: 'PRESENT' }, { userId: pupil, status: 'ABSENT' }])).status, 400);
  assert.equal((await request(sheet, { token: admin })).data.canSubmit, true);
  const accepted = await record([{ userId: peer, status: 'EXCUSED', note: 'Appointment' }]);
  assert.equal(accepted.status, 201, JSON.stringify(accepted.data));
  assert.equal((await request(sheet, { token: admin })).data.staff.find(row => row.id === peer).attendance.note, 'Appointment');
  assert.equal((await record([{ userId: peer, status: 'PRESENT', note: 'Ignored' }])).status, 201);
  const listed = await request(uri + '?role=TEACHER&status=PRESENT&userId=' + peer, { token: supervisor });
  assert.equal(listed.data.data[0].date, '2025-02-03T00:00:00.000Z');
  assert.equal(listed.data.data[0].note, null);
  assert.equal((await request(uri + '/history?role=TEACHER', { token: supervisor })).data.data[0].attendanceRate, 100);
  assert.equal((await request(uri + '/history/' + date, { token: supervisor })).data.records[0].recordedBy.id, 'admin-one');
  const summary = await request(uri + '/summary?from=' + date + '&role=TEACHER', { token: supervisor });
  assert.equal(summary.data.find(row => row.id === peer).present, 1);
  assert.equal((await request(uri + '/sheet?date=2025-02-31', { token: admin })).status, 400);
});

test('hadith catalogue requires an authenticated reader and validates administrator submissions', async () => {
  const admin = await access('admin-one');
  const student = await access('student-one');
  const body = { group: 'manners', title: ' Fixture ', quote: 'Fixture text', narrator: 'Fixture narrator', source: 'Fixture source', meaning: 'Fixture meaning' };
  assert.equal((await request('/hadiths')).status, 401);
  assert.equal((await request('/hadiths', { token: student, method: 'POST', body })).status, 403);
  assert.equal((await request('/hadiths', { token: admin, method: 'POST', body: { ...body, group: 'invalid' } })).status, 400);
  const result = await request('/hadiths', { token: admin, method: 'POST', body });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.equal(result.data.title, 'Fixture');
  assert.equal((await request('/hadiths', { token: student })).data[0].id, result.data.id);
});

test('meeting and exam committee operations preserve role scope, JSON fields and linked exams', async () => {
  const administrator = await access('admin-one');
  const teacher = await access('teacher-one');
  const supervisor = await access('supervisor-one');
  const call = (path, method = 'GET', body, token = administrator) => request(path, { method, body, token });
  const body = { title: 'Weekly meeting', heldAt: '2025-01-02', attendees: [' Teacher '],
    sections: [{ title: 'Agenda', speaker: 'Teacher' }] };
  assert.equal((await call('/meetings', 'GET', undefined, teacher)).status, 403);
  const meeting = await call('/meetings', 'POST', body);
  assert.equal(meeting.status, 201, JSON.stringify(meeting.data));
  assert.deepEqual(meeting.data.attendees, ['Teacher']);
  assert.equal((await call('/meetings')).data[0].sections[0].description, '');
  const meetingPath = '/meetings/' + meeting.data.id;
  assert.equal((await call(meetingPath, 'PATCH', { ...body, title: 'Revised' })).data.title, 'Revised');
  assert.deepEqual((await call(meetingPath, 'DELETE')).data, { id: meeting.data.id });
  assert.deepEqual((await call('/meetings')).data, []);
  assert.ok(await db.prepare('SELECT deletedAt FROM meetings WHERE id=?').bind(meeting.data.id).first('deletedAt'));

  const committee = { number: 'COM-1', heldAt: '2025-01-03', location: 'School', members: [{ name: 'Teacher', userId: 'teacher-one' }] };
  assert.equal((await call('/examCommittees', 'POST', { ...committee,
    members: [{ name: 'Supervisor', userId: 'supervisor-one' }] })).status, 400);
  const created = await call('/examCommittees', 'POST', committee);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.id;
  const path = '/examCommittees/' + id;
  assert.equal((await call('/examCommittees', 'GET', undefined, teacher)).data[0].id, id);
  assert.deepEqual((await call('/examCommittees', 'GET', undefined, supervisor)).data, []);
  assert.equal((await call(path, 'PATCH', { ...committee, location: 'Library' })).data.location, 'Library');
  await db.batch([
    db.prepare("INSERT INTO exam_sections (id,name,code,\"order\") VALUES ('ops-section','Section','OPS',1) ON CONFLICT(id) DO NOTHING"),
    db.prepare("INSERT INTO students (id,code,fullName,updatedAt) VALUES ('ops-student','OPS-1','Student',datetime('now'))"),
    db.prepare("INSERT INTO exams (id,studentId,sectionId,scheduledAt,committeeId,updatedAt) VALUES ('ops-exam','ops-student','ops-section',?,?,datetime('now'))")
      .bind(committee.heldAt, id),
  ]);
  assert.equal((await call(path, 'DELETE')).status, 400);
  const unused = await call('/examCommittees', 'POST', { ...committee, number: 'COM-2' });
  assert.equal((await call('/examCommittees/' + unused.data.id, 'DELETE')).status, 200);
  assert.deepEqual((await call('/examCommittees')).data.map(row => row.id), [id]);
});

test('media activities validate links and dates, reject stale revisions and retain archived rows', async () => {
  const administrator = await access('admin-one');
  const supervisor = await access('supervisor-one');
  const path = '/media-activities';
  const body = { type: 'PUBLISHING', title: 'School bulletin', description: 'Publication', activityDate: '2025-03-01',
    workUrl: 'https://example.invalid/bulletin' };
  const create = (value, token = administrator) => request(path, { method: 'POST', token, body: value });
  assert.equal((await create(body, supervisor)).status, 403);
  assert.equal((await create({ ...body, workUrl: 'javascript:invalid' })).status, 400);
  const saved = await create(body);
  assert.equal(saved.status, 201, JSON.stringify(saved.data));
  assert.equal(saved.data.createdBy.fullName, 'admin-one');
  assert.deepEqual((await request(path + '?from=2025-03-02', { token: supervisor })).data, []);
  assert.equal((await request(path + '?from=2025-02-31', { token: supervisor })).status, 400);
  const uri = path + '/' + saved.data.id;
  const patch = requestBody => request(uri, { method: 'PATCH', token: administrator, body: requestBody });
  assert.equal((await patch({ ...body, title: 'Revised', previous: saved.data })).data.title, 'Revised');
  assert.equal((await patch({ ...body, title: 'Stale', previous: saved.data })).status, 409);
  assert.equal((await request(uri, { method: 'DELETE', token: administrator })).status, 200);
  assert.deepEqual((await request(path, { token: supervisor })).data, []);
  assert.ok(await db.prepare('SELECT deletedAt FROM media_activities WHERE id=?').bind(saved.data.id).first('deletedAt'));
});

test('community profile, posts, comments and likes preserve ownership and visibility', async () => {
  const owner = await access('teacher-one');
  const other = await access('student-one');
  assert.equal((await request('/community/capabilities', { token: owner })).data.privateAudienceVersion, 1);
  assert.equal((await request('/community/bio', { method: 'PATCH', token: owner, body: { bio: ' Teacher bio ' } })).data.bio, 'Teacher bio');
  const created = await request('/community/posts', { method: 'POST', token: owner, body: { body: 'Visible post' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const path = '/community/posts/' + created.data.id;
  assert.equal((await request(path, { token: other })).status, 200);
  assert.deepEqual((await request(path + '/like', { method: 'POST', token: other })).data, { liked: true });
  const comment = await request(path + '/comments', { method: 'POST', token: other, body: { body: 'Comment' } });
  assert.equal(comment.status, 201, JSON.stringify(comment.data));
  assert.deepEqual((await request('/community/comments/' + comment.data.id + '/like', { method: 'POST', token: owner })).data, { liked: true });
  assert.equal((await request(path, { method: 'PATCH', token: other, body: { body: 'Hijack' } })).status, 403);
  assert.equal((await request(path, { method: 'PATCH', token: owner, body: { body: 'Edited' } })).data.body, 'Edited');
  assert.equal((await request(path, { method: 'DELETE', token: other })).status, 403);
  assert.equal((await request(path, { method: 'DELETE', token: owner })).data.deleted, true);
});

test('school CMS configuration keeps public drafts, revision conflicts and administrator dashboard scope', async () => {
  const admin = await access('admin-one');
  const teacher = await access('teacher-one');
  assert.equal((await request('/school-cms/published')).status, 200);
  assert.equal((await request('/school-cms/manage', { token: teacher })).status, 403);
  const draft = { revision: 0, name: 'Fixture School', tagline: 'Tag', title: 'Title', description: 'Desc', navigation: [], blocks: [] };
  const saved = await request('/school-cms/manage', { method: 'PATCH', token: admin, body: draft });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.revision, 1);
  assert.equal((await request('/school-cms/manage', { method: 'PATCH', token: admin, body: draft })).status, 400);
  assert.equal((await request('/school-cms/publish', { method: 'POST', token: admin, body: { revision: 1 } })).status, 200);
  assert.equal((await request('/school-cms/dashboard', { token: admin })).status, 200);
});
