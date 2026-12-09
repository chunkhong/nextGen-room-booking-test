import { test as setup } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { ngcomLoginAndNavigate, NGCOM_AUTH_FILE } from '../utils/ngcomLogin';

/**
 * NGCOM 登录态初始化(setup 项目)。
 *
 * 在所有 NGCOM 用例执行前只登录一次,并把登录后的 cookies / localStorage
 * 保存到 NGCOM_AUTH_FILE,供 playwright.config.ts 中的 chromium-ngcom 项目
 * 通过 storageState 复用,避免每个用例都重新登录(耗时且在 QA 环境不稳定)。
 */
// 登录入口: ABO 网站首页 /business/events/(登录后同样显示 部屋を予約 / 予約一覧 / 施設 tab)
const NGCOM_ENTRY_URL =
  process.env.NGCOM_ENTRY_URL || 'https://ngcom.qa.amway.co.jp/business/events/';

setup('NGCOM 登录并保存登录状态', async ({ page }) => {
  // QA 环境登录偏慢,且可能需要重试登录,给 setup 更宽松的超时
  setup.setTimeout(3 * 60 * 1000);

  await ngcomLoginAndNavigate(page, NGCOM_ENTRY_URL, { maxAttempts: 3 });

  fs.mkdirSync(path.dirname(NGCOM_AUTH_FILE), { recursive: true });
  await page.context().storageState({ path: NGCOM_AUTH_FILE });
});
