import { expect, Locator, Page } from '@playwright/test';

/**
 * ABO Portal(NGCOM)页面对象的公共基类。
 * 提供 testid 定位和 Tealium GDPR 同意弹窗的处理(弹窗会拦截点击,已确认会挡住日期选择器的「適用」按钮)。
 */
export abstract class AboBasePage {
  constructor(protected readonly page: Page) {}

  /** 按 data-testid 定位;传入 root 时在 root 范围内查找 */
  protected tid(testId: string, root: Page | Locator = this.page): Locator {
    return root.getByTestId(testId);
  }

  /**
   * Tealium 同意弹窗(#__tealiumGDPRecModal)出现时直接从 DOM 移除。
   * 用 addLocatorHandler 注册,弹窗在任意操作前出现都会被自动处理(与 NGCOM-BookAndPay 的做法一致)。
   */
  static async dismissConsentOverlay(page: Page): Promise<void> {
    await page.addLocatorHandler(page.locator('#__tealiumGDPRecModal #cp-modal'), async () => {
      await page.locator('#__tealiumGDPRecModal').evaluate((el) => el.remove());
    });
  }

  /** 从 "N 件" 文本中解析数量 */
  protected static parseCount(text: string): number {
    const m = /(\d+)\s*件/.exec(text);
    if (!m) throw new Error(`Cannot read the result count from "${text}"`);
    return Number(m[1]);
  }

  /** 等待元素可见的通用超时(QA 环境偏慢) */
  protected static readonly TIMEOUT = 30 * 1000;

  protected async expectVisible(locator: Locator, timeout = AboBasePage.TIMEOUT): Promise<void> {
    await expect(locator).toBeVisible({ timeout });
  }
}
