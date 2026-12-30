import { test, Browser, BrowserContextOptions } from '@playwright/test';
import { ngcomLoginAndNavigate } from '../../utils/ngcomLogin';
import { AboBasePage } from '../pages/AboBasePage';
import { NoDataError, firstLine } from './apiError';
import { FacilityApi } from './facilityApi';
import { cleanupFixture, isFixtureRoom, workerMayRestart } from './fixtureCleanup';
import { openAdmin } from './fixtureFacility';
import { createBookableRoom } from './fixtureRoom';
import { seedFacility } from './fixtureSeed';
import { pickBookableRoom } from './roomPicker';

/**
 * Test room for NGCOM-EVN-PAYMENT and NGCOM-EVN-337, resolved once per worker (no hard-coded room / facility ID):
 *
 * 1. ABO lookup (read-only): tests/helpers/roomPicker.ts - every active facility -> every active room whose
 *    GET /resources/{id} is 200, with a weekday Room Rate and a bookable day in the payment date range.
 *    A configured room (preferredRoomId) is used or reported as unusable, never replaced.
 *    When the lookup itself fails (5xx, network) this throws: nothing is created on a broken environment.
 * 2. The lookup worked and found nothing: Admin Portal with the session saved by admin.setup.ts:
 *    - facility: the first active ABO facility, or (none) the test facility (activated by name, or created);
 *    - equipment (minAddOns) and room, with a Room Type that has a booking rule (fixtureRoom.ts). They are deleted
 *      again when a later step fails.
 * 3. Admin session expired (needs Azure AD MFA): throws with the command to run.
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
} as const;

export interface PaymentRoom {
  roomId: string;
  roomName: string;
  facilityId: string;
  facilityName: string;
  source: string;
  /** label of the rooms this spec creates (AUTO-ROOM-{label}-...) */
  label: string;
  /** the room is in the test facility (set back to inactive in afterAll) */
  inFixtureFacility: boolean;
}

export interface PaymentRoomOptions {
  /** days from today the tests book in */
  fromDays: number;
  toDays: number;
  preferredRoomId?: string;
  minWindowMinutes?: number;
  minFreeSlots?: number;
  /** Add-ons a created room gets (existing rooms: most add-ons preferred, not required) */
  minAddOns?: number;
  /** Own label / test facility, so specs do not clean up each other's data. Default: PAYMENT_FIXTURE */
  fixture?: { label: string; facilityName: string };
}

const TAG = 'PAYMENT';

/**
 * afterAll: the test facility is set back to inactive. With deleteRooms the rooms / equipment this spec created are
 * deleted too, unless a new worker may still need them (see workerMayRestart). Never throws.
 */
export async function cleanupPaymentRoom(browser: Browser, room: PaymentRoom | undefined, opts: { deleteRooms?: boolean } = {}): Promise<void> {
  if (!room) return;
  await cleanupFixture(browser, {
    tag: TAG,
    deleteLabel: opts.deleteRooms && isFixtureRoom(room.roomName, room.label) && !workerMayRestart() ? room.label : undefined,
    facilities: room.inFixtureFacility ? [{ id: room.facilityId, name: room.facilityName }] : [],
  });
}

/** Resolve the test room (see the file header) */
export async function resolvePaymentRoom(browser: Browser, aboUse: BrowserContextOptions, bookingUrl: string, opts: PaymentRoomOptions): Promise<PaymentRoom> {
  const origin = new URL(bookingUrl).origin;
  const log: Record<string, unknown> = {};
  const label = opts.fixture?.label ?? PAYMENT_FIXTURE.roomLabel;
  const testFacility = { ...PAYMENT_FIXTURE.facility, name: opts.fixture?.facilityName ?? PAYMENT_FIXTURE.facility.name };
  const done = (r: { roomId: string; roomName: string; facilityId: string; facilityName: string }, source: string): PaymentRoom => {
    log.source = `${source}: ${r.facilityName} / ${r.roomName} (${r.roomId})`;
    const { roomId, roomName, facilityId, facilityName } = r;
    return { roomId, roomName, facilityId, facilityName, source, label, inFixtureFacility: facilityName === testFacility.name };
  };
  const context = await browser.newContext(aboUse);
  try {
    const page = await context.newPage();
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, bookingUrl);
    const range = {
      fromDays: opts.fromDays,
      toDays: opts.toDays,
      minWindowMinutes: opts.minWindowMinutes ?? 30,
      minFreeSlots: opts.minFreeSlots,
    };

    // ---- 1. ABO lookup (read-only): only "no data" continues, every other error stops here ----
    const found = await pickBookableRoom(page.request, origin, { ...range, preferredRoomId: opts.preferredRoomId }).catch((e) => {
      log.lookup = firstLine(e, 600);
      if (e instanceof NoDataError) return undefined;
      throw e;
    });
    if (found) return done(found, 'existing ABO room');

    // ---- 2. no usable room: create the data through Admin ----
    const roomOpts = {
      tag: TAG,
      label,
      rateWindow: PAYMENT_FIXTURE.rateWindow,
      range,
      minAddOns: opts.minAddOns,
      aboSyncTimeoutMs: PAYMENT_FIXTURE.aboSyncTimeoutMs,
    };
    const active = await new FacilityApi(page.request, origin).activeFacilities();
    if (active.length) {
      const { facilityId, name: facilityName } = active[0];
      log.facility = `existing facility ${facilityName} (no usable room)`;
      const admin = await openAdmin(browser, TAG);
      try {
        const room = await createBookableRoom(admin.page, page.request, origin, { ...roomOpts, facilityName });
        return done({ roomId: room.id, roomName: room.name, facilityId, facilityName }, 'created test room');
      } finally {
        await admin.context.close().catch(() => {});
      }
    }
    const seeded = await seedFacility(browser, page.request, origin, { ...roomOpts, facility: testFacility, rooms: 1 });
    log.facility = seeded.detail;
    const [room] = seeded.rooms;
    return done({ roomId: room.id, roomName: room.name, facilityId: seeded.id, facilityName: seeded.name }, 'test room in the test facility');
  } finally {
    await test.info().attach('PAYMENT test room', { body: JSON.stringify(log, null, 2), contentType: 'text/plain' }).catch(() => {});
    console.log(`[${TAG}] test room: ${JSON.stringify(log)}`);
    await context.close().catch(() => {});
  }
}
