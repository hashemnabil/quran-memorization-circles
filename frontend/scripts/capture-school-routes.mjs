import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { schoolPath, schoolRoutes } from '../src/school/routes.ts';

const credentials = process.env.SCHOOL_TEST_CREDENTIALS;
if (!credentials) throw new Error('Provide the isolated school test credentials file.');
const { admin, password } = JSON.parse(await readFile(credentials, 'utf8'));
const output = resolve(process.env.SCHOOL_SCREENSHOTS ?? 'test-results/school-services');
const origin = 'http://127.0.0.1:5196';
const publicPages = schoolRoutes.filter(id => !id.startsWith('admin') && id !== 'guide');
const adminPages = schoolRoutes.filter(id => id.startsWith('admin'));
const browser = await chromium.launch({ channel: process.env.SCHOOL_BROWSER ?? 'msedge' });
await mkdir(output, { recursive: true });

async function capture(page, section, width) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const host = Array.from(document.querySelectorAll('div')).find(node => node.shadowRoot?.querySelector('[data-school-route]'));
    const root = host?.shadowRoot ?? document;
    const images = Array.from(root.querySelectorAll('img'));
    for (const photo of root.querySelectorAll('.photo')) {
      const url = getComputedStyle(photo).backgroundImage.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
      if (url && !images.some(image => image.src === url)) {
        const image = new Image();
        image.src = url;
        images.push(image);
      }
    }
    await Promise.allSettled(images.map(image => {
      image.loading = 'eager';
      return image.decode();
    }));
  });
  await page.screenshot({ path: resolve(output, section + '-' + width + '.png'), animations: 'disabled', fullPage: true });
}

try {
  let adminPage;
  for (const width of [390, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    page.setDefaultTimeout(15_000);
    for (const route of publicPages) {
      await page.goto(origin + schoolPath(route));
      await page.locator(route === 'login' ? '#video-login-username' : '[data-school-route="' + route + '"]').waitFor();
      await capture(page, route, width);
    }
    if (!adminPage) {
      adminPage = page;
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
      await page.locator('[data-school-route="admin-news"]').waitFor();
    } else {
      await page.close();
      await adminPage.setViewportSize({ width, height: 900 });
    }
    for (const route of adminPages) {
      await adminPage.evaluate(path => { history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); }, schoolPath(route));
      await adminPage.locator('[data-school-route="' + route + '"]').waitFor();
      await capture(adminPage, route, width);
    }
    console.log(width + 'px: captured ' + (publicPages.length + adminPages.length) + ' school screens');
  }
} finally {
  await browser.close();
}
