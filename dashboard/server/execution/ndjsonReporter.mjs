import { appendFileSync } from 'node:fs';

/**
 * Dashboard structured reporter (Playwright custom reporter).
 *
 * Writes one JSON object per line (NDJSON) to the file named by DASHBOARD_REPORT_FILE.
 * The Dashboard backend sets that variable to dashboard/data/runs/<run-id>/report.ndjson.
 * It is used together with Playwright's built-in "list" reporter, which provides the
 * human-readable live output on stdout.
 *
 * Events:
 *   { type: "begin", totalTests }
 *   { type: "testBegin", id, title, titlePath, project, retry }
 *   { type: "stdio", id, stream: "stdout" | "stderr", text }       console output of a test
 *   { type: "testEnd", id, title, titlePath, file, line, project, status, outcome, retry, durationMs,
 *                      errors, attachments, attachmentFiles: [{ name, contentType, path }] }
 *   { type: "end", status }            status = passed | failed | timedout | interrupted
 *
 * The reporter only records what Playwright reports. It never decides a result on its own.
 */
const ANSI = /\u001b\[[0-9;]*m/g;
const clean = (s) => (typeof s === 'string' ? s.replace(ANSI, '') : s);
const MAX_STDIO = 4000;

function projectOf(test) {
  try {
    return test.parent?.project()?.name ?? null;
  } catch {
    return null;
  }
}

export default class DashboardNdjsonReporter {
  constructor() {
    this.file = process.env.DASHBOARD_REPORT_FILE;
  }

  write(event) {
    if (!this.file) return;
    appendFileSync(this.file, JSON.stringify(event) + '\n', 'utf8');
  }

  printsToStdio() {
    return false;
  }

  onBegin(_config, suite) {
    this.write({ type: 'begin', totalTests: suite.allTests().length });
  }

  onTestBegin(test, result) {
    this.write({
      type: 'testBegin',
      id: test.id,
      title: test.title,
      titlePath: test.titlePath().filter(Boolean),
      project: projectOf(test),
      retry: result.retry,
    });
  }

  stdio(stream, chunk, test) {
    const text = clean(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    if (!text) return;
    this.write({ type: 'stdio', id: test?.id ?? null, stream, text: text.slice(0, MAX_STDIO) });
  }

  onStdOut(chunk, test) {
    this.stdio('stdout', chunk, test);
  }

  onStdErr(chunk, test) {
    this.stdio('stderr', chunk, test);
  }

  onTestEnd(test, result) {
    const attachments = result.attachments ?? [];
    this.write({
      type: 'testEnd',
      id: test.id,
      title: test.title,
      titlePath: test.titlePath().filter(Boolean),
      file: test.location?.file ?? null,
      line: test.location?.line ?? null,
      project: projectOf(test),
      status: result.status,
      outcome: test.outcome(),
      retry: result.retry,
      durationMs: result.duration,
      errors: (result.errors ?? []).map((e) => ({
        message: clean(e.message ?? String(e.value ?? 'Unknown error')),
        stack: clean(e.stack ?? undefined),
      })),
      attachments: attachments.map((a) => a.name),
      // Only file attachments; in-memory bodies are not copied. The backend decides which paths are allowed.
      attachmentFiles: attachments
        .filter((a) => typeof a.path === 'string' && a.path)
        .map((a) => ({ name: a.name, contentType: a.contentType ?? '', path: a.path })),
    });
  }

  onEnd(result) {
    this.write({ type: 'end', status: result.status });
  }
}

