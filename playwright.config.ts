import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { NGCOM_AUTH_FILE } from './utils/ngcomLogin';
import { ADMIN_AUTH_FILE } from './utils/adminAuth';

// Load the environment variables of the .env file (accounts, passwords, BASE_URL and so on)
dotenv.config({ path: path.resolve(__dirname, '.env') });

export default defineConfig({
  testDir: './tests',
  timeout: 60 * 1000,
  expect: {
    timeout: 10 * 1000,
  },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // some QA environments (e.g. ngcom.qa.amway.co.jp) respond unevenly and pages sometimes render slowly after login,
  // so local runs also retry once to reduce the effect of occasional failures.
  retries: process.env.CI ? 2 : 1,
  workers: process.env.CI ? 1 : undefined,
  reporter: [
    ['html', { open: 'never' }],
    ['list'],
  ],
  use: {
    // base address of the target system, BASE_URL from .env
    baseURL: process.env.BASE_URL || 'https://admin-qa.jp-preprod.ngcom.amway.net',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15 * 1000,
    navigationTimeout: 30 * 1000,
    ignoreHTTPSErrors: true,
    // for demos: the environment variable SLOWMO (ms) slows every browser action down, to watch with --headed;
    // 0 when not set, so normal runs are not affected
    launchOptions: {
      slowMo: Number(process.env.SLOWMO) || 0,
    },
  },
  projects: [
    // NGCOM login setup: logs in only once and saves the storageState (see tests/ngcom.setup.ts)
    {
      name: 'ngcom-setup',
      testMatch: /ngcom\.setup\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    // Admin Portal login setup: Azure AD + Authenticator MFA must be approved by a person,
    // so it runs in a headed browser and saves the storageState after one login (see tests/admin.setup.ts)
    {
      name: 'admin-setup',
      testMatch: /admin\.setup\.ts/,
      use: { ...devices['Desktop Chrome'], headless: false },
    },
    // non-NGCOM tests that need no saved login state
    {
      name: 'chromium',
      testIgnore: [
        /NGCOM-.*\.spec\.ts/,
        /EVN-141\.spec\.ts/,
        /EVN-64\.spec\.ts/,
        /EVN-426\.spec\.ts/,
        /EVN-479\.spec\.ts/,
        /EVN-T205\.spec\.ts/,
        /Admin-Room-Management\.spec\.ts/,
        /Admin-Combine-Room-Management\.spec\.ts/,
      ],
      use: { ...devices['Desktop Chrome'] },
    },
    // Admin Portal tests (EVN-141 / EVN-64 / EVN-426 / EVN-479 / EVN-T205 / Room Management / Combine Room Management):
    // reuse the login state saved by admin-setup, so MFA is not needed every time
    // (EVN-T205 moved here on 2026-12-17: the scripted Azure AD password login now stops at the FIDO MFA step)
    {
      name: 'chromium-admin',
      testMatch: [
        /EVN-141\.spec\.ts/,
        /EVN-64\.spec\.ts/,
        /EVN-426\.spec\.ts/,
        /EVN-479\.spec\.ts/,
        /EVN-T205\.spec\.ts/,
        /Admin-Room-Management\.spec\.ts/,
        /Admin-Combine-Room-Management\.spec\.ts/,
      ],
      dependencies: ['admin-setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: ADMIN_AUTH_FILE,
      },
    },
    // NGCOM tests: reuse the login state saved by ngcom-setup, so each test does not log in again
    {
      name: 'chromium-ngcom',
      testMatch: /NGCOM-.*\.spec\.ts/,
      dependencies: ['ngcom-setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: NGCOM_AUTH_FILE,
      },
    },
  ],
});
