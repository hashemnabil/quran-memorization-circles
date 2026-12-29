import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { schoolRoutes } from '../src/school/routes.ts';

const sharp = createRequire(new URL('../../backend/package.json', import.meta.url))('sharp');
const directory = process.env.SCHOOL_SCREENSHOTS;
if (!directory) throw new Error('Set SCHOOL_SCREENSHOTS to the actual captures directory.');
const browser = await chromium.launch({ channel: process.env.SCHOOL_BROWSER ?? 'msedge' });
const measurements = [];
try {
  for (const width of [390, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    await page.goto('http://127.0.0.1:5196/school-preview.html');
    await page.locator('#root h1').first().waitFor();
    for (const route of schoolRoutes) {
      await page.evaluate(id => {
        history.replaceState(null, '', '#' + id);
        window.render();
        window.scrollTo(0, 0);
      }, route);
      await page.evaluate(() => document.fonts.ready.then(() => {}));
      const [current, reference] = await Promise.all([
        readFile(join(directory, route + '-' + width + '.png')),
        page.screenshot({ fullPage: true, animations: 'disabled' }),
      ]);
      const pixels = image => sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const [a, r] = await Promise.all([pixels(current), pixels(reference)]);
      if (a.info.width !== r.info.width) throw new Error('Mismatch in capture width for ' + route);
      const rows = Math.min(a.info.height, r.info.height);
      const maxRows = Math.max(a.info.height, r.info.height);
      let different = (maxRows - rows) * a.info.width;
      for (let i = 0; i < rows * a.info.width * 3; i += 3) {
        if (Math.abs(a.data[i] - r.data[i]) > 10
          || Math.abs(a.data[i + 1] - r.data[i + 1]) > 10
          || Math.abs(a.data[i + 2] - r.data[i + 2]) > 10) different++;
      }
      measurements.push({
        route, width, actualHeight: a.info.height, referenceHeight: r.info.height,
        changedPercent: Number((100 * different / (maxRows * a.info.width)).toFixed(3)),
      });
    }
    await page.close();
  }
  await writeFile(join(directory, 'comparison.json'), JSON.stringify(measurements, null, 2) + '\n');
  console.log('Compared', measurements.length, 'screens with the approved reference.');
} finally {
  await browser.close();
}
