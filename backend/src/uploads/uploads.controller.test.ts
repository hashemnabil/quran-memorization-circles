import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../common/decorators';
import type { AccessControlService } from '../common/services/access-control.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { SchoolMediaStorage } from './school-storage.service';
import { UploadsController } from './uploads.controller';
import type { UploadsService } from './uploads.service';

const filename = 'avatar-owner-' + 'a'.repeat(32) + '.png';
const actor = { id: 'other', role: 'TEACHER' } as AuthUser;
const response = {} as Response;

test('private student photos apply the student record ACL before reading storage', async () => {
  const controller = new UploadsController(
    { personalImageUrl: () => 'https://api.example.test/api/uploads/private-r2/' + filename } as unknown as UploadsService,
    { read: async () => assert.fail('Denied content must not be fetched') } as unknown as SchoolMediaStorage,
    { student: { findFirst: async () => ({ id: 'student-1' }) } } as unknown as PrismaService,
    { assertStudentAccess: async (_: AuthUser, id: string) => {
      assert.equal(id, 'student-1');
      throw new ForbiddenException();
    } } as unknown as AccessControlService,
  );
  await assert.rejects(controller.privateImage(actor, filename, response), ForbiddenException);
});

test('foreign uploads must be bound to the original active account before reading', async () => {
  const controller = new UploadsController(
    { personalImageUrl: () => 'https://api.example.test/api/uploads/private-r2/' + filename } as unknown as UploadsService,
    { read: async () => assert.fail('Unbound content must not be fetched') } as unknown as SchoolMediaStorage,
    {
      student: { findFirst: async () => null },
      user: { findFirst: async ({ where }: { where: { id: string } }) => {
        assert.equal(where.id, 'owner');
        return null;
      } },
    } as unknown as PrismaService,
    {} as AccessControlService,
  );
  await assert.rejects(controller.privateImage(actor, filename, response), NotFoundException);
  await assert.rejects(controller.privateImage(actor, '../../document.pdf', response), NotFoundException);
});

test('group images are unavailable to users outside the group', async () => {
  const controller = new UploadsController(
    {} as UploadsService,
    { read: async () => assert.fail('A non-member must not read group storage') } as unknown as SchoolMediaStorage,
    { conversationMember: { findFirst: async () => null } } as unknown as PrismaService,
    {} as AccessControlService,
  );
  await assert.rejects(controller.groupImage(actor, 'group', 'a'.repeat(32) + '.png', response), NotFoundException);
});
