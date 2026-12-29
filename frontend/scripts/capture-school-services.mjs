import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const credentials = process.env.SCHOOL_TEST_CREDENTIALS;
if (!credentials) throw new Error('Provide the isolated school test credentials file.');
const { admin, password } = JSON.parse(await readFile(credentials, 'utf8'));
const output = resolve(process.env.SCHOOL_SCREENSHOTS ?? 'test-results/school-services');
const origin = 'http://127.0.0.1:5196';
const publicPages = ['contact', 'support', 'reviews', 'verify'];
const adminPages = ['support', 'reviews', 'certificates', 'newsletter'];
const browser = await chromium.launch({ channel: process.env.SCHOOL_BROWSER ?? 'msedge' });
await mkdir(output, { recursive: true });

async function capture(page, section, width) {
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await page.screenshot({ path: resolve(output, 'service-' + section + '-' + width + '.png'), animations: 'disabled', fullPage: true });
}

try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    page.setDefaultTimeout(15_000);
    for (const route of publicPages) {
      await page.goto(origin + '/website/' + route);
      await page.locator('[data-school-route="' + route + '"] h1').waitFor();
      if (route === 'reviews') await page.getByRole('button', { name: 'إرسال الرأي للمراجعة' }).waitFor();
      if (route === 'contact') await page.getByRole('button', { name: 'إرسال الرسالة' }).waitFor();
      if (route === 'support') await page.getByRole('button', { name: 'إرسال البلاغ' }).waitFor();
      if (route === 'verify') await page.getByRole('button', { name: 'التحقق من الشهادة' }).waitFor();
      await capture(page, route, width);
    }
    await page.goto(origin + '/website/admin/support');
    await page.waitForURL('**/login');
    await page.locator('#video-login-username').fill(admin);
    await page.getByRole('button', { name: 'التالي: كلمة المرور' }).click();
    await page.locator('#video-login-password').fill(password);
    await page.getByRole('button', { name: 'دخول', exact: true }).click();
    await page.waitForURL('**/website/admin/support');
    await page.getByLabel('رمز التطبيق', { exact: true }).fill('642751');
    await page.getByLabel('تأكيد الرمز').fill('642751');
    await page.getByRole('button', { name: 'حفظ الحماية والمتابعة' }).click();
    for (const route of adminPages) {
      await page.goto(origin + '/website/admin/' + route);
      await page.locator('[data-school-route="admin-' + route + '"] table').waitFor();
      await capture(page, 'admin-' + route, width);
    }
    console.log(width + 'px: captured ' + (publicPages.length + adminPages.length) + ' school-service screens');
    await page.close();
  }
} finally {
  await browser.close();
}
