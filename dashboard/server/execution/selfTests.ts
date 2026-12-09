import { existsSync } from 'node:fs';
import type { SelfTestTarget } from '../../src/types/api';
import { MOCK_PROCESS, PLAYWRIGHT_CLI, REPORTER_FILE, SELFTEST_CONFIG } from '../paths';

/**
 * Fixed allowlist of self-test targets. In Phase One these are the ONLY things the
 * execution engine is allowed to launch. They live entirely in dashboard/selftest/,
 * never load the project root playwright.config.ts or .env, and never use the network.
 */
export interface SelfTestDef extends SelfTestTarget {
  /** playwright: fixture file inside selftest/fixtures; mock: behaviour keyword */
  entry: string;
}

export const MOCK_BEHAVIOURS = ['exit-0', 'exit-3', 'crash', 'hang'] as const;

const DEFS: readonly SelfTestDef[] = [
  {
    id: 'pw-pass',
    label: 'Playwright fixture: all passing',
    description: 'Runs 3 local Playwright tests that only compare values in memory.',
    kind: 'playwright',
    expected: 'Passed (3 passed)',
    timeoutMs: 120_000,
    entry: 'pass.selftest.ts',
  },
  {
    id: 'pw-mixed',
    label: 'Playwright fixture: mixed results',
    description: 'Runs 3 local Playwright tests: one passes, one fails on purpose, one is skipped.',
    kind: 'playwright',
    expected: 'Failed (1 passed, 1 failed, 1 skipped)',
    timeoutMs: 120_000,
    entry: 'mixed.selftest.ts',
  },
  {
    id: 'pw-skip',
    label: 'Playwright fixture: all skipped',
    description: 'Runs 1 local Playwright test that is skipped.',
    kind: 'playwright',
    expected: 'Skipped (1 skipped)',
    timeoutMs: 120_000,
    entry: 'skip.selftest.ts',
  },
  {
    id: 'mock-exit-0',
    label: 'Mock process: exit 0',
    description: 'Local Node process that prints a few lines and exits with code 0. It produces no test report.',
    kind: 'mock',
    expected: 'Error (exit code 0 but no structured test report)',
    timeoutMs: 10_000,
    entry: 'exit-0',
  },
  {
    id: 'mock-exit-3',
    label: 'Mock process: exit 3',
    description: 'Local Node process that exits with code 3.',
    kind: 'mock',
    expected: 'Error (exit code 3)',
    timeoutMs: 10_000,
    entry: 'exit-3',
  },
  {
    id: 'mock-crash',
    label: 'Mock process: crash',
    description: 'Local Node process that throws an uncaught error.',
    kind: 'mock',
    expected: 'Error (exit code 1)',
    timeoutMs: 10_000,
    entry: 'crash',
  },
  {
    id: 'mock-timeout',
    label: 'Mock process: timeout',
    description: 'Local Node process that never exits; the engine must kill it after 3 seconds.',
    kind: 'mock',
    expected: 'Error (timed out after 3s)',
    timeoutMs: 3_000,
    entry: 'hang',
  },
  {
    id: 'mock-hang',
    label: 'Mock process: long running (cancel test)',
    description: 'Local Node process that keeps running for up to 60 seconds. Use it to verify Cancel.',
    kind: 'mock',
    expected: 'Cancelled (after you press Cancel)',
    timeoutMs: 60_000,
    entry: 'hang',
  },
  {
    id: 'pw-artifacts',
    label: 'Playwright fixture: artifacts and redaction',
    description:
      'Opens a local headless browser (all network requests aborted), prints fake secrets and fails on purpose. Produces a screenshot, video, trace and a text attachment; the fake secrets must show as [REDACTED].',
    kind: 'playwright',
    expected: 'Failed (1 failed) with viewable artifacts and redacted output',
    timeoutMs: 120_000,
    entry: 'artifacts.selftest.ts',
  },
  {
    id: 'pw-browser-hang',
    label: 'Playwright fixture: browser kept open (cancel test)',
    description:
      'Opens a local headless browser (all network requests aborted) and keeps it open for 90 seconds. Press Cancel; the Dashboard must leave no browser process behind.',
    kind: 'playwright',
    expected: 'Cancelled with 0 remaining processes (after you press Cancel)',
    timeoutMs: 150_000,
    entry: 'browser-hang.selftest.ts',
  },
];

export function listSelfTestTargets(): SelfTestTarget[] {
  return DEFS.map(({ entry: _entry, ...t }) => t);
}

export function findSelfTestTarget(id: string): SelfTestDef | undefined {
  return DEFS.find((t) => t.id === id);
}

export function selfTestAvailable(): boolean {
  return [PLAYWRIGHT_CLI, SELFTEST_CONFIG, MOCK_PROCESS, REPORTER_FILE].every((p) => existsSync(p));
}
