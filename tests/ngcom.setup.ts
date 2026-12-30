import { test as setup } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { ngcomLoginAndNavigate, NGCOM_AUTH_FILE } from '../utils/ngcomLogin';

/**
 * NGCOM login state setup (setup project).
 *
 * Logs in only once before all NGCOM tests and saves the cookies / localStorage
 * to NGCOM_AUTH_FILE, reused through storageState by the chromium-ngcom project of playwright.config.ts,
 * so each test does not log in again (slow and unstable on QA).
 */
// Login entry: ABO site top page /business/events/ (after login it also shows the 部屋を予約 / 予約一覧 / 施設 tabs)
const NGCOM_ENTRY_URL =
  process.env.NGCOM_ENTRY_URL || 'https://ngcom.qa.amway.co.jp/business/events/';

setup('NGCOM: log in and save the login state', async ({ page }) => {
  // the QA login is slow and may need a retry: give the setup a longer timeout
  setup.setTimeout(3 * 60 * 1000);

  await ngcomLoginAndNavigate(page, NGCOM_ENTRY_URL, { maxAttempts: 3 });

  fs.mkdirSync(path.dirname(NGCOM_AUTH_FILE), { recursive: true });
  await page.context().storageState({ path: NGCOM_AUTH_FILE });
});
