import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: ['login-keyboard.spec.ts', 'school-experience.spec.ts'],
  use: { baseURL: 'http://127.0.0.1:4197', channel: process.env.CI ? undefined : 'chrome', serviceWorkers: 'block' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4197 --strictPort',
    url: 'http://127.0.0.1:4197',
    timeout: 60000,
  },
});
