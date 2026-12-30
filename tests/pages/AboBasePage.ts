import { expect, Locator, Page } from '@playwright/test';

/**
 * Common base class of the ABO Portal (NGCOM) page objects.
 * Provides testid locators and handles the Tealium GDPR consent dialog (it blocks clicks; confirmed to cover the 「適用」 button of the date picker).
 */
export abstract class AboBasePage {
  constructor(protected readonly page: Page) {}

  /** Locate by data-testid; with root, search inside root */
  protected tid(testId: string, root: Page | Locator = this.page): Locator {
    return root.getByTestId(testId);
  }

  /**
   * Remove the Tealium consent dialog (#__tealiumGDPRecModal) from the DOM when it appears.
   * Registered with addLocatorHandler, so it is handled whenever it appears before an action (same as NGCOM-BookAndPay).
   */
  static async dismissConsentOverlay(page: Page): Promise<void> {
    await page.addLocatorHandler(page.locator('#__tealiumGDPRecModal #cp-modal'), async () => {
      await page.locator('#__tealiumGDPRecModal').evaluate((el) => el.remove());
    });
  }

  /** Parse the number from an "N 件" text */
  protected static parseCount(text: string): number {
    const m = /(\d+)\s*件/.exec(text);
    if (!m) throw new Error(`Cannot read the result count from "${text}"`);
    return Number(m[1]);
  }

  /** Common timeout for waiting until an element is visible (QA is slow) */
  protected static readonly TIMEOUT = 30 * 1000;

  protected async expectVisible(locator: Locator, timeout = AboBasePage.TIMEOUT): Promise<void> {
    await expect(locator).toBeVisible({ timeout });
  }
}
