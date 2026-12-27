import { expect, test, type Page } from '@playwright/test';
import { fillLoginCredentials, gotoWithLocalUnlock, unlockLocalGate } from './local-security-helpers';

test.use({ serviceWorkers: 'block' });

const student = { id: 'student-experience', code: '101', fullName: 'طالب الاختبار', status: 'ACTIVE', memorizedParts: 0 };
const progression = ['HIZB-60', 'HIZB-59', 'JUZ-30', 'HIZB-58'].map((code, index) => ({
  id: `section-${index}`, code, name: code.startsWith('HIZB') ? `الحزب ${Number(code.slice(5))}` : 'الجزء 30',
  isRequired: true, isPassed: false, eligible: index === 0, order: index + 1, kind: code.split('-')[0],
}));
const path = progression.map((row, index) => ({ code: row.code, name: row.name, hasResult: false, isRequired: true,
  status: index === 0 ? 'AVAILABLE' : 'CLOSED',
}));
const committee = { id: 'committee-7', number: '7', heldAt: '2027-01-15T09:00:00Z', location: 'قاعة المدرسة', members: [{ name: 'محفظ اللجنة' }] };
const meta = { total: 0, page: 1, limit: 20, totalPages: 1, hasNextPage: false };

async function signIn(page: Page, role: 'STUDENT' | 'ADMIN', write: (path: string, data: unknown) => void) {
  const user = { id: role, fullName: 'حساب اختبار الواجهة', username: 'school-test', role, isActive: true };
  let decision: { mode: string; stageCode: string; updatedAt: string } | null = null;
  let requested = false;
  await page.routeWebSocket('**/socket.io/**', socket => socket.close());
  await page.route('**/api/**', route => {
    const pathName = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    const respond = (json: unknown) => route.fulfill({ json });
    const method = route.request().method();
    if (pathName === '/auth/login' || pathName === '/auth/refresh') return respond({ user, accessToken: 'test-access', refreshToken: 'test-refresh' });
    if (pathName === '/auth/me') return respond(user);
    if (pathName === '/settings/public') return respond({ name: 'مدرسة عبدالله بن عمر', logoUrl: '/brand-logo.png' });
    if (pathName === '/profile-reviews/me') return respond({ profile: {}, review: null, verified: true });
    if (pathName === '/community/feed' || pathName === '/community/stories' || pathName === '/chat/conversations') return respond([]);
    if (pathName.startsWith('/community/users/')) return respond({ ...user, postCount: 0, followersCount: 0 });
    if (pathName === '/community/school') return respond({ name: 'مدرسة عبدالله بن عمر', stats: {} });
    if (pathName === '/students/me') return respond(student);
    if (pathName === '/students/me/history') return respond({ exams: [], recitations: [], attendance: [], evaluations: [], behaviors: [] });
    if (pathName === '/students') return respond({ data: [student], meta: { ...meta, total: 1 } });
    if (pathName === '/exams/request-committees' || pathName === '/examCommittees') return respond([committee]);
    if (pathName === `/exams/eligibility/${student.id}`) return respond({
      progression, pathDecision: decision,
      path: decision ? path.map((row, index) => ({ ...row, status: index < 2 ? 'SKIPPED' : index === 2 ? 'ADMIN_PASSED' : 'AVAILABLE' }))
        : requested ? path.map((row, index) => ({ ...row, status: index === 0 ? 'PENDING' : 'CLOSED' })) : path,
    });
    if (pathName === `/exams/eligibility/${student.id}/path` && method === 'PATCH') {
      const payload = route.request().postDataJSON();
      write(pathName, payload);
      decision = { stageCode: payload.stageCode, mode: payload.mode, updatedAt: committee.heldAt };
      return respond({ skippedCodes: ['HIZB-60', 'HIZB-59'], cancelledIds: [] });
    }
    if (pathName === '/exams/student-requests' && method === 'POST') {
      write(pathName, route.request().postDataJSON());
      requested = true;
      return respond({ id: 'request-1' });
    }
    if (pathName === '/exams/requests') return respond({
      data: requested ? [{ id: 'request-1', section: progression[0], status: 'PENDING', preferredCommittee: committee, createdAt: committee.heldAt }] : [], meta,
    });
    if (pathName.startsWith('/exams/milestones/') || pathName === '/announcements/active') return respond([]);
    return respond({ data: [], meta, role, counts: {}, upcomingExams: [], attendanceToday: { rate: 0 }, evaluationBreakdown: [] });
  });
  await gotoWithLocalUnlock(page, '/login');
  await fillLoginCredentials(page, 'school-test', 'example-test-password');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
  await unlockLocalGate(page);
}

function bundledSchoolPhoto(number: number) {
  return '/onboarding/school-' + number + '.webp';
}

test('login uses the bundled JPEG if the selected WebP cannot load', async ({ page }) => {
  await page.route(/\/onboarding\/login-background(?:-mobile)?\.webp$/, route => route.abort());
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
  await gotoWithLocalUnlock(page, '/login');
  const photo = page.locator('.school-login-photo');
  await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.currentSrc)).toMatch(/\/onboarding\/login-background\.jpg$/);
  await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
});

test('login restores its theme and keeps each step in the same position', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
  await gotoWithLocalUnlock(page, '/login');
  const root = page.locator('html');
  const login = page.locator('.school-login');
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(login).toHaveCSS('background-color', 'rgb(245, 241, 232)');
  const username = page.locator('#video-login-username');
  const password = page.locator('#video-login-password');
  await expect(page.getByRole('heading', { name: 'مدرسة عبدالله بن عمر', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'المساهمة', exact: true })).toHaveAttribute('href', '/contribute');
  await expect(page.getByRole('checkbox', { name: 'تذكير', exact: true })).toBeChecked();
  await expect(page.getByRole('group', { name: 'مظهر التطبيق' })).toHaveCount(0);
  const background = login.locator('.school-login-photo');
  const narrowLogin = await page.evaluate(() => matchMedia('(max-width: 760px)').matches);
  await expect(background).toHaveCSS('object-fit', narrowLogin ? 'contain' : 'cover');
  const layout = await login.evaluate(screen => {
    const photo = screen.querySelector('.school-login-visual')!;
    const card = screen.querySelector('.school-login-shell')!.getBoundingClientRect();
    const bounds = screen.getBoundingClientRect();
    const overlay = getComputedStyle(photo, '::after');
    return {
      centerOffset: Math.abs(card.left + card.width / 2 - bounds.left - bounds.width / 2),
      overlay: overlay.backgroundColor,
      overlayContent: overlay.content,
    };
  });
  expect(layout.centerOffset).toBeLessThan(2);
  if (narrowLogin) {
    expect(layout.overlayContent).toBe('none');
  } else {
    expect(layout.overlay).toBe('rgba(255, 255, 255, 0.25)');
    await expect(background).toHaveCSS('width', await page.evaluate(() => getComputedStyle(document.querySelector('.school-login')!).width));
  }
  await expect(background).toHaveAttribute('src', '/onboarding/login-background.jpg');
  await expect.poll(() => background.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  const mobileBackground = await page.evaluate(() => matchMedia('(max-width: 640px)').matches);
  const expectedBackground = mobileBackground ? 'login-background-mobile.webp' : 'login-background.webp';
  await expect.poll(() => background.evaluate((image: HTMLImageElement) => new URL(image.currentSrc).pathname)).toBe('/onboarding/' + expectedBackground);
  const schoolLogo = login.getByRole('img', { name: 'شعار المدرسة' });
  await expect(schoolLogo).toHaveAttribute('src', '/onboarding/school-logo.webp');
  await expect.poll(() => schoolLogo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  const remember = page.getByRole('checkbox', { name: 'تذكير', exact: true });
  await page.evaluate(() => localStorage.setItem('qc.savedUsername', 'old-account'));
  await remember.uncheck();
  expect(await page.evaluate(() => localStorage.getItem('qc.savedUsername'))).toBeNull();
  await remember.check();
  await expect(username).toBeVisible();
  await expect(password).toBeHidden();
  await page.screenshot({ path: info.outputPath('login-light.png'), fullPage: true });
  await page.evaluate(() => localStorage.setItem('qc.theme', 'dark'));
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(login).toHaveCSS('background-color', 'rgb(16, 28, 32)');
  await page.screenshot({ path: info.outputPath('login-dark.png'), fullPage: true });
  await username.fill('school-test');
  const oldBounds = await username.boundingBox();
  await page.getByRole('button', { name: 'التالي: كلمة المرور' }).click();
  await expect(password).toBeFocused();
  await expect(username).toBeHidden();
  const newBounds = await password.boundingBox();
  expect(newBounds).toEqual(oldBounds);
  await page.screenshot({ path: info.outputPath('login-password-dark.png'), fullPage: true });
  await page.evaluate(() => localStorage.removeItem('qc.theme'));
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('link', { name: 'المساهمة', exact: true }).click();
  await expect(page).toHaveURL(/\/contribute$/);
});

test('mobile dock restores the shared five sections across refresh and navigation', async ({ page }, info) => {
  // All account roles use the same original five tabs.
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, 'STUDENT', () => {});
  const dock = page.getByRole('navigation', { name: 'التنقل الرئيسي للجوال' });
  const current = dock.locator('[aria-current="page"]');
  const labels = ['الرئيسية', 'المنشورات', 'المدرسة', 'ملفي الشخصي', 'الإعدادات'];
  await expect(dock.getByRole('link')).toHaveCount(labels.length);
  await expect(dock.getByRole('link')).toHaveText(labels);
  await expect(current).toHaveCount(1);
  await expect(current).toHaveText('الرئيسية');
  await expect(current).toHaveCSS('background-color', 'rgb(18, 59, 64)');
  await page.screenshot({ path: info.outputPath('mobile-dock-light.png'), animations: 'disabled' });
  for (const label of labels.slice(1)) {
    await dock.getByRole('link', { name: label, exact: true }).click();
    await expect(current).toHaveCount(1);
    await expect(current).toHaveText(label);
  }
  await page.goBack();
  await expect(current).toHaveText('ملفي الشخصي');
  await page.reload();
  await unlockLocalGate(page);
  await expect(current).toHaveText('ملفي الشخصي');
  await page.evaluate(() => localStorage.setItem('qc.theme', 'dark'));
  await page.goto('/profile/settings/notifications/sound');
  await unlockLocalGate(page);
  await expect(current).toHaveText('الإعدادات');
  await expect(current).toHaveCSS('background-color', 'rgb(213, 186, 146)');
  await page.screenshot({ path: info.outputPath('mobile-dock-dark.png'), animations: 'disabled' });
  await page.goto('/mushaf');
  await unlockLocalGate(page);
  await expect(current).toHaveCount(0);
  await expect(dock.getByRole('link')).toHaveText(labels);
});

test('student selects a committee and sees the request tracked', async ({ page }, info) => {
  const writes: unknown[] = [];
  await signIn(page, 'STUDENT', (_path, payload) => writes.push(payload));
  await page.getByRole('link', { name: /الاختبارات.*الحزب 60/ }).first().click();
  await page.getByRole('button', { name: 'طلب اختبار', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'طلب اختبار' });
  const committeeNumber = modal.getByRole('combobox', { name: 'رقم اللجنة' });
  await committeeNumber.selectOption(committee.id);
  await expect(committeeNumber).toHaveCSS('background-repeat', 'no-repeat');
  await expect(modal.getByText(committee.location)).toBeVisible();
  await expect(modal.getByText(committee.members[0].name)).toBeVisible();
  await expect(modal.getByText(/بتوقيت غزة/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('student-request.png'), animations: 'disabled' });
  await modal.getByRole('button', { name: 'تأكيد الطلب' }).click();
  await expect(page.getByText('بانتظار المراجعة', { exact: true })).toBeVisible();
  expect(writes).toEqual([{ studentId: student.id, preferredCommitteeId: committee.id, sectionIds: [progression[0].id] }]);
});

test('administrators preview skipped stages and keep the Mushaf in the app shell', async ({ page }, info) => {
  const writes: unknown[] = [];
  await signIn(page, 'ADMIN', (_path, payload) => writes.push(payload));
  await page.goto('/exams');
  await unlockLocalGate(page);
  await page.getByText('تسلسل الأحزاب والأجزاء', { exact: true }).click();
  await page.getByLabel('ابحث عن طالب').fill(student.fullName);
  await page.getByRole('button', { name: new RegExp(student.fullName) }).click();
  const exam = page.getByRole('row').filter({ hasText: /جزء 30/ }).first();
  await exam.getByRole('button', { name: 'مجتاز إدارياً' }).click();
  const modal = page.getByRole('dialog', { name: 'تأكيد تعديل مسار الطالب' });
  await expect(modal.getByText('الحزب 60', { exact: true })).toBeVisible();
  await expect(modal.getByText('الحزب 59', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('administrative-exam-path.png'), animations: 'disabled' });
  await modal.getByRole('button', { name: 'تأكيد القرار' }).click();
  await expect(page.getByText('متجاوز إدارياً', { exact: true })).toHaveCount(2);
  expect(writes).toEqual([{ mode: 'PASS', stageCode: 'JUZ-30', skippedCodes: ['HIZB-60', 'HIZB-59'], expectedRevision: 'none' }]);
  await page.goto('/mushaf');
  await unlockLocalGate(page);
  await expect(page.locator('.app-topbar')).toBeVisible();
  const reader = page.getByRole('region', { name: 'المصحف الشريف' });
  await expect(reader.getByRole('article', { name: 'صفحة 1' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('mushaf-light.png') });
  await page.evaluate(() => { localStorage.setItem('qc.theme', 'dark'); });
  await page.reload();
  await unlockLocalGate(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(reader.getByRole('article', { name: 'صفحة 1' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('mushaf-dark.png') });
  await reader.getByRole('button', { name: 'ملء الشاشة', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'المصحف الشريف' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reader).toBeVisible();
  await reader.getByRole('button', { name: 'الصفحة التالية' }).click();
  await expect(reader.getByRole('article', { name: 'صفحة 2' })).toBeVisible();
  await reader.getByRole('button', { name: 'فهرس المصحف' }).click();
  await page.getByRole('button', { name: 'الجزء', exact: true }).click();
  await page.getByLabel('رقم الجزء', { exact: true }).fill('٣٠');
  await page.getByRole('button', { name: /الجزء 30/ }).click();
  await expect(reader.getByRole('article', { name: 'صفحة 582' })).toBeVisible();
});


test('visitors can open the retained school login from the public homepage', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
  await page.goto('/');
  await expect(page.locator('[data-school-route=home]')).toBeVisible();
  await page.locator('[data-school-route=home] header a[href="/login"]').click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'مدرسة عبدالله بن عمر', exact: true })).toBeVisible();
  await expect(page.getByText('رحلتك مع القرآن.. خطوة كل يوم')).toBeVisible();
  await expect(page.locator('.school-login-photo')).toBeVisible();
  await expect(page.locator('#video-login-username')).toHaveValue('');
  await expect(page.getByRole('main', { name: 'التعريف بالتطبيق' })).toHaveCount(0);
});

test('public header keeps one directly reachable login link at desktop and mobile widths', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
  await page.goto('/');
  const header = page.locator('[data-school-route=home] header');
  const login = header.locator('a[href="/login"]');
  for (const width of [1440, 1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(login).toHaveCount(1);
    await expect(login).toBeVisible();
    const box = await login.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  }
  await header.getByRole('button', { name: 'فتح القائمة' }).click();
  await expect(login).toHaveCount(1);
  await expect(login).toBeVisible();
  await login.click();
  await expect(page).toHaveURL(/\/login$/);
});

test('login controls remain ready while the school background image is delayed', async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(/school-3(?:-compact)?\.webp$/, async route => {
    await held;
    await route.continue();
  });
  try {
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'تسجيل الدخول', exact: true })).toBeVisible();
    await expect(page.locator('#video-login-username')).toBeEditable();
    await expect(page.getByRole('button', { name: 'التالي: كلمة المرور', exact: true })).toBeVisible();
  } finally {
    release();
  }
});

