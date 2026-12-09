/**
 * 前后端 API 契约 (前端与 dashboard/server 共用)。
 */
import type { DataSource, Environment, RunStatus, RunSummary, TestCaseResult, TestModule, TestRun } from './index';

/** tests/ 中存在, 但没有出现在 Dashboard 的文件 (只列出, 不会自动成为模块) */
export interface ExcludedTestFile {
  file: string;
  reason: string;
  testCount: number;
}

export interface ModulesResponse {
  modules: TestModule[];
  /** 已注册但因为文件缺失 / 没有 test() 而没有显示的条目 */
  hiddenRegistered: ExcludedTestFile[];
  /** tests/ 中未注册的测试文件 */
  unregistered: ExcludedTestFile[];
  scannedAt: string;
  /** 相对项目根目录, 固定为 tests */
  testsDir: string;
  configFile: string;
  /** playwright.config.ts 中静态解析到的 project 名称 */
  configProjects: string[];
  warnings: string[];
  source: DataSource;
}

export interface RunTestsRequest {
  moduleIds: string[];
  environment: Environment;
  /** 默认 dry-run; real 当前会被执行策略拒绝 (403) */
  mode?: 'dry-run' | 'real';
}

export interface RunTestsResponse {
  runs: TestRun[];
}

export interface SelfTestTarget {
  id: string;
  label: string;
  description: string;
  /** 'playwright' = 本地 Playwright 夹具; 'mock' = 本地模拟进程 */
  kind: 'playwright' | 'mock';
  /** 预期结果, 用于界面说明 */
  expected: string;
  timeoutMs: number;
}

export interface SelfTestRunRequest {
  targetId: string;
}

export interface ExecutionStatus {
  /** 代码常量; 当前固定为 false */
  realExecutionEnabled: boolean;
  /** 真实执行被禁止的全部原因 (为空才可能执行) */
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
  /** 是否在 Dashboard 中支持 (当前只有 QA) */
  supported: boolean;
  configured: boolean;
  reason: string | null;
}

export interface HealthResponse {
  ok: true;
  testsDir: string;
  configFile: string;
  /** 运行记录文件, 相对 dashboard/ */
  runStore: string;
  environments: EnvironmentStatus[];
  execution: ExecutionStatus;
}

export interface ApiErrorBody {
  error: string;
  details?: string[];
}
