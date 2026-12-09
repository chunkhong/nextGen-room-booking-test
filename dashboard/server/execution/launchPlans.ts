import path from 'node:path';
import type { TestModule } from '../../src/types/index';
import {
  MOCK_PROCESS,
  PLAYWRIGHT_CLI,
  PROJECT_ROOT,
  SELFTEST_CONFIG,
  SELFTEST_DIR,
  SELFTEST_FIXTURES_DIR,
  toProjectRelative,
} from '../paths';
import type { SelfTestDef } from './selfTests';
import { REPORTER_ARG, validateArgs, type LaunchPlan } from './validateArgs';

/**
 * Launch plans: the ONLY place where child-process arguments are created.
 *  - Values come from server constants, the module registry and the statically parsed
 *    playwright.config.ts. Requests only ever supply an ID that is looked up server-side.
 *  - The executable is always process.execPath (no shell, no PATH lookup).
 */
export type { LaunchPlan } from './validateArgs';

function displayOf(args: string[], cwd: string): string {
  const rel = (p: string) => (path.isAbsolute(p) ? path.relative(cwd, p).split(path.sep).join('/') || '.' : p);
  const shown = args.map((a) => {
    const eq = a.indexOf('=');
    return a.startsWith('--') && eq > 0 ? `${a.slice(0, eq + 1)}${rel(a.slice(eq + 1))}` : rel(a);
  });
  return `node ${shown.join(' ')}   (cwd: ${toProjectRelative(cwd) || '.'})`;
}

function playwrightArgs(fileArg: string, projects: string[], artifactsDir: string, config?: string): string[] {
  return [
    PLAYWRIGHT_CLI,
    'test',
    ...(config ? [`--config=${config}`] : []),
    fileArg,
    ...projects.map((p) => `--project=${p}`),
    '--workers=1',
    '--retries=0',
    REPORTER_ARG,
    `--output=${path.join(artifactsDir, 'test-results')}`,
  ];
}

export function buildSelfTestPlan(def: SelfTestDef, artifactsDir: string): LaunchPlan {
  if (def.kind === 'mock') {
    const args = [MOCK_PROCESS, def.entry];
    const plan: LaunchPlan = {
      kind: 'mock',
      executable: process.execPath,
      args,
      cwd: SELFTEST_DIR,
      timeoutMs: def.timeoutMs,
      reportFile: null,
      display: displayOf(args, SELFTEST_DIR),
      file: toProjectRelative(MOCK_PROCESS),
      projects: [],
    };
    validateArgs(plan, []);
    return plan;
  }
  // Playwright treats positional file arguments as regular expressions: always use "/" so that
  // Windows back-slashes are not interpreted as regex escapes.
  const args = playwrightArgs(`fixtures/${def.entry}`, ['dashboard-selftest'], artifactsDir, SELFTEST_CONFIG);
  const plan: LaunchPlan = {
    kind: 'playwright',
    executable: process.execPath,
    args,
    cwd: SELFTEST_DIR,
    timeoutMs: def.timeoutMs,
    reportFile: path.join(artifactsDir, 'report.ndjson'),
    display: displayOf(args, SELFTEST_DIR),
    file: toProjectRelative(path.join(SELFTEST_FIXTURES_DIR, def.entry)),
    projects: ['dashboard-selftest'],
  };
  validateArgs(plan, ['dashboard-selftest']);
  return plan;
}

/**
 * Plan for a registered Amway module. In Phase One this is only built for validation and
 * display; the execution policy (policy.ts) refuses to launch it.
 */
export function buildModulePlan(m: TestModule, configProjects: readonly string[], artifactsDir: string): LaunchPlan {
  const projects = m.projects.map((p) => p.name);
  if (projects.length === 0 || projects.some((p) => !configProjects.includes(p))) {
    throw new Error(`Module ${m.id}: projects are not confirmed by playwright.config.ts`);
  }
  const args = playwrightArgs(m.file, projects, artifactsDir);
  const plan: LaunchPlan = {
    kind: 'playwright',
    executable: process.execPath,
    args,
    cwd: PROJECT_ROOT,
    timeoutMs: 30 * 60_000,
    reportFile: path.join(artifactsDir, 'report.ndjson'),
    display: displayOf(args, PROJECT_ROOT),
    file: m.file,
    projects,
  };
  validateArgs(plan, configProjects);
  return plan;
}
