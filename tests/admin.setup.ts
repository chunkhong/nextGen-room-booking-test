import { test as setup, Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { ADMIN_AUTH_FILE } from '../utils/adminAuth';

/**
 * Admin Portal login state setup (setup project).
 *
 * The Admin Portal uses Azure AD SSO and the account has Microsoft Authenticator number-matching MFA,
 * which a script cannot approve. Therefore:
 *   1. If ADMIN_AUTH_FILE exists and the session is still valid, reuse it without logging in;
 *   2. Otherwise, in a headed browser (headless: false, see playwright.config.ts) fill in the credentials,
 *      then wait for a person to enter the displayed number in the Authenticator app (up to ADMIN_MFA_WAIT_MS);
 *      if auto-fill fails, the login can also be completed manually in the opened browser;
 *   3. After login, save cookies / localStorage to ADMIN_AUTH_FILE for the chromium-admin project.
 */
const FACILITY_BOOKING_URL =
  process.env.FACILITY_BOOKING_URL ||
  'https://admin-qa.jp-preprod.ngcom.amway.net/en-us/affiliate/booking?tab=facilities';

// Max time to wait for manual MFA approval
const ADMIN_MFA_WAIT_MS = 5 * 60 * 1000;

setup('Admin Portal login and save session state', async ({ browser }) => {
  setup.setTimeout(ADMIN_MFA_WAIT_MS + 2 * 60 * 1000);

  // 1. If a saved session exists, check that it is still valid
  if (fs.existsSync(ADMIN_AUTH_FILE)) {
    const context = await browser.newContext({ storageState: ADMIN_AUTH_FILE });
    const page = await context.newPage();
    const valid = await isLoggedIn(page);
    if (valid) {
      // Save again to refresh it and extend reuse
      await context.storageState({ path: ADMIN_AUTH_FILE });
      await context.close();
      console.log('[admin-setup] Reusing the saved Admin session');
      return;
    }
    await context.close();
    console.log('[admin-setup] The saved Admin session has expired, logging in again');
  }

  // 2. Log in again (requires manual MFA approval)
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(FACILITY_BOOKING_URL, { waitUntil: 'domcontentloaded' });

  await fillMicrosoftCredentials(page).catch((e) => {
    console.log(`[admin-setup] Auto-filling credentials failed, please complete the login in the browser: ${String(e)}`);
  });

  // Print the MFA number so it is visible in the console
  const mfaNumber = page.locator('#idRichContext_DisplaySign');
  if (await mfaNumber.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false)) {
    console.log(`[admin-setup] Enter this number in the Authenticator app: ${(await mfaNumber.innerText()).trim()}`);
  } else {
    console.log('[admin-setup] Please complete the login / MFA approval in the opened browser');
  }

  // 3. Wait for MFA approval, handling the "Stay signed in?" prompt automatically
  const deadline = Date.now() + ADMIN_MFA_WAIT_MS;
  while (Date.now() < deadline) {
    const url = new URL(page.url());
    if (url.hostname === new URL(FACILITY_BOOKING_URL).hostname && !/login|signin/i.test(url.pathname)) {
      break;
    }
    const staySignedIn = page.locator('#KmsiCheckboxField, #idBtn_Back').first();
    if (await staySignedIn.isVisible().catch(() => false)) {
      await page.locator('#idSIButton9').click().catch(() => {});
    }
    await page.waitForTimeout(1000);
  }

  // After login, make sure the business page is reachable
  await page.waitForURL((u) => u.href.includes('booking'), { timeout: 30000 }).catch(async () => {
    await page.goto(FACILITY_BOOKING_URL, { waitUntil: 'domcontentloaded' });
  });
  if (/login\.microsoftonline\.com/.test(page.url())) {
    throw new Error(
      `Admin Portal login not completed (current URL: ${page.url()}); approve MFA within ${ADMIN_MFA_WAIT_MS / 1000}s and retry.`
    );
  }

  fs.mkdirSync(path.dirname(ADMIN_AUTH_FILE), { recursive: true });
  await context.storageState({ path: ADMIN_AUTH_FILE });
  await context.close();
  console.log('[admin-setup] Admin session saved');
});

/**
 * Open the target page and check that it was not redirected to the Azure AD login page
 */
async function isLoggedIn(page: Page): Promise<boolean> {
  await page.goto(FACILITY_BOOKING_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
  // Wait for a possible OAuth redirect
  await page
    .waitForURL(/login\.microsoftonline\.com/, { timeout: 15000 })
    .catch(() => {});
  return !/login\.microsoftonline\.com|\/login/.test(page.url());
}

/**
 * Auto-fill email and password on the Azure AD login page (same selectors as utils/login.ts);
 * the MFA step is completed manually
 */
async function fillMicrosoftCredentials(page: Page): Promise<void> {
  const username = process.env.TEST_USERNAME;
  const password = process.env.TEST_PASSWORD;
  if (!username || !password) {
    throw new Error('TEST_USERNAME / TEST_PASSWORD not found, please check the .env configuration');
  }

  const emailInput = page.locator('input[type="email"], input[name="loginfmt"]').first();
  await emailInput.waitFor({ state: 'visible', timeout: 20000 });
  await emailInput.fill(username);
  await page.locator('#idSIButton9').click();

  const passwordInput = page.locator('input[type="password"], input[name="passwd"]').first();
  await passwordInput.waitFor({ state: 'visible', timeout: 20000 });
  // Wait for the password page transition to finish so page scripts do not clear the input
  await page.waitForTimeout(1500);
  await passwordInput.click();
  // Type with real key presses (Azure AD may not register a value set directly by fill())
  await passwordInput.pressSequentially(password, { delay: 80 });
  await page.waitForTimeout(500);
  await passwordInput.press('Enter');

  // On a wrong password Azure AD shows #passwordError; report it early instead of waiting for MFA
  const passwordError = page.locator('#passwordError');
  if (await passwordError.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)) {
    throw new Error(`Azure AD error: ${(await passwordError.innerText()).trim()}`);
  }
}
