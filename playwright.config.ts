import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';
import * as path from 'path';

// 加载 .env 文件中的环境变量(账号、密码、BASE_URL 等)
dotenv.config({ path: path.resolve(__dirname, '.env') });

export default defineConfig({
  testDir: './tests',
  timeout: 60 * 1000,
  expect: {
    timeout: 10 * 1000,
  },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // 部分 QA 环境(如 ngcom.qa.amway.co.jp)响应速度不稳定,登录后页面渲染偶尔较慢,
  // 本地调试时也开启 1 次重试以降低偶发性失败对结果的影响。
  retries: process.env.CI ? 2 : 1,
  workers: process.env.CI ? 1 : undefined,
  reporter: [
    ['html', { open: 'never' }],
    ['list'],
  ],
  use: {
    // 目标系统基础地址,来自 .env 中的 BASE_URL
    baseURL: process.env.BASE_URL || 'https://admin-qa.jp-preprod.amway.net',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15 * 1000,
    navigationTimeout: 30 * 1000,
    ignoreHTTPSErrors: true,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
