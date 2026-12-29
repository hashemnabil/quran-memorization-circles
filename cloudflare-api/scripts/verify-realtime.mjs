import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import bcrypt from 'bcryptjs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const test = new Miniflare(convertV4MiniflareOptions({
  modules: true,
  scriptPath: 'dist/worker.js',
  compatibilityDate: '2026-12-27',
  bindings: { JWT_ACCESS_SECRET: crypto.randomUUID(), REALTIME_ENABLED: 'true' },
  d1Databases: ['DB'],
  r2Buckets: ['SCHOOL_STORAGE'],
  durableObjects: { REALTIME: { className: 'SchoolRealtime', useSQLite: true } },
}));

function inbox(socket) {
  const buffered = [];
  let notify;
  socket.addEventListener('message', event => { buffered.push(event.data); notify?.(); });
  socket.accept();
  return async prefix => {
    const until = Date.now() + 5000;
    while (true) {
      const index = buffered.findIndex(packet => typeof packet === 'string' && packet.startsWith(prefix));
      if (index >= 0) return buffered.splice(index, 1)[0];
      const wait = until - Date.now();
      if (wait <= 0) throw new Error('Timed out waiting for ' + prefix);
      await new Promise(resolve => {
        const timeout = setTimeout(resolve, wait);
        notify = () => { clearTimeout(timeout); resolve(); };
      });
      notify = undefined;
    }
  };
}

try {
  const db = await test.getD1Database('DB');
  for (const migration of readdirSync('migrations').filter(file => file.endsWith('.sql')).sort()) {
    const sql = readFileSync('migrations/' + migration, 'utf8').replace(/^--.*$/gm, '');
    // Miniflare's D1 executes each full statement via batch, including trigger bodies.
    const statements = sql.split(/;\s*\n(?=\s*(?:CREATE|ALTER|INSERT|UPDATE|PRAGMA|$))/i).filter(statement => statement.trim());
    await db.batch(statements.map(statement => db.prepare(statement)));
  }
  const password = crypto.randomUUID();
  const hash = await bcrypt.hash(password, 4);
  const now = new Date().toISOString();
  const users = ['teacher-a', 'teacher-b', 'outside'];
  const studentId = crypto.randomUUID();
  const courseId = crypto.randomUUID();
  await db.batch([
    ...users.map(id => db.prepare("INSERT INTO users (id,username,fullName,role,passwordHash,updatedAt) VALUES (?,?,?,'ADMIN',?,?)")
      .bind(id,id,id,hash,now)),
    db.prepare("INSERT INTO conversations (id,type,updatedAt) VALUES ('room','GROUP',?)").bind(now),
    ...users.slice(0, 2).map(id => db.prepare("INSERT INTO conversation_members (id,conversationId,userId) VALUES (?,'room',?)").bind(id,id)),
    db.prepare("INSERT INTO students (id,code,fullName,userId,updatedAt) VALUES (?,?,'Student','teacher-b',?)").bind(studentId, studentId, now),
    db.prepare("INSERT INTO courses (id,name,code,type,updatedAt) VALUES (?,'Testing','SMOKE','SHARIA',?)").bind(courseId, now),
  ]);
  const url = 'http://localhost/socket.io/?EIO=4&transport=websocket';
  const wrongOrigin = await test.dispatchFetch(url, { headers: { Upgrade: 'websocket', Origin: 'https://example.invalid' } });
  assert.equal(wrongOrigin.status, 403);
  async function connect(username) {
    const result = await test.dispatchFetch('http://localhost/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }),
    });
    assert.equal(result.status, 200);
    const token = (await result.json()).accessToken;
    const response = await test.dispatchFetch(url, { headers: { Upgrade: 'websocket', Origin: 'https://quranschoolps.com' } });
    assert.equal(response.status, 101);
    const socket = response.webSocket;
    const next = inbox(socket);
    await next('0');
    socket.send('40/realtime,' + JSON.stringify({ token }));
    await next('40/realtime,');
    await next('42/realtime,["connected"');
    await next('42/realtime,["data:changed"');
    return { socket, next, token };
  }
  const sender = await connect(users[0]);
  const receiver = await connect(users[1]);
  const outsider = await connect(users[2]);
  outsider.socket.send('42/realtime,1["conversation:join",{"conversationId":"room"}]');
  assert.equal(await outsider.next('43/realtime,1'), '43/realtime,1[{"ok":false}]');
  sender.socket.send('42/realtime,2["typing",{"conversationId":"room","isTyping":true}]');
  await sender.next('43/realtime,2');
  const typing = await receiver.next('42/realtime,["typing"');
  assert.match(typing, /teacher-a/);
  const enrollment = await test.dispatchFetch('http://localhost/api/courses/' + courseId + '/students', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sender.token },
    body: JSON.stringify({ studentIds: [studentId] }),
  });
  assert.equal(enrollment.status, 201);
  await receiver.next('42/realtime,["notification:new"');
  const sent = await test.dispatchFetch('http://localhost/api/chat/conversations/room/messages', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sender.token },
    body: JSON.stringify({ body: 'Local chat delivery' }),
  });
  assert.equal(sent.status, 201);
  const message = await sent.json();
  assert.equal(JSON.parse((await receiver.next('42/realtime,["chat:message"')).slice('42/realtime,'.length))[1].id, message.id);
  assert.equal(JSON.parse((await receiver.next('42/realtime,["chat:inbox"')).slice('42/realtime,'.length))[1].conversationId, 'room');
  await assert.rejects(outsider.next('42/realtime,["chat:'), /Timed out/);
  for (const client of [sender, receiver, outsider]) client.socket.close();
  console.log('Durable Object: origin restriction, handshake, room scope, typing, persisted course notification and protected chat fanout passed');
} finally {
  await test.dispose();
}
