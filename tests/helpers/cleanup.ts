import { test, APIRequestContext } from '@playwright/test';

/**
 * Shared cleanup helpers (Admin API, cookies from storageState).
 *
 * Every function here:
 *   - never throws (cleanup must not hide the real test result),
 *   - verifies the result through the API (GET after DELETE / PATCH),
 *   - reports anything that is still left as a "CLEANUP NEEDED" annotation + console line, and attaches a log.
 */

export interface CleanupOutcome {
  label: string;
  ok: boolean;
  detail: string;
}

/** Report one failed cleanup the same way EVN-426 / EVN-479 do */
export function reportCleanupNeeded(tag: string, description: string): void {
  try {
    test.info().annotations.push({ type: 'CLEANUP NEEDED', description });
  } catch {
    // outside a test (e.g. a worker-level hook): console only
  }
  console.log(`[${tag}] CLEANUP NEEDED: ${description}`);
}

async function attachLog(name: string, lines: string[]): Promise<void> {
  if (lines.length === 0) return;
  try {
    await test.info().attach(name, { body: lines.join('\n'), contentType: 'text/plain' });
  } catch {
    // outside a test: nothing to attach to
  }
}

/**
 * DELETE {apiBase}{path} and confirm with GET {apiBase}{path} that it is gone (404).
 * A resource that is already gone (404 on DELETE) counts as success.
 */
export async function deleteAndVerify(
  request: APIRequestContext,
  apiBase: string,
  headers: Record<string, string>,
  path: string,
  label: string
): Promise<CleanupOutcome> {
  try {
    const del = await request.delete(`${apiBase}${path}`, { headers });
    const delText = del.ok() || del.status() === 404 ? '' : ` ${(await del.text().catch(() => '')).slice(0, 200)}`;
    const check = await request.get(`${apiBase}${path}`, { headers });
    if (check.status() === 404) return { label, ok: true, detail: `DELETE ${path} -> HTTP ${del.status()}, now 404` };
    return { label, ok: false, detail: `DELETE ${path} -> HTTP ${del.status()}${delText}; GET afterwards -> HTTP ${check.status()} (still exists)` };
  } catch (e) {
    return { label, ok: false, detail: `DELETE ${path} threw: ${String(e).slice(0, 200)}` };
  }
}

/**
 * Delete a list of resources in order, verify each, attach a log and report what is left.
 * Returns the outcomes (callers usually ignore them; failures are already reported).
 */
export async function cleanupResources(
  tag: string,
  request: APIRequestContext,
  apiBase: string,
  headers: Record<string, string>,
  items: { path: string; label: string }[]
): Promise<CleanupOutcome[]> {
  const outcomes: CleanupOutcome[] = [];
  for (const item of items) {
    const o = await deleteAndVerify(request, apiBase, headers, item.path, item.label);
    outcomes.push(o);
    if (!o.ok) reportCleanupNeeded(tag, `${o.label}: ${o.detail}`);
  }
  await attachLog(`cleanup (${tag})`, outcomes.map((o) => `${o.ok ? 'OK  ' : 'LEFT'} ${o.label}: ${o.detail}`));
  return outcomes;
}

/** Name of a resource as returned by GET /resources (new domain: name; old domain: venueNames) */
function namesOf(r: { name?: string; venueNames?: string[] }): string[] {
  return [r.name, ...(r.venueNames ?? [])].filter((n): n is string => !!n);
}

/**
 * Leftovers from an interrupted run: delete every Room / Combined Room whose name starts with `prefix`
 * (combined rooms first, they hold the single rooms). Only automation data (prefix) is touched.
 * Pages through GET /resources?limit=100 with the `next` cursor (same paging as /booking-sessions).
 */
export async function cleanupLeftoverRooms(
  tag: string,
  request: APIRequestContext,
  apiBase: string,
  headers: Record<string, string>,
  prefix: string
): Promise<void> {
  try {
    const all: { resourceId: string; type?: string; name?: string; venueNames?: string[] }[] = [];
    let next: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await request.get(`${apiBase}/resources?limit=100${next ? `&next=${encodeURIComponent(next)}` : ''}`, { headers });
      if (!res.ok()) {
        reportCleanupNeeded(tag, `leftover check skipped: GET /resources -> HTTP ${res.status()}`);
        return;
      }
      const body = await res.json();
      all.push(...(body.data?.resources ?? []));
      next = body.pagination?.next || undefined;
      if (!next) break;
    }
    const ours = all.filter((r) => namesOf(r).some((n) => n.startsWith(prefix)));
    const ordered = [...ours.filter((r) => r.type === 'combined-room'), ...ours.filter((r) => r.type !== 'combined-room')];
    if (ordered.length === 0) return;
    console.log(`[${tag}] removing ${ordered.length} leftover resource(s) with prefix ${prefix}`);
    await cleanupResources(
      `${tag} leftovers`,
      request,
      apiBase,
      headers,
      ordered.map((r) => ({ path: `/resources/${r.resourceId}`, label: `${r.type ?? 'resource'} ${namesOf(r).join(' + ') || r.resourceId}` }))
    );
  } catch (e) {
    reportCleanupNeeded(tag, `leftover check failed: ${String(e).slice(0, 200)}`);
  }
}
