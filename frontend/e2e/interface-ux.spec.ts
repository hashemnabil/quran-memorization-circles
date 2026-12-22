import { expect, test, type Page } from '@playwright/test';
import { gotoWithLocalUnlock } from './local-security-helpers';

async function authenticate(page: Page, role: 'ADMIN' | 'SUPERVISOR' | 'STUDENT') {
  const user = { id: '00000000-0000-4000-8000-000000000211', username: 'ux-reader', fullName: 'مستخدم المدرسة', role, isActive: true, mustChangePassword: false };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(user => {
    localStorage.setItem('qc.accessToken', 'ux-token');
    localStorage.setItem('qc.offlineUser', JSON.stringify(user));
  }, user);
  await page.routeWebSocket('**/socket.io/**', socket => socket.close());
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: user });
    if (url.pathname === '/api/settings/public') return route.fulfill({ json: { name: 'مدرسة المصحف' } });
    if (['/api/circles', '/api/students'].includes(url.pathname)) return route.fulfill({ json: {
      data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
    } });
    if (url.pathname === '/api/reports') return route.fulfill({ json: { type: url.searchParams.get('type'), stats: {}, rows: [] } });
    return route.fulfill({ json: [] });
  });
}

test('administrator uses one reports destination and old links retain their report filters', async ({ page }) => {
  await authenticate(page, 'ADMIN');
  await gotoWithLocalUnlock(page, '/reports');
  const nav = page.getByRole('navigation', { name: 'التنقل الرئيسي للجوال' });
  await expect(nav.getByRole('link')).toHaveCount(5);
  await expect(nav.getByRole('link')).toHaveText(['الرئيسية', 'المنشورات', 'المدرسة', 'ملفي الشخصي', 'الإعدادات']);
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
  const chooser = page.getByRole('combobox', { name: 'التقارير والشهادات' });
  await chooser.selectOption('activity-students');
  await expect(page.getByRole('heading', { level: 1, name: 'سجل طلاب النشاط', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/document=activity-students/);
  await gotoWithLocalUnlock(page, '/documents/suspended-students');
  await expect(page.getByRole('heading', { level: 1, name: 'سجل طلاب المفصولين', exact: true })).toBeVisible();
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
});

test('supervisor can browse circles and achievements without opening administrative reports', async ({ page }) => {
  await authenticate(page, 'SUPERVISOR');
  await page.setViewportSize({ width: 1440, height: 900 });
  const restrictedRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/reports') restrictedRequests.push(request.url());
  });
  await gotoWithLocalUnlock(page, '/reports');
  await expect(page).toHaveURL(/\/circles$/);
  const nav = page.getByRole('navigation', { name: 'أقسام التطبيق', exact: true });
  await expect(nav).toBeVisible();
  while (await nav.getByRole('button', { expanded: false }).count()) await nav.getByRole('button', { expanded: false }).first().click();
  await expect(nav.locator('a[href="/circles"]')).toBeVisible();
  await expect(nav.locator('a[href="/students"]')).toBeVisible();
  await expect(nav.locator('a[href="/reports"]')).toHaveCount(0);
  await nav.locator('a[href="/students/achievements"]').click();
  await expect(page).toHaveURL(/\/students\/achievements$/);
  await gotoWithLocalUnlock(page, '/documents/attendance');
  await expect(page).toHaveURL(/\/circles$/);
  expect(restrictedRequests).toEqual([]);
});

test('a first Mushaf search works from the offline shell without loading page JSON', async ({ page, context }) => {
  await authenticate(page, 'STUDENT');
  await gotoWithLocalUnlock(page, '/mushaf');
  const reader = page.getByRole('region', { name: 'المصحف الشريف' });
  await expect(reader.getByRole('article', { name: 'صفحة 1' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker?.controller))).toBe(true);
  const pageRequests: string[] = [];
  page.on('request', request => {
    if (/\/mushaf\/\d+\.json$/.test(request.url())) pageRequests.push(request.url());
  });
  await context.setOffline(true);
  await reader.getByRole('button', { name: 'البحث في المصحف' }).click();
  const search = reader.getByRole('dialog', { name: 'البحث في القرآن' });
  await search.getByPlaceholder('ابحث عن كلمة أو عبارة من القرآن...').fill('الحمد');
  await search.getByRole('button', { name: 'بحث في الآيات' }).click();
  await expect(search.getByRole('button', { name: /الفاتحة.*الصفحة 1/ }).first()).toBeVisible();
  expect(pageRequests).toEqual([]);
});

test('neutral Tailwind utilities remain readable in both themes', async ({ page }) => {
  await authenticate(page, 'ADMIN');
  await gotoWithLocalUnlock(page, '/reports');
  const contrast = await page.evaluate(() => {
    const example = document.createElement('div');
    example.className = 'bg-white text-slate-500 border border-slate-200';
    document.body.append(example);
    const lightness = (color: string) => {
      const [r, g, b] = color.match(/\d+/g)!.slice(0, 3).map(value => {
        const channel = Number(value) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return ['light', 'dark'].map(theme => {
      document.documentElement.dataset.theme = theme;
      const style = getComputedStyle(example);
      const luminances = [lightness(style.color), lightness(style.backgroundColor)].sort((a, b) => b - a);
      return { contrast: (luminances[0] + 0.05) / (luminances[1] + 0.05), surface: style.backgroundColor, border: style.borderColor, direction: style.direction };
    });
  });
  for (const theme of contrast) {
    expect(theme.contrast).toBeGreaterThanOrEqual(4.5);
    expect(theme.direction).toBe('rtl');
  }
  expect(contrast[0].surface).not.toEqual(contrast[1].surface);
  expect(contrast[0].border).not.toEqual(contrast[1].border);
});
