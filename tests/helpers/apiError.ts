/**
 * Tells "no data" apart from "the service failed" when test data is looked up.
 * Creating test data is only allowed after a lookup that really worked and found nothing.
 */

/** HTTP error of a combookingas request (keeps the status, so callers do not have to parse the message) */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The lookup worked, but QA has no matching data: the only error after which test data may be created */
export class NoDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NoDataError';
  }
}

/**
 * true when the request itself failed: 5xx, 429, 401 (session), or no usable answer at all (network error, timeout,
 * invalid JSON). Other 4xx answers (e.g. 404 of a removed room) are about that one record, not about the service.
 */
export function isServiceFailure(e: unknown): boolean {
  if (e instanceof NoDataError) return false;
  if (!(e instanceof ApiError)) return true;
  return e.status >= 500 || e.status === 429 || e.status === 401;
}

export function firstLine(e: unknown, max = 300): string {
  return String(e).split('\n')[0].slice(0, max);
}

export function serviceFailure(what: string, detail: string): Error {
  return new Error(`QA service failure, not missing data: ${what} (${detail}). No test data was created; re-run when QA is available again.`);
}
