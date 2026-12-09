import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  MOCK_PROCESS,
  PLAYWRIGHT_CLI,
  PROJECT_ROOT,
  REPORTER_FILE,
  RUN_ARTIFACTS_DIR,
  SELFTEST_CONFIG,
  SELFTEST_DIR,
  SELFTEST_FIXTURES_DIR,
  isInsideTestsDir,
  isStrictlyInside,
} from '../paths';
import { MOCK_BEHAVIOURS } from './selfTests';

/**
 * A launch plan describes one child process. Plans are only created by launchPlans.ts
 * and are re-validated by validateArgs() immediately before spawning.
 */
export interface LaunchPlan {
  kind: 'playwright' | 'mock';
  executable: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  /** NDJSON report path; null for mock processes */
  reportFile: string | null;
  /** For display only; never executed as a string */
  display: string;
  file: string;
  projects: string[];
}

const PROJECT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const FIXED_FLAGS = new Set(['test', '--workers=1', '--retries=0']);
/** Built-in "list" reporter for live human-readable output + the Dashboard NDJSON reporter */
export const REPORTER_ARG = `--reporter=list,${REPORTER_FILE}`;

/** Throws if any argument does not match the server-generated shape. */
export function validateArgs(plan: LaunchPlan, allowedProjects: readonly string[]): void {
  if (plan.executable !== process.execPath) throw new Error('Executable must be the current Node binary');
  if (plan.cwd !== SELFTEST_DIR && plan.cwd !== PROJECT_ROOT) throw new Error('Working directory not allowed');
  const [script, ...rest] = plan.args;

  if (plan.kind === 'mock') {
    if (script !== MOCK_PROCESS) throw new Error('Mock script path mismatch');
    if (rest.length !== 1 || !(MOCK_BEHAVIOURS as readonly string[]).includes(rest[0])) {
      throw new Error('Mock behaviour not allowed');
    }
    return;
  }

  if (script !== PLAYWRIGHT_CLI) throw new Error('Playwright CLI path mismatch');
  let positional = 0;
  for (const a of rest) {
    if (FIXED_FLAGS.has(a) || a === REPORTER_ARG) continue;
    if (a.startsWith('--config=')) {
      if (a !== `--config=${SELFTEST_CONFIG}` || plan.cwd !== SELFTEST_DIR) {
        throw new Error('Only the self-test config may be passed explicitly');
      }
      continue;
    }
    if (a.startsWith('--output=')) {
      const rel = path.relative(RUN_ARTIFACTS_DIR, path.resolve(a.slice('--output='.length)));
      if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error('Output directory must be inside dashboard/data/runs');
      }
      continue;
    }
    if (a.startsWith('--project=')) {
      const name = a.slice('--project='.length);
      if (!PROJECT_NAME_RE.test(name) || !allowedProjects.includes(name)) throw new Error(`Project not allowed: ${name}`);
      continue;
    }
    if (a.startsWith('-')) throw new Error(`Unexpected flag: ${a}`);
    positional++;
    // File filters are POSIX relative paths only (Playwright interprets them as regular expressions)
    if (!/^[A-Za-z0-9._/-]+$/.test(a) || a.includes('..') || a.startsWith('/')) {
      throw new Error(`Test file argument has an unexpected format: ${a}`);
    }
    const abs = path.resolve(plan.cwd, a);
    if (!existsSync(abs)) throw new Error(`Test file not found: ${a}`);
    const inside = plan.cwd === SELFTEST_DIR ? isStrictlyInside(SELFTEST_FIXTURES_DIR, abs) : isInsideTestsDir(abs);
    if (!inside) throw new Error(`Test file outside the allowed directory: ${a}`);
  }
  if (positional !== 1) throw new Error('Exactly one test file must be specified');
  if (!rest.includes(REPORTER_ARG)) throw new Error('The Dashboard reporters must be used');
  if (plan.cwd === SELFTEST_DIR && !rest.includes(`--config=${SELFTEST_CONFIG}`)) {
    throw new Error('Self-test runs must use the isolated self-test config');
  }
}
