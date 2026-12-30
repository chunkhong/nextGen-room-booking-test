import { Page } from '@playwright/test';
import * as path from 'path';

/**
 * Path of the NGCOM login state (storageState) file.
 * Written once by tests/ngcom.setup.ts and reused by the NGCOM test projects,
 * so each case does not have to log in again. Contains session credentials; excluded in .gitignore.
 */
export const NGCOM_AUTH_FILE = path.join(__dirname, '..', 'playwright', '.auth', 'ngcom.json');

export interface NgcomLoginOptions {
  /** Max number of "open target page -> log in if needed" attempts, default 2 */
  maxAttempts?: number;
  /** Account to log in with; default NGCOM_USERNAME / NGCOM_PASSWORD from .env */
  credentials?: { username: string; password: string };
}

/**
 * Login helper for the NGCOM (ngcom.qa.amway.co.jp) site
 *
 * The site uses its own login form (not Azure AD SSO):
 *   1. The first visit to a business page (e.g. Room Booking) shows an "Unauthorized access" page;
 *      click "Log in" to go to the real login page;
 *   2. The login page (Japanese UI) has textbox "メールアドレス" (email) and
 *      textbox "パスワード" (password); submit with button "ログイン";
 *   3. After login it returns to the target page, but a blocking
 *      "更新料が支払われていません" (renewal fee unpaid) dialog may appear and must be closed first.
 *
 * Robustness:
 *   - If the session is reused via storageState, the business tabs show directly and no login happens;
 *   - QA sometimes returns to the "Unauthorized access" page after submitting; the target page is then
 *     reopened and the full login is repeated (up to maxAttempts), instead of reloading and timing out.
 *
 * @param page Playwright Page object
 * @param targetUrl page expected after a successful login (Room Booking page)
 * @param options optional settings, see NgcomLoginOptions
 */
export async function ngcomLoginAndNavigate(
  page: Page,
  targetUrl: string,
  options: NgcomLoginOptions = {}
): Promise<void> {
  const username = options.credentials?.username || process.env.NGCOM_USERNAME;
  const password = options.credentials?.password || process.env.NGCOM_PASSWORD;

  if (!username || !password) {
    throw new Error(
      'NGCOM username or password not found; check NGCOM_USERNAME / NGCOM_PASSWORD in the .env file.'
    );
  }

  const maxAttempts = options.maxAttempts ?? 2;

  const businessTab = page.getByRole('tab').first();
  // The "Unauthorized access" page button is "Log in" or, since 2026-11 on QA, Japanese 「ログイン」
  // (page text: アクセスの権限がありません). The login FORM submit is also 「ログイン」, so step 1 only clicks it
  // while the email field is not shown.
  const logInBtn = page
    .getByRole('button', { name: /^(log in|ログイン)$/i })
    .or(page.getByRole('link', { name: /^(log in|ログイン)$/i }))
    .first();
  const emailInput = page.getByRole('textbox', { name: 'メールアドレス' }).first();

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });

    // Wait for one of three states: logged in (business tab) / blocking page (Log in) / login form
    await businessTab
      .or(logInBtn)
      .or(emailInput)
      .first()
      .waitFor({ state: 'visible', timeout: 20000 })
      .catch(() => {});

    // Already logged in (e.g. storageState worked), no login needed
    if (await businessTab.isVisible()) break;

    // Step 1: "Unauthorized access" page -> click Log in to reach the login form
    if (!(await emailInput.isVisible()) && (await logInBtn.isVisible())) {
      await logInBtn.click();
      await emailInput.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    }

    // Step 2: login form -> fill email and password and submit
    if (await emailInput.isVisible()) {
      await emailInput.fill(username);
      await page.getByRole('textbox', { name: 'パスワード' }).first().fill(password);
      await page.getByRole('button', { name: /^ログイン$/ }).first().click();
    }

    // Step 3: wait to be back on the business page (any tab in the tablist appears)
    const loggedIn = await businessTab
      .waitFor({ state: 'visible', timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    if (loggedIn) break;

    if (attempt === maxAttempts) {
      throw new Error(
        `NGCOM login did not reach the business page after ${maxAttempts} attempts (current URL: ${page.url()}); ` +
          'check the credentials or whether the QA environment is available.'
      );
    }
    // Otherwise try again: reopen the target page; if it shows the blocking page, log in fully again
  }

  // Step 4: close the "更新料が支払われていません" (renewal fee unpaid) blocking dialog if it appears
  await closeBlockingDialogIfPresent(page);
}

/**
 * Close any blocking dialog on the page (e.g. the renewal fee notice).
 * Returns without error if there is no dialog.
 */
export async function closeBlockingDialogIfPresent(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const dialog = page.getByRole('dialog');
    const dialogCount = await dialog.count();
    if (dialogCount === 0) return;

    const closeBtn = dialog
      .getByRole('button', { name: /close|閉じる|×|✕/i })
      .or(dialog.locator('[class*="close" i]'))
      .first();
    if (await closeBtn.count()) {
      await closeBtn.click({ timeout: 5000 }).catch(() => {});
    }
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(800);
  }
}

/**
 * Click the given tab in the top tablist.
 * The page is in Japanese; tab names (confirmed from the accessibility snapshot) are:
 * 部屋を予約 (Book a Room) / 予約一覧 (My Bookings) / 施設 (Facilities).
 * Note: the accessible names start with a space from the icon (e.g. " 部屋を予約"); getByRole's default substring match still works.
 */
export async function switchToTab(page: Page, tabName: string): Promise<void> {
  const tab = page.getByRole('tab', { name: tabName }).first();

  const isVisible = await tab
    .waitFor({ state: 'visible', timeout: 20000 })
    .then(() => true)
    .catch(() => false);

  // QA can be slow and the tab may not be rendered yet: wait once more as a fallback
  if (!isVisible) {
    await tab.waitFor({ state: 'visible', timeout: 20000 });
  }

  // The blocking dialog may appear late: try closing it once more before clicking
  await closeBlockingDialogIfPresent(page);
  await tab.click({ force: true });
  await page.waitForTimeout(1500);
}
