import { test, Browser, BrowserContextOptions } from '@playwright/test';
import { ngcomLoginAndNavigate } from '../../utils/ngcomLogin';
import { AboBasePage } from '../pages/AboBasePage';
import { EVN396_DATA, EVN396_FIXTURE } from '../data/evn396.data';
import { firstLine, serviceFailure } from './apiError';
import { FacilityApi } from './facilityApi';
import { cleanupFixture, isFixtureRoom, workerMayRestart } from './fixtureCleanup';
import { openAdmin } from './fixtureFacility';
import { createBookableRoom } from './fixtureRoom';
import { seedFacility } from './fixtureSeed';
import { checkBookableRoom, PickRoomOptions } from './roomPicker';
import { RoomRateApi } from './roomRate';

/**
 * EVN-396 test data, resolved once in beforeAll ("Facility first, then Room"; nothing is hard-coded):
 *
 * Configured room: EVN396_ROOM_ID / EVN396_ROOM_NAME, when set, is used directly (an unusable room is an error).
 * Existing data: active facilities (EVN396_FACILITY_ID / _NAME first) and their active rooms. A room is usable when
 *   GET /resources/{id} is 200, a weekday Room Rate is >= minRateWindowMinutes long, and the calendar has a bookable day
 *   in [today + bookableFromDays, today + bookableToDays]. The room with the most add-ons wins (Test Case 11 needs 2).
 * No usable room: created through Admin with EVN396_FIXTURE.minAddOns add-ons and a Room Type that has a booking rule,
 *   in the first active facility, or in the test facility when there is none (or EVN396_FORCE_FIXTURE=1).
 *
 * No test.skip: when the lookup fails or data cannot be created, this throws with the reason.
 */

const TAG = 'EVN-396';
const RANGE: PickRoomOptions = {
  fromDays: EVN396_FIXTURE.bookableFromDays,
  toDays: EVN396_FIXTURE.bookableToDays,
  minWindowMinutes: EVN396_FIXTURE.minRateWindowMinutes,
};

export interface BookingRoom {
  facilityId: string;
  facilityName: string;
  roomId: string;
  roomName: string;
  /** how the data was chosen (attached to the report) */
  log: Record<string, unknown>;
}

type RoomChoice = Omit<BookingRoom, 'log'>;

/** The room set in EVN396_ROOM_ID / EVN396_ROOM_NAME. Throws when it is missing or unusable (never replaced by another) */
async function configuredRoom(api: RoomRateApi, facilities: { facilityId: string }[]): Promise<RoomChoice> {
  const { roomId, roomName } = EVN396_DATA;
  let id = roomId;
  if (!id) {
    for (const f of facilities) {
      id = (await api.activeRooms(f.facilityId)).find((r) => r.name === roomName)?.resourceId ?? '';
      if (id) break;
    }
    if (!id) throw new Error(`EVN-396: EVN396_ROOM_NAME "${roomName}" is not an active room of any active facility on ABO`);
  }
  const check = await checkBookableRoom(api, id, RANGE);
  if (check.reason) throw new Error(`EVN-396: the configured room ${id} "${check.name || roomName}" is not usable: ${check.reason}`);
  const room = await api.room(id);
  return { facilityId: room.facilityId, facilityName: room.facility?.name ?? '', roomId: id, roomName: room.name };
}

/** Best usable room of the facility (most add-ons), or undefined. Checks go to `log`, failed requests to `failures`. */
async function findUsableRoom(api: RoomRateApi, facilityId: string, log: Record<string, string>, failures: string[]): Promise<{ id: string; name: string } | undefined> {
  const rooms = await api.activeRooms(facilityId).catch((e) => {
    failures.push(firstLine(e));
    return [];
  });
  let best: { id: string; name: string; addOns: number } | undefined;
  for (const { resourceId: id } of rooms) {
    const r = await checkBookableRoom(api, id, RANGE);
    log[`${id} ${r.name}`.trim()] = r.reason || `usable, ${r.addOns} add-on(s)`;
    if (r.serviceFailed) failures.push(`${id}: ${r.reason}`);
    if (!r.reason && (!best || r.addOns > best.addOns)) best = { id, name: r.name, addOns: r.addOns };
  }
  return best;
}

/** Resolve the facility and room for EVN-396 (see the file header). Throws with the reason when impossible. */
export async function resolveBookingRoom(browser: Browser, aboUse: BrowserContextOptions, bookingUrl: string): Promise<BookingRoom> {
  const log: Record<string, unknown> = { force: EVN396_FIXTURE.force };
  const context = await browser.newContext(aboUse);
  const done = (room: RoomChoice, source: string): BookingRoom => {
    Object.assign(log, { source, room });
    return { ...room, log };
  };
  try {
    const page = await context.newPage();
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, bookingUrl);
    const origin = new URL(bookingUrl).origin;
    const facilityApi = new FacilityApi(page.request, origin);
    const roomApi = new RoomRateApi(page.request, origin);

    // ---- configured room: used as is, or a clear error ----
    if (EVN396_DATA.roomId || EVN396_DATA.roomName) {
      const room = await configuredRoom(roomApi, EVN396_DATA.roomId ? [] : await facilityApi.activeFacilities());
      return done(room, 'configured room (EVN396_ROOM_ID / EVN396_ROOM_NAME)');
    }

    // ---- a usable room in an existing facility (the configured facility first) ----
    const active = EVN396_FIXTURE.force ? [] : await facilityApi.activeFacilities();
    const preferred = (f: { facilityId: string; name: string }) =>
      (!!EVN396_DATA.facilityId && f.facilityId === EVN396_DATA.facilityId) || (!!EVN396_DATA.facilityName && f.name === EVN396_DATA.facilityName);
    const facilities = [...active.filter(preferred), ...active.filter((f) => !preferred(f))];
    log.activeFacilities = active.map((f) => `${f.facilityId} ${f.name}`);
    const checks: Record<string, string> = {};
    log.roomChecks = checks;
    const failures: string[] = [];
    for (const f of facilities) {
      const room = await findUsableRoom(roomApi, f.facilityId, checks, failures);
      if (room) return done({ facilityId: f.facilityId, facilityName: f.name, roomId: room.id, roomName: room.name }, 'existing room');
    }
    if (failures.length) throw serviceFailure(`${TAG}: looking for a usable room`, failures.slice(0, 5).join(' | '));

    // ---- nothing usable: create the missing level(s) through Admin ----
    const roomOpts = {
      tag: TAG,
      label: EVN396_FIXTURE.roomLabel,
      rateWindow: EVN396_FIXTURE.rateWindow,
      range: RANGE,
      minAddOns: EVN396_FIXTURE.minAddOns,
      aboSyncTimeoutMs: EVN396_FIXTURE.aboSyncTimeoutMs,
    };
    if (facilities.length) {
      const { facilityId, name: facilityName } = facilities[0];
      const admin = await openAdmin(browser, TAG);
      try {
        const room = await createBookableRoom(admin.page, page.request, origin, { ...roomOpts, facilityName });
        return done({ facilityId, facilityName, roomId: room.id, roomName: room.name }, 'created test room in an existing facility');
      } finally {
        await admin.context.close().catch(() => {});
      }
    }
    const seeded = await seedFacility(browser, page.request, origin, { ...roomOpts, facility: EVN396_FIXTURE.facility, rooms: 1 });
    log.facilityAction = seeded.detail;
    const [room] = seeded.rooms;
    return done({ facilityId: seeded.id, facilityName: seeded.name, roomId: room.id, roomName: room.name }, 'test room in the test facility');
  } finally {
    await test.info().attach('EVN-396 test data', { body: JSON.stringify(log, null, 2), contentType: 'text/plain' }).catch(() => {});
    console.log(`[${TAG}] test data: ${JSON.stringify({ source: log.source, room: log.room, facilityAction: log.facilityAction })}`);
    await context.close().catch(() => {});
  }
}

/**
 * afterAll. The test facility is set back to Inactive, so the ABO lists of other suites are not affected. Rooms and
 * equipment created by this spec are deleted (EVN396_CLEANUP=0 keeps them), unless a new worker may still need them
 * (see workerMayRestart). Never throws; leftovers are reported as CLEANUP NEEDED.
 */
export async function cleanupBookingRoom(browser: Browser, data: BookingRoom | undefined): Promise<void> {
  if (!data) return;
  const { roomLabel, cleanup, facility } = EVN396_FIXTURE;
  await cleanupFixture(browser, {
    tag: TAG,
    deleteLabel: cleanup && isFixtureRoom(data.roomName, roomLabel) && !workerMayRestart() ? roomLabel : undefined,
    facilities: data.facilityName === facility.name ? [{ id: data.facilityId, name: data.facilityName }] : [],
  });
}
