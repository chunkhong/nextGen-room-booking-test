import { expect, APIRequestContext, Page } from '@playwright/test';
import { RATE_DAYS } from '../data/room.data';
import { firstLine } from './apiError';
import { rollbackCreated } from './fixtureCleanup';
import { PickRoomOptions } from './roomPicker';
import { provenRoomTypes, waitUntilBookable } from './roomTypeRule';
import { CreatedData, CreatedRoom, addRoomTypeOptions, createRoomViaUi, ensureFacilityEquipment } from './room.helpers';

/** Room Types tried before giving up */
const MAX_ROOM_TYPES = Number(process.env.FIXTURE_MAX_ROOM_TYPES || 5);

export interface BookableRoomOptions {
  tag: string;
  facilityName: string;
  /** Room = AUTO-ROOM-{label}-{timestamp}-{n}, equipment = AUTO-ROOM-EQ-{label}-{timestamp}-{n} */
  label: string;
  rateWindow: { start: string; end: string };
  range: PickRoomOptions;
  aboSyncTimeoutMs: number;
  /** Add-ons the room must have; missing equipment is created in the facility */
  minAddOns?: number;
  /** Use only this Room Type */
  roomType?: string;
  /** Room Types tried last (to get rooms of different types) */
  avoidRoomTypes?: string[];
}

/**
 * Create a room that ABO can really book. The first Room Type of the dropdown may have no booking rule; its rooms never
 * get a bookable day although they have a Room Rate for every weekday. So types proven by existing rooms are tried
 * first, then the others; a room without a bookable day is deleted and the next type is tried (see roomTypeRule.ts).
 * When any step fails, the room and the equipment created here are deleted again.
 */
export async function createBookableRoom(admin: Page, abo: APIRequestContext, origin: string, o: BookableRoomOptions): Promise<CreatedRoom> {
  const equipment: CreatedData = { roomIds: [], combinedIds: [] };
  const tried: string[] = [];
  try {
    const addOnNames = o.minAddOns ? await ensureFacilityEquipment(admin, equipment, o.facilityName, o.minAddOns, o.label) : undefined;
    let types = o.roomType ? [o.roomType] : [];
    if (!types.length) {
      const offered = await addRoomTypeOptions(admin, o.facilityName);
      const proven = await provenRoomTypes(abo, origin, o.range).catch((e) => {
        console.log(`[${o.tag}] Room Types of existing rooms not read: ${firstLine(e)}`);
        return [] as string[];
      });
      const rank = (t: string) => (o.avoidRoomTypes?.includes(t) ? 2 : 0) + (proven.includes(t) ? 0 : 1);
      types = [...offered].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_ROOM_TYPES);
    }
    for (const roomType of types) {
      const created: CreatedData = { roomIds: [], combinedIds: [] };
      let keep = false;
      try {
        const room = await createRoomViaUi(admin, created, {
          facilityName: o.facilityName,
          nameLabel: o.label,
          rateDays: RATE_DAYS.filter((d) => d !== 'Public Holiday'),
          rateWindow: o.rateWindow,
          roomType,
          addOnNames,
        });
        // the form silently falls back to the first option when a value is not offered
        expect(room.facilityName, 'the test room must be created in the chosen facility').toBe(o.facilityName);
        expect(room.roomType, 'Room Type of the test room').toBe(roomType);
        const reason = await waitUntilBookable(abo, origin, room.id, o.range, o.aboSyncTimeoutMs);
        keep = !reason;
        if (keep) return room;
        tried.push(`${roomType}: ${reason}`);
      } finally {
        if (!keep) await rollbackCreated(admin.request, o.tag, created);
      }
    }
    throw new Error(`${o.tag}: no Room Type gives a bookable room in ${o.facilityName} (tried: ${tried.join(' | ') || 'none offered'})`);
  } catch (e) {
    await rollbackCreated(admin.request, o.tag, equipment);
    throw e;
  }
}
