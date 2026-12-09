import { defineConfig } from '@playwright/test';

/**
 * Dashboard execution-engine self-test configuration.
 *
 * Isolation rules (do not relax):
 *  - This config is passed explicitly with --config, so the project root playwright.config.ts
 *    (and the dotenv loading inside it) is never evaluated.
 *  - testDir is limited to dashboard/selftest/fixtures; no Amway test file can be matched.
 *  - The fixtures never use the network: most never launch a browser; the artifacts / browser-hang
 *    fixtures launch a local headless Chromium, abort every request and build the page with setContent.
 *  - No reporter or outputDir is configured here: the Dashboard backend passes --reporter and
 *    --output on the command line so every run writes into its own dashboard/data/runs/<id>/ folder.
 */
export default defineConfig({
  testDir: './fixtures',
  testMatch: /.*\.selftest\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 15_000,
  use: { headless: true, offline: true },
  projects: [{ name: 'dashboard-selftest' }],
});
