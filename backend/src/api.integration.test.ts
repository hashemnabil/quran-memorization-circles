import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';
import { PrismaService } from './prisma/prisma.service';

// Real HTTP, global auth/role guards, validation and domain/database paths.
test('role workflows and production security regressions over HTTP', { timeout: 120000 }, async (t) => {
  const target = new URL(process.env.DATABASE_URL || 'postgresql://localhost/missing');
  assert.ok(['localhost', '127.0.0.1'].includes(target.hostname) && target.pathname === '/quran_test', 'HTTP integration requires disposable local quran_test');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const db = app.get(PrismaService);
  const base = await app.getUrl();
  const suffix = randomUUID().replace(/-/g, '').slice(0, 12);
  const password = 'TestPassword!983';
  const ids: Partial<Record<Role, string>> = {};
  const sessions: Partial<Record<Role, any>> = {};
  let circle: any, hiddenCircle: any, student: any, hiddenStudent: any;
  let course: any, template: any, conversation: any;
  const deletionAccountId = randomUUID();
  const registryRecordId = randomUUID();
  let teacherId: string;
  const recoveryId = randomUUID();
  const request = async (method: string, path: string, role?: Role, body?: unknown, expected?: number) => {
    const response = await fetch(`${base}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(role && sessions[role] ? { Authorization: `Bearer ${sessions[role].accessToken}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let data: any; try { data = JSON.parse(text); } catch { data = text; }
    if (expected !== undefined) assert.equal(response.status, expected, `${method} ${path}: ${data?.message || response.status}`);
    else assert.ok(response.ok, `${method} ${path}: ${response.status} ${data?.message || ''}`);
    return data;
  };
  try {
    const passwordHash = await bcrypt.hash(password, 4);
    for (const role of Object.values(Role)) {
      const id = randomUUID(); ids[role] = id;
      await db.user.create({ data: { id, username: `test${role.toLowerCase().replace(/_/g, '')}${suffix}`, fullName: `Test ${role}`, role, passwordHash, isActive: role !== Role.EXAM_COMMITTEE } });
    }
    teacherId = (await db.teacherProfile.create({ data: { userId: ids.TEACHER! } })).id;
    await t.test('enabled roles can log in while retired roles are blocked', async () => {
      for (const role of Object.values(Role)) {
        const user = await db.user.findUniqueOrThrow({ where: { id: ids[role]! } });
        if (role === Role.PARENT || role === Role.EXAM_COMMITTEE) { await request('POST', '/auth/login', undefined, { username: user.username, password }, 401); continue; }
        sessions[role] = await request('POST', '/auth/login', undefined, { username: user.username, password }, 200);
        assert.equal((await request('GET', '/auth/me', role)).id, user.id);
      }
      // Legacy access tokens also cannot reopen the disabled parent portal.
      sessions.PARENT = { accessToken: await app.get(JwtService).signAsync({ sub: ids.PARENT, role: Role.PARENT }) };
      sessions.EXAM_COMMITTEE = { accessToken: await app.get(JwtService).signAsync({ sub: ids.EXAM_COMMITTEE, role: Role.EXAM_COMMITTEE }) };
      await request('GET', '/auth/me', Role.PARENT, undefined, 401);
      await request('GET', '/auth/me', Role.EXAM_COMMITTEE, undefined, 401);
      await request('GET', '/users', undefined, undefined, 401);
      assert.equal((await request('GET', '/health')).status, 'ok');
    });
    await t.test('community audiences, mentions, protected media and offline replay stay private over HTTP',async()=>{
      const mentioned=await db.user.findUniqueOrThrow({where:{id:ids.STUDENT!}});
      await request('PATCH','/community/preferences',Role.STUDENT,{communityMentionNotifications:false});
      const privateDraft={body:'Hello @'+mentioned.username,audience:'SELECTED',recipientIds:[ids.STUDENT],mentionIds:[ids.STUDENT]};
      const quiet=await request('POST','/community/posts',Role.ADMIN,privateDraft,201);
      assert.equal(await db.notification.count({where:{userId:ids.STUDENT,link:'/community/posts?post='+quiet.id}}),0);
      await request('PATCH','/community/preferences',Role.STUDENT,{communityMentionNotifications:true});
      const form=new FormData();form.append('file',new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1sAAAAASUVORK5CYII=','base64')],{type:'image/png'}),'test.png');
      const uploaded=await fetch(base+'/api/community/media',{method:'POST',headers:{Authorization:'Bearer '+sessions.ADMIN.accessToken},body:form});
      assert.equal(uploaded.status,403);
      // Historic images remain readable; uploading new bytes is disabled.
      const image=await db.communityMedia.create({data:{ownerId:ids.ADMIN!,mime:'image/png',bytes:Buffer.from([137,80,78,71])}});
      const post=await request('POST','/community/posts',Role.ADMIN,{...privateDraft,mediaIds:[image.id]},201);
      assert.equal(await db.notification.count({where:{userId:ids.STUDENT,link:'/community/posts?post='+post.id}}),1);
      assert((await request('GET','/community/feed',Role.STUDENT)).some((row:any)=>row.id===post.id));
      assert(!(await request('GET','/community/feed?userId='+ids.ADMIN,Role.TEACHER)).some((row:any)=>row.id===post.id));
      assert(!(await request('GET','/sync-all?table=communityPosts',Role.TEACHER)).data.some((row:any)=>row.id===post.id));
      await request('POST','/community/posts/'+post.id+'/like',Role.TEACHER,{},403);
      await request('POST','/community/posts/'+post.id+'/comments',Role.TEACHER,{body:'unauthorized'},403);
      const comment=await request('POST','/community/posts/'+post.id+'/comments',Role.STUDENT,{body:'visible'},201);
      await request('POST','/community/comments/'+comment.id+'/replies',Role.TEACHER,{body:'unauthorized'},403);
      await request('POST','/community/comments/'+comment.id+'/like',Role.TEACHER,{},403);
      const allowed=await fetch(base+'/api/community/media/'+image.id,{headers:{Authorization:'Bearer '+sessions.STUDENT.accessToken}});
      assert.equal(allowed.status,200);assert.match(allowed.headers.get('cache-control')||'',/no-store/);
      await request('GET','/community/media/'+image.id,Role.TEACHER,undefined,403);
      await request('POST','/community/posts',Role.STUDENT,{body:'school',schoolPost:true},403);
      await request('POST','/community/posts',Role.ADMIN,{...privateDraft,recipientIds:[ids.TEACHER]},400);
      await request('POST','/community/posts',Role.ADMIN,{body:'Hi',mentionIds:[ids.STUDENT]},400);
      const operation={opId:randomUUID(),entityId:randomUUID(),table:'communityPosts',action:'create',data:privateDraft};
      const first=await request('POST','/sync-all',Role.ADMIN,{operations:[operation]});
      assert.equal(first.outcomes[0].status,'applied');
      await request('POST','/sync-all',Role.ADMIN,{operations:[operation]});
      const saved=first.outcomes[0].data;
      assert.equal(await db.notification.count({where:{userId:ids.STUDENT,link:'/community/posts?post='+saved.id}}),1);
      const story=await request('POST','/community/stories',Role.ADMIN,{body:'Story @'+mentioned.username,mentionIds:[ids.STUDENT],background:'#183153',textColor:'#ffffff',fontSize:36,bold:false},201);
      const fetched=(await request('GET','/community/stories',Role.STUDENT)).find((row:any)=>row.id===story.id);
      assert.equal(fetched.background,'#183153');assert.equal(fetched.mentions[0].id,ids.STUDENT);
      await db.communityStory.delete({where:{id:story.id}});
    });
    await t.test('targeted broadcasts are administrator-only and replay once; recovery requests are private', async () => {
      const title = `Broadcast ${suffix}`;
      const data = { title, body: 'Administrative notice', audience: 'STUDENT', selection: 'SELECTED', userIds: [ids.STUDENT] };
      await request('POST', '/notifications/broadcast', Role.TEACHER, data, 403);
      const operation = { opId: randomUUID(), entityId: randomUUID(), table: 'notifications', action: 'broadcast', data };
      const first = await request('POST', '/sync-all', Role.ADMIN, { operations: [operation] });
      assert.equal(first.outcomes[0].status, 'applied');
      assert.equal(first.outcomes[0].data.recipientCount, 1);
      await request('POST', '/sync-all', Role.ADMIN, { operations: [operation] });
      assert.equal(await db.notification.count({ where: { title, userId: ids.STUDENT } }), 1);
      assert.equal(await db.notification.count({ where: { title, userId: ids.TEACHER } }), 0);
      const bad = await request('POST', '/sync-all', Role.ADMIN, { operations: [{ ...operation, opId: randomUUID(), data: { ...data, userIds: [ids.TEACHER] } }] });
      assert.equal(bad.outcomes[0].status, 'rejected');
      const payload = { requestId: recoveryId, contactName: `Recovery ${suffix}`, contactPhone: '0591234567', subject: 'طلب تغيير كلمة المرور', description: 'Identity details for administration review' };
      const recovery = await request('POST', '/support/public', undefined, payload, 201);
      assert.equal((await request('POST', '/support/public', undefined, payload, 201)).number, recovery.number);
      const listing = await request('GET', '/support?category=PASSWORD_RESET', Role.ADMIN);
      assert(listing.data.some((row: any) => row.id === recoveryId));
      await request('GET', `/support/${recoveryId}`, Role.SUPPORT, undefined, 403);
      await request('PATCH', `/support/${recoveryId}`, Role.SUPPORT, { status: 'RESOLVED' }, 403);
      assert(await db.notification.count({ where: { userId: ids.ADMIN, link: `/support/${recoveryId}` } }));
    });
    await t.test('admin creates circles/students; teacher and supervisor see only their scope', async () => {
      circle = await request('POST', '/circles', Role.ADMIN, { name: `Allowed ${suffix}`, code: `A${suffix}`, primaryTeacherId: teacherId, supervisorId: ids.SUPERVISOR });
      hiddenCircle = await request('POST', '/circles', Role.ADMIN, { name: `Hidden ${suffix}`, code: `H${suffix}` });
      student = await request('POST', '/students', Role.ADMIN, { fullName: `Allowed student ${suffix}`, circleId: circle.id });
      hiddenStudent = await request('POST', '/students', Role.ADMIN, { fullName: `Hidden student ${suffix}`, circleId: hiddenCircle.id });
      await db.student.update({ where: { id: student.id }, data: { userId: ids.STUDENT } });
      const listing = await request('GET', '/students', Role.TEACHER);
      assert.equal(listing.data.some((item: any) => item.id === student.id), true);
      assert.equal(listing.data.some((item: any) => item.id === hiddenStudent.id), false);
      await request('GET', `/students/${hiddenStudent.id}`, Role.TEACHER, undefined, 403);
      await request('GET', `/students/${student.id}`, Role.SUPERVISOR);
      await request('GET', '/users', Role.TEACHER, undefined, 403);
      assert.equal((await request('GET', '/students/me', Role.STUDENT)).id, student.id);
    });
    await t.test('broadcast directory and circle targeting are administrator-only and activity reaches the first stored records', async () => {
      await request('GET', '/notifications/recipients', Role.TEACHER, undefined, 403);
      const directory = await request('GET', '/notifications/recipients', Role.ADMIN);
      assert(directory.users.some((item: any) => item.id === ids.STUDENT && item.circleId === circle.id));
      assert(directory.users.some((item: any) => item.id === ids.TEACHER));
      const title = `Circle broadcast ${suffix}`;
      const dto = { title, body: 'Circle notice', audience: 'CIRCLE', circleId: circle.id, selection: 'ALL', userIds: [] };
      const result = await request('POST', '/notifications/broadcast', Role.ADMIN, dto);
      assert.equal(result.recipientCount, 1);
      assert.equal(await db.notification.count({ where: { title, userId: ids.STUDENT } }), 1);
      assert.equal(await db.notification.count({ where: { title, userId: ids.TEACHER } }), 0);
      await request('POST', '/notifications/broadcast', Role.ADMIN, { ...dto, selection: 'SELECTED', userIds: [ids.TEACHER] }, 400);
      await db.activityLog.createMany({ data: Array.from({ length: 121 }, (_, index) => ({ userId: ids.ADMIN, action: 'TEST_HISTORY', summary: `History ${suffix} ${index}`, createdAt: new Date(Date.UTC(2001, 0, 1) + index * 1000) })) });
      await request('GET', '/dashboard/activity', Role.STUDENT, undefined, 403);
      const first = await request('GET', `/dashboard/activity?search=History%20${suffix}&page=1&limit=50&sortOrder=asc`, Role.ADMIN);
      const last = await request('GET', `/dashboard/activity?search=History%20${suffix}&page=3&limit=50&sortOrder=asc`, Role.ADMIN);
      assert.equal(first.meta.total, 121); assert.equal(first.data[0].summary, `History ${suffix} 0`);
      assert.equal(last.data.length, 21); assert.equal(last.data[20].summary, `History ${suffix} 120`);
      await request('GET', '/dashboard/activity?limit=201', Role.ADMIN, undefined, 400);
    });
    await t.test('registry invitation and account deletion verify identity without granting access to another account', async () => {
      await db.registryUser.create({ data: { id: registryRecordId, nationalId: `9${Date.now()}` } });
      const record = await db.registryUser.findUniqueOrThrow({ where: { id: registryRecordId } });
      await request('POST', '/registry/access', undefined, { nationalId: record.nationalId }, 400);
      await request('POST', `/registry/admin/users/${registryRecordId}/invitation`, Role.TEACHER, {}, 403);
      const invitation = await request('POST', `/registry/admin/users/${registryRecordId}/invitation`, Role.ADMIN, {});
      assert.equal((await request('POST', '/registry/access', undefined, { nationalId: record.nationalId, invitation: invitation.invitation })).user.id, registryRecordId);
      await request('POST', '/support/account-deletion', Role.STUDENT, { currentPassword: 'incorrect' }, 400);
      const supportBefore = await request('GET', '/support/stats', Role.SUPPORT);
      const deletion = await request('POST', '/support/account-deletion', Role.STUDENT, { currentPassword: password, userId: ids.TEACHER, reason: 'Test request only' });
      assert.equal(deletion.createdById, ids.STUDENT); assert.equal(deletion.category, 'ACCOUNT_DELETION');
      assert.deepEqual(await request('GET', '/support/stats', Role.SUPPORT), supportBefore);
      await request('GET', `/support/${deletion.id}`, Role.TEACHER, undefined, 403);
      await request('GET', `/support/${deletion.id}`, Role.STUDENT);
      assert(await db.user.findUnique({ where: { id: ids.STUDENT } }));
      await request('GET', `/exams/eligibility/${hiddenStudent.id}`, Role.EXAM_COMMITTEE, undefined, 401);
    });
    await t.test('chat directory and writes enforce student, teacher and supervisor relationships', async () => {
      const stranger = await db.user.create({ data: { username: `stranger${suffix}`, fullName: 'Unrelated student', role: Role.STUDENT, passwordHash } });
      const conversations: string[] = [];
      try {
        await db.student.update({ where: { id: hiddenStudent.id }, data: { userId: stranger.id } });
        const rules = [
          { role: Role.STUDENT, allowed: [ids.ADMIN!, ids.TEACHER!, ids.SUPERVISOR!], denied: [stranger.id, ids.SUPPORT!, ids.EXAM_COMMITTEE!] },
          { role: Role.TEACHER, allowed: [ids.ADMIN!, ids.STUDENT!], denied: [stranger.id, ids.SUPERVISOR!, ids.SUPPORT!] },
          { role: Role.SUPERVISOR, allowed: [ids.ADMIN!, ids.TEACHER!, ids.STUDENT!], denied: [stranger.id, ids.SUPPORT!, ids.EXAM_COMMITTEE!] },
          { role: Role.ADMIN, allowed: [ids.STUDENT!, ids.TEACHER!, ids.SUPERVISOR!, ids.SUPPORT!, stranger.id], denied: [ids.EXAM_COMMITTEE!] },
        ];
        for (const rule of rules) {
          const directory = await request('GET', '/users/directory', rule.role);
          for (const target of rule.allowed) {
            assert(directory.some((person: any) => person.id === target), `${rule.role} must see ${target}`);
            if (rule.role === Role.SUPERVISOR) {
              await request('POST', '/chat/conversations/direct', rule.role, { userId: target }, 403);
              continue;
            }
            const thread = await request('POST', '/chat/conversations/direct', rule.role, { userId: target });
            conversations.push(thread.id);
            await request('POST', `/chat/conversations/${thread.id}/messages`, rule.role, { body: 'Authorized contact' });
          }
          for (const target of rule.denied) {
            assert(!directory.some((person: any) => person.id === target), `${rule.role} must not see ${target}`);
            await request('POST', '/chat/conversations/direct', rule.role, { userId: target }, 403);
          }
        }
        await request('POST', '/chat/conversations/group', Role.STUDENT, { title: 'Bypass', memberIds: [stranger.id] }, 403);
        const thread = await request('POST', '/chat/conversations/direct', Role.TEACHER, { userId: ids.STUDENT });
        const message = await request('POST', `/chat/conversations/${thread.id}/messages`, Role.TEACHER, { body: 'Before transfer' });
        await db.student.update({ where: { id: student.id }, data: { circleId: hiddenCircle.id } });
        assert(!(await request('GET', '/users/directory', Role.TEACHER)).some((person: any) => person.id === ids.STUDENT));
        assert(!(await request('GET', '/users/directory', Role.STUDENT)).some((person: any) => person.id === ids.TEACHER));
        assert.equal((await request('GET', `/chat/conversations/${thread.id}`, Role.TEACHER)).canPost, false);
        await request('POST', `/chat/conversations/${thread.id}/messages`, Role.TEACHER, { body: 'After transfer' }, 403);
        await request('PATCH', `/chat/conversations/${thread.id}/messages/${message.id}`, Role.TEACHER, { body: 'Edit bypass' }, 403);
        await request('POST', `/chat/conversations/${thread.id}/messages`, Role.STUDENT, { body: 'After transfer' }, 403);
      } finally {
        await db.student.update({ where: { id: student.id }, data: { circleId: circle.id } });
        await db.conversation.deleteMany({ where: { id: { in: conversations } } });
        await db.user.delete({ where: { id: stranger.id } });
      }
    });
    await t.test('student follow-up uses authenticated identity without any parent account or sibling access', async () => {
      const publicNote = await db.studentNote.create({data: {studentId: student.id, authorId: ids.TEACHER!, body: 'Student-visible follow-up', isPrivate: false}});
      const privateNote = await db.studentNote.create({data: {studentId: student.id, authorId: ids.TEACHER!, body: 'Staff-only follow-up', isPrivate: true}});
      const summons = await db.guardianSummons.create({data: {studentId: student.id, issuedById: ids.ADMIN!, title: 'Student review', body: 'Review with your teacher'}});
      const ownPlan = await request('POST', `/students/${student.id}/plans`, Role.ADMIN, {title: 'Student own plan', unit: 'PAGES', period: 'WEEKLY', target: 5});
      const hiddenPlan = await request('POST', `/students/${hiddenStudent.id}/plans`, Role.ADMIN, {title: 'Another student plan', unit: 'PAGES', period: 'WEEKLY', target: 8});
      const mine = await request('GET', `/students/me?studentId=${hiddenStudent.id}`, Role.STUDENT);
      assert.equal(mine.id, student.id);
      assert.equal(mine.parentId, undefined);
      assert.equal(mine.parentProfile, undefined);
      assert(mine.summons.some((row: any) => row.id === summons.id));
      assert(mine.noteEntries.some((row: any) => row.id === publicNote.id));
      assert(!mine.noteEntries.some((row: any) => row.id === privateNote.id));
      const plans = await request('GET', `/students/${student.id}/plans`, Role.STUDENT);
      assert(plans.some((row: any) => row.id === ownPlan.id));
      assert(!plans.some((row: any) => row.id === hiddenPlan.id));
      await request('GET', `/students/${hiddenStudent.id}/plans`, Role.STUDENT, undefined, 403);
      await request('GET', `/students/${hiddenStudent.id}/history`, Role.STUDENT, undefined, 403);
      await request('GET', `/students/${hiddenStudent.id}`, Role.STUDENT, undefined, 403);
      await request('POST', `/students/${student.id}/plans/${ownPlan.id}/progress`, Role.STUDENT, {amount: 1, requestId: randomUUID()}, 403);
      await request('GET', '/students/me/history', Role.STUDENT);
      assert.equal(await db.parentProfile.count({where: {students: {some: {id: student.id}}}}), 0);
    });
    await t.test('profile proposals require administrative approval, reject with a reason and replay safely offline', async () => {
      const proposal = await request('POST', '/profile-reviews', Role.STUDENT, { patch: { address: 'Proposed student home' } });
      assert.notEqual((await db.student.findUniqueOrThrow({ where: { id: student.id } })).address, 'Proposed student home');
      await request('PATCH', `/profile-reviews/${proposal.id}/decision`, Role.STUDENT, { status: 'APPROVED' }, 403);
      await request('PATCH', `/profile-reviews/${proposal.id}/decision`, Role.ADMIN, { status: 'REJECTED' }, 400);
      await request('PATCH', `/profile-reviews/${proposal.id}/decision`, Role.ADMIN, { status: 'APPROVED' });
      assert.equal((await db.student.findUniqueOrThrow({ where: { id: student.id } })).address, 'Proposed student home');
      await request('PATCH', `/profile-reviews/${proposal.id}/decision`, Role.ADMIN, { status: 'APPROVED' }, 409);
      const teacherProposal = await request('POST', '/profile-reviews', Role.TEACHER, { patch: { qualification: 'Reviewed qualification', phone: '0591234567' } });
      await request('PATCH', `/profile-reviews/${teacherProposal.id}/decision`, Role.ADMIN, { status: 'REJECTED', reason: 'يرجى تصحيح البيانات' });
      assert.notEqual((await db.teacherProfile.findUniqueOrThrow({ where: { id: teacherId } })).qualification, 'Reviewed qualification');
      assert.equal((await request('GET', '/profile-reviews/me', Role.TEACHER)).requests[0].reason, 'يرجى تصحيح البيانات');
      await request('POST', '/profile-reviews', Role.TEACHER, { patch: { salary: 1000 } }, 400);
      await request('PATCH', '/auth/profile', Role.STUDENT, { fullName: 'Bypass' }, 400);
      const localId = randomUUID(), opId = randomUUID();
      const create = { opId, table: 'profileReviews', action: 'create', entityId: localId, data: { patch: { address: 'Approved after offline replay' } } };
      const first = await request('POST', '/sync-all', Role.STUDENT, { operations: [create] });
      assert.equal(first.outcomes[0].status, 'applied');
      assert.equal((await request('POST', '/sync-all', Role.STUDENT, { operations: [create] })).outcomes[0].status, 'applied');
      assert.equal(await db.profileReview.count({ where: { id: localId } }), 1);
      assert.equal((await db.student.findUniqueOrThrow({ where: { id: student.id } })).address, 'Proposed student home');
      const decision = { opId: randomUUID(), table: 'profileReviews', action: 'decision', entityId: localId, data: { status: 'APPROVED' } };
      assert.equal((await request('POST', '/sync-all', Role.ADMIN, { operations: [decision] })).outcomes[0].status, 'applied');
      assert.equal((await db.student.findUniqueOrThrow({ where: { id: student.id } })).address, 'Approved after offline replay');
      const stale = await request('POST', '/profile-reviews', Role.STUDENT, { patch: { address: 'Stale proposal' } });
      await db.student.update({ where: { id: student.id }, data: { address: 'New administration value' } });
      await request('PATCH', `/profile-reviews/${stale.id}/decision`, Role.ADMIN, { status: 'APPROVED' }, 409);
      await request('PATCH', `/profile-reviews/${stale.id}/decision`, Role.ADMIN, { status: 'REJECTED', reason: 'الملف تغير، يرجى إعادة التقديم' });
      assert.equal((await db.student.findUniqueOrThrow({ where: { id: student.id } })).address, 'New administration value');
    });
    await t.test('attendance and recitation write through to storage and authorized reports', async () => {
      await request('POST', '/attendance', Role.TEACHER, { circleId: circle.id, date: '2026-01-01', entries: [{ studentId: student.id, status: 'PRESENT' }] });
      assert.equal(await db.attendance.count({ where: { studentId: student.id } }), 1);
      await request('POST', '/recitations', Role.TEACHER, { studentId: student.id, date: '2026-01-01', fromSurah: 'الفاتحة', fromAyah: 1, toSurah: 'الفاتحة', toAyah: 7, evaluation: 'EXCELLENT', mistakes: 1, warnings: 0 });
      assert.equal((await db.recitation.findFirstOrThrow({ where: { studentId: student.id } })).points, 6);
      assert.equal((await db.attendance.findFirstOrThrow({ where: { studentId: student.id } })).points, 1);
      assert.equal((await db.student.findUniqueOrThrow({ where: { id: student.id } })).totalPoints, 7);
      await request('GET', '/reports?type=students&track=CIRCLE', Role.TEACHER, undefined, 403);
      const report = await request('GET', '/reports?type=students&track=CIRCLE', Role.ADMIN);
      assert.equal(report.rows.some((row: any) => row['الطالب'] === student.fullName), true);
      await request('GET', '/recitations', Role.EXAM_COMMITTEE, undefined, 401);
      await request('GET', '/attendance', Role.SUPPORT, undefined, 403);
      await request('POST', '/attendance', Role.STUDENT, {}, 403);
      await request('GET', `/recitations/history/2026-01-01/${hiddenCircle.id}`, Role.STUDENT, undefined, 403);
      await request('GET', `/exams/milestones/${student.id}`, Role.ADMIN);
      await request('GET', `/exams/eligibility/${student.id}`, Role.STUDENT);
      await request('GET', '/exams/requests', Role.EXAM_COMMITTEE, undefined, 401);
    });
    await t.test('courses, support, notifications and chat execute actual database workflows', async () => {
      course = await request('POST', '/courses', Role.ADMIN, { name: `Course ${suffix}`, code: `C${suffix}`, type: 'TAJWEED', instructorId: ids.TEACHER });
      await request('POST', `/courses/${course.id}/students`, Role.ADMIN, { studentIds: [student.id] });
      await request('POST', `/courses/${course.id}/attendance`, Role.TEACHER, { date: '2026-01-01', entries: [{ studentId: student.id, status: 'PRESENT' }] });
      assert.equal(await db.courseAttendance.count({ where: { courseId: course.id } }), 1);
      await db.course.update({ where: { id: course.id }, data: { instructorId: ids.ADMIN } });
      for (const path of [`/courses/${course.id}`, `/courses/${course.id}/attendance/sheet?date=2026-01-01`, `/courses/${course.id}/attendance/history`, `/courses/${course.id}/attendance/2026-01-01`]) {
        await request('GET', path, Role.TEACHER, undefined, 403);
      }
      await request('POST', `/courses/${course.id}/attendance`, Role.TEACHER, { date: '2026-01-01', entries: [{ studentId: student.id, status: 'ABSENT' }] }, 403);
      const scopedCourses = await request('GET', `/courses?instructorId=${ids.ADMIN}`, Role.TEACHER);
      assert.equal(scopedCourses.data.some((item: any) => item.id === course.id), false);
      await db.course.update({ where: { id: course.id }, data: { instructorId: ids.TEACHER } });
      const ticket = await request('POST', '/support', Role.STUDENT, { subject: `Test ${suffix}`, description: 'Test support request' });
      await request('POST', `/support/${ticket.id}/reply`, Role.SUPPORT, { body: 'Test support response' });
      await request('GET', '/notifications', Role.STUDENT);
      conversation = await request('POST', '/chat/conversations/direct', Role.TEACHER, { userId: ids.ADMIN });
      await request('POST', `/chat/conversations/${conversation.id}/messages`, Role.TEACHER, { body: 'Test message' });
      assert.equal(await db.message.count({ where: { conversationId: conversation.id } }), 1);
      await request('GET', `/chat/conversations/${conversation.id}`, Role.EXAM_COMMITTEE, undefined, 401);
    });
    await t.test('certificates, requests, settings and invalid file links are checked', async () => {
      template = await request('POST', '/certificates/templates', Role.ADMIN, { name: `Template ${suffix}`, kind: 'COURSE_COMPLETION', sourceType: 'BUILDER' });
      const fileUrl = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n%%EOF').toString('base64')}`;
      await request('POST', '/certificates/issue', Role.ADMIN, { studentId: student.id, templateId: template.id, kind: 'COURSE_COMPLETION', title: 'Test certificate', fileUrl });
      assert.equal((await request('GET', '/certificates/mine', Role.STUDENT)).length, 1);
      await request('POST', '/certificates/requests', Role.STUDENT, { kind: 'CERTIFICATE', certificateKind: 'COURSE_COMPLETION' });
      assert.equal(await db.studentFileRequest.count({ where: { studentId: student.id } }), 1);
      await request('POST', '/certificates/issue', Role.ADMIN, { studentId: student.id, kind: 'COURSE_COMPLETION', title: 'Unsafe', fileUrl: 'javascript:alert(1)' }, 400);
      await Promise.all([request('GET', '/settings/public'), request('GET', '/settings/public')]);
      await request('PATCH', '/settings', Role.TEACHER, { name: 'Unauthorized' }, 403);
    });
    await t.test('uploaded images are owned and deletion is not authorized by URL alone', async () => {
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS0UAAAAASUVORK5CYII=', 'base64');
      const form = new FormData(); form.append('file', new Blob([png], { type: 'image/png' }), 'test.png');
      const response = await fetch(`${base}/api/uploads/avatar`, { method: 'POST', headers: { Authorization: `Bearer ${sessions.TEACHER.accessToken}` }, body: form });
      assert.equal(response.status, 201);
      const uploaded = await response.json();
      await request('DELETE', '/uploads', Role.STUDENT, { url: uploaded.url }, 403);
      assert.equal((await request('DELETE', '/uploads', Role.TEACHER, { url: uploaded.url })).deleted, true);
    });
    await t.test('verified deletion revokes sessions, removes personal community data and records retention exactly once',async()=>{
      const username='delete'+suffix;
      await db.user.create({data:{id:deletionAccountId,username,fullName:'Deletion test',role:Role.STUDENT,passwordHash:await bcrypt.hash(password,4),email:'delete'+suffix+'@example.test',bio:'personal bio'}});
      const session=await request('POST','/auth/login',undefined,{username,password},200);
      const own=async(method:string,path:string,body?:unknown)=>{const result=await fetch(base+'/api'+path,{method,headers:{Authorization:'Bearer '+session.accessToken,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});assert.ok(result.ok);return result.json() as Promise<any>;};
      const post=await own('POST','/community/posts',{body:'personal content'});
      const ticket=await own('POST','/support/account-deletion',{currentPassword:password,reason:'Test verified request'});
      const decision={confirmed:true,retentionNote:'Retain educational and administrative records for institutional audit; review this decision with the school annually.'};
      await request('POST','/support/account-deletion/'+ticket.id+'/complete',Role.SUPPORT,decision,403);
      await request('POST','/support/account-deletion/'+ticket.id+'/complete',Role.ADMIN,{...decision,confirmed:false},400);
      const outcome=await request('POST','/support/account-deletion/'+ticket.id+'/complete',Role.ADMIN,decision,201);
      assert.equal(outcome.completed,true);
      await request('POST','/support/account-deletion/'+ticket.id+'/complete',Role.ADMIN,decision,201);
      const account=await db.user.findUniqueOrThrow({where:{id:deletionAccountId}});
      assert.equal(account.isActive,false);assert.equal(account.email,null);assert.equal(account.bio,null);assert.equal(account.fullName,'حساب محذوف');
      assert.equal(await db.communityPost.count({where:{id:post.id}}),0);
      assert.equal(await db.activityLog.count({where:{action:'ACCOUNT_DELETION_COMPLETE',entityId:ticket.id}}),1);
      assert.equal((await fetch(base+'/api/auth/me',{headers:{Authorization:'Bearer '+session.accessToken}})).status,401);
      const retained=await db.supportTicket.findUniqueOrThrow({where:{id:ticket.id}});assert.equal(retained.retentionNote,decision.retentionNote);assert(retained.deletionCompletedAt);
    });
    await t.test('concurrent refresh rotates once and password change invalidates access and refresh tokens', async () => {
      const refreshToken = sessions.ADMIN.refreshToken;
      const responses = await Promise.all([0, 1].map(() => fetch(`${base}/api/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }) })));
      assert.deepEqual(responses.map((response) => response.status).sort(), [200, 401]);
      const winning = await responses.find((response) => response.ok)!.json();
      sessions.ADMIN = winning;
      await request('PATCH', '/auth/change-password', Role.ADMIN, { currentPassword: password, newPassword: '' }, 400);
      await request('PATCH', '/auth/change-password', Role.ADMIN, { currentPassword: password, newPassword: 'School River 27' });
      await request('GET', '/auth/me', Role.ADMIN, undefined, 401);
      await request('POST', '/auth/refresh', undefined, { refreshToken: winning.refreshToken }, 401);
    });
    await t.test('inactive teacher profiles and deactivated users lose API access immediately', async () => {
      await db.teacherProfile.update({ where: { id: teacherId }, data: { isActive: false } });
      await request('GET', '/auth/me', Role.TEACHER, undefined, 401);
      await db.user.update({ where: { id: ids.SUPPORT }, data: { isActive: false } });
      await request('GET', '/auth/me', Role.SUPPORT, undefined, 401);
    });
  } finally {
    await db.activityLog.deleteMany({ where: { action: 'TEST_HISTORY', summary: { contains: suffix } } });
    await db.registryUser.deleteMany({ where: { id: registryRecordId } });
    await db.supportTicket.deleteMany({ where: { id: recoveryId } });
    // All records belong to synthetic identities in the disposable database.
    if (conversation?.id) await db.conversation.deleteMany({ where: { id: conversation.id } });
    if (course?.id) await db.course.deleteMany({ where: { id: course.id } });
    if (template?.id) await db.certificateTemplate.deleteMany({ where: { id: template.id } });
    if (circle?.id || hiddenCircle?.id) await db.circle.deleteMany({ where: { id: { in: [circle?.id, hiddenCircle?.id].filter(Boolean) } } });
    if (student?.id || hiddenStudent?.id) await db.student.deleteMany({ where: { id: { in: [student?.id, hiddenStudent?.id].filter(Boolean) } } });
    await db.user.deleteMany({ where: { id: { in: [...Object.values(ids),deletionAccountId] } } });
    await db.profileReview.deleteMany({ where: { requesterId: { in: Object.values(ids) } } });
    await app.close();
  }
});
