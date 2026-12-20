import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolServicesController } from './school-services.controller';
import { SupportService } from './support.service';
import { SchoolNewsletterService } from './school-newsletter.service';

const request = { ip: '127.0.0.1', socket: {} } as Request;
const date = new Date('2026-11-01T09:00:00.000Z');

test('public verification exposes only certificate status, kind and issue date', async () => {
  let revoked = false;
  const controller = new SchoolServicesController({
    certificateRecord: {
      findUnique: async ({ select }: { select: Record<string, boolean> }) => {
        assert.deepEqual(select, { kind: true, issuedAt: true, publicVerificationRevokedAt: true });
        return { kind: 'ACHIEVEMENT', issuedAt: date, publicVerificationRevokedAt: revoked ? date : null };
      },
    },
  } as unknown as PrismaService, {} as SupportService, {} as SchoolNewsletterService);
  assert.deepEqual(await controller.verify({ token: 'verification-code' }, request), { status: 'VALID', kind: 'ACHIEVEMENT', issuedAt: date });
  revoked = true;
  assert.deepEqual(await controller.verify({ token: 'verification-code' }, request), { status: 'REVOKED' });
});

test('public tracking filters out internal messages and selects no contact details', async () => {
  const controller = new SchoolServicesController({
    supportTicket: {
      findFirst: async ({ select }: { select: Record<string, unknown> }) => {
        assert.deepEqual(Object.keys(select), ['status', 'messages']);
        assert.deepEqual(select.messages, {
          where: { isInternal: false }, select: { body: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 30,
        });
        return { status: 'OPEN', messages: [] };
      },
    },
  } as unknown as PrismaService, {} as SupportService, {} as SchoolNewsletterService);
  assert.deepEqual(await controller.ticketStatus({ token: 'ticket-code' }, request), { status: 'OPEN', messages: [] });
});

test('unconfigured newsletter reports disabled and rejects subscriptions before database access', async () => {
  const controller = new SchoolServicesController(
    {} as PrismaService,
    {} as SupportService,
    { isEnabled: () => false } as SchoolNewsletterService,
  );
  assert.deepEqual(controller.newsletterStatus(), { enabled: false });
  await assert.rejects(controller.subscribe({ email: 'test@example.com', consent: true }, request), { status: 503 });
});
