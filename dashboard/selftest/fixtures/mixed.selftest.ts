import { test, expect } from '@playwright/test';

/**
 * Harmless local fixture used only to verify the Dashboard execution engine.
 * - No browser, no `page`, no network access, no file writes.
 * - Produces a mix of results on purpose: 1 passed, 1 failed, 1 skipped.
 */
test.describe('Dashboard self-test: mixed fixture', () => {
  test('passes', () => {
    expect(true).toBe(true);
  });

  test('fails on purpose', () => {
    expect(2 + 2, 'intentional failure to verify failed-result collection').toBe(5);
  });

  test.skip('is skipped on purpose', () => {
    expect(true).toBe(true);
  });
});
