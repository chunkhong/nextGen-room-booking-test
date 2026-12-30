/**
 * Dashboard domain types + frontend / backend API contract.
 * The backend (dashboard/server) imports this file directly so both sides use the same structures.
 * This file must not depend on '@/...' aliases or browser APIs.
 */

/** 'Preprod' is only kept to read old records; new requests only accept 'QA' */
export type Environment = 'QA' | 'Preprod';

export const ENVIRONMENTS: Environment[] = ['QA', 'Preprod'];

/** The only supported execution environment at the moment */
export const SUPPORTED_ENVIRONMENT: Environment = 'QA';

/**
 * Data source (execution mode of a run record):
 *  - mock:      in-browser demo (VITE_API_MODE=mock), no data
 *  - dry-run:   the backend only validates and builds the command, no process is started
 *  - self-test: the backend really started a local self-test process (dashboard/selftest), no Amway test and no remote environment
 *  - real:      the backend really started Amway Playwright tests (currently blocked by the policy)
 */
export type DataSource = 'mock' | 'dry-run' | 'self-test' | 'real';

/**
 * Run status:
 *  - dry_run:   dry-run record (not executed)
 *  - queued / running
 *  - passed / failed / skipped: taken from the structured Playwright report
 *  - cancelled: cancelled by the user (queued or running)
 *  - error:     problem of the executor (process could not start, timeout, crash, no report produced), not a test result
 */
export type RunStatus = 'dry_run' | 'queued' | 'running' | 'passed' | 'failed' | 'skipped' | 'cancelled' | 'error';

export type CaseStatus = 'pending' | 'running' | 'passed' | 'failed' | 'skipped';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** One test() declaration statically parsed from a spec file */
export interface SpecTestCase {
  /** Static title; the source snippet when dynamicTitle is true */
  title: string;
  /** Titles of the enclosing test.describe blocks (outer to inner) */
  describePath: string[];
  /** 1-based line number */
  line: number;
  modifier: 'only' | 'skip' | 'fixme' | 'fail' | 'slow' | null;
  /** The title is not a plain string literal and cannot be confirmed statically */
  dynamicTitle: boolean;
  /** Inside a loop / forEach: the real number of tests cannot be confirmed statically */
  inLoop: boolean;
}

export interface ModuleProject {
  name: string;
  /** dependencies of this project in playwright.config.ts */
  dependencies: string[];
  /** What matched, e.g. "testMatch /EVN-141\.spec\.ts/" */
  matchedBy: string;
}

export interface TicketCandidate {
  value: string;
  source: string;
}

/**
 * Safety class for real runs (set by hand from the test code, see server/moduleRegistry.ts):
 *  - read-only:   the test code clearly says it is read-only / blocks write requests
 *  - writes-data: creates / changes / deletes data or makes bookings, payments
 *  - unknown:     not clearly stated in the code, needs a manual check
 * For real runs (not implemented yet) only read-only could be allowed; everything else is blocked by default.
 */
export interface ModuleSafety {
  level: 'read-only' | 'writes-data' | 'unknown';
  evidence: string[];
}

export interface TestModule {
  /** Module ID in the Dashboard allowlist, also the only key of the run allowlist */
  id: string;
  /** Module name = title of the first top-level test.describe of the file; the file name when there is none */
  name: string;
  /** Where name comes from */
  nameSource: string;
  /** Real file name, e.g. EVN-141.spec.ts */
  fileName: string;
  /** POSIX path relative to the project root, e.g. tests/EVN-141.spec.ts */
  file: string;
  /** Whether the file currently exists in tests/ */
  fileExists: boolean;
  /** Ticket ID: only taken from numbers explicitly in the top-level describe title or the file header comment; the first one when there are several */
  ticketId: string | null;
  ticketIdSource: string | null;
  /** Every Ticket number found in the file, with its source */
  ticketCandidates: TicketCandidate[];
  /** First paragraph of the file header JSDoc, null when there is none */
  description: string | null;
  descriptionSource: string | null;
  /** Static title of the first top-level test.describe */
  topLevelDescribe: string | null;
  /** projects are reliable when 'resolved' (may be empty = no project matches) */
  projectResolution: 'resolved' | 'unresolved';
  projects: ModuleProject[];
  projectNotes: string[];
  testCases: SpecTestCase[];
  safety: ModuleSafety;
  /** Whether dry-run is allowed */
  runnable: boolean;
  notRunnableReason: string | null;
  lastModified: string | null;
  parseError: string | null;
}

export interface TestError {
  message: string;
  stack?: string;
  /** Attachment name in the Playwright report (e.g. screenshot / video / trace) */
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
  /** Enclosing describe titles and file name (from the Playwright report) */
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
  /** Log source: the backend itself / child process stdout / child process stderr */
  stream?: 'system' | 'stdout' | 'stderr';
}

export interface TestRun {
  id: string;
  batchId: string;
  /** Amway module ID; null for self-test records */
  moduleId: string | null;
  /** Self-test target ID; null / missing for module records */
  targetId?: string | null;
  moduleName: string;
  ticketId: string | null;
  file: string;
  projects: string[];
  environment: Environment;
  status: RunStatus;
  source: DataSource;
  /** Planned / actual command (only for display, built by the backend) */
  command: string | null;
  triggeredBy: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** The fields below only exist for records that really started a process (old dry-run records do not have them) */
  durationMs?: number | null;
  exitCode?: number | null;
  signal?: string | null;
  timedOut?: boolean;
  cancelRequested?: boolean;
  /** Error description of the executor (not a test failure message) */
  errorDetails?: string | null;
  /** Whether the end event of the structured Playwright report was received */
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
