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
    assert.equal(await page.locator('.topbar, .preview-notice, a[href="/website/guide"]').count(), 0);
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
    const image = await readFile(new URL('../src/school-preview/3c216b8c071f.jpg', import.meta.url));
    await page.locator('input[type=file]').first().setInputFiles({name:'fixture.jpg',mimeType:'image/jpeg',buffer:image});
    await page.locator('fieldset img[src^="blob:"]').waitFor();
    await page.locator('input[name=published]').check();
    await page.getByRole('button', { name: 'حفظ', exact: true }).click();
    await page.getByRole('cell', { name: browserTitle }).waitFor();
    await page.screenshot({ path: resolve(output, 'admin-news-' + width + '.png'), animations: 'disabled' });
    const guest = await browser.newPage();
    await guest.goto(origin + '/website/news');
    await guest.getByText(browserTitle, { exact: true }).waitFor();
    const publishedImage = guest.locator('article').filter({hasText: browserTitle}).locator('img');
    await publishedImage.evaluate(image => image.decode());
    await guest.reload();
    await publishedImage.evaluate(image => image.decode());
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
    if (width === 1440) {
      const cmsPath = origin + '/admin/website/builder';
      const sectionTitle = 'قسم المحتوى ' + suffix;
      const postTitle = 'منشور القسم ' + suffix;
      await page.goto(cmsPath);
      await page.getByRole('button', { name: 'إضافة قسم', exact: true }).click();
      await page.getByLabel('عنوان القسم', { exact: true }).last().fill(sectionTitle);
      await page.getByLabel('وصف القسم', { exact: true }).last().fill('وصف القسم للاختبار المحلي');
      await page.getByRole('button', { name: 'حفظ المسودة' }).click();
      await page.getByRole('link', { name: 'إدارة المنشورات' }).last().click();
      await page.getByRole('button', { name: 'إضافة', exact: true }).click();
      await page.locator('input[name=title]').fill(postTitle);
      await page.locator('textarea[name=summary]').fill('ملخص المنشور');
      await page.bringToFront();
      const clip = await page.evaluate(async () => {
        const mimeType = 'video/mp4; codecs=avc1.42001f';
        if (!MediaRecorder.isTypeSupported(mimeType)) return null;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const brush = canvas.getContext('2d');
        document.body.append(canvas);
        const stream = canvas.captureStream(0);
        const track = stream.getVideoTracks()[0];
        const recorder = new MediaRecorder(stream, { mimeType });
        const chunks = [];
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
        const stopped = new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true }));
        recorder.start();
        for (const color of ['#174548', '#b89a60', '#287b78']) {
          brush.fillStyle = color;
          brush.fillRect(0, 0, 64, 64);
          track.requestFrame();
          await new Promise(resolve => setTimeout(resolve, 260));
        }
        recorder.stop();
        await stopped;
        track.stop();
        canvas.remove();
        return chunks.length ? Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer())) : null;
      });
      if (clip) {
        const [uploaded] = await Promise.all([
          page.waitForResponse(response => response.url().endsWith('/api/school-media/manage') && response.request().method() === 'POST'),
          page.getByLabel('رفع فيديو',{ exact: true }).setInputFiles({ name: 'cms-fixture.mp4', mimeType: 'video/mp4', buffer: Buffer.from(clip) }),
        ]);
        assert.equal(uploaded.status(), 201, `MP4 header ${Buffer.from(clip.slice(0, 20)).toString('hex')}: ${await uploaded.text()}`);
        await page.getByRole('button', { name: 'إزالة الملف أو الرابط' }).waitFor();
      }
      await page.locator('input[name=published]').check();
      await page.getByRole('button', { name: 'حفظ', exact: true }).click();
      await page.getByRole('cell', { name: postTitle, exact: true }).waitFor();
      const section = new URL(page.url()).searchParams.get('section');
      assert.deepEqual((await request(publishedPath + '?kind=NEWS&section=' + section)).data.items, []);
      await page.getByRole('link', { name: 'العودة إلى أقسام المحتوى' }).click();
      const publish = async () => {
        const [response] = await Promise.all([
          page.waitForResponse(response => response.url().endsWith('/api/school-cms/publish')),
          page.getByRole('button', { name: 'نشر الإعدادات' }).click(),
        ]);
        assert.equal(response.status(), 201);
      };
      await publish();
      const postDetails = () => request(publishedPath + '?kind=NEWS&section=' + section);
      await guest.goto(origin + '/');
      const publicSection = guest.getByRole('heading', { name: sectionTitle, exact: true });
      await publicSection.waitFor();
      await guest.getByRole('heading', { name: postTitle, exact: true }).waitFor();
      const post = (await postDetails()).data.items[0];
      assert.equal((await request(publishedPath + '/' + post.id)).status, 200);
      if (clip) {
        await guest.goto(origin + '/website/news-detail?id=' + post.id);
        await guest.waitForFunction(() => {
          const root = [...document.querySelectorAll('div')].find(node => node.shadowRoot?.querySelector('video.cms-video'))?.shadowRoot;
          return root?.querySelector('video.cms-video')?.readyState >= 1;
        });
        console.log('Local MP4 upload, publication and video metadata passed in Chromium');
      } else console.log('MP4 browser recording unavailable in this Chromium build');
      await page.getByRole('button', { name: 'إضافة قسم' }).click();
      const secondTitle = 'قسم ثانٍ ' + suffix;
      await page.getByLabel('عنوان القسم', { exact: true }).last().fill(secondTitle);
      const customRows = page.getByRole('heading', { name: 'الأقسام المضافة' }).locator('..').locator('.cms-section-row');
      await customRows.nth(1).getByRole('button', { name: 'لأعلى' }).click();
      const firstSection = customRows.nth(1);
      assert.equal(await firstSection.getByLabel('عنوان القسم').inputValue(), sectionTitle);
      await firstSection.getByRole('checkbox', { name: 'إظهار' }).uncheck();
      await page.getByRole('button', { name: 'حفظ المسودة' }).click();
      await publish();
      const settings = (await request('/school-cms/published')).data;
      assert.deepEqual(settings.sections.map(item => item.title), [secondTitle, sectionTitle]);
      assert.equal((await request(publishedPath + '/' + post.id)).status, 404);
      await guest.reload();
      await publicSection.waitFor({ state: 'detached' });
      await page.goto(origin + '/admin/website/staff');
      await page.getByRole('button', { name: 'إضافة', exact: true }).click();
      const role = 'منسق الحلقات ' + suffix;
      await page.getByLabel('المسمى الوظيفي').fill(role);
      await page.getByLabel('عدد العاملين').fill('4');
      await page.getByLabel('وصف المهام').fill('تنسيق الجداول ومتابعة الحلقات');
      await page.locator('input[name=published]').check();
      await page.getByRole('button', { name: 'حفظ', exact: true }).click();
      await page.getByRole('cell', { name: role, exact: true }).waitFor();
      await guest.goto(origin + '/website/staff');
      const staffCard = guest.getByRole('article').filter({ hasText: role });
      await staffCard.getByText('العدد: ٤', { exact: true }).waitFor();
      assert.equal(await staffCard.locator('img').count(), 0);
      await page.goto(origin + '/admin/website/stats');
      await page.getByRole('button', { name: 'إضافة', exact: true }).click();
      const statTitle = 'إحصائية اختبار ' + suffix;
      await page.getByLabel('اسم الإحصائية', { exact: true }).fill(statTitle);
      await page.getByLabel('التصنيف', { exact: true }).fill('اختبار');
      await page.getByLabel('العدد', { exact: true }).fill('0');
      assert.equal(await page.locator('input[type=file]').count(), 0);
      assert.equal(await page.locator('textarea[name=summary]').count(), 0);
      await page.locator('input[name=published]').check();
      await page.getByRole('button', { name: 'حفظ', exact: true }).click();
      const statRow = page.getByRole('row').filter({ hasText: statTitle });
      await statRow.waitFor();
      await statRow.getByRole('cell', { name: '٠', exact: true }).waitFor();
      const publicStats = (await request(publishedPath + '?kind=STAT')).data.items;
      assert.equal(publicStats.find(item => item.title === statTitle)?.statisticValue, 0);
      await page.goto(origin + '/admin/website/pages');
      await page.getByRole('button', { name: 'إضافة', exact: true }).click();
      await page.getByLabel('نص سياسة الخصوصية', { exact: true }).waitFor();
      assert.equal(await page.locator('input[type=file]').count(), 0);
      console.log('Section draft, publication, staff and dedicated CMS forms passed in Chromium');
    }
    await guest.close();
    await page.close();
    console.log(width + 'px: real Prisma publication and administration flow passed');
  }
} finally {
  await browser.close();
}
