import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const credentials = process.env.SCHOOL_TEST_CREDENTIALS;
if (!credentials) throw new Error('Provide the isolated school test credentials file.');
const { admin, supervisor, password } = JSON.parse(await readFile(credentials, 'utf8'));
const origin = 'http://127.0.0.1:5196/api/';

async function request(path, { token, method = 'GET', body } = {}) {
  const response = await fetch(origin + path, {
    method,
    headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: response.status === 204 ? null : await response.json() };
}

const api = (path, options) => request('school-services/' + path, options);
async function signIn(username) {
  const result = await request('auth/login', { method: 'POST', body: { username, password } });
  assert.equal(result.status, 200);
  return result.data.accessToken;
}

const token = await signIn(admin);
const rejectedToken = await signIn(supervisor);
const marker = randomUUID();
assert.equal((await api('admin/reviews', { token: rejectedToken })).status, 403);
assert.equal((await api('admin/reviews')).status, 401);
assert.equal((await api('reviews', { method: 'POST', body: { displayName: 'School test', body: marker, rating: 8 } })).status, 400);
assert.equal((await api('reviews', { method: 'POST', body: { displayName: 'School test', body: marker, rating: 5 } })).status, 201);
let publicReviews = await api('reviews');
assert(!publicReviews.data.some(item => item.body === marker));
const reviews = await api('admin/reviews', { token });
const review = reviews.data.find(item => item.body === marker);
assert(review);
assert.equal((await api('admin/reviews/' + review.id, { token, method: 'PATCH', body: { status: 'PUBLISHED' } })).status, 200);
publicReviews = await api('reviews');
assert(publicReviews.data.some(item => item.body === marker));
assert.equal((await api('reviews/' + review.id + '/report', { method: 'POST' })).status, 201);
assert.equal((await api('admin/reviews/' + review.id, { token, method: 'DELETE' })).status, 200);

const ticket = await api('support', {
  method: 'POST', body: { requestId: marker, contactName: 'School test', subject: marker, description: 'Internal test message' },
});
assert.equal(ticket.status, 201);
assert(ticket.data.trackingId);
const tracked = await api('support/status', { method: 'POST', body: { token: ticket.data.trackingId } });
assert.deepEqual(tracked.data, { status: 'OPEN', messages: [] });
const queue = await api('admin/support', { token });
const adminTicket = queue.data.find(item => item.subject === marker);
assert(adminTicket);
assert.equal((await api('admin/support/' + adminTicket.id + '/reply', { token, method: 'POST', body: { body: 'Public reply' } })).status, 201);
assert.equal((await api('admin/support/' + adminTicket.id + '/reply', { token, method: 'POST', body: { body: 'Private note', isInternal: true } })).status, 201);
const updatedTracking = await api('support/status', { method: 'POST', body: { token: ticket.data.trackingId } });
assert.deepEqual(updatedTracking.data.messages.map(item => item.body), ['Public reply']);

const email = 'school-test+' + marker + '@example.com';
const inbox = process.env.SCHOOL_NEWSLETTER_TEST_DIR;
assert(inbox, 'Set the same isolated newsletter outbox path as the API');
async function messages() {
  return (await Promise.all((await readdir(inbox)).filter(name => name.endsWith('.json')).map(async name =>
    JSON.parse(await readFile(join(inbox, name), 'utf8'))))).filter(item => item.to === email);
}
const subscribed = await api('newsletter', { method: 'POST', body: { email, consent: true } });
assert.equal(subscribed.status, 201);
assert.deepEqual(subscribed.data, { accepted: true });
await api('newsletter', { method: 'POST', body: { email, consent: true } });
const initial = await messages();
assert.equal(initial.length, 1);
const confirmation = new URLSearchParams(new URL(initial[0].text).hash.slice(1)).get('confirm');
assert(confirmation);
const campaign = await api('admin/newsletter-campaigns', { method: 'POST', token, body: { subject: marker, body: 'Isolated delivery fixture' } });
assert.equal(campaign.status, 201);
const send = () => api('admin/newsletter-campaigns/' + campaign.data.id + '/send', { method: 'POST', token });
await send();
assert.equal((await messages()).length, 1);
assert.equal((await api('newsletter/confirm', { method: 'POST', body: { token: confirmation } })).status, 201);
assert.equal((await send()).status, 201);
assert.equal((await send()).status, 201);
const deliveries = (await messages()).filter(item => item.subject === marker);
assert.equal(deliveries.length, 1);
const stop = new URLSearchParams(new URL(deliveries[0].unsubscribe).hash.slice(1)).get('unsubscribe');
assert.equal((await api('newsletter/unsubscribe', { method: 'POST', body: { token: stop } })).status, 201);
const subscriptions = await api('admin/newsletter', { token });
assert(subscriptions.data.some(item => item.email === email && item.unsubscribedAt));
assert.deepEqual((await api('verify', { method: 'POST', body: { token: randomUUID() } })).data, { status: 'UNKNOWN' });
console.log('School service API checks passed on the isolated database.');
