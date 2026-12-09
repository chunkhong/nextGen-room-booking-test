/**
 * Dashboard 领域类型 + 前后端 API 契约。
 * 后端 (dashboard/server) 直接 import 本文件,保证前后端结构一致。
 * 本文件不能依赖 '@/...' 别名或浏览器 API。
 */

/** 'Preprod' 只保留用于读取历史记录; 新请求只接受 'QA' */
export type Environment = 'QA' | 'Preprod';

export const ENVIRONMENTS: Environment[] = ['QA', 'Preprod'];

/** 当前唯一支持的执行环境 */
export const SUPPORTED_ENVIRONMENT: Environment = 'QA';

/**
 * 数据来源 (运行记录的执行模式):
 *  - mock:      浏览器内演示 (VITE_API_MODE=mock), 没有数据
 *  - dry-run:   后端只校验并生成命令, 没有启动任何进程
 *  - self-test: 后端真实启动了本地自测进程 (dashboard/selftest), 不涉及 Amway 测试和任何远程环境
 *  - real:      后端真实启动了 Amway Playwright 测试 (当前被策略禁止)
 */
export type DataSource = 'mock' | 'dry-run' | 'self-test' | 'real';

/**
 * 运行状态:
 *  - dry_run:   dry-run 记录 (未执行)
 *  - queued / running
 *  - passed / failed / skipped: 根据 Playwright 结构化报告得出
 *  - cancelled: 用户取消 (排队中或运行中)
 *  - error:     执行器层面的问题 (进程无法启动、超时、崩溃、没有生成报告), 不是测试结果
 */
export type RunStatus = 'dry_run' | 'queued' | 'running' | 'passed' | 'failed' | 'skipped' | 'cancelled' | 'error';

export type CaseStatus = 'pending' | 'running' | 'passed' | 'failed' | 'skipped';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** 从 spec 文件静态解析出的一个 test() 声明 */
export interface SpecTestCase {
  /** 静态标题; dynamicTitle 为 true 时是源码片段 */
  title: string;
  /** 外层 test.describe 标题 (由外到内) */
  describePath: string[];
  /** 1-based 行号 */
  line: number;
  modifier: 'only' | 'skip' | 'fixme' | 'fail' | 'slow' | null;
  /** 标题不是纯字符串字面量, 无法静态确认 */
  dynamicTitle: boolean;
  /** 位于循环 / forEach 中, 实际用例数量无法静态确认 */
  inLoop: boolean;
}

export interface ModuleProject {
  name: string;
  /** playwright.config.ts 中该 project 的 dependencies */
  dependencies: string[];
  /** 匹配依据, 例如 "testMatch /EVN-141\.spec\.ts/" */
  matchedBy: string;
}

export interface TicketCandidate {
  value: string;
  source: string;
}

/**
 * 真实执行的安全分级 (人工根据测试代码整理, 见 server/moduleRegistry.ts):
 *  - read-only:   测试代码中明确说明只读 / 拦截写请求
 *  - writes-data: 会创建 / 修改 / 删除数据或产生预订、支付
 *  - unknown:     代码中没有明确说明, 需人工确认
 * 真实执行 (尚未实现) 时, 只有 read-only 才可能被允许; 其他默认禁止。
 */
export interface ModuleSafety {
  level: 'read-only' | 'writes-data' | 'unknown';
  evidence: string[];
}

export interface TestModule {
  /** Dashboard 允许清单中的模块 ID, 也是运行白名单的唯一键 */
  id: string;
  /** 模块名称 = 文件中第一个顶层 test.describe 的标题; 没有则为文件名 */
  name: string;
  /** name 的来源说明 */
  nameSource: string;
  /** 真实文件名, 例如 EVN-141.spec.ts */
  fileName: string;
  /** 相对项目根目录的 POSIX 路径, 例如 tests/EVN-141.spec.ts */
  file: string;
  /** 文件当前是否存在于 tests/ 中 */
  fileExists: boolean;
  /** Ticket ID: 只从顶层 describe 标题或文件头部注释中明确出现的编号提取, 多个时取第一个 */
  ticketId: string | null;
  ticketIdSource: string | null;
  /** 文件中出现的全部 Ticket 编号及来源 */
  ticketCandidates: TicketCandidate[];
  /** 文件头部 JSDoc 的第一段, 没有则为 null */
  description: string | null;
  descriptionSource: string | null;
  /** 第一个顶层 test.describe 的静态标题 */
  topLevelDescribe: string | null;
  /** 'resolved' 时 projects 可信 (可能为空 = 没有 project 匹配) */
  projectResolution: 'resolved' | 'unresolved';
  projects: ModuleProject[];
  projectNotes: string[];
  testCases: SpecTestCase[];
  safety: ModuleSafety;
  /** 是否允许 dry-run */
  runnable: boolean;
  notRunnableReason: string | null;
  lastModified: string | null;
  parseError: string | null;
}

export interface TestError {
  message: string;
  stack?: string;
  /** Playwright 报告中的附件名称 (例如 screenshot / video / trace) */
  attachments: string[];
}

/**
 * A file attachment reported by Playwright (screenshot / video / trace / error context).
 * Only files inside dashboard/data/runs/<run-id>/ are recorded; they are served by ID only
 * (GET /api/tests/:id/artifacts/:artifactId), never by a path taken from a request.
 */
export interface RunArtifact {
  /** "<case index>-<attachment index>", unique within the run */
  id: string;
  /** Attachment name from Playwright, e.g. screenshot / video / trace */
  name: string;
  kind: 'image' | 'video' | 'trace' | 'text' | 'other';
  contentType: string;
  /** POSIX path relative to the run's artifacts folder (display only) */
  file: string;
  size: number;
}

/** Process clean-up after an executed run ended (normal exit, timeout or cancel) */
export interface ProcessCleanup {
  /** Processes tracked for the run (Playwright CLI, workers, browsers) */
  tracked: number;
  /** Still alive after the run ended and killed by the Dashboard */
  killed: number;
  /** Still alive after the kill attempt (0 = clean) */
  remaining: number;
  killedNames: string[];
  remainingNames: string[];
  checkedAt: string;
}

/** A process that belongs to an executed run; persisted so orphans can be cleaned up after a restart */
export interface TrackedProcess {
  pid: number;
  started: string;
  name: string;
}

export interface TestCaseResult {
  id: string;
  title: string;
  /** 外层 describe 标题与文件名 (来自 Playwright 报告) */
  titlePath?: string[];
  project?: string | null;
  status: CaseStatus;
  durationMs: number | null;
  retry: number;
  flaky: boolean;
  error?: TestError;
  /** Files reported for this test (all statuses, not only failures) */
  artifacts?: RunArtifact[];
}

export interface LogEntry {
  id: string;
  runId: string;
  timestamp: string;
  level: LogLevel;
  message: string;
  /** 日志来源: 后端自身 / 子进程 stdout / 子进程 stderr */
  stream?: 'system' | 'stdout' | 'stderr';
}

export interface TestRun {
  id: string;
  batchId: string;
  /** Amway 模块 ID; 自测记录为 null */
  moduleId: string | null;
  /** 自测目标 ID; 模块记录为 null / 缺省 */
  targetId?: string | null;
  moduleName: string;
  ticketId: string | null;
  file: string;
  projects: string[];
  environment: Environment;
  status: RunStatus;
  source: DataSource;
  /** 计划 / 实际执行的命令 (仅用于展示, 由后端生成) */
  command: string | null;
  triggeredBy: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** 以下字段只有真正启动过进程的记录才有 (旧的 dry-run 记录没有) */
  durationMs?: number | null;
  exitCode?: number | null;
  signal?: string | null;
  timedOut?: boolean;
  cancelRequested?: boolean;
  /** 执行器层面的错误说明 (不是测试失败信息) */
  errorDetails?: string | null;
  /** 是否收到了 Playwright 结构化报告的结束事件 */
  reportComplete?: boolean;
  /** Processes of this run (root + descendants seen while it was active) */
  processes?: TrackedProcess[];
  /** Result of the process clean-up after the run ended */
  cleanup?: ProcessCleanup | null;
  cases: TestCaseResult[];
  logs: LogEntry[];
}

export interface RunSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  pending: number;
  flaky: number;
}
