import type { Environment, LogEntry, TestModule, TestRun } from '../src/types/index';
import { SUPPORTED_ENVIRONMENT } from '../src/types/index';
import { RequestError } from './errors';
import { environmentStatus } from './environments';
import { buildModulePlan } from './execution/launchPlans';
import { realRunBlockers } from './execution/policy';
import { loadModules } from './modules';
import { RUN_ARTIFACTS_DIR } from './paths';
import { addRuns, nextBatchId, nextRunId } from './runStore';
import path from 'node:path';

/**
 * Dry-run: validate the request, build (but never spawn) the exact launch plan, record it.
 *  - Only registered module IDs are accepted (no paths, no commands, no project names).
 *  - Only QA is accepted.
 *  - The displayed command is the real, validated launch plan the engine would use.
 *  - This file never starts a process and never accesses the network.
 */
export { RequestError } from './errors';

const MAX_MODULES_PER_REQUEST = 50;
const MODULE_ID_RE = /^[a-z0-9-]{1,100}$/;

type Line = [LogEntry['level'], string];

export interface RunRequest {
  moduleIds: string[];
  environment: Environment;
  mode: 'dry-run' | 'real';
}

export function validateRunRequest(body: unknown): RunRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError('Request body must be a JSON object');
  const { moduleIds, environment, mode } = body as Record<string, unknown>;
  if (environment !== SUPPORTED_ENVIRONMENT) {
    throw new RequestError(`Unsupported environment. Only ${SUPPORTED_ENVIRONMENT} is supported.`, 400, [String(environment).slice(0, 40)]);
  }
  if (mode !== undefined && mode !== 'dry-run' && mode !== 'real') throw new RequestError('mode must be "dry-run" or "real"');
  if (!Array.isArray(moduleIds) || moduleIds.length === 0) throw new RequestError('moduleIds must be a non-empty array');
  if (moduleIds.length > MAX_MODULES_PER_REQUEST) throw new RequestError(`At most ${MAX_MODULES_PER_REQUEST} modules per request`);
  const ids: string[] = [];
  for (const id of moduleIds) {
    if (typeof id !== 'string' || !MODULE_ID_RE.test(id)) {
      throw new RequestError('Invalid module id', 400, [String(id).slice(0, 100)]);
    }
    if (!ids.includes(id)) ids.push(id);
  }
  return { moduleIds: ids, environment: SUPPORTED_ENVIRONMENT, mode: mode ?? 'dry-run' };
}

function dryRunLines(m: TestModule, environment: Environment, command: string): Line[] {
  const env = environmentStatus().find((e) => e.name === environment)!;
  const deps = [...new Set(m.projects.flatMap((p) => p.dependencies))];
  const lines: Line[] = [
    ['warn', 'DRY-RUN: no process was started, no environment was accessed, no data was created, changed or deleted.'],
    ['info', `Module is registered in the Dashboard; file exists: ${m.file}`],
    [env.configured ? 'info' : 'warn', `Target environment: ${environment} — ${env.configured ? 'configured' : env.reason}`],
    ['info', `Playwright project: ${m.projects.map((p) => p.name).join(', ')}`],
  ];
  if (deps.length) lines.push(['info', `Setup projects Playwright would run first: ${deps.join(', ')}`]);
  lines.push(['info', `Test declarations found by static analysis: ${m.testCases.length}`]);
  lines.push([m.safety.level === 'read-only' ? 'info' : 'warn', `Safety level: ${m.safety.level}`]);
  for (const b of realRunBlockers(m, environment)) lines.push(['warn', `Real run blocked: ${b}`]);
  lines.push(['info', `Validated launch plan (not executed): ${command}`]);
  return lines;
}

export function createDryRuns(moduleIds: string[], environment: Environment, triggeredBy: string): TestRun[] {
  const { modules, configProjects } = loadModules();
  const byId = new Map(modules.map((m) => [m.id, m]));

  const unknown = moduleIds.filter((id) => !byId.has(id));
  if (unknown.length) throw new RequestError('Module is not registered in the Dashboard', 400, unknown);
  const notRunnable = moduleIds
    .map((id) => byId.get(id)!)
    .filter((m) => !m.runnable)
    .map((m) => `${m.id}: ${m.notRunnableReason}`);
  if (notRunnable.length) throw new RequestError('Some modules cannot be dry-run', 400, notRunnable);

  const batchId = nextBatchId();
  const now = new Date().toISOString();
  const created = moduleIds.map((id): TestRun => {
    const m = byId.get(id)!;
    const runId = nextRunId('dry-run');
    // Build and validate the real plan; the artifacts path is only illustrative and never created
    const plan = buildModulePlan(m, configProjects, path.join(RUN_ARTIFACTS_DIR, '<run-id>'));
    return {
      id: runId,
      batchId,
      moduleId: m.id,
      targetId: null,
      moduleName: m.name,
      ticketId: m.ticketId,
      file: m.file,
      projects: plan.projects,
      environment,
      status: 'dry_run',
      source: 'dry-run',
      command: plan.display,
      triggeredBy,
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      cases: m.testCases.map((t, i) => ({
        id: `${runId}-C${i + 1}`,
        title: t.title,
        status: 'pending',
        durationMs: null,
        retry: 0,
        flaky: false,
      })),
      logs: dryRunLines(m, environment, plan.display).map(([level, message], i) => ({
        id: `${runId}-L${i + 1}`,
        runId,
        timestamp: now,
        level,
        message,
        stream: 'system',
      })),
    };
  });

  addRuns(created);
  return created;
}
