import type {
  ApiErrorBody,
  HealthResponse,
  ModulesResponse,
  RunResultsResponse,
  RunStatusResponse,
  RunTestsRequest,
  RunTestsResponse,
  SelfTestTarget,
} from '@/types/api';
import type { LogEntry, TestRun } from '@/types';

/**
 * API client for dashboard/server (Vite proxies /api to 127.0.0.1:4000 during development).
 * There is no mock fallback: if the backend is unavailable an ApiError is thrown and the page shows it.
 *
 *   GET  /api/health                 backend, environment and execution status
 *   GET  /api/modules                registered modules (files re-read on every request)
 *   GET  /api/tests                  run history
 *   GET  /api/tests/:id              one run (status, results, logs)
 *   POST /api/tests/run              { moduleIds, environment: "QA" }  -> dry-run records
 *   POST /api/tests/:id/cancel       cancel a queued / running self-test or real run
 *   GET  /api/selftest/targets       local self-test targets
 *   POST /api/selftest/run           { targetId }  -> runs a local fixture / mock process
 */

const BACKEND_UNAVAILABLE = 'Cannot reach the Dashboard backend. Is "npm run server" running?';

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public details: string[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch {
    throw new ApiError(BACKEND_UNAVAILABLE, 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // The Vite proxy returns HTML / an empty body when the backend is down
  }
  if (!res.ok) {
    const body = data as ApiErrorBody | null;
    if (body?.error) throw new ApiError(body.error, res.status, body.details ?? []);
    const msg = res.status === 502 || res.status === 504 || res.status === 500 ? BACKEND_UNAVAILABLE : `Request failed: HTTP ${res.status}`;
    throw new ApiError(msg, res.status);
  }
  if (data === null) throw new ApiError('The backend returned a non-JSON response', res.status);
  return data as T;
}

const enc = encodeURIComponent;

export const getHealth = () => request<HealthResponse>('/api/health');
export const getModules = () => request<ModulesResponse>('/api/modules');
export const getRuns = () => request<TestRun[]>('/api/tests');

export async function runTests(req: RunTestsRequest): Promise<TestRun[]> {
  const res = await request<RunTestsResponse>('/api/tests/run', { method: 'POST', body: JSON.stringify(req) });
  return res.runs;
}

export const getRunStatus = (id: string) => request<RunStatusResponse>(`/api/tests/${enc(id)}/status`);
export const getRunResults = (id: string) => request<RunResultsResponse>(`/api/tests/${enc(id)}/results`);
export const getRunLogs = (id: string) => request<LogEntry[]>(`/api/tests/${enc(id)}/logs`);
export const cancelRun = (id: string) => request<TestRun>(`/api/tests/${enc(id)}/cancel`, { method: 'POST' });

export const getSelfTestTargets = () => request<SelfTestTarget[]>('/api/selftest/targets');
export const runSelfTest = (targetId: string) =>
  request<TestRun>('/api/selftest/run', { method: 'POST', body: JSON.stringify({ targetId }) });
