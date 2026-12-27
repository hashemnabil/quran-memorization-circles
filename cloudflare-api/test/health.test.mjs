import { test } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/index.ts';

const env = { DB: { prepare: () => ({ first: async () => 1 }) } };

test('GET /api/health checks D1 and is never cached', async () => {
  const response = await app.request('/api/health', {}, env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { status: 'ok' });
});

test('GET /api/health reports unavailable D1', async () => {
  const response = await app.request('/api/health', {}, {
    DB: { prepare: () => { throw new Error('private connection detail'); } },
  });
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private connection detail/);
});

for (const origin of ['https://quranschoolps.com', 'https://www.quranschoolps.com', 'https://example.invalid']) {
  test(`CORS preflight from ${origin}`, async () => {
    const response = await app.request('/api/health', {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
    }, env);
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'),
      origin === 'https://example.invalid' ? null : origin);
  });
}
