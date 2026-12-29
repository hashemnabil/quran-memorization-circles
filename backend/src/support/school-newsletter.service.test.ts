import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolNewsletterService } from './school-newsletter.service';

test('sends via Brevo with a verified sender address and a stable request ID for retries', async context => {
  const service = new SchoolNewsletterService({} as PrismaService, new ConfigService({
    NODE_ENV: 'production', SCHOOL_NEWSLETTER_ENABLED: 'true', SCHOOL_NEWSLETTER_SITE_URL: 'https://school.example',
    SCHOOL_NEWSLETTER_BREVO_KEY: 'test-key', SCHOOL_NEWSLETTER_FROM: 'news@school.example',
    SCHOOL_NEWSLETTER_FROM_NAME: 'School',
  }));
  const requests: { url: string; init: RequestInit }[] = [];
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    if (requests.length === 2) return Response.json({ code: 'duplicate_parameter', message: 'Duplicate idempotency key' }, { status: 400 });
    return new Response(null, { status: 201 });
  });
  assert.equal(service.isEnabled(), true);
  const unsubscribe = 'https://school.example/website/contact#unsubscribe=test';
  await service.send('family@example.test', 'News', 'Hello', 'message-1', unsubscribe);
  await service.send('family@example.test', 'News', 'Hello', 'message-1', unsubscribe);
  assert.equal(requests[0].url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(new Headers(requests[0].init.headers).get('api-key'), 'test-key');
  const payload = JSON.parse(String(requests[0].init.body));
  assert.deepEqual(payload.sender, { email: 'news@school.example', name: 'School' });
  assert.equal(payload.headers['List-Unsubscribe'], `<${unsubscribe}>`);
  assert.match(payload.headers.idempotencyKey, /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/);
  assert.deepEqual(JSON.parse(String(requests[1].init.body)), payload);
});
