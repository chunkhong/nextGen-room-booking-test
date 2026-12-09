import { test, expect } from '@playwright/test';

/**
 * Local fixture used only to verify that cancelling a run leaves no browser behind.
 * - Starts a local headless browser; EVERY network request is aborted, the page is built with setContent.
 * - Keeps the browser open for up to 90 seconds so the run can be cancelled from the Dashboard.
 */
test.describe('Dashboard self-test: browser kept open (cancel test)', () => {
  test('keeps a local browser open until cancelled', async ({ page }) => {
    test.setTimeout(120_000);
    await page.route('**/*', (route) => route.abort());
    await page.setContent('<main style="font:24px sans-serif;padding:40px"><h1>Waiting to be cancelled</h1></main>');
    await expect(page.getByRole('heading')).toBeVisible();
    for (let i = 1; i <= 90; i++) {
      console.log(`selftest: browser still open (${i}s)`);
      await page.waitForTimeout(1_000);
    }
  });
});
