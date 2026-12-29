import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { schoolPath, schoolRoutes } from '../src/school/routes.ts';

const origin = process.env.SCHOOL_ORIGIN ?? 'http://127.0.0.1:5196';
const browser = await chromium.launch({ channel: process.env.SCHOOL_BROWSER ?? 'msedge' });
const report = [];
const destinations = new Set([...schoolRoutes.map(schoolPath), '/login']);
const referenceRoutes = schoolRoutes.filter(id => id === 'services');

async function compare(page, actual, reference) {
  return page.evaluate(async ([actualPng, referencePng]) => {
    async function pixels(base64) {
      const png = await fetch('data:image/png;base64,' + base64);
      const image = await createImageBitmap(await png.blob());
      const canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height);
    }
    const a = await pixels(actualPng);
    const r = await pixels(referencePng);
    const rows = Math.min(a.height, r.height);
    let different = Math.abs(a.height - r.height) * a.width;
    for (let i = 0; i < 4 * a.width * rows; i += 4) {
      if (Math.max(Math.abs(a.data[i] - r.data[i]), Math.abs(a.data[i + 1] - r.data[i + 1]), Math.abs(a.data[i + 2] - r.data[i + 2])) > 10) different += 1;
    }
    return { actualHeight: a.height, referenceHeight: r.height, difference: 100 * different / (a.width * Math.max(a.height, r.height)) };
  }, [actual.toString('base64'), reference.toString('base64')]);
}

async function verifyNavigation(page, width) {
  await page.goto(origin + '/website');
  if (width < 1050) await page.locator('.header button.menu').click();
  await page.locator('.header nav a[href="/website/programs"]').click();
  await page.waitForURL('**/website/programs');
  await page.locator('.header a[href="/login"]').click();
  await page.waitForURL('**/login');
  await page.goto(origin + '/website/admin');
  await page.waitForURL('**/login');
  await page.goto(origin + '/website/login');
  await page.waitForURL('**/login');
  await page.locator('input').first().waitFor();
}

try {
  for (const width of [390, 1440]) {
    const options = { viewport: { width, height: 900 }, reducedMotion: 'reduce' };
    const actual = await browser.newPage(options);
    const reference = await browser.newPage(options);
    const errors = [];
    actual.on('pageerror', error => errors.push(error.message));
    await actual.goto(origin + '/website');
    await reference.goto(origin + '/school-preview.html');
    await reference.locator('#root h1').first().waitFor();
    for (const id of referenceRoutes) {
      await reference.evaluate(route => {
        history.replaceState(null, '', '#' + route);
        window.render();
        window.scrollTo(0, 0);
      }, id);
      await actual.evaluate(path => {
        history.pushState(null, '', path);
        dispatchEvent(new PopStateEvent('popstate'));
      }, schoolPath(id));
      const screen = actual.locator('[data-school-route="' + id + '"]');
      assert.equal(await screen.locator('h1').first().innerText(), await reference.locator('#root h1').first().innerText(), id);
      const links = await screen.locator('a[href]').evaluateAll(anchors => anchors.map(anchor => anchor.getAttribute('href')));
      for (const href of links) {
        assert(!href.startsWith('#'), id + ' retained a link to the prototype: ' + href);
        if (href.startsWith('/')) assert(destinations.has(href), id + ' linked to an unknown route: ' + href);
      }
      for (const page of [actual, reference]) await page.evaluate(() => document.fonts.ready.then(() => {}));
      const captures = await Promise.all([actual, reference].map(page => page.screenshot({ animations: 'disabled', fullPage: true })));
      const comparison = await compare(reference, ...captures);
      report.push({ id, path: schoolPath(id), width, ...comparison });
    }
    await verifyNavigation(actual, width);
    assert.deepEqual(errors, []);
    await actual.close();
    await reference.close();
    console.log(width + 'px: ' + referenceRoutes.length + ' unchanged public routes compared, navigation and interactions passed');
  }
  assert.equal(report.length, 2 * referenceRoutes.length);
  assert.deepEqual(report.filter(result => result.difference > 0), [], 'Visual differences from the approved preview');
} finally {
  await browser.close();
  if (process.env.SCHOOL_REPORT) await writeFile(process.env.SCHOOL_REPORT, JSON.stringify(report, null, 2) + '\n');
}
