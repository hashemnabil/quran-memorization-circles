import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = 'http://127.0.0.1:5196/api';
const credentials = process.env.SCHOOL_TEST_CREDENTIALS;
if (!credentials) throw new Error('Provide isolated school credentials.');
const { admin, supervisor, password } = JSON.parse(await readFile(credentials, 'utf8'));
const jsonHeaders = { 'Content-Type': 'application/json' };
async function token(username) {
  const response = await fetch(root + '/auth/login', {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username, password }),
  });
  assert.equal(response.status, 200);
  return { Authorization: 'Bearer ' + (await response.json()).accessToken };
}

const headers = await token(admin);
const other = await token(supervisor);
const media = root + '/school-media/manage';
const invalid = new FormData();
invalid.set('file', new Blob(['not an image'], { type: 'image/png' }), 'invalid.png');
assert.equal((await fetch(media, { headers, method: 'POST', body: invalid })).status, 400);
const image = await readFile(new URL('../src/school-preview/3c216b8c071f.jpg', import.meta.url));
const form = new FormData();
form.set('file', new Blob([image], { type: 'image/jpeg' }), 'fixture.jpg');
const created = await fetch(media, { headers, method: 'POST', body: form });
assert.equal(created.status, 201);
const { id, mime } = await created.json();
assert.equal(mime, 'image/webp');
const manage = media + '/' + id;
const read = root + '/school-media/files/' + id;
try {
  assert.equal((await fetch(read)).status, 404);
  assert.equal((await fetch(manage + '/file', { headers: other })).status, 403);
  const file = await fetch(manage + '/file', { headers });
  assert.equal(file.status, 200);
  assert.match(file.headers.get('cache-control'), /no-store/);
  const original = Buffer.from(await file.arrayBuffer());
  assert.equal(original.subarray(8, 12).toString(), 'WEBP');
  assert.equal((await fetch(manage, {
    method: 'PATCH', headers: { ...headers, ...jsonHeaders }, body: JSON.stringify({ name: 'Fixture', alt: '', published: true }),
  })).status, 200);
  const published = await fetch(read);
  assert.equal(published.status, 200);
  assert.match(published.headers.get('cache-control'), /public, max-age=0, must-revalidate/);
  const etag = published.headers.get('etag');
  assert(etag);
  assert.equal((await fetch(read, { headers: { 'If-None-Match': etag } })).status, 304);
  assert.deepEqual(Buffer.from(await published.arrayBuffer()), original);
  const thumb = await fetch(read + '?size=thumb');
  assert.equal(thumb.status, 200);
  assert.notEqual(thumb.headers.get('etag'), etag);
  assert(Buffer.from(await thumb.arrayBuffer()).length < original.length);
  const cms = root + '/school-cms/';
  const configuration = {name:'Visual fixture',tagline:'',title:'',description:'',navigation:[],blocks:[]};
  const save = async (revision, refs = {}) => fetch(cms + 'manage', {
    method: 'PATCH', headers: { ...headers, ...jsonHeaders },
    body: JSON.stringify({ ...configuration, revision, ...refs }),
  });
  const publish = async revision => fetch(cms + 'publish', {
    method: 'POST', headers: { ...headers, ...jsonHeaders }, body: JSON.stringify({ revision }),
  });
  const initial = await (await fetch(cms + 'manage', { headers })).json();
  assert.equal((await save(initial.revision, { logoMediaId: '00000000-0000-4000-8000-000000000000' })).status, 400);
  assert.equal((await save(initial.revision, { logoMediaId: id, heroMediaId: id, heroTitle: 'Published identity fixture', blocks: [{ id: 'hero', visible: true }, { id: 'services', visible: false }] })).status, 200);
  assert.notEqual((await (await fetch(cms + 'published')).json()).logoMediaId, id);
  assert.equal((await publish(initial.revision + 1)).status, 201);
  const branding = await (await fetch(cms + 'published')).json();
  assert.equal(branding.logoMediaId, id);
  assert.equal(branding.heroMediaId, id);
  const browser = await chromium.launch({ channel: process.env.SCHOOL_BROWSER ?? 'msedge' });
  try {
    const visitor = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 768, height: 900 } });
    await visitor.goto('http://127.0.0.1:5196/');
    await visitor.getByRole('heading', {name:'Published identity fixture'}).waitFor();
    await visitor.locator('.brand-mark img[data-loaded]').first().evaluate(image => image.decode());
    await visitor.locator('.hero-photo img[data-loaded]').evaluate(image => image.decode());
    await visitor.reload();
    await visitor.locator('.hero-photo img[data-loaded]').evaluate(image => image.decode());
  } finally {
    await browser.close();
  }
  assert.equal((await fetch(manage, { method: 'DELETE', headers })).status, 409);
  assert.equal((await save(initial.revision + 2)).status, 200);
  assert.equal((await publish(initial.revision + 3)).status, 201);
} finally {
  assert.equal((await fetch(manage, { method: 'DELETE', headers })).status, 204);
  assert.equal((await fetch(read + '?size=thumb')).status, 404);
}
console.log('Optimized media upload, authorization, publish, thumbnail, and delete passed.');
