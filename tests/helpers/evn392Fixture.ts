import { test, Browser, BrowserContextOptions } from '@playwright/test';
import { ADMIN_AUTH_FILE } from '../../utils/adminAuth';
import { ngcomLoginAndNavigate } from '../../utils/ngcomLogin';
import { AboBasePage } from '../pages/AboBasePage';
import { EVN392_DATA, EVN392_SEED } from '../data/evn392.data';
import { firstLine } from './apiError';
import { ApiFacility, ApiFacilityRoom, FacilityApi } from './facilityApi';
import { cleanupFixture, workerMayRestart } from './fixtureCleanup';
import { seedFacility } from './fixtureSeed';

/**
 * EVN-392 facilities, resolved once in beforeAll. Existing data first, only what is missing is created through Admin:
 *   - main facility (TC1 / TC2 / TC3 / TC5): any active facility with rooms; a map location (TC1), a room with a Room
 *     Type (TC3) and more rooms are preferred. EVN392_DEFAULT_FACILITY (name) is tried first;
 *   - many rooms (TC4 / TC6): the facility with the most rooms, at least EVN392_SEED.rooms;
 *   - empty (TC4): an active facility without rooms.
 * EVN392_*_FACILITY_ID force a facility. No main facility and no way to create one: throws, so every test fails.
 * When only the TC4 data cannot be created, the reason is kept in tc4Problem and only TC4 fails.
 */

const TAG = 'EVN-392';
const ADMIN_STATE = process.env.EVN392_ADMIN_AUTH_FILE || ADMIN_AUTH_FILE;

export interface FacilityData {
  facilityId: string;
  manyRoomsFacilityId: string;
  emptyFacilityId: string;
  tc4Problem?: string;
  /** test facilities in use (rooms deleted / set to inactive in afterAll) */
  seeded: { id: string; name: string }[];
}

type Candidate = { f: ApiFacility; rooms: ApiFacilityRoom[] };

function pickMain(list: Candidate[]): Candidate | undefined {
  const score = ({ f, rooms }: Candidate) =>
    (f.name === EVN392_DATA.preferredFacilityName ? 4 : 0) + (f.facilityMap ? 2 : 0) + (rooms.some((r) => r.roomTypeId) ? 1 : 0);
  return list.filter((c) => c.rooms.length > 0).sort((a, b) => score(b) - score(a) || b.rooms.length - a.rooms.length)[0];
}

/** Fills `data` step by step, so afterAll can clean up what exists even when a later step throws */
export async function resolveFacilities(browser: Browser, aboUse: BrowserContextOptions, bookingUrl: string, data: FacilityData): Promise<void> {
  const origin = new URL(bookingUrl).origin;
  const log: Record<string, unknown> = { forceSeed: EVN392_SEED.force };
  const context = await browser.newContext(aboUse);
  try {
    const page = await context.newPage();
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, bookingUrl);
    const api = new FacilityApi(page.request, origin);
    const existing: Candidate[] = [];
    const testNames: string[] = [EVN392_SEED.facility.name, EVN392_SEED.emptyFacilityName];
    if (!EVN392_SEED.force) {
      for (const f of await api.activeFacilities()) {
        // own test facilities left active by an interrupted run are handled by seedFacility
        if (!testNames.includes(f.name)) existing.push({ f, rooms: await api.rooms(f.facilityId) });
      }
    }
    log.existing = existing.map(({ f, rooms }) => `${f.name}: ${rooms.length} room(s)`);

    const seed = async (name: string, rooms: number): Promise<string> => {
      const s = await seedFacility(browser, page.request, origin, {
        tag: TAG,
        facility: { ...EVN392_SEED.facility, name },
        label: EVN392_SEED.roomLabel,
        rooms,
        rateWindow: EVN392_SEED.rateWindow,
        range: EVN392_SEED.range,
        aboSyncTimeoutMs: EVN392_SEED.aboSyncTimeoutMs,
        authFile: ADMIN_STATE,
      });
      data.seeded.push({ id: s.id, name: s.name });
      return s.id;
    };

    const main = EVN392_DATA.facilityId || pickMain(existing)?.f.facilityId;
    const most = [...existing].sort((a, b) => b.rooms.length - a.rooms.length)[0];
    data.manyRoomsFacilityId = EVN392_DATA.manyRoomsFacilityId || (most?.rooms.length >= EVN392_SEED.rooms ? most.f.facilityId : '');
    data.emptyFacilityId = EVN392_DATA.emptyFacilityId || (existing.find((c) => c.rooms.length === 0)?.f.facilityId ?? '');

    // no main facility: the test facility serves TC1-TC6
    data.facilityId = main || (await seed(EVN392_SEED.facility.name, EVN392_SEED.rooms));
    if (!main && !data.manyRoomsFacilityId) data.manyRoomsFacilityId = data.facilityId;
    try {
      if (!data.manyRoomsFacilityId) data.manyRoomsFacilityId = await seed(EVN392_SEED.facility.name, EVN392_SEED.rooms);
      if (!data.emptyFacilityId) data.emptyFacilityId = await seed(EVN392_SEED.emptyFacilityName, 0);
    } catch (e) {
      data.tc4Problem = firstLine(e, 600);
      // TC6 needs one room only
      data.manyRoomsFacilityId ||= most?.rooms.length ? most.f.facilityId : data.facilityId;
    }
  } finally {
    log.resolved = data;
    await test.info().attach('EVN-392 test data', { body: JSON.stringify(log, null, 2), contentType: 'text/plain' }).catch(() => {});
    console.log(`[${TAG}] test data: ${JSON.stringify(log)}`);
    await context.close().catch(() => {});
  }
}

/** afterAll: delete the created rooms (kept when a new worker may need them), deactivate the facilities. Never throws. */
export async function cleanupFacilities(browser: Browser, data: FacilityData): Promise<void> {
  if (!data.seeded.length) return;
  await cleanupFixture(browser, {
    tag: TAG,
    deleteLabel: workerMayRestart() ? undefined : EVN392_SEED.roomLabel,
    facilities: data.seeded,
    authFile: ADMIN_STATE,
  });
}
