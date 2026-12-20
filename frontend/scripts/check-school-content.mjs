import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const credentials = process.env.SCHOOL_TEST_CREDENTIALS;
if (!credentials) throw new Error('Provide the credentials file for the isolated test accounts');
const { admin, supervisor, password } = JSON.parse(await readFile(credentials, 'utf8'));
const origin = 'http://127.0.0.1:5196';
const output = resolve(process.env.SCHOOL_SCREENSHOTS ?? 'test-results/school-content');
await mkdir(output, { recursive: true });
const suffix = randomBytes(4).toString('hex');
const browser = await chromium.launch({ channel: process.env.SCHOOL_BROWSER ?? 'msedge' });

async function request(path, { token, method = 'GET', body } = {}) {
  const response = await fetch(origin + '/api' + path, {
    method,
    headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = response.status === 204 ? null : await response.json();
  return { status: response.status, data };
}

async function login(username) {
  const response = await request('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(response.status, 200, 'isolated test account sign-in');
  return response.data.accessToken;
}

const contentPath = '/school-content/manage';
const publishedPath = '/school-content/published';
const routes = [
  ['NEWS', 'إعلان تجريبي عن الحلقات', '/website/news'],
  ['EVENT', 'فعالية قرآنية تجريبية', '/website/events'],
  ['ALBUM', 'ألبوم تجريبي لأنشطة المدرسة', '/website/gallery'],
  ['RESOURCE', 'مادة تجريبية في أحكام التجويد', '/website/library'],
];

try {
  const token = await login(admin);
  const supervisorToken = await login(supervisor);
  assert.equal((await request(contentPath + '?kind=NEWS')).status, 401);
  assert.equal((await request(contentPath + '?kind=NEWS', { token: supervisorToken })).status, 403);

  for (const [kind, title] of routes) {
    const payload = {
      kind, title: title + ' ' + suffix, category: 'بيانات اختبار معزولة', summary: 'محتوى تجريبي محفوظ في قاعدة الاختبار.',
      body: 'تُستخدم هذه المادة لاختبار النشر والقراءة العامة.', published: false,
      startsAt: kind === 'EVENT' ? '2027-01-01T12:00:00Z' : null,
    };
    assert.equal((await request(contentPath, { token, method: 'POST', body: { ...payload, published: 'false' } })).status, 400);
    const created = await request(contentPath, { token, method: 'POST', body: payload });
    assert.equal(created.status, 201);
    const { id } = created.data;
    assert.equal((await request(publishedPath + '/' + id)).status, 404);
    assert.equal((await request(contentPath + '/' + id, { token: supervisorToken, method: 'DELETE' })).status, 403);
    assert.equal((await request(contentPath + '/' + id, { token, method: 'PATCH', body: { ...payload, published: true } })).status, 200);
    const visible = await request(publishedPath + '?kind=' + kind + '&q=' + suffix + '&category=' + encodeURIComponent(payload.category));
    assert(visible.data.items.some(item => item.id === id));
    assert.equal((await request(publishedPath + '/' + id)).data.title, payload.title);
  }

  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => console.error('Browser error:', error.message));
    await page.goto(origin + '/');
    await page.locator('[data-school-route=home]').waitFor();
    for (const [, title, route] of routes) {
      await page.goto(origin + route);
      await page.getByText(title + ' ' + suffix, { exact: true }).waitFor();
    }
    await page.goto(origin + '/website/news');
    await page.getByText(routes[0][1] + ' ' + suffix, { exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    await page.screenshot({ path: resolve(output, 'news-' + width + '.png'), animations: 'disabled' });
    await page.goto(origin + '/website/admin/news');
    await page.waitForURL('**/login');
    await page.locator('#video-login-username').fill(admin);
    await page.getByRole('button', { name: 'التالي: كلمة المرور' }).click();
    await page.locator('#video-login-password').fill(password);
    await page.getByRole('button', { name: 'دخول', exact: true }).click();
    await page.waitForURL('**/admin/website/news');
    await page.getByLabel('رمز التطبيق', { exact: true }).fill('642751');
    await page.getByLabel('تأكيد الرمز').fill('642751');
    await page.getByRole('button', { name: 'حفظ الحماية والمتابعة' }).click();
    await page.locator('#app-content [data-school-route=admin-news]').waitFor().catch(async error => {
      console.error('Admin route state:', new URL(page.url()).pathname, await page.locator('body').innerText({ timeout: 2000 }).then(text => text.slice(0, 350)).catch(() => 'unavailable'));
      throw error;
    });
    await page.locator('#app-content .school-admin-links').waitFor();
    await page.getByRole('heading', { name: 'المحتوى الإعلامي' }).waitFor();
    const browserTitle = 'خبر من الإدارة ' + width + ' ' + suffix;
    await page.getByRole('button', { name: 'إضافة', exact: true }).click();
    await page.locator('input[name=title]').fill(browserTitle);
    await page.locator('input[name=category]').fill('اختبار المتصفح');
    await page.locator('textarea[name=summary]').fill('حُفظ عبر لوحة الإدارة.');
    await page.locator('input[name=published]').check();
    await page.getByRole('button', { name: 'حفظ', exact: true }).click();
    await page.getByRole('cell', { name: browserTitle }).waitFor();
    await page.screenshot({ path: resolve(output, 'admin-news-' + width + '.png'), animations: 'disabled' });
    const guest = await browser.newPage();
    await guest.goto(origin + '/website/news');
    await guest.getByText(browserTitle, { exact: true }).waitFor();
    await guest.goto(origin + '/website');
    await guest.getByText(browserTitle, { exact: true }).waitFor();
    const row = page.getByRole('row').filter({ hasText: browserTitle });
    await row.getByRole('button', { name: 'تعديل' }).click();
    await page.locator('input[name=published]').uncheck();
    await page.getByRole('button', { name: 'حفظ', exact: true }).click();
    await row.getByRole('cell', { name: 'مسودة' }).waitFor();
    await guest.goto(origin + '/website/news');
    await guest.getByText(routes[0][1] + ' ' + suffix, { exact: true }).waitFor();
    assert.equal(await guest.getByText(browserTitle, { exact: true }).count(), 0);
    await row.getByRole('button', { name: 'حذف' }).click();
    await page.getByRole('button', { name: 'تأكيد الحذف' }).click();
    await row.waitFor({ state: 'detached' });
    await guest.close();
    await page.close();
    console.log(width + 'px: real Prisma publication and administration flow passed');
  }
} finally {
  await browser.close();
}
