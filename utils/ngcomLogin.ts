import { Page } from '@playwright/test';

/**
 * NGCOM (ngcom.qa.amway.co.jp) 站点登录辅助函数
 *
 * 该系统的登录流程为站点自有登录表单(非 Azure AD SSO):
 *   1. 首次访问业务页面(如 Room Booking)会展示 "Unauthorized access" 拦截页,
 *      需点击 "Log in" 按钮跳转至真正的登录页;
 *   2. 登录页(日语界面)包含 textbox "メールアドレス"(邮箱)与
 *      textbox "パスワード"(密码),点击 button "ログイン" 提交;
 *   3. 登录成功后跳转回原目标页面,但可能弹出
 *      "更新料が支払われていません"(会员费未缴)阻塞对话框,需先关闭。
 *
 * 时序说明: 该流程在多次实测中稳定复现,关键步骤之间保留固定等待时间,
 * 避免过早检测导致误判元素不存在。
 *
 * @param page Playwright Page 对象
 * @param targetUrl 登录成功后期望到达的目标页面地址(Room Booking 页面)
 */
export async function ngcomLoginAndNavigate(page: Page, targetUrl: string): Promise<void> {
  const username = process.env.NGCOM_USERNAME;
  const password = process.env.NGCOM_PASSWORD;

  if (!username || !password) {
    throw new Error(
      '未找到 NGCOM 登录账号或密码,请检查 .env 文件中的 NGCOM_USERNAME / NGCOM_PASSWORD 是否已正确配置。'
    );
  }

  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);

  // Step 1: 若出现 "Unauthorized access" 拦截页,点击 Log in 跳转到登录页
  const logInBtn = page
    .getByRole('button', { name: /^log in$/i })
    .or(page.getByRole('link', { name: /^log in$/i }))
    .first();
  if (await logInBtn.count()) {
    await logInBtn.click();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(2000);
  }

  // Step 2: 若处于登录表单页,填写邮箱密码并提交
  const emailInput = page.getByRole('textbox', { name: 'メールアドレス' }).first();
  if (await emailInput.count()) {
    await emailInput.waitFor({ state: 'visible', timeout: 15000 });
    await emailInput.fill(username);

    const passwordInput = page.getByRole('textbox', { name: 'パスワード' }).first();
    await passwordInput.fill(password);

    const loginSubmitBtn = page.getByRole('button', { name: /^ログイン$/ }).first();
    await loginSubmitBtn.click();

    await page.waitForLoadState('domcontentloaded').catch(() => {});
    await page.waitForTimeout(4000);
  }

  await page.waitForLoadState('domcontentloaded');

  // Step 3: 等待页面真正渲染出业务内容(以 tablist 中任一 tab 出现为标志)。
  // QA 环境响应速度不稳定,若首次等待超时,重新导航一次目标页面兜底重试。
  const anyTabVisible = await page
    .getByRole('tab')
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false);

  if (!anyTabVisible) {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
    await page.getByRole('tab').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  }

  // Step 4: 关闭可能出现的 "更新料が支払われていません"(会员费未缴)阻塞对话框
  await closeBlockingDialogIfPresent(page);
}

/**
 * 关闭页面上可能出现的阻塞性对话框(如会员费未缴提示)。
 * 若不存在对话框,直接返回,不抛出异常。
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
 * 点击顶部 tablist 中的指定 tab。
 * 页面语言为日语,tab 名称固定为: 会場予約(Book a Room) / 予約一覧(My Bookings) / 施設(Facilities)。
 */
export async function switchToTab(page: Page, tabName: string): Promise<void> {
  const tab = page.getByRole('tab', { name: tabName }).first();

  const isVisible = await tab
    .waitFor({ state: 'visible', timeout: 20000 })
    .then(() => true)
    .catch(() => false);

  // QA 环境偏慢时,tab 可能尚未渲染,重新等待一次兜底
  if (!isVisible) {
    await tab.waitFor({ state: 'visible', timeout: 20000 });
  }

  // 阻塞对话框可能延迟出现,点击前再兜底关闭一次
  await closeBlockingDialogIfPresent(page);
  await tab.click({ force: true });
  await page.waitForTimeout(1500);
}
