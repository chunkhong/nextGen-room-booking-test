import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { TestRun } from '../../src/types/index';
import { RUN_ARTIFACTS_DIR } from '../paths';
import { getRun, listRuns, updateRun } from '../runStore';
import { appendLog, finalizeRun } from './finalize';
import { startProcess, type RunningProcess } from './processRunner';
import type { LaunchPlan } from './validateArgs';

/**
 * Single-slot FIFO executor.
 *  - At most one child process at a time (maxConcurrent = 1); others wait in the queue.
 *  - The same target cannot be queued twice while a previous run of it is still active.
 *  - Logs are persisted every 500 ms while running and once more at the end.
 */

interface QueueItem {
  runId: string;
  plan: LaunchPlan;
}

const queue: QueueItem[] = [];
let active: { runId: string; proc: RunningProcess } | null = null;
const LOG_FLUSH_MS = 500;
const RUN_ID_RE = /^(SELF|RUN)-\d{4,}$/;

export function artifactsDirFor(runId: string): string {
  if (!RUN_ID_RE.test(runId)) throw new Error('Invalid run id for artifacts');
  return path.join(RUN_ARTIFACTS_DIR, runId);
}

export function queueState() {
  return { running: active?.runId ?? null, queued: queue.map((q) => q.runId), maxConcurrent: 1 as const };
}

/** True if a run for the same module / self-test target is queued or running. */
export function hasActiveRunFor(key: { moduleId?: string | null; targetId?: string | null }): boolean {
  return listRuns().some(
    (r) =>
      (r.status === 'queued' || r.status === 'running') &&
      r.source !== 'dry-run' &&
      ((!!key.moduleId && r.moduleId === key.moduleId) || (!!key.targetId && r.targetId === key.targetId)),
  );
}

export function enqueue(run: TestRun, plan: LaunchPlan): void {
  mkdirSync(artifactsDirFor(run.id), { recursive: true });
  appendLog(run, 'info', `Queued. Command: ${plan.display}`);
  updateRun(run);
  queue.push({ runId: run.id, plan });
  pump();
}

function pump(): void {
  while (!active && queue.length > 0) {
    const item = queue.shift()!;
    const run = getRun(item.runId);
    if (run && run.status === 'queued') {
      launch(run, item.plan);
      return;
    }
  }
}

function launch(run: TestRun, plan: LaunchPlan): void {
  const start = Date.now();
  run.status = 'running';
  run.startedAt = new Date(start).toISOString();
  appendLog(run, 'info', `Starting ${plan.kind === 'mock' ? 'local mock process' : 'Playwright'} (timeout ${Math.round(plan.timeoutMs / 1000)}s).`);
  updateRun(run);

  let dirty = false;
  const flush = setInterval(() => {
    if (dirty) {
      dirty = false;
      updateRun(run);
    }
  }, LOG_FLUSH_MS);

  const extraEnv: Record<string, string> = plan.reportFile ? { DASHBOARD_REPORT_FILE: plan.reportFile } : {};
  const proc = startProcess(plan, extraEnv, {
    onLine: (stream, line) => {
      appendLog(run, stream === 'stderr' ? 'warn' : 'info', line, stream);
      dirty = true;
    },
    onExit: (result) => {
      clearInterval(flush);
      try {
        finalizeRun(run, plan, result, start);
      } catch (e) {
        run.status = 'error';
        run.finishedAt = new Date().toISOString();
        run.errorDetails = `Result collection failed: ${e instanceof Error ? e.message : String(e)}`;
      }
      updateRun(run);
      active = null;
      pump();
    },
  });
  active = { runId: run.id, proc };
  if (proc.pid !== undefined) appendLog(run, 'debug', `Process started (pid ${proc.pid}).`);
}

/** Cancel a queued or running run. Returns false if it is not cancellable. */
export function cancel(runId: string): boolean {
  const run = getRun(runId);
  if (!run || run.source === 'dry-run' || (run.status !== 'queued' && run.status !== 'running')) return false;
  run.cancelRequested = true;
  const qi = queue.findIndex((q) => q.runId === runId);
  if (qi >= 0) {
    queue.splice(qi, 1);
    run.status = 'cancelled';
    run.finishedAt = new Date().toISOString();
    appendLog(run, 'warn', 'Cancelled while queued; the process was never started.');
    updateRun(run);
    return true;
  }
  if (active?.runId === runId) {
    appendLog(run, 'warn', 'Cancel requested; terminating the process tree.');
    updateRun(run);
    active.proc.cancel();
    return true;
  }
  return false;
}
