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
    ...['school_admission_applications', 'school_admission_forms', 'admission_request_limits', 'school_content', 'school_site_configuration', 'school_media', 'announcements', 'courses', 'students', 'circles', 'users', 'login_limits', 'activity_logs'].map(table => db.prepare('DELETE FROM ' + table)),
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
