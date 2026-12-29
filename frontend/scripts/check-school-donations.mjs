import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const credentialPath = process.env.SCHOOL_TEST_CREDENTIALS;
if (!credentialPath) throw new Error('Set SCHOOL_TEST_CREDENTIALS for the isolated API');
const { admin, supervisor, password } = JSON.parse(await readFile(credentialPath, 'utf8'));
const base = 'http://127.0.0.1:5196/api';

function request(path, { token, method = 'GET', json, form } = {}) {
  return fetch(base + path, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(json ? { 'Content-Type': 'application/json' } : {}),
    },
    body: json ? JSON.stringify(json) : form,
  });
}
async function signIn(username) {
  const response = await request('/auth/login', { method: 'POST', json: { username, password } });
  assert.equal(response.status, 200);
  return (await response.json()).accessToken;
}

const token = await signIn(admin);
const nonAdmin = await signIn(supervisor);
const campaignResponse = await request('/school-content/manage', {
  token, method: 'POST', json: {
    kind: 'CAMPAIGN', title: 'Receipt integration fixture', summary: 'Isolated tests only',
    category: 'Test', body: '', published: true,
  },
});
assert.equal(campaignResponse.status, 201);
const campaign = (await campaignResponse.json()).id;
const donation = '/school-donations';
const reference = 'TEST-' + randomUUID();
function submit(transfer = reference) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ campaignId: campaign, currency: 'USD', amount: '15.50', reference: transfer })) form.append(key, value);
  form.append('receipt', new Blob(['%PDF-1.4\n' + transfer + '\n%%EOF'], { type: 'application/pdf' }), 'test.pdf');
  return request(donation + '/submit', { method: 'POST', form });
}
assert.equal((await submit()).status, 201);
assert.equal((await submit()).status, 409);
const totalRoute = donation + '/totals/' + campaign;
assert.deepEqual(await (await request(totalRoute)).json(), []);
assert.equal((await request(donation + '/admin')).status, 401);
assert.equal((await request(donation + '/admin', { token: nonAdmin })).status, 403);
const list = await (await request(donation + '/admin', { token })).json();
const receipt = list.find(item => item.reference === reference.toUpperCase());
assert(receipt);
const adminRoute = donation + '/admin/' + receipt.id;
assert.equal((await request(adminRoute + '/file')).status, 401);
const file = await request(adminRoute + '/file', { token });
assert.equal(file.status, 200);
assert.equal(file.headers.get('cache-control'), 'private, no-store');
assert((await file.text()).includes(reference));
assert.equal((await request(adminRoute, { token: nonAdmin, method: 'PATCH', json: { status: 'CONFIRMED' } })).status, 403);
assert.equal((await request(adminRoute, { token, method: 'PATCH', json: { status: 'CONFIRMED' } })).status, 200);
assert.equal((await request(adminRoute, { token, method: 'PATCH', json: { status: 'REJECTED' } })).status, 409);
const rejectedReference = 'TEST-' + randomUUID();
assert.equal((await submit(rejectedReference)).status, 201);
const refreshed = await (await request(donation + '/admin', { token })).json();
const rejected = refreshed.find(item => item.reference === rejectedReference.toUpperCase());
assert(rejected);
assert.equal((await request(donation + '/admin/' + rejected.id, { token, method: 'PATCH', json: { status: 'REJECTED' } })).status, 200);
assert.deepEqual(await (await request(totalRoute)).json(), [{ currency: 'USD', amount: '15.500' }]);
console.log('Private receipt, duplicates, role enforcement, immutable review and public confirmed totals passed.');
