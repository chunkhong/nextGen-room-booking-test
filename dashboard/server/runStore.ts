import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { TestRun } from '../src/types/index';
import { DATA_DIR, DASHBOARD_DIR } from './paths';

/**
 * Run history store: dashboard/data/runs.json (git-ignored).
 *  - Contains only records produced by this backend (dry-run, self-test; real once approved). No credentials.
 *  - Writes go to a temp file first and are then renamed, so a crash cannot corrupt the file.
 *  - Version 1 files (dry-run only) are upgraded in place; existing records are kept unchanged.
 */
const RUNS_FILE = path.join(DATA_DIR, 'runs.json');
const MAX_HISTORY = 500;

type IdKind = 'dry-run' | 'self-test' | 'real';
const PREFIX: Record<IdKind, string> = { 'dry-run': 'DRY', 'self-test': 'SELF', real: 'RUN' };

interface StoreFileV2 {
  version: 2;
  seq: Record<IdKind, number>;
  batchSeq: number;
  runs: TestRun[];
}

interface StoreFileV1 {
  version: 1;
  runSeq: number;
  batchSeq: number;
  runs: TestRun[];
}

function load(): StoreFileV2 {
  const empty: StoreFileV2 = { version: 2, seq: { 'dry-run': 1, 'self-test': 1, real: 1 }, batchSeq: 1, runs: [] };
  if (!existsSync(RUNS_FILE)) return empty;
  let data: StoreFileV1 | StoreFileV2;
  try {
    data = JSON.parse(readFileSync(RUNS_FILE, 'utf8'));
  } catch (e) {
    // Never overwrite an unreadable file; a human must look at it
    throw new Error(`Cannot read run history ${RUNS_FILE}: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!Array.isArray(data.runs)) throw new Error(`Unsupported run history format in ${RUNS_FILE}`);
  if (data.version === 1) {
    return { version: 2, seq: { 'dry-run': data.runSeq, 'self-test': 1, real: 1 }, batchSeq: data.batchSeq, runs: data.runs };
  }
  if (data.version === 2) return data;
  throw new Error(`Unsupported run history version in ${RUNS_FILE}`);
}

let state: StoreFileV2 | null = null;

function current(): StoreFileV2 {
  if (!state) state = load();
  return state;
}

function save(): void {
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${RUNS_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(current(), null, 2), 'utf8');
  renameSync(tmp, RUNS_FILE);
}

export function nextRunId(kind: IdKind): string {
  const s = current();
  return `${PREFIX[kind]}-${String(s.seq[kind]++).padStart(4, '0')}`;
}

export function nextBatchId(): string {
  const s = current();
  return `BATCH-${String(s.batchSeq++).padStart(3, '0')}`;
}

/** runs in selection order; stored newest first */
export function addRuns(runs: TestRun[]): void {
  const s = current();
  s.runs.unshift(...[...runs].reverse());
  if (s.runs.length > MAX_HISTORY) s.runs.length = MAX_HISTORY;
  save();
}

/** Replace a stored run (same id) and persist. */
export function updateRun(run: TestRun): void {
  const s = current();
  const i = s.runs.findIndex((r) => r.id === run.id);
  if (i >= 0) s.runs[i] = run;
  save();
}

export function listRuns(): TestRun[] {
  return current().runs;
}

export function getRun(id: string): TestRun | undefined {
  return current().runs.find((r) => r.id === id);
}

/**
 * Called once at startup: any self-test / real run left queued or running by a previous
 * backend process cannot still be tracked, so it is marked as an error (not as a result).
 */
export function recoverInterruptedRuns(): number {
  const s = current();
  let n = 0;
  const now = new Date().toISOString();
  for (const r of s.runs) {
    if ((r.status === 'queued' || r.status === 'running') && r.source !== 'dry-run') {
      r.status = 'error';
      r.finishedAt = now;
      r.errorDetails = 'The Dashboard backend restarted while this run was queued or running. No result was recorded.';
      n++;
    }
  }
  if (n) save();
  return n;
}

export function storeLocation(): string {
  return path.relative(DASHBOARD_DIR, RUNS_FILE).split(path.sep).join('/');
}
