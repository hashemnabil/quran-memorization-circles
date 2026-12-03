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

test('login respects system mode and keeps both controls on screen', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
  await gotoWithLocalUnlock(page, '/login');
  const root = page.locator('html');
  const login = page.locator('.school-login');
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(login).toHaveCSS('background-color', 'rgb(245, 241, 232)');
  await expect(page.locator('#video-login-username')).toBeVisible();
  await expect(page.locator('#video-login-password')).toBeVisible();
  await page.screenshot({ path: info.outputPath('login-light.png'), fullPage: true });
  await page.getByRole('button', { name: 'ليلي', exact: true }).click();
  await expect(login).toHaveCSS('background-color', 'rgb(16, 28, 32)');
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: info.outputPath('login-dark.png'), fullPage: true });
  await page.getByRole('button', { name: 'حسب الجهاز', exact: true }).click();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('student selects a committee and sees the request tracked', async ({ page }, info) => {
  const writes: unknown[] = [];
  await signIn(page, 'STUDENT', (_path, payload) => writes.push(payload));
  await page.getByRole('link', { name: /الاختبارات.*الحزب 60/ }).first().click();
  await page.getByRole('button', { name: 'طلب اختبار', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'طلب اختبار' });
  await modal.getByRole('combobox', { name: 'رقم اللجنة' }).selectOption(committee.id);
  await expect(modal.getByText(committee.location)).toBeVisible();
  await expect(modal.getByText(committee.members[0].name)).toBeVisible();
  await page.screenshot({ path: info.outputPath('student-request.png') });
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
  await page.screenshot({ path: info.outputPath('administrative-exam-path.png') });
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
