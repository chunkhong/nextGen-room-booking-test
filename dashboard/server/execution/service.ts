import type { ExecutionStatus } from '../../src/types/api';
import type { Environment, TestRun } from '../../src/types/index';
import { SUPPORTED_ENVIRONMENT } from '../../src/types/index';
import { loadModules } from '../modules';
import { addRuns, nextBatchId, nextRunId } from '../runStore';
import { RequestError } from '../errors';
import { artifactsDirFor, enqueue, hasActiveRunFor, queueState } from './executor';
import { buildSelfTestPlan } from './launchPlans';
import { REAL_EXECUTION_ENABLED, globalBlockers, realRunBlockers } from './policy';
import { findSelfTestTarget, selfTestAvailable } from './selfTests';

/** Public entry points of the execution engine used by the HTTP layer. */

const TARGET_ID_RE = /^[a-z0-9-]{1,40}$/;

export function executionStatus(): ExecutionStatus {
  return {
    realExecutionEnabled: REAL_EXECUTION_ENABLED,
    realExecutionBlockers: globalBlockers(),
    selfTestAvailable: selfTestAvailable(),
    queue: queueState(),
  };
}

/** Start a self-test target (local fixture or mock process). */
export function startSelfTest(body: unknown, triggeredBy: string): TestRun {
  const targetId = (body as { targetId?: unknown } | null)?.targetId;
  if (typeof targetId !== 'string' || !TARGET_ID_RE.test(targetId)) throw new RequestError('Invalid self-test target id');
  const def = findSelfTestTarget(targetId);
  if (!def) throw new RequestError('Unknown self-test target', 400, [targetId]);
  if (!selfTestAvailable()) throw new RequestError('Self-test files are missing; the self-test runner is unavailable', 503);
  if (hasActiveRunFor({ targetId })) {
    throw new RequestError('This self-test target is already queued or running', 409, [targetId]);
  }

  const id = nextRunId('self-test');
  const plan = buildSelfTestPlan(def, artifactsDirFor(id));
  const now = new Date().toISOString();
  const run: TestRun = {
    id,
    batchId: nextBatchId(),
    moduleId: null,
    targetId: def.id,
    moduleName: def.label,
    ticketId: null,
    file: plan.file,
    projects: plan.projects,
    environment: SUPPORTED_ENVIRONMENT,
    status: 'queued',
    source: 'self-test',
    command: plan.display,
    triggeredBy,
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    durationMs: null,
    exitCode: null,
    signal: null,
    timedOut: false,
    cancelRequested: false,
    errorDetails: null,
    reportComplete: false,
    cases: [],
    logs: [],
  };
  addRuns([run]);
  enqueue(run, plan);
  return run;
}

/**
 * Real run of registered Amway modules. Phase One: always refused with 403 and the list of
 * blockers, before any launch plan is built. No process is started.
 */
export function refuseRealRun(moduleIds: string[], environment: Environment): never {
  const { modules } = loadModules();
  const details: string[] = [];
  for (const id of moduleIds) {
    const m = modules.find((x) => x.id === id);
    if (!m) details.push(`${id}: not a registered Dashboard module`);
    else for (const b of realRunBlockers(m, environment)) details.push(`${id}: ${b}`);
  }
  throw new RequestError('Real execution is not allowed', 403, details.length ? details : globalBlockers());
}
