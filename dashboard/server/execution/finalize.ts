import type { CaseStatus, LogEntry, LogLevel, ProcessCleanup, RunStatus, TestRun } from '../../src/types/index';
import { toProjectRelative } from '../paths';
import type { ProcessResult } from './processRunner';
import { redact } from './redact';
import { parseReport } from './reportParser';
import type { LaunchPlan } from './validateArgs';

/**
 * Turns a finished process + its structured report into a final run record.
 * Rules (in order):
 *  1. Spawn failure           -> error
 *  2. Cancel requested        -> cancelled
 *  3. Timeout                 -> error
 *  4. Mock process            -> error (a mock never produces test results, whatever its exit code)
 *  5. No complete report      -> error
 *  6. Otherwise derive from the reported test results; a non-zero exit code without any
 *     failed test is reported as error instead of being hidden.
 * "The process started" or "exit code 0" alone never yields passed.
 */

/** Every log line is redacted before it is stored (see redact.ts) */
export function appendLog(run: TestRun, level: LogLevel, message: string, stream: LogEntry['stream'] = 'system'): void {
  run.logs.push({
    id: `${run.id}-L${run.logs.length + 1}`,
    runId: run.id,
    timestamp: new Date().toISOString(),
    level,
    message: redact(message),
    stream,
  });
}

/** Records the process clean-up result in the run and its log. */
export function recordCleanup(run: TestRun, c: Omit<ProcessCleanup, 'checkedAt'>): void {
  run.cleanup = { ...c, checkedAt: new Date().toISOString() };
  if (c.remaining > 0) {
    appendLog(run, 'error', `Process clean-up: ${c.remaining} process(es) could not be terminated: ${c.remainingNames.join(', ')}`);
  } else if (c.killed > 0) {
    appendLog(run, 'warn', `Process clean-up: terminated ${c.killed} leftover process(es): ${c.killedNames.join(', ')}`);
  } else {
    appendLog(run, 'debug', `Process clean-up: ${c.tracked} tracked process(es), none left running.`);
  }
}

export function statusFromCases(statuses: CaseStatus[]): RunStatus {
  if (statuses.some((s) => s === 'failed')) return 'failed';
  if (statuses.length > 0 && statuses.every((s) => s === 'skipped')) return 'skipped';
  if (statuses.some((s) => s === 'passed')) return 'passed';
  return 'error';
}

export function finalizeRun(run: TestRun, plan: LaunchPlan, r: ProcessResult, startMs: number): void {
  const end = Date.now();
  run.finishedAt = new Date(end).toISOString();
  run.durationMs = end - startMs;
  run.exitCode = r.exitCode;
  run.signal = r.signal;
  run.timedOut = r.timedOut;
  if (r.truncatedLines) appendLog(run, 'warn', `${r.truncatedLines} further output lines were not stored (log limit).`);

  let reportComplete = false;
  if (plan.reportFile) {
    const report = parseReport(plan.reportFile, run.id);
    reportComplete = report.found && report.endStatus !== null;
    if (report.found) run.cases = report.cases;
    if (report.malformedLines) appendLog(run, 'warn', `${report.malformedLines} malformed report lines were ignored.`);
    appendLog(
      run,
      'debug',
      `Structured report: ${toProjectRelative(plan.reportFile)} (${report.cases.length} results, ${reportComplete ? 'complete' : 'incomplete'}).`,
    );
  }
  run.reportComplete = reportComplete;

  let status: RunStatus;
  let error: string | null = null;
  if (r.spawnError) {
    status = 'error';
    error = `The process could not be started: ${r.spawnError}`;
  } else if (r.killedByCancel) {
    status = 'cancelled';
  } else if (r.timedOut) {
    status = 'error';
    error = `Timed out after ${Math.round(plan.timeoutMs / 1000)}s; the process tree was terminated.`;
  } else if (plan.kind === 'mock') {
    status = 'error';
    error =
      r.exitCode === 0
        ? 'The process exited with code 0 but produced no structured test report, so no test result can be reported.'
        : `The process exited with code ${r.exitCode ?? 'unknown'}${r.signal ? ` (signal ${r.signal})` : ''}.`;
  } else if (!reportComplete) {
    status = 'error';
    error = `Playwright exited with code ${r.exitCode ?? 'unknown'} without a complete structured report.`;
  } else {
    status = statusFromCases(run.cases.map((c) => c.status));
    if (status === 'error') error = 'Playwright finished but reported no test results.';
    else if (status !== 'failed' && r.exitCode !== 0) {
      status = 'error';
      error = `Playwright exited with code ${r.exitCode} although no test failed (configuration or runner error).`;
    }
  }
  run.status = status;
  run.errorDetails = error;
  const level: LogLevel = status === 'passed' || status === 'skipped' ? 'info' : status === 'cancelled' ? 'warn' : 'error';
  appendLog(
    run,
    level,
    `Finished: ${status.toUpperCase()} · exit code ${r.exitCode ?? '—'} · ${((end - startMs) / 1000).toFixed(1)}s${error ? ` · ${error}` : ''}`,
  );
}
