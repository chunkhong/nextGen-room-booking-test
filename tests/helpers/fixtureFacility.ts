import { expect, APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test';
import * as fs from 'fs';
import { ADMIN_AUTH_FILE } from '../../utils/adminAuth';
import { firstLine, serviceFailure } from './apiError';
import { reportCleanupNeeded } from './cleanup';
import { AdminFacilityApi, FacilityApi, NewFacility } from './facilityApi';
import { ADMIN_ORIGIN, API_BASE, API_HEADERS } from './room.helpers';

/**
 * Admin session + fixed test facility, shared by the fixtures of EVN-292 / EVN-337 / EVN-392 / EVN-396 / PAYMENT.
 * Rooms: fixtureRoom.ts, cleanup: fixtureCleanup.ts.
 */

/** Same shape as NewFacility, readonly so the "as const" data files can be passed directly */
export interface FixtureFacility {
  readonly name: string;
  readonly description: string;
  readonly contactNo: string;
  readonly address: Readonly<NewFacility['address']>;
  readonly operationHours: readonly { readonly days: readonly string[]; readonly startTime: string; readonly endTime: string }[];
  readonly facilityMap: string;
}

export interface AdminSession {
  context: BrowserContext;
  page: Page;
}

const MFA_HINT = 'run npx playwright test --project=admin-setup --headed first and complete the phone MFA';

function adminExpired(tag: string, detail: string): Error {
  return new Error(`${tag}: test data must be created, but there is no valid Admin login: ${MFA_HINT} (${detail})`);
}

/** Admin page with the saved session. A 5xx / network error is reported as a service failure, not as an expired login. */
export async function openAdmin(browser: Browser, tag: string, authFile: string = ADMIN_AUTH_FILE): Promise<AdminSession> {
  if (!fs.existsSync(authFile)) throw adminExpired(tag, `no Admin session file ${authFile}`);
  const context = await browser.newContext({ storageState: authFile, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  try {
    const what = `${tag}: Admin GET /facilities`;
    const res = await context.request.get(`${API_BASE}/facilities?limit=1`, { headers: API_HEADERS, maxRedirects: 0 }).catch((e) => {
      throw serviceFailure(what, firstLine(e));
    });
    const status = res.status();
    if (status >= 500 || status === 429) throw serviceFailure(what, `HTTP ${status}`);
    const text = await res.text().catch(() => '');
    if (status === 401 || status === 403 || (status >= 300 && status < 400) || /<html|login\.microsoftonline/i.test(text)) {
      throw adminExpired(tag, `GET /facilities -> HTTP ${status}`);
    }
    if (!res.ok()) throw new Error(`${what} failed: HTTP ${status} ${text.slice(0, 300)}`);
    return { context, page: await context.newPage() };
  } catch (e) {
    await context.close().catch(() => {});
    throw e;
  }
}

/** Find the fixed test facility by name and activate it, or create it; then wait until ABO returns it */
export async function ensureFixtureFacility(
  admin: Page,
  aboApi: FacilityApi,
  f: FixtureFacility,
  tag: string,
  aboSyncTimeoutMs: number
): Promise<{ id: string; name: string; detail: string }> {
  const api = new AdminFacilityApi(admin.request, ADMIN_ORIGIN);
  const existing = await api.findByName(f.name);
  let id: string;
  let detail: string;
  if (existing) {
    id = existing.facilityId;
    detail = `reused ${f.name} (was ${existing.status})`;
    if (existing.status !== 'active') {
      const r = await api.setStatus(id, 'active');
      if (!r.ok) throw r.noPermission ? adminExpired(tag, r.detail) : new Error(`${tag}: activating test facility ${f.name} failed: ${r.detail}`);
    }
  } else {
    const r = await api.create({
      name: f.name,
      description: f.description,
      contactNo: f.contactNo,
      address: { ...f.address },
      operationHours: f.operationHours.map((h) => ({ ...h, days: [...h.days] })),
      facilityMap: f.facilityMap,
    });
    if (!r.ok) throw r.noPermission ? adminExpired(tag, r.detail) : new Error(`${tag}: creating test facility ${f.name} failed: ${r.detail}`);
    id = r.facilityId;
    detail = `created ${f.name}`;
  }
  try {
    await expect
      .poll(() => aboApi.facilityStatus(id).catch(() => 0), {
        message: `ABO should return facility ${f.name}`,
        timeout: aboSyncTimeoutMs,
        intervals: [3000, 5000, 10000],
      })
      .toBe(200);
  } catch (e) {
    await deactivateFixtureFacility(admin.request, tag, { id, name: f.name });
    throw e;
  }
  return { id, name: f.name, detail };
}

/** Set a test facility back to inactive (QA cannot delete facilities). Never throws. */
export async function deactivateFixtureFacility(request: APIRequestContext, tag: string, facility: { id: string; name: string }): Promise<void> {
  try {
    const r = await new AdminFacilityApi(request, ADMIN_ORIGIN).setStatus(facility.id, 'inactive');
    if (r.ok) console.log(`[${tag}] cleanup: test facility ${facility.name} set to inactive`);
    else reportCleanupNeeded(tag, `test facility ${facility.name}: ${r.detail}`);
  } catch (e) {
    reportCleanupNeeded(tag, `deactivating test facility ${facility.name} threw: ${firstLine(e)}`);
  }
}
