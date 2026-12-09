import { test, expect } from '@playwright/test';

/**
 * Harmless local fixture used only to verify the Dashboard execution engine.
 * - No browser, no `page`, no network access, no file writes.
 * - All tests are expected to pass.
 */
test.describe('Dashboard self-test: passing fixture', () => {
  test('arithmetic works', () => {
    expect(1 + 1).toBe(2);
  });

  test('string formatting works', () => {
    expect(`run-${42}`).toBe('run-42');
  });

  test('arrays can be compared', () => {
    expect([3, 1, 2].sort()).toEqual([1, 2, 3]);
  });
});
