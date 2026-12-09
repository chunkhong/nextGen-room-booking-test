import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { NGCOM_AUTH_FILE } from './utils/ngcomLogin';
import { ADMIN_AUTH_FILE } from './utils/adminAuth';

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
    baseURL: process.env.BASE_URL || 'https://admin-qa.jp-preprod.ngcom.amway.net',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15 * 1000,
    navigationTimeout: 30 * 1000,
    ignoreHTTPSErrors: true,
    // 演示用: 设置环境变量 SLOWMO(毫秒)可让每个浏览器操作放慢,便于配合 --headed 实时观看;
    // 未设置时为 0,不影响正常运行
    launchOptions: {
      slowMo: Number(process.env.SLOWMO) || 0,
    },
  },
  projects: [
    // NGCOM 登录态初始化: 只登录一次并保存 storageState(见 tests/ngcom.setup.ts)
    {
      name: 'ngcom-setup',
      testMatch: /ngcom\.setup\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    // Admin Portal 登录态初始化: Azure AD + Authenticator MFA 需人工批准,
    // 因此以有界面浏览器运行,登录一次后保存 storageState(见 tests/admin.setup.ts)
    {
      name: 'admin-setup',
      testMatch: /admin\.setup\.ts/,
      use: { ...devices['Desktop Chrome'], headless: false },
    },
    // 非 NGCOM 用例(如 EVN-T205, Azure AD 登录),不依赖 NGCOM 登录态
    {
      name: 'chromium',
      testIgnore: [
        /NGCOM-.*\.spec\.ts/,
        /EVN-141\.spec\.ts/,
        /EVN-64\.spec\.ts/,
        /EVN-426\.spec\.ts/,
        /EVN-479\.spec\.ts/,
        /Admin-Room-Management\.spec\.ts/,
        /Admin-Combine-Room-Management\.spec\.ts/,
      ],
      use: { ...devices['Desktop Chrome'] },
    },
    // Admin Portal 用例(EVN-141 / EVN-64 / EVN-426 / EVN-479 / Room Management / Combine Room Management):
    // 复用 admin-setup 保存的登录态,避免每次都需批准 MFA
    {
      name: 'chromium-admin',
      testMatch: [
        /EVN-141\.spec\.ts/,
        /EVN-64\.spec\.ts/,
        /EVN-426\.spec\.ts/,
        /EVN-479\.spec\.ts/,
        /Admin-Room-Management\.spec\.ts/,
        /Admin-Combine-Room-Management\.spec\.ts/,
      ],
      dependencies: ['admin-setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: ADMIN_AUTH_FILE,
      },
    },
    // NGCOM 用例: 复用 ngcom-setup 保存的登录态,避免每个用例重复登录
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
