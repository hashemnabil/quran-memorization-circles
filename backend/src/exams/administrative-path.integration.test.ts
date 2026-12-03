import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PrismaClient, Role } from '@prisma/client';
import type { AuthUser } from '../common/decorators';
import { AccessControlService } from '../common/services/access-control.service';
import { PrismaService } from '../prisma/prisma.service';
import { ExamsService } from './exams.service';

test('exam decisions and concurrent student requests persist correctly on PostgreSQL', { timeout: 45000 }, async () => {
  const target = new URL(process.env.DATABASE_URL || 'postgresql://localhost/missing');
  assert.ok(['localhost', '127.0.0.1'].includes(target.hostname) && target.pathname === '/quran_test');
  const db = new PrismaClient();
  const prisma = db as PrismaService;
  const admin = { id: randomUUID(), role: Role.ADMIN } as AuthUser;
  const pupil = { id: randomUUID(), role: Role.STUDENT } as AuthUser;
  const examiner = { id: randomUUID(), role: Role.TEACHER } as AuthUser;
  const circleId = randomUUID();
  const studentId = randomUUID();
  const committeeId = randomUUID();
  const activity = { log: async () => undefined };
  const notifications = Object.fromEntries(['notify', 'notifyMany', 'notifyRoles', 'notifyStudent'].map(name => [name, async () => undefined]));
  const service = new ExamsService(prisma, new AccessControlService(prisma), activity as never, notifications as never);
  try {
    await db.user.createMany({
      data: [admin, pupil, examiner].map(user => ({ id: user.id, role: user.role, username: user.id, fullName: 'Test account', passwordHash: 'test-only' })),
    });
    const teacher = await db.teacherProfile.create({ data: { userId: examiner.id } });
    await db.circle.create({ data: { id: circleId, code: circleId, name: 'Exam test' } });
    await db.circleTeacher.create({ data: { circleId, teacherId: teacher.id, role: 'PRIMARY' } });
    await db.student.create({ data: { id: studentId, code: studentId, fullName: 'Test pupil', circleId, userId: pupil.id } });
    const committee = await db.examCommittee.create({ data: {
      id: committeeId, number: committeeId, location: 'Exam room', createdById: admin.id,
      heldAt: new Date(Date.now() + 86400000), members: [{ name: 'Test examiner', userId: examiner.id }],
    } });
    const initial = await service.eligibility(pupil, studentId);
    const hizb60 = initial.progression.find(section => section.code === 'HIZB-60')!;
    const juz30 = initial.progression.find(section => section.code === 'JUZ-30')!;
    assert.deepEqual((await service.requestCommittees()).find(row => row.id === committeeId)?.members, [{ name: 'Test examiner' }]);
    const request = { studentId, sectionIds: [hizb60.id], preferredCommitteeId: committeeId };
    const submissions = await Promise.allSettled([service.requestExam(pupil, request), service.requestExam(pupil, request)]);
    assert.equal(submissions.filter(outcome => outcome.status === 'fulfilled').length, 1);
    assert.ok(submissions.some(outcome => outcome.status === 'rejected' && outcome.reason instanceof ConflictException));
    const before = await db.examRequest.findFirstOrThrow({ where: { studentId } });
    const change = { mode: 'ALLOW' as const, stageCode: 'JUZ-30', expectedRevision: 'none', skippedCodes: ['HIZB-60', 'HIZB-59'] };
    await assert.rejects(service.setExamPath(pupil, studentId, change), ForbiddenException);
    await service.setExamPath(admin, studentId, change);
    assert.equal((await db.examRequest.findUniqueOrThrow({ where: { id: before.id } })).status, 'CANCELLED');
    await assert.rejects(service.requestExam(pupil, request), ConflictException);
    const allowed = await service.eligibility(pupil, studentId);
    assert.equal(allowed.path.find(row => row.status === 'AVAILABLE')?.code, 'JUZ-30');
    assert.equal(allowed.passedCount, 0);
    await service.setExamPath(admin, studentId, { ...change, mode: 'PASS', expectedRevision: allowed.pathDecision!.updatedAt.toISOString() });
    const passed = await service.eligibility(pupil, studentId);
    assert.equal(passed.path.find(row => row.code === 'JUZ-30')?.status, 'ADMIN_PASSED');
    assert.equal(passed.path.find(row => row.status === 'AVAILABLE')?.code, 'HIZB-58');
    assert.equal(passed.passedCount, 0);
    assert.equal(await db.exam.count({ where: { studentId, sectionId: juz30.id } }), 0);
    assert.equal(await db.activityLog.count({ where: { entityId: studentId, action: 'EXAM_PATH_CHANGED' } }), 2);
    const next = { ...request, sectionIds: [passed.progression.find(section => section.code === 'HIZB-58')!.id] };
    await assert.rejects(service.requestExam({ ...pupil, id: randomUUID() }, next), ForbiddenException);
    const rejected = await service.requestExam(pupil, next);
    await service.rejectRequest(admin, rejected.id, { reviewNote: 'Choose a new sitting' });
    assert.equal((await db.examRequest.findUniqueOrThrow({ where: { id: rejected.id } })).status, 'REJECTED');
    const retry = await service.requestExam(pupil, next);
    const scheduled = await service.scheduleExam(admin, retry.id, {
      committeeId, examinerId: examiner.id, scheduledAt: committee.heldAt.toISOString(),
    });
    assert.equal(scheduled.location, committee.location);
    assert.equal((await db.examRequest.findUniqueOrThrow({ where: { id: retry.id } })).status, 'SCHEDULED');
    await assert.rejects(service.setExamPath(admin, studentId, {
      mode: 'RESET', expectedRevision: passed.pathDecision!.updatedAt.toISOString(), skippedCodes: [],
    }), ConflictException);
  } finally {
    await db.activityLog.deleteMany({ where: { entityId: studentId } });
    await db.student.deleteMany({ where: { id: studentId } });
    await db.examCommittee.deleteMany({ where: { id: committeeId } });
    await db.circle.deleteMany({ where: { id: circleId } });
    await db.user.deleteMany({ where: { id: { in: [admin.id, pupil.id, examiner.id] } } });
    await db.$disconnect();
  }
});
