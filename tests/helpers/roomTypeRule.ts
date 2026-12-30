import { APIRequestContext } from '@playwright/test';
import { FacilityApi } from './facilityApi';
import { checkBookableRoom, dayFromToday, PickRoomOptions } from './roomPicker';
import { API_HEADERS, RoomRateApi } from './roomRate';

/**
 * Does a Room Type have a booking rule?
 * TODO(backend): this repository knows no API / field for that rule (GET /room-types: only roomTypeId and name are
 * confirmed). Until there is one, the rule is checked by its effect: a room of the type has a bookable day.
 */

/** ABO returns the room and its rates, but still no bookable day after this time: the Room Type has no booking rule */
const RULE_SETTLE_MS = Number(process.env.FIXTURE_RULE_SETTLE_MS || 60 * 1000);

/** Room Types (en-us names, as in the Admin dropdown) that existing ABO rooms prove to be bookable */
export async function provenRoomTypes(abo: APIRequestContext, origin: string, range: PickRoomOptions): Promise<string[]> {
  const rooms = new RoomRateApi(abo, origin);
  const proven = new Set<string>();
  for (const f of await new FacilityApi(abo, origin).activeFacilities()) {
    for (const r of await rooms.activeRooms(f.facilityId)) {
      if (!r.roomTypeId || proven.has(r.roomTypeId)) continue;
      const days = await rooms.calendar(r.resourceId, dayFromToday(range.fromDays), dayFromToday(range.toDays)).catch(() => []);
      if (days.some((d) => d.bookable)) proven.add(r.roomTypeId);
    }
  }
  if (!proven.size) return [];
  const res = await abo.get(`${origin}/api/combookingas/v1/room-types`, { headers: { ...API_HEADERS, 'accept-language': 'en-us' } });
  if (!res.ok()) return [];
  const types: { roomTypeId: string; name: string }[] = (await res.json()).data?.roomTypes ?? [];
  return types.filter((t) => proven.has(t.roomTypeId)).map((t) => t.name);
}

/**
 * Wait until ABO offers the created room (Admin changes arrive with a delay). Returns '' when it is bookable, or the
 * reason when it never gets a bookable day. Throws when ABO does not return the room or its rates at all.
 */
export async function waitUntilBookable(abo: APIRequestContext, origin: string, roomId: string, range: PickRoomOptions, timeoutMs: number): Promise<string> {
  const rooms = new RoomRateApi(abo, origin);
  const deadline = Date.now() + timeoutMs;
  let noDaySince = 0;
  for (;;) {
    const check = await checkBookableRoom(rooms, roomId, range);
    if (!check.reason) return '';
    if (check.stage !== 'calendar') noDaySince = 0;
    else if (!noDaySince) noDaySince = Date.now();
    else if (Date.now() - noDaySince >= RULE_SETTLE_MS) return check.reason;
    if (Date.now() >= deadline) {
      if (check.stage === 'calendar') return check.reason;
      throw new Error(`ABO did not return the created room ${roomId} as bookable within ${timeoutMs / 1000} s (last check: ${check.reason})`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}
