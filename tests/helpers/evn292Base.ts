import { test, Browser, BrowserContextOptions } from '@playwright/test';
import { ngcomLoginAndNavigate } from '../../utils/ngcomLogin';
import { AboBasePage } from '../pages/AboBasePage';
import { EVN292_BASE_FIXTURE } from '../data/evn292.data';
import { FacilityApi } from './facilityApi';
import { cleanupFixture, workerMayRestart } from './fixtureCleanup';
import { seedFacility } from './fixtureSeed';
import { RoomRateApi } from './roomRate';

/**
 * EVN-292 shared preparation (beforeAll): every test needs a facility with rooms, and Test Case 9 / 11 need a room with
 * a Room Type (the results page only shows tabs of types that have rooms). When ABO has no such room, the facility
 * EVN292_BASE_FIXTURE is prepared through Admin with rooms of different Room Types.
 * Separate from the Test Case 5 facility (evn292Fixture.ts), which is cleaned up inside that test.
 */

const TAG = 'EVN-292';

/** Returns the test facility when it is in use (pass it to cleanupSearchData), undefined when QA data is enough */
export async function prepareSearchData(browser: Browser, aboUse: BrowserContextOptions, bookingUrl: string): Promise<{ id: string; name: string } | undefined> {
  const b = EVN292_BASE_FIXTURE;
  const origin = new URL(bookingUrl).origin;
  const context = await browser.newContext(aboUse);
  try {
    const page = await context.newPage();
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, bookingUrl);
    // a failed request throws here: nothing is created when the lookup did not work
    const rooms = new RoomRateApi(page.request, origin);
    const found: string[] = [];
    for (const f of await new FacilityApi(page.request, origin).activeFacilities()) {
      if (f.name === b.facility.name) continue; // left active by an interrupted run: handled by seedFacility
      const typed = (await rooms.activeRooms(f.facilityId)).filter((r) => r.roomTypeId);
      if (typed.length) found.push(`${f.name} (${typed.length})`);
    }
    if (found.length && !b.force) {
      console.log(`[${TAG}] existing facilities with rooms: ${found.join(', ')}`);
      return undefined;
    }
    const seeded = await seedFacility(browser, page.request, origin, {
      tag: TAG,
      facility: b.facility,
      label: b.roomLabel,
      rooms: b.rooms,
      distinctTypes: true,
      rateWindow: b.rateWindow,
      range: b.range,
      aboSyncTimeoutMs: b.aboSyncTimeoutMs,
    });
    await test.info().attach('EVN-292 test facility', { body: JSON.stringify(seeded, null, 2), contentType: 'text/plain' });
    console.log(`[${TAG}] test facility: ${JSON.stringify(seeded)}`);
    return { id: seeded.id, name: seeded.name };
  } finally {
    await context.close().catch(() => {});
  }
}

/** afterAll: delete the created rooms (kept when a new worker may need them), deactivate the facility. Never throws. */
export async function cleanupSearchData(browser: Browser, facility: { id: string; name: string } | undefined): Promise<void> {
  if (!facility) return;
  await cleanupFixture(browser, {
    tag: TAG,
    deleteLabel: workerMayRestart() ? undefined : EVN292_BASE_FIXTURE.roomLabel,
    facilities: [facility],
  });
}
