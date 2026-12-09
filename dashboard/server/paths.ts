import { existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Path conventions. Every path is decided by the server; nothing is taken from requests.
 *   dashboard/server/paths.ts -> project root = parent of dashboard/
 *   Module source            = <project root>/tests
 *   Playwright config        = <project root>/playwright.config.ts (parsed statically, never executed by the Dashboard)
 */
const serverDir = path.dirname(fileURLToPath(import.meta.url));

export const DASHBOARD_DIR = path.resolve(serverDir, '..');
export const PROJECT_ROOT = path.resolve(DASHBOARD_DIR, '..');
export const TESTS_DIR = path.join(PROJECT_ROOT, 'tests');
export const CONFIG_FILE = path.join(PROJECT_ROOT, 'playwright.config.ts');

/** Dashboard-owned data (run history, per-run reports). Git-ignored. */
export const DATA_DIR = path.join(DASHBOARD_DIR, 'data');
export const RUN_ARTIFACTS_DIR = path.join(DATA_DIR, 'runs');

/** Isolated self-test project (own config, own fixtures). */
export const SELFTEST_DIR = path.join(DASHBOARD_DIR, 'selftest');
export const SELFTEST_CONFIG = path.join(SELFTEST_DIR, 'playwright.selftest.config.ts');
export const SELFTEST_FIXTURES_DIR = path.join(SELFTEST_DIR, 'fixtures');
export const MOCK_PROCESS = path.join(SELFTEST_DIR, 'mock-process.mjs');

/** Custom structured reporter used for every executed run. */
export const REPORTER_FILE = path.join(serverDir, 'execution', 'ndjsonReporter.mjs');

/** Installed Playwright CLI (fixed location, project dependency). */
export const PLAYWRIGHT_CLI = path.join(PROJECT_ROOT, 'node_modules', '@playwright', 'test', 'cli.js');

export function assertProjectLayout(): void {
  if (!existsSync(CONFIG_FILE)) {
    throw new Error(`playwright.config.ts not found at ${CONFIG_FILE}`);
  }
  if (!existsSync(TESTS_DIR) || !statSync(TESTS_DIR).isDirectory()) {
    throw new Error(`tests directory not found at ${TESTS_DIR}`);
  }
}

/** POSIX path relative to the project root, e.g. tests/EVN-141.spec.ts */
export function toProjectRelative(absPath: string): string {
  return path.relative(PROJECT_ROOT, absPath).split(path.sep).join('/');
}

/** True if `child` (after resolving symlinks) is strictly inside `parent`. */
export function isStrictlyInside(parent: string, child: string): boolean {
  const root = realpathSync(parent);
  const real = realpathSync(child);
  const rel = path.relative(root, real);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** The real path (after resolving symlinks) must be inside tests/ */
export function isInsideTestsDir(absPath: string): boolean {
  return isStrictlyInside(TESTS_DIR, absPath);
}

