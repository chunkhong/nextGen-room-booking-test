import express, { type NextFunction, type Request, type Response } from 'express';
import type { ApiErrorBody, HealthResponse, RunResultsResponse, RunStatusResponse, RunTestsResponse } from '../src/types/api';
import type { RunSummary, TestRun } from '../src/types/index';
import { CONFIG_FILE, TESTS_DIR, toProjectRelative } from './paths';
import { loadModules } from './modules';
import { RequestError } from './errors';
import { createDryRuns, validateRunRequest } from './dryRun';
import { getRun, listRuns, recoverInterruptedRuns, storeLocation } from './runStore';
import { environmentStatus } from './environments';
import { cancel } from './execution/executor';
import { executionStatus, refuseRealRun, startSelfTest } from './execution/service';
import { listSelfTestTargets } from './execution/selfTests';

/**
 * Dashboard backend.
 *  - Listens on 127.0.0.1 only (the host is a constant, not read from the environment).
 *  - Dry-run: validation only. Self-test: launches local fixtures / mock processes in dashboard/selftest only.
 *  - Real execution of Amway modules is refused by policy (HTTP 403). Nothing reads .env or auth state.
 */

const HOST = '127.0.0.1';
const PORT = Number(process.env.DASHBOARD_PORT ?? 4000);
const RUN_ID_RE = /^(DRY|SELF|RUN)-\d{4,}$/;
const TRIGGERED_BY = 'local-user';

function summarize(run: TestRun): RunSummary {
  const s: RunSummary = { total: run.cases.length, passed: 0, failed: 0, skipped: 0, pending: 0, flaky: 0 };
  for (const c of run.cases) {
    if (c.status === 'passed') s.passed++;
    else if (c.status === 'failed') s.failed++;
    else if (c.status === 'skipped') s.skipped++;
    else s.pending++;
    if (c.flaky) s.flaky++;
  }
  return s;
}

function sendError(res: Response, status: number, error: string, details?: string[]) {
  const body: ApiErrorBody = { error, ...(details?.length ? { details } : {}) };
  res.status(status).json(body);
}

function findRunOr404(req: Request, res: Response): TestRun | undefined {
  const id = req.params.id;
  const run = RUN_ID_RE.test(id) ? getRun(id) : undefined;
  if (!run) sendError(res, 404, `Run ${String(id).slice(0, 40)} not found`);
  return run;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

app.get('/api/health', (_req, res) => {
  const body: HealthResponse = {
    ok: true,
    testsDir: toProjectRelative(TESTS_DIR),
    configFile: toProjectRelative(CONFIG_FILE),
    runStore: storeLocation(),
    environments: environmentStatus(),
    execution: executionStatus(),
  };
  res.json(body);
});

/** Only modules registered in server/moduleRegistry.ts; their files are re-read on every request */
app.get('/api/modules', (_req, res) => {
  res.json(loadModules());
});

app.get('/api/tests', (_req, res) => {
  res.json(listRuns());
});

/** Dry-run (default) of registered modules. mode = "real" is refused by the execution policy (403). */
app.post('/api/tests/run', (req, res) => {
  const { moduleIds, environment, mode } = validateRunRequest(req.body);
  if (mode === 'real') refuseRealRun(moduleIds, environment);
  const body: RunTestsResponse = { runs: createDryRuns(moduleIds, environment, TRIGGERED_BY) };
  res.status(201).json(body);
});

app.get('/api/selftest/targets', (_req, res) => {
  res.json(listSelfTestTargets());
});

/** Launch a local self-test target (fixture or mock process) by ID only. */
app.post('/api/selftest/run', (req, res) => {
  res.status(201).json(startSelfTest(req.body, TRIGGERED_BY));
});

app.get('/api/tests/:id', (req, res) => {
  const run = findRunOr404(req, res);
  if (run) res.json(run);
});

app.get('/api/tests/:id/status', (req, res) => {
  const run = findRunOr404(req, res);
  if (!run) return;
  const s = summarize(run);
  const body: RunStatusResponse = {
    id: run.id,
    status: run.status,
    progress: s.total ? ((s.passed + s.failed + s.skipped) / s.total) * 100 : 0,
    summary: s,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  };
  res.json(body);
});

app.get('/api/tests/:id/results', (req, res) => {
  const run = findRunOr404(req, res);
  if (!run) return;
  const body: RunResultsResponse = { id: run.id, summary: summarize(run), cases: run.cases };
  res.json(body);
});

app.get('/api/tests/:id/logs', (req, res) => {
  const run = findRunOr404(req, res);
  if (!run) return;
  res.json(run.logs);
});

app.post('/api/tests/:id/cancel', (req, res) => {
  const run = findRunOr404(req, res);
  if (!run) return;
  if (run.source === 'dry-run') return sendError(res, 409, 'Dry-run records are never executed and cannot be cancelled');
  if (!cancel(run.id)) return sendError(res, 409, `Run is ${run.status} and cannot be cancelled`);
  res.json(getRun(run.id));
});

app.use('/api', (_req, res) => sendError(res, 404, 'Not found'));

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof RequestError) return sendError(res, err.status, err.message, err.details);
  if (err instanceof SyntaxError) return sendError(res, 400, 'Invalid JSON body');
  console.error('[dashboard-server]', err);
  sendError(res, 500, err instanceof Error ? err.message : 'Internal server error');
});

const recovered = recoverInterruptedRuns();
app.listen(PORT, HOST, () => {
  const { modules, warnings } = loadModules();
  const exec = executionStatus();
  console.log(`[dashboard-server] http://${HOST}:${PORT}`);
  console.log(`[dashboard-server] registered modules: ${modules.length} (server/moduleRegistry.ts)`);
  console.log(`[dashboard-server] run history: dashboard/${storeLocation()}`);
  console.log(
    `[dashboard-server] real execution: ${exec.realExecutionEnabled ? 'ENABLED' : 'disabled'} · self-test: ${exec.selfTestAvailable ? 'available' : 'unavailable'}`,
  );
  if (recovered) console.warn(`[dashboard-server] marked ${recovered} interrupted run(s) as error`);
  for (const w of warnings) console.warn(`[dashboard-server] warning: ${w}`);
});
