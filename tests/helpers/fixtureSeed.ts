import { APIRequestContext, Browser } from '@playwright/test';
import { FacilityApi } from './facilityApi';
import { cleanupFixture, isFixtureRoom } from './fixtureCleanup';
import { FixtureFacility, ensureFixtureFacility, openAdmin } from './fixtureFacility';
import { BookableRoomOptions, createBookableRoom } from './fixtureRoom';
import { checkBookableRoom } from './roomPicker';
import { RoomRateApi } from './roomRate';

export interface SeedOptions extends Omit<BookableRoomOptions, 'facilityName'> {
  facility: FixtureFacility;
  /** Bookable rooms the facility must have; 0 = facility only */
  rooms: number;
  /** Prefer a different Room Type for each created room (default: all rooms get the first type that works) */
  distinctTypes?: boolean;
  authFile?: string;
}

export interface SeededFacility {
  id: string;
  name: string;
  detail: string;
  rooms: { id: string; name: string }[];
  /** Room Type of the first room created now (undefined when every room was reused) */
  roomType?: string;
}

/**
 * Fixed test facility with `rooms` bookable rooms: the facility is reused / activated / created, usable rooms of an
 * earlier run are reused, only the missing ones are created. When a step fails, the rooms and equipment with this label
 * are deleted and the facility is set back to inactive.
 */
export async function seedFacility(browser: Browser, abo: APIRequestContext, origin: string, o: SeedOptions): Promise<SeededFacility> {
  const admin = await openAdmin(browser, o.tag, o.authFile);
  let facility: { id: string; name: string; detail: string } | undefined;
  try {
    facility = await ensureFixtureFacility(admin.page, new FacilityApi(abo, origin), o.facility, o.tag, o.aboSyncTimeoutMs);
    const seeded: SeededFacility = { ...facility, rooms: [] };
    if (o.rooms === 0) return seeded;

    const api = new RoomRateApi(abo, origin);
    for (const r of (await api.activeRooms(facility.id)).filter((x) => isFixtureRoom(x.name, o.label))) {
      const check = await checkBookableRoom(api, r.resourceId, o.range);
      if (check.serviceFailed) throw new Error(`${o.tag}: checking test room ${r.name} failed: ${check.reason}`);
      if (!check.reason && check.addOns >= (o.minAddOns ?? 0)) seeded.rooms.push({ id: r.resourceId, name: r.name });
    }
    const usedTypes: string[] = [];
    while (seeded.rooms.length < o.rooms) {
      const room = await createBookableRoom(admin.page, abo, origin, {
        ...o,
        facilityName: facility.name,
        roomType: o.roomType || (o.distinctTypes ? undefined : usedTypes[0]),
        avoidRoomTypes: o.distinctTypes ? usedTypes : undefined,
      });
      usedTypes.push(room.roomType);
      seeded.rooms.push({ id: room.id, name: room.name });
    }
    seeded.roomType = usedTypes[0];
    return seeded;
  } catch (e) {
    if (facility) {
      await cleanupFixture(browser, { tag: o.tag, deleteLabel: o.rooms ? o.label : undefined, facilities: [facility], authFile: o.authFile });
    }
    throw e;
  } finally {
    await admin.context.close().catch(() => {});
  }
}
