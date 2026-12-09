import type { Environment, RunSummary, TestRun } from '@/types';

export function summarize(run: Pick<TestRun, 'cases'>): RunSummary {
  const s: RunSummary = { total: run.cases.length, passed: 0, failed: 0, skipped: 0, pending: 0, flaky: 0 };
  for (const c of run.cases) {
    if (c.status === 'passed') {
      s.passed += 1;
      if (c.flaky) s.flaky += 1;
    } else if (c.status === 'failed') s.failed += 1;
    else if (c.status === 'skipped') s.skipped += 1;
    else s.pending += 1;
  }
  return s;
}

export function aggregate(runs: TestRun[]): RunSummary {
  return runs.reduce<RunSummary>(
    (acc, run) => {
      const s = summarize(run);
      acc.total += s.total;
      acc.passed += s.passed;
      acc.failed += s.failed;
      acc.skipped += s.skipped;
      acc.pending += s.pending;
      acc.flaky += s.flaky;
      return acc;
    },
    { total: 0, passed: 0, failed: 0, skipped: 0, pending: 0, flaky: 0 },
  );
}

/** 0 - 100 */
export function progressOf(run: Pick<TestRun, 'cases'>): number {
  const s = summarize(run);
  if (s.total === 0) return 0;
  return ((s.passed + s.failed + s.skipped) / s.total) * 100;
}

export function isActive(run: Pick<TestRun, 'status'>): boolean {
  return run.status === 'queued' || run.status === 'running';
}

export function isFinished(run: Pick<TestRun, 'status'>): boolean {
  return !isActive(run);
}

export function durationOf(run: Pick<TestRun, 'startedAt' | 'finishedAt'>, now = Date.now()): number | null {
  if (!run.startedAt) return null;
  const end = run.finishedAt ? new Date(run.finishedAt).getTime() : now;
  return Math.max(0, end - new Date(run.startedAt).getTime());
}

export function runsForEnv(runs: TestRun[], env: Environment): TestRun[] {
  return runs.filter((r) => r.environment === env);
}

/** runs must be sorted newest first; self-test runs (moduleId = null) are ignored */
export function latestRunByModule(runs: TestRun[]): Map<string, TestRun> {
  const map = new Map<string, TestRun>();
  for (const run of runs) {
    if (run.moduleId && !map.has(run.moduleId)) map.set(run.moduleId, run);
  }
  return map;
}

export function passRate(s: RunSummary): number {
  const executed = s.passed + s.failed;
  return executed === 0 ? 0 : (s.passed / executed) * 100;
}
