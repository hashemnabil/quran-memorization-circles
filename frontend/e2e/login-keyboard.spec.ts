import { expect, test } from '@playwright/test';
import { gotoWithLocalUnlock } from './local-security-helpers';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
});

test('username keyboard actions only advance, even when a password is already filled', async ({ page }) => {
  const requests: unknown[] = [];
  await page.route('**/api/auth/login', async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ status: 401, json: { message: 'اسم المستخدم أو كلمة المرور غير صحيحة' } });
  });
  await gotoWithLocalUnlock(page, '/login');
  const username = page.locator('#video-login-username');
  const password = page.locator('#video-login-password');
  const alert = page.locator('.school-login-form [role="alert"]');
  await expect(username).toHaveAttribute('enterkeyhint', 'next');

  await username.fill('   ');
  await username.press('Enter');
  await expect(password).toBeHidden();
  await expect(alert).toHaveText('أدخل اسم المستخدم أولًا');
  await expect(username).toBeFocused();
  await username.fill(' TEST-USER ');
  await username.press('Enter');
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute('enterkeyhint', 'done');
  await password.press('Enter');
  expect(requests).toEqual([]);
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(alert).toHaveText('أدخل كلمة المرور');

  await password.fill(' test-$-password ');
  await page.getByRole('button', { name: 'تعديل اسم المستخدم' }).click();
  await expect(username).toBeFocused();
  await username.dispatchEvent('keydown', { key: 'Next', bubbles: true, cancelable: true });
  await expect(password).toBeFocused();
  await page.getByRole('button', { name: 'تعديل اسم المستخدم' }).click();
  // Some keyboards fall through to implicit submission.
  await username.evaluate(input => (input as HTMLInputElement).form!.requestSubmit());
  await expect(password).toBeFocused();
  expect(requests).toEqual([]);

  await password.press('Enter');
  await password.evaluate(input => (input as HTMLInputElement).form!.requestSubmit());
  expect(requests).toEqual([]);
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(alert).toHaveText('اسم المستخدم أو كلمة المرور غير صحيحة');
  expect(requests).toEqual([{ username: 'test-user', password: ' test-$-password ' }]);
});

test('the submit button sends one request and transport errors take precedence over offline credential errors', async ({ page }) => {
  let requests = 0;
  let releaseRequest!: () => void;
  const pendingResponse = new Promise<void>(resolve => { releaseRequest = resolve; });
  await page.addInitScript(() => localStorage.setItem('qc.offlineLogin.v1:test-user', '{}'));
  await page.route('**/api/auth/login', async route => {
    requests++;
    await pendingResponse;
    await route.abort('failed');
  });
  await gotoWithLocalUnlock(page, '/login');
  await page.locator('#video-login-username').fill('test-user');
  await page.locator('#video-login-username').press('Enter');
  const password = page.locator('#video-login-password');
  await expect(password).toBeFocused();
  await password.fill('test-password');
  const submit = page.locator('.school-login-action');
  await submit.click();
  await expect(submit).toBeDisabled();
  await password.press('Enter');
  await password.evaluate(input => {
    const form = (input as HTMLInputElement).form!;
    form.requestSubmit();
    form.requestSubmit();
  });
  releaseRequest();
  await expect(page.locator('.school-login-form [role="alert"]')).toHaveText('تعذر الاتصال بالخادم، تحقق من الاتصال');
  await expect(submit).toBeEnabled();
  expect(requests).toBe(1);
});

test('valid credentials complete sign-in through the explicit button', async ({ page }) => {
  const user = {
    id: 'keyboard-test-user', username: 'test-user', fullName: 'Test User',
    role: 'STUDENT', isActive: true, mustChangePassword: false,
  };
  await page.route('**/api/auth/login', route => route.fulfill({
    json: { user, accessToken: 'test-access', refreshToken: 'test-refresh' },
  }));
  await page.route('**/api/auth/me', route => route.fulfill({ json: user }));
  await gotoWithLocalUnlock(page, '/login');
  const username = page.locator('#video-login-username');
  await username.fill(user.username);
  await username.press('Enter');
  const password = page.locator('#video-login-password');
  await password.fill('test-password');
  await password.press('Enter');
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
  expect(await page.evaluate(() => localStorage.getItem('qc.savedUsername'))).toBe(user.username);
});
