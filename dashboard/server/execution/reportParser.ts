import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { CaseStatus, TestCaseResult } from '../../src/types/index';
import { collectArtifacts, type ReportedAttachment } from './artifacts';
import { redact, redactOptional } from './redact';

/**
 * Parses dashboard/data/runs/<id>/report.ndjson written by ndjsonReporter.mjs.
 * Only data present in the report is returned; nothing is inferred from the exit code.
 * Error messages and stacks are redacted; attachments are validated by artifacts.ts.
 */

export type PlaywrightEndStatus = 'passed' | 'failed' | 'timedout' | 'interrupted';

export interface ParsedReport {
  /** File existed and contained at least one valid event */
  found: boolean;
  totalTests: number | null;
  endStatus: PlaywrightEndStatus | null;
  cases: TestCaseResult[];
  malformedLines: number;
}

interface TestEndEvent {
  type: 'testEnd';
  id: string;
  title: string;
  titlePath: string[];
  file: string | null;
  project: string | null;
  status: 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';
  outcome: 'expected' | 'unexpected' | 'flaky' | 'skipped';
  retry: number;
  durationMs: number;
  errors: Array<{ message: string; stack?: string }>;
  attachments: string[];
  attachmentFiles?: ReportedAttachment[];
}

function caseStatus(e: TestEndEvent): CaseStatus {
  // outcome accounts for retries and test.fail(); status is the raw last attempt
  if (e.outcome === 'skipped') return 'skipped';
  if (e.outcome === 'unexpected') return 'failed';
  return 'passed'; // expected or flaky
}

const shortPath = (p: string) => (p.includes(path.sep) || p.includes('/') ? path.basename(p) : p);

export function parseReport(file: string, runId: string): ParsedReport {
  const out: ParsedReport = { found: false, totalTests: null, endStatus: null, cases: [], malformedLines: 0 };
  if (!existsSync(file)) return out;
  const runDir = path.dirname(file);

  const latest = new Map<string, TestEndEvent>();
  const order: string[] = [];
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let ev: { type?: string } & Record<string, unknown>;
    try {
      ev = JSON.parse(line);
    } catch {
      out.malformedLines++;
      continue;
    }
    out.found = true;
    if (ev.type === 'begin' && typeof ev.totalTests === 'number') out.totalTests = ev.totalTests;
    else if (ev.type === 'end' && typeof ev.status === 'string') out.endStatus = ev.status as PlaywrightEndStatus;
    else if (ev.type === 'testEnd' && typeof ev.id === 'string') {
      if (!latest.has(ev.id)) order.push(ev.id);
      latest.set(ev.id, ev as unknown as TestEndEvent); // keep the last attempt (retries)
    }
  }

  out.cases = order.map((id, i) => {
    const e = latest.get(id)!;
    const status = caseStatus(e);
    const first = e.errors[0];
    const artifacts = collectArtifacts(runDir, i + 1, e.attachmentFiles);
    return {
      id: `${runId}-C${i + 1}`,
      title: e.title,
      titlePath: e.titlePath.map(shortPath),
      project: e.project,
      status,
      durationMs: typeof e.durationMs === 'number' ? e.durationMs : null,
      retry: e.retry ?? 0,
      flaky: e.outcome === 'flaky',
      ...(artifacts.length ? { artifacts } : {}),
      error:
        status === 'failed' && first
          ? {
              message: redact(e.errors.map((x) => x.message).join('\n\n')),
              stack: redactOptional(first.stack),
              attachments: e.attachments ?? [],
            }
          : undefined,
    } satisfies TestCaseResult;
  });
  return out;
}

/** Live progress while the run is active: which test is running, and how many have finished */
export interface LiveProgress {
  total: number | null;
  finished: number;
  current: string | null;
}

/**
 * Reads report events appended since `offset` (bytes). Used by the executor to emit
 * "test started / finished" log lines while Playwright is still running.
 */
export function readNewEvents(file: string, offset: number): { events: Array<Record<string, unknown>>; offset: number } {
  if (!existsSync(file)) return { events: [], offset };
  const buf = readFileSync(file);
  if (buf.length <= offset) return { events: [], offset };
  const chunk = buf.subarray(offset).toString('utf8');
  const lastNl = chunk.lastIndexOf('\n');
  if (lastNl < 0) return { events: [], offset };
  const events: Array<Record<string, unknown>> = [];
  for (const line of chunk.slice(0, lastNl).split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // malformed lines are counted by parseReport at the end
    }
  }
  return { events, offset: offset + Buffer.byteLength(chunk.slice(0, lastNl + 1), 'utf8') };
}
