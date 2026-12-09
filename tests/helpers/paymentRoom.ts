import { test, expect, Browser, BrowserContext, BrowserContextOptions, Page } from '@playwright/test';
import * as fs from 'fs';
import { ADMIN_AUTH_FILE } from '../../utils/adminAuth';
import { ngcomLoginAndNavigate } from '../../utils/ngcomLogin';
import { AboBasePage } from '../pages/AboBasePage';
import { RATE_DAYS } from '../data/room.data';
import { FacilityApi, AdminFacilityApi } from './facilityApi';
import { pickBookableRoom, PickedRoom } from './roomPicker';
import { API_BASE, API_HEADERS, ADMIN_ORIGIN, CreatedData, createRoomViaUi } from './room.helpers';
import { reportCleanupNeeded } from './cleanup';

/**
 * Test room for NGCOM-EVN-PAYMENT, resolved once per worker (no hard-coded room / facility ID):
 *
 * 1. ABO lookup (read-only): tests/helpers/roomPicker.ts - every active facility -> every active room whose
 *    GET /resources/{id} is 200, with a weekday Room Rate and a bookable day in the payment date range.
 *    PAYMENT_ROOM_ID (env) is tried first.
 * 2. No usable room: Admin Portal with the session saved by admin.setup.ts (playwright/.auth/admin.json):
 *    - facility: the first active ABO facility, or (none) the test facility PAYMENT_FIXTURE.facility.name
 *      (found by name and activated, or created with POST /facilities, same API as EVN-392 / EVN-396);
 *    - room: created through the Add Room page (createRoomViaUi, same flow as Admin-Room-Management), kept for reuse.
 *    The tests then wait until ABO returns the new room as bookable.
 * 3. Admin session expired (needs Azure AD MFA): throws PAYMENT_FIXTURE.mfaExpiredMessage.
 * No test.skip: if no room can be found or created, the error says why.
 */

export const PAYMENT_FIXTURE = {
  facility: {
    name: process.env.PAYMENT_FIXTURE_FACILITY || 'AUTO-PAYMENT-FIXTURE',
    description: 'Created by Playwright NGCOM-EVN-PAYMENT (QA had no bookable room)',
    contactNo: '+81 312345678',
    address: { line1: '1-1 Marunouchi', city: 'Chiyoda-ku', state: 'Tokyo', postalCode: '100-0001', country: 'JPN' },
    operationHours: [{ days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], startTime: '09:00', endTime: '22:00' }],
    facilityMap: '35.681236, 139.767125',
  },
  roomLabel: 'PAYMENT',
  rateWindow: { start: '10:00', end: '21:00' },
  aboSyncTimeoutMs: Number(process.env.PAYMENT_ABO_SYNC_MS || 3 * 60 * 1000),
  mfaExpiredMessage:
    'QA 缺少可用房间且 Admin 登录已过期，请先运行 npx playwright test --project=admin-setup --headed 完成手机 MFA 验证',
} as const;

export interface PaymentRoom {
  roomId: string;
  roomName: string;
  facilityId: string;
  facilityName: string;
  source: string;
  /** test facility this run activated / created (set back to inactive in afterAll) */
  activatedFacilityId?: string;
}

const TAG = 'PAYMENT';

function mfaExpired(detail: string): Error {
  return new Error(`${PAYMENT_FIXTURE.mfaExpiredMessage} (${detail})`);
}

/** The Admin session is usable when GET /facilities returns JSON 200 without a redirect to the login page */
async function checkAdminSession(admin: Page): Promise<void> {
  const res = await admin.request.get(`${API_BASE}/facilities?limit=1`, { headers: API_HEADERS, maxRedirects: 0 }).catch((e) => e as Error);
  if (res instanceof Error) throw mfaExpired(`GET /facilities failed: ${String(res).split('\n')[0]}`);
  const text = await res.text().catch(() => '');
  if (!res.ok() || /<html|login\.microsoftonline/i.test(text)) throw mfaExpired(`GET /facilities -> HTTP ${res.status()}`);
}

/** Find the test facility by name and make it active, or create it (Admin API, same as EVN-392 / EVN-396) */
async function ensureFixtureFacility(admin: Page): Promise<{ id: string; detail: string }> {
  const api = new AdminFacilityApi(admin.request, ADMIN_ORIGIN);
  const f = PAYMENT_FIXTURE.facility;
  const existing = await api.findByName(f.name);
  if (existing) {
    if (existing.status !== 'active') {
      const r = await api.setStatus(existing.facilityId, 'active');
      if (r.noPermission) throw mfaExpired(r.detail);
      if (!r.ok) throw new Error(`Activating test facility ${f.name} failed: ${r.detail}`);
    }
    return { id: existing.facilityId, detail: `reused ${f.name} (was ${existing.status})` };
  }
  const created = await api.create({
    name: f.name,
    description: f.description,
    contactNo: f.contactNo,
    address: { ...f.address },
    operationHours: f.operationHours.map((h) => ({ ...h, days: [...h.days] })),
    facilityMap: f.facilityMap,
  });
  if (!created.ok) {
    if (created.noPermission) throw mfaExpired(created.detail);
    throw new Error(`Creating test facility ${f.name} failed: ${created.detail}`);
  }
  return { id: created.facilityId, detail: `created ${f.name}` };
}

/** afterAll: the test facility this run activated / created is set back to inactive. Never throws. */
export async function cleanupPaymentRoom(browser: Browser, room: PaymentRoom | undefined): Promise<void> {
  if (!room?.activatedFacilityId || !fs.existsSync(ADMIN_AUTH_FILE)) return;
  const context = await browser.newContext({ storageState: ADMIN_AUTH_FILE, ignoreHTTPSErrors: true });
  try {
    const r = await new AdminFacilityApi(context.request, ADMIN_ORIGIN).setStatus(room.activatedFacilityId, 'inactive');
    if (!r.ok) reportCleanupNeeded(TAG, `test facility ${room.facilityName}: ${r.detail}`);
  } catch (e) {
    reportCleanupNeeded(TAG, `deactivating test facility ${room.facilityName} threw: ${String(e).slice(0, 300)}`);
  } finally {
    await context.close().catch(() => {});
  }
}


/**
 * Resolve the payment test room (see the file header). `range` = days from today the tests book in
 * (PAYMENT_DATA.dateOffsetDays .. + searchDays).
 */
export async function resolvePaymentRoom(
  browser: Browser,
  aboUse: BrowserContextOptions,
  bookingUrl: string,
  range: { fromDays: number; toDays: number; preferredRoomId?: string }
): Promise<PaymentRoom> {
  const origin = new URL(bookingUrl).origin;
  const log: Record<string, unknown> = {};
  const context = await browser.newContext(aboUse);
  let adminContext: BrowserContext | undefined;
  const toRoom = (p: PickedRoom, source: string): PaymentRoom => {
    log.source = `${source}: ${p.facilityName} / ${p.roomName} (${p.roomId})`;
    return { roomId: p.roomId, roomName: p.roomName, facilityId: p.facilityId, facilityName: p.facilityName, source };
  };
  try {
    const page = await context.newPage();
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, bookingUrl);
    const pickOpts = { fromDays: range.fromDays, toDays: range.toDays, minWindowMinutes: 30 };

    // ---- 1. ABO lookup (read-only) ----
    const found = await pickBookableRoom(page.request, origin, { ...pickOpts, preferredRoomId: range.preferredRoomId }).catch((e: Error) => {
      log.lookup = String(e).split('\n')[0].slice(0, 600);
      return undefined;
    });
    if (found) return toRoom(found, 'existing ABO room');
    if (range.preferredRoomId) throw new Error(`PAYMENT_ROOM_ID ${range.preferredRoomId} is not usable: ${String(log.lookup)}`);

    // ---- 2. no usable room: create the data through Admin (session of admin.setup.ts) ----
    if (!fs.existsSync(ADMIN_AUTH_FILE)) throw mfaExpired(`no Admin session file ${ADMIN_AUTH_FILE}`);
    adminContext = await browser.newContext({ storageState: ADMIN_AUTH_FILE, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
    const admin = await adminContext.newPage();
    await checkAdminSession(admin);

    const facilityApi = new FacilityApi(page.request, origin);
    const active = await facilityApi.activeFacilities().catch(() => []);
    let facilityId: string;
    let facilityName: string;
    let activatedFacilityId: string | undefined;
    if (active.length) {
      facilityId = active[0].facilityId;
      facilityName = active[0].name;
      log.facility = `existing facility ${facilityName} (no usable room)`;
    } else {
      const f = await ensureFixtureFacility(admin);
      facilityId = f.id;
      facilityName = PAYMENT_FIXTURE.facility.name;
      activatedFacilityId = f.id;
      log.facility = f.detail;
      await expect
        .poll(() => facilityApi.facilityStatus(facilityId), {
          message: `ABO should return facility ${facilityName}`,
          timeout: PAYMENT_FIXTURE.aboSyncTimeoutMs,
          intervals: [3000, 5000, 10000],
        })
        .toBe(200);
    }

    // Add Room page (same flow as Admin-Room-Management); the room is kept for reuse by later runs
    const created: CreatedData = { roomIds: [], combinedIds: [] };
    const room = await createRoomViaUi(admin, created, {
      facilityName,
      nameLabel: PAYMENT_FIXTURE.roomLabel,
      rateDays: RATE_DAYS.filter((d) => d !== 'Public Holiday'),
      rateWindow: PAYMENT_FIXTURE.rateWindow,
      roomType: '', // first option: the Room Type list changes with the QA data
    });
    log.room = `created ${room.name} (${room.id}) in ${facilityName}`;

    // Admin changes reach ABO with a delay: wait until the new room passes the same checks as an existing room
    let picked: PickedRoom | undefined;
    await expect
      .poll(
        async () => !!(picked = await pickBookableRoom(page.request, origin, { ...pickOpts, preferredRoomId: room.id }).catch(() => undefined)),
        { message: `ABO should return the created room ${room.name} as bookable`, timeout: PAYMENT_FIXTURE.aboSyncTimeoutMs, intervals: [5000, 10000] }
      )
      .toBe(true);
    return { ...toRoom(picked!, 'created test room'), facilityId, facilityName, activatedFacilityId };
  } finally {
    await test.info().attach('PAYMENT test room', { body: JSON.stringify(log, null, 2), contentType: 'text/plain' }).catch(() => {});
    console.log(`[${TAG}] test room: ${JSON.stringify(log)}`);
    await adminContext?.close().catch(() => {});
    await context.close().catch(() => {});
  }
}

