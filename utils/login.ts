import { Page } from '@playwright/test';

/**
 * Login helper
 *
 * The system uses Microsoft Azure AD (login.microsoftonline.com) as the single sign-on (SSO) entry;
 * the login is the classic two-step form:
 *   1. enter the email / account -> click "Next"
 *   2. enter the password -> click "Sign in"
 *   3. a "Stay signed in?" prompt may appear -> click "Yes" (optional)
 *   4. after a successful login the browser is redirected back to the target page of the business system
 *
 * @param page Playwright Page object
 * @param targetUrl page expected after a successful login
 */
export async function loginAndNavigate(page: Page, targetUrl: string): Promise<void> {
  const username = process.env.TEST_USERNAME;
  const password = process.env.TEST_PASSWORD;

  if (!username || !password) {
    throw new Error(
      'Login account or password not found: check that TEST_USERNAME / TEST_PASSWORD are set in the .env file.'
    );
  }

  // 1. open the target page; without a login the system redirects to the Azure AD login page
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('domcontentloaded');

  // 2. check whether a login is needed
  const isOnLoginPage = await detectLoginPage(page);

  if (isOnLoginPage) {
    await performMicrosoftLogin(page, username, password);
  }

  // 3. after the login, wait for the final redirect back to the target page (may go through several OAuth redirects)
  await page
    .waitForURL(
      (url) => url.href.includes('booking') && url.href.includes('tab=facilities'),
      { timeout: 30000 }
    )
    .catch(async () => {
      // when it does not go to the target address by itself, navigate once as a fallback
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    });

  await page.waitForLoadState('domcontentloaded');
}

/**
 * Check whether the current page is a login page (including SSO login pages such as Microsoft Azure AD / Okta)
 */
async function detectLoginPage(page: Page): Promise<boolean> {
  const url = page.url();
  if (
    url.includes('/login') ||
    url.includes('/signin') ||
    url.includes('/sso') ||
    url.includes('login.microsoftonline.com') ||
    url.includes('okta')
  ) {
    return true;
  }

  // fallback: decide by the presence of an email / password input
  const emailOrPasswordInput = page.locator(
    'input[type="email"], input[name="loginfmt"], input[type="password"]'
  );
  try {
    await emailOrPasswordInput.first().waitFor({ state: 'visible', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Run the two-step Microsoft Azure AD login
 */
async function performMicrosoftLogin(page: Page, username: string, password: string): Promise<void> {
  // ---------- Step 1: enter the email / account ----------
  const emailInput = page
    .locator('input[type="email"], input[name="loginfmt"]')
    .or(page.getByLabel(/email|username|account|user name|账号|用户名/i))
    .first();

  await emailInput.waitFor({ state: 'visible', timeout: 15000 });
  await emailInput.fill(username);

  const nextButton = page
    .getByRole('button', { name: /^next$|下一步/i })
    .or(page.locator('#idSIButton9'))
    .first();
  await nextButton.click();

  // ---------- Step 2: enter the password ----------
  const passwordInput = page
    .locator('input[type="password"], input[name="passwd"]')
    .or(page.getByLabel(/password|密码/i))
    .first();

  await passwordInput.waitFor({ state: 'visible', timeout: 15000 });
  await passwordInput.fill(password);

  const signInButton = page
    .getByRole('button', { name: /sign in|登录|^next$/i })
    .or(page.locator('#idSIButton9'))
    .first();
  await signInButton.click();

  await page.waitForLoadState('domcontentloaded');

  // ---------- Step 3: handle a possible "Stay signed in?" prompt ----------
  const staySignedInYes = page
    .getByRole('button', { name: /^yes$|是/i })
    .or(page.locator('#idSIButton9'))
    .first();

  try {
    await staySignedInYes.waitFor({ state: 'visible', timeout: 5000 });
    await staySignedInYes.click();
  } catch {
    // the prompt did not appear: nothing to do
  }

  await page.waitForLoadState('domcontentloaded');
}
