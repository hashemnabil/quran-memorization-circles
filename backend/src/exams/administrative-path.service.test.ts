import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { resolveExamPath } from './administrative-path';
import { ExamsService } from './exams.service';
import type { AuthUser } from '../common/decorators';

const admin = { id: 'admin', role: Role.ADMIN } as AuthUser;
const codes = ['HIZB-60', 'HIZB-59', 'JUZ-30', 'HIZB-58'];
const path = codes.map(code => ({ code, name: code, isRequired: true }));
const empty = new Set<string>();

function setup(scheduled = false) {
  const calls: Record<string, any> = {};
  const tx = {
    $queryRaw: async () => { calls.lock = true; },
    examRequest: {
      findMany: async () => [{ id: 'old-request', status: 'PENDING', section: { code: 'HIZB-60' }, sections: [] }],
      updateMany: async (value: unknown) => { calls.cancel = value; },
    },
    exam: { findMany: async () => scheduled ? [{ section: { code: 'HIZB-60' }, sections: [] }] : [] },
    examPathOverride: { upsert: async (value: unknown) => { calls.override = value; } },
    activityLog: { create: async (value: unknown) => { calls.audit = value; } },
  };
  const db = { $transaction: async (fn: (client: typeof tx) => unknown) => fn(tx) };
  const acl = {
    isAdmin: (actor: AuthUser) => actor.role === Role.ADMIN,
    assertStudentWriteAccess: async () => ({ fullName: 'طالب' }),
  };
  const notifications = { notifyStudent: async (_id: string, message: unknown) => { calls.notification = message; } };
  const service = new ExamsService(db as never, acl as never, {} as never, notifications as never);
  const serviceMethods = service as any;
  serviceMethods.getCachedSections = async () => [];
  serviceMethods.eligibility = async (_actor: AuthUser, _id: string, _tx: unknown, decision: Parameters<typeof resolveExamPath>[1]) =>
    ({ path: resolveExamPath(path, decision ?? null, empty, empty, empty), pathDecision: null });
  return { calls, service };
}

test('administration writes the decision, invalidates pending requests and audits in one transaction', async () => {
  const { calls, service } = setup();
  const result = await service.setExamPath(admin, 'student', {
    mode: 'PASS', stageCode: 'JUZ-30', expectedRevision: 'none', skippedCodes: codes.slice(0, 2),
  });
  assert.deepEqual(result, { skippedCodes: codes.slice(0, 2), cancelledIds: ['old-request'] });
  assert.equal(calls.lock, true);
  assert.equal(calls.cancel.data.status, 'CANCELLED');
  assert.deepEqual(calls.override.update, { mode: 'PASS', stageCode: 'JUZ-30' });
  assert.deepEqual(calls.audit.data.metadata, {
    previous: null, next: calls.override.update, skippedCodes: codes.slice(0, 2), cancelledIds: ['old-request'],
  });
  assert.ok(calls.notification);
});

test('stale previews, conflicting appointments and non-admin actors cannot change the path', async () => {
  const base = { mode: 'ALLOW', stageCode: 'JUZ-30', expectedRevision: 'none', skippedCodes: codes.slice(0, 2) } as const;
  const dto = { ...base, skippedCodes: [...base.skippedCodes] };
  const { calls, service } = setup(true);
  await assert.rejects(service.setExamPath({ ...admin, role: Role.STUDENT }, 'student', dto), ForbiddenException);
  await assert.rejects(service.setExamPath(admin, 'student', { ...dto, expectedRevision: 'stale' }), ConflictException);
  await assert.rejects(service.setExamPath(admin, 'student', { ...dto, skippedCodes: [] }), ConflictException);
  await assert.rejects(service.setExamPath(admin, 'student', dto), ConflictException);
  assert.equal(calls.override, undefined);
  assert.equal(calls.audit, undefined);
  assert.equal(calls.cancel, undefined);
});
