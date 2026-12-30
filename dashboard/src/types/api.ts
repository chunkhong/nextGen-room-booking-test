/**
 * Frontend / backend API contract (shared by the frontend and dashboard/server).
 */
import type { DataSource, Environment, RunStatus, RunSummary, TestCaseResult, TestModule, TestRun } from './index';

/** Files that exist in tests/ but are not in the Dashboard (only listed, never turned into modules automatically) */
export interface ExcludedTestFile {
  file: string;
  reason: string;
  testCount: number;
}

export interface ModulesResponse {
  modules: TestModule[];
  /** Registered entries that are not shown because the file is missing / has no test() */
  hiddenRegistered: ExcludedTestFile[];
  /** Test files in tests/ that are not registered */
  unregistered: ExcludedTestFile[];
  scannedAt: string;
  /** Relative to the project root, always tests */
  testsDir: string;
  configFile: string;
  /** Project names statically parsed from playwright.config.ts */
  configProjects: string[];
  warnings: string[];
  source: DataSource;
}

export interface RunTestsRequest {
  moduleIds: string[];
  environment: Environment;
  /** dry-run by default; real is currently rejected by the execution policy (403) */
  mode?: 'dry-run' | 'real';
}

export interface RunTestsResponse {
  runs: TestRun[];
}

export interface SelfTestTarget {
  id: string;
  label: string;
  description: string;
  /** 'playwright' = local Playwright fixture; 'mock' = local simulated process */
  kind: 'playwright' | 'mock';
  /** Expected result, explained in the UI */
  expected: string;
  timeoutMs: number;
}

export interface SelfTestRunRequest {
  targetId: string;
}

export interface ExecutionStatus {
  /** Code constant; currently always false */
  realExecutionEnabled: boolean;
  /** Every reason that blocks a real run (a run is only possible when empty) */
  realExecutionBlockers: string[];
  /** Module IDs approved for real execution (code constant; currently empty) */
  approvedRealModules: string[];
  /** Names of the log redaction rules applied to every stored log line */
  redactionRules: string[];
  selfTestAvailable: boolean;
  queue: { running: string | null; queued: string[]; maxConcurrent: 1 };
}

/** Per-module pre-flight check for a real run. Never starts anything. */
export interface RealRunPreflightModule {
  moduleId: string;
  name: string;
  file: string;
  safety: TestModule['safety'];
  projects: string[];
  /** Setup projects Playwright would run first */
  setupProjects: string[];
  testCount: number;
  approved: boolean;
  /** The validated launch plan (display only) */
  command: string | null;
  /** All reasons why this module cannot run for real (empty = allowed) */
  blockers: string[];
}

export interface RealRunPreflightResponse {
  environment: Environment;
  /** Target host for the environment, or null when the environment is not configured */
  targetHost: string | null;
  realExecutionEnabled: boolean;
  globalBlockers: string[];
  modules: RealRunPreflightModule[];
  /** True only when there are no global or module blockers */
  allowed: boolean;
}

export interface RunStatusResponse {
  id: string;
  status: RunStatus;
  progress: number;
  summary: RunSummary;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface RunResultsResponse {
  id: string;
  summary: RunSummary;
  cases: TestCaseResult[];
}

export interface EnvironmentStatus {
  name: Environment;
  /** Whether the Dashboard supports it (currently QA only) */
  supported: boolean;
  configured: boolean;
  reason: string | null;
}

export interface HealthResponse {
  ok: true;
  testsDir: string;
  configFile: string;
  /** Run record file, relative to dashboard/ */
  runStore: string;
  environments: EnvironmentStatus[];
  execution: ExecutionStatus;
}

export interface ApiErrorBody {
  error: string;
  details?: string[];
}
