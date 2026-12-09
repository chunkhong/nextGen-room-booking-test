import { test } from '@playwright/test';

/**
 * Harmless local fixture used only to verify the Dashboard execution engine.
 * - No browser, no `page`, no network access, no file writes.
 * - The single test is skipped, so the run result should be "skipped".
 */
test.describe('Dashboard self-test: skipped fixture', () => {
  test.skip('is skipped on purpose', () => {});
});
