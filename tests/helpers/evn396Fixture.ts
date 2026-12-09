import { test, expect, Browser, BrowserContextOptions, Page } from '@playwright/test';
import * as fs from 'fs';
import { ADMIN_AUTH_FILE } from '../../utils/adminAuth';
import { ngcomLoginAndNavigate } from '../../utils/ngcomLogin';
import { AboBasePage } from '../pages/AboBasePage';
import { EVN396_DATA, EVN396_FIXTURE } from '../data/evn396.data';
import { RATE_DAYS } from '../data/room.data';
import { FacilityApi, AdminFacilityApi } from './facilityApi';
import { RoomRateApi, RatePlan } from './roomRate';
import { formatYmd } from './date';
import { cleanupResources, reportCleanupNeeded } from './cleanup';
import { API_BASE, API_HEADERS, ADMIN_ORIGIN, CreatedData, createRoomViaUi } from './room.helpers';

/**
 * EVN-396 test data, resolved once in beforeAll ("Facility first, then Room"; nothing is hard-coded):
 *
 * Level 1 - Facility
 *   GET /facilities?status=active (ABO session). EVN396_FACILITY_ID / EVN396_FACILITY_NAME is tried first.
 *   No active facility (or EVN396_FORCE_FIXTURE=1): the test facility EVN396_FIXTURE.facility.name is found by name
 *   and activated, or created with POST /facilities (Admin session, same API as EVN-392).
 *
 * Level 2 - Room
 *   Active rooms of each facility (EVN396_ROOM_ID first). A room is usable when
 *     GET /resources/{id} is 200, a weekday Room Rate is >= minRateWindowMinutes long, and
 *     GET /resources/{id}/calendar has a bookable day in [today + bookableFromDays, today + bookableToDays].
 *   Among usable rooms the one with the most add-ons wins (Test Case 11 needs 2).
 *   No usable room: a test room is created in the facility found above through the Admin Add Room page
 *   (createRoomViaUi: capacity, every-day Room Rate, an Add-On when the facility has equipment), then the tests wait
 *   until ABO returns it as bookable.
 *
 * No test.skip: when data cannot be found or created (e.g. the Admin session expired) this throws with the reason,
 * so the tests fail with a clear message.
 */

const TAG = 'EVN-396';
const WEEK_DAYS = RATE_DAYS.filter((d) => d !== 'Public Holiday');

export interface BookingRoom {
  facilityId: string;
  facilityName: string;
  roomId: string;
  roomName: string;
  /** room created by this run (deleted in afterAll only with EVN396_CLEANUP=1) */
  createdRoomId?: string;
  /** test facility activated / created by this run (set back to inactive in afterAll) */
  activatedFacilityId?: string;
  /** how the data was chosen (attached to the report) */
  log: Record<string, unknown>;
}

function addDays(days: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d;
}

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Why a room cannot be used ('' = usable), plus its number of add-ons */
async function checkRoom(api: RoomRateApi, roomId: string): Promise<{ reason: string; addOns: number; name: string }> {
  let name = '';
  try {
    const room = await api.room(roomId);
    name = room.name;
    if (room.status && room.status !== 'active') return { reason: `status ${room.status}`, addOns: 0, name };
    const plans: RatePlan[] = await api.ratePlans(roomId);
    const longest = Math.max(
      0,
      ...plans.filter((p) => p.applies.type === 'weekdays').map((p) => minutes(p.endTime) - minutes(p.startTime))
    );
    if (longest < EVN396_FIXTURE.minRateWindowMinutes) {
      return { reason: `longest weekday Room Rate ${longest} min (< ${EVN396_FIXTURE.minRateWindowMinutes})`, addOns: 0, name };
    }
    const from = formatYmd(addDays(EVN396_FIXTURE.bookableFromDays));
    const to = formatYmd(addDays(EVN396_FIXTURE.bookableToDays));
    const days = await api.calendar(roomId, from, to);
    if (!days.some((d) => d.bookable)) return { reason: `no bookable day ${from}..${to}`, addOns: 0, name };
    return { reason: '', addOns: room.equipment?.length ?? 0, name };
  } catch (e) {
    return { reason: String(e).split('\n')[0].slice(0, 200), addOns: 0, name };
  }
}

/** Best usable room of the facility (most add-ons), or undefined. Every check is written to `log`. */
async function findUsableRoom(
  api: RoomRateApi,
  facilityId: string,
  log: Record<string, string>
): Promise<{ id: string; name: string } | undefined> {
  const ids = (await api.activeRooms(facilityId).catch(() => [])).map((r) => r.resourceId);
  if (EVN396_DATA.roomId) {
    const i = ids.indexOf(EVN396_DATA.roomId);
    if (i > 0) ids.splice(i, 1);
    if (i !== 0) ids.unshift(EVN396_DATA.roomId);
  }
  let best: { id: string; name: string; addOns: number } | undefined;
  for (const id of ids) {
    const r = await checkRoom(api, id);
    log[`${id} ${r.name}`.trim()] = r.reason || `usable, ${r.addOns} add-on(s)`;
    if (r.reason) continue;
    if (id === EVN396_DATA.roomId) return { id, name: r.name }; // explicitly requested room wins
    if (!best || r.addOns > best.addOns) best = { id, name: r.name, addOns: r.addOns };
  }
  return best;
}

function adminDataError(detail: string): Error {
  return new Error(
    `EVN-396: QA has no usable Facility / Room, and creating test data through Admin failed: ${detail}. ` +
      'If the Admin session expired run: npx playwright test --project=admin-setup (approve MFA), then re-run.'
  );
}

/** Level 1 fallback: find the test facility by name and make it active, or create it. Returns its id. */
async function ensureFixtureFacility(admin: Page, log: Record<string, unknown>): Promise<string> {
  const api = new AdminFacilityApi(admin.request, ADMIN_ORIGIN);
  const f = EVN396_FIXTURE.facility;
  const existing = await api.findByName(f.name);
  if (existing) {
    if (existing.status !== 'active') {
      const outcome = await api.setStatus(existing.facilityId, 'active');
      if (!outcome.ok) throw adminDataError(`activating ${f.name}: ${outcome.detail}`);
    }
    log.facilityAction = `reused test facility ${f.name} (was ${existing.status})`;
    return existing.facilityId;
  }
  const created = await api.create({
    name: f.name,
    description: f.description,
    contactNo: f.contactNo,
    address: { ...f.address },
    operationHours: f.operationHours.map((h) => ({ ...h, days: [...h.days] })),
    facilityMap: f.facilityMap,
  });
  if (!created.ok) throw adminDataError(created.detail);
  log.facilityAction = `created test facility ${f.name}`;
  return created.facilityId;
}

/** Level 2 fallback: Admin Add Room page. Adds an Add-On when the facility has equipment, otherwise none. */
async function createTestRoom(admin: Page, facilityName: string, log: Record<string, unknown>): Promise<{ id: string; name: string }> {
  const base = {
    facilityName,
    nameLabel: EVN396_FIXTURE.roomLabel,
    rateDays: WEEK_DAYS,
    rateWindow: EVN396_FIXTURE.rateWindow,
    roomType: '', // first option: the Room Type list changes with the QA data
  };
  const created: CreatedData = { roomIds: [], combinedIds: [] };
  try {
    const room = await createRoomViaUi(admin, created, { ...base, addOn: true });
    log.roomAction = `created ${room.name} in ${facilityName} with add-on ${room.addOnName}`;
    return room;
  } catch (e) {
    if (!/Add-On Equipment/.test(String(e)) || created.roomIds.length) throw e;
    // the facility has no equipment (e.g. a newly created facility)
    const room = await createRoomViaUi(admin, created, base);
    log.roomAction = `created ${room.name} in ${facilityName} without add-ons (facility has no Add-On Equipment; Test Case 11 needs 2)`;
    return room;
  }
}

async function waitForAbo<T>(fn: () => Promise<T>, expected: T, message: string): Promise<void> {
  await expect
    .poll(fn, { message, timeout: EVN396_FIXTURE.aboSyncTimeoutMs, intervals: [3000, 5000, 10000] })
    .toBe(expected);
}


/** Resolve the facility and room for EVN-396 (see the file header). Throws with the reason when impossible. */
export async function resolveBookingRoom(browser: Browser, aboUse: BrowserContextOptions, bookingUrl: string): Promise<BookingRoom> {
  const result: BookingRoom = { facilityId: '', facilityName: '', roomId: '', roomName: '', log: {} };
  const checks: Record<string, string> = {};
  result.log.force = EVN396_FIXTURE.force;
  result.log.roomChecks = checks;
  const context = await browser.newContext(aboUse);
  let admin: Page | undefined;
  try {
    const page = await context.newPage();
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, bookingUrl);
    const origin = new URL(bookingUrl).origin;
    const facilityApi = new FacilityApi(page.request, origin);
    const roomApi = new RoomRateApi(page.request, origin);

    // ---- Level 1: existing facilities (the configured one first) ----
    const active = EVN396_FIXTURE.force ? [] : await facilityApi.activeFacilities();
    const preferred = (f: { facilityId: string; name: string }) =>
      (!!EVN396_DATA.facilityId && f.facilityId === EVN396_DATA.facilityId) || (!!EVN396_DATA.facilityName && f.name === EVN396_DATA.facilityName);
    const facilities = [...active.filter(preferred), ...active.filter((f) => !preferred(f))];
    result.log.activeFacilities = active.map((f) => `${f.facilityId} ${f.name}`);

    // ---- Level 2: a usable room in an existing facility ----
    for (const f of facilities) {
      const room = await findUsableRoom(roomApi, f.facilityId, checks);
      if (room) {
        Object.assign(result, { facilityId: f.facilityId, facilityName: f.name, roomId: room.id, roomName: room.name });
        result.log.source = 'existing room';
        return result;
      }
    }

    // ---- nothing usable: create the missing level(s) through Admin ----
    if (!fs.existsSync(ADMIN_AUTH_FILE)) throw adminDataError(`no Admin session file ${ADMIN_AUTH_FILE}`);
    const adminContext = await browser.newContext({ storageState: ADMIN_AUTH_FILE, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
    admin = await adminContext.newPage();
    const probe = await admin.request.get(`${API_BASE}/facilities?limit=1`, { headers: API_HEADERS, maxRedirects: 0 });
    if (!probe.ok()) throw adminDataError(`GET /facilities -> HTTP ${probe.status()}`);

    if (facilities.length > 0) {
      // facilities exist but none has a usable room: reuse the first (configured) facility
      result.facilityId = facilities[0].facilityId;
      result.facilityName = facilities[0].name;
      result.log.facilityAction = `existing facility ${facilities[0].name} (no usable room)`;
    } else {
      result.facilityId = await ensureFixtureFacility(admin, result.log);
      result.facilityName = EVN396_FIXTURE.facility.name;
      result.activatedFacilityId = result.facilityId;
      await waitForAbo(() => facilityApi.facilityStatus(result.facilityId), 200, `ABO should return facility ${result.facilityName}`);
      // a test room created by an earlier run is reused (avoids creating one per run / per worker)
      const reused = await findUsableRoom(roomApi, result.facilityId, checks);
      if (reused) {
        Object.assign(result, { roomId: reused.id, roomName: reused.name });
        result.log.source = 'reused test room in the test facility';
        return result;
      }
    }

    const room = await createTestRoom(admin, result.facilityName, result.log);
    Object.assign(result, { roomId: room.id, roomName: room.name, createdRoomId: room.id });
    result.log.source = 'created test room';
    // Admin changes reach ABO with a delay: wait until the room passes the same checks as an existing room
    let last = '';
    await waitForAbo(async () => (last = (await checkRoom(roomApi, room.id)).reason), '', `ABO should return the created room ${room.name} as bookable`).catch(
      (e) => {
        throw new Error(`${String(e).split('\n')[0]} (last check: ${last})`);
      }
    );
    return result;
  } finally {
    await test.info().attach('EVN-396 test data', { body: JSON.stringify(result, null, 2), contentType: 'text/plain' }).catch(() => {});
    console.log(`[${TAG}] test data: ${JSON.stringify({ facility: result.facilityName, room: `${result.roomId} ${result.roomName}`, source: result.log.source, facilityAction: result.log.facilityAction, roomAction: result.log.roomAction })}`);
    await admin?.context().close().catch(() => {});
    await context.close().catch(() => {});
  }
}


/**
 * afterAll. The test facility (only when this run activated / created it) is set back to Inactive so the ABO lists of
 * other suites are not affected; its test room is kept for the next run. A room created in an existing facility is
 * also kept for reuse unless EVN396_CLEANUP=1. Never throws; leftovers are reported as CLEANUP NEEDED.
 */
export async function cleanupBookingRoom(browser: Browser, data: BookingRoom | undefined): Promise<void> {
  const deleteRoom = EVN396_FIXTURE.cleanup && !!data?.createdRoomId;
  if (!data || (!data.activatedFacilityId && !deleteRoom)) return;
  if (!fs.existsSync(ADMIN_AUTH_FILE)) return reportCleanupNeeded(TAG, `no Admin session to clean up ${data.facilityName} / ${data.roomName}`);
  const context = await browser.newContext({ storageState: ADMIN_AUTH_FILE, ignoreHTTPSErrors: true });
  try {
    if (deleteRoom) {
      await cleanupResources(TAG, context.request, API_BASE, API_HEADERS, [
        { path: `/resources/${data.createdRoomId}`, label: `test room ${data.roomName}` },
      ]);
    }
    if (data.activatedFacilityId) {
      const outcome = await new AdminFacilityApi(context.request, ADMIN_ORIGIN).setStatus(data.activatedFacilityId, 'inactive');
      if (outcome.ok) console.log(`[${TAG}] cleanup: test facility ${data.facilityName} set to inactive`);
      else reportCleanupNeeded(TAG, `test facility ${data.facilityName}: ${outcome.detail}`);
    }
  } catch (e) {
    reportCleanupNeeded(TAG, `cleanup threw: ${String(e).slice(0, 300)}`);
  } finally {
    await context.close().catch(() => {});
  }
}

