import { Page } from '@playwright/test';

/**
 * 登录辅助函数
 *
 * 该系统使用 Microsoft Azure AD (login.microsoftonline.com) 作为单点登录(SSO)入口,
 * 登录流程为经典的两步式表单:
 *   1. 输入邮箱/账号 -> 点击 "Next"
 *   2. 输入密码 -> 点击 "Sign in"
 *   3. 可能出现 "Stay signed in?" 提示 -> 点击 "Yes"(可选)
 *   4. 登录成功后,浏览器会自动重定向回业务系统的目标页面
 *
 * @param page Playwright Page 对象
 * @param targetUrl 登录成功后期望到达的目标页面地址
 */
export async function loginAndNavigate(page: Page, targetUrl: string): Promise<void> {
  const username = process.env.TEST_USERNAME;
  const password = process.env.TEST_PASSWORD;

  if (!username || !password) {
    throw new Error(
      '未找到登录账号或密码,请检查 .env 文件中的 TEST_USERNAME / TEST_PASSWORD 是否已正确配置。'
    );
  }

  // 1. 打开目标页面,系统若未登录会自动重定向至 Azure AD 登录页
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('domcontentloaded');

  // 2. 判断是否需要登录
  const isOnLoginPage = await detectLoginPage(page);

  if (isOnLoginPage) {
    await performMicrosoftLogin(page, username, password);
  }

  // 3. 登录完成后,等待最终跳转回目标业务页面(可能经过多次 OAuth 重定向)
  await page
    .waitForURL(
      (url) => url.href.includes('booking') && url.href.includes('tab=facilities'),
      { timeout: 30000 }
    )
    .catch(async () => {
      // 若未自动跳转到目标地址,手动导航一次兜底
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    });

  await page.waitForLoadState('domcontentloaded');
}

/**
 * 检测当前页面是否处于登录页(包含 Microsoft Azure AD / Okta 等 SSO 登录页)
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

  // 兜底:通过是否存在邮箱/密码输入框判断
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
 * 执行 Microsoft Azure AD 两步式登录流程
 */
async function performMicrosoftLogin(page: Page, username: string, password: string): Promise<void> {
  // ---------- Step 1: 输入邮箱/账号 ----------
  const emailInput = page
    .locator('input[type="email"], input[name="loginfmt"]')
    .or(page.getByLabel(/email|username|账号|用户名/i))
    .first();

  await emailInput.waitFor({ state: 'visible', timeout: 15000 });
  await emailInput.fill(username);

  const nextButton = page
    .getByRole('button', { name: /^next$|下一步/i })
    .or(page.locator('#idSIButton9'))
    .first();
  await nextButton.click();

  // ---------- Step 2: 输入密码 ----------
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

  // ---------- Step 3: 处理可能出现的 "Stay signed in?" 提示 ----------
  const staySignedInYes = page
    .getByRole('button', { name: /^yes$|是/i })
    .or(page.locator('#idSIButton9'))
    .first();

  try {
    await staySignedInYes.waitFor({ state: 'visible', timeout: 5000 });
    await staySignedInYes.click();
  } catch {
    // 未出现该提示,直接忽略即可
  }

  await page.waitForLoadState('domcontentloaded');
}
