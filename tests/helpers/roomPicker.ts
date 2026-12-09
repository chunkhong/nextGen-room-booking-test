import { APIRequestContext } from '@playwright/test';
import { FacilityApi } from './facilityApi';
import { RoomRateApi, RatePlan } from './roomRate';
import { formatYmd } from './date';

/**
 * Pick a bookable ABO room at runtime instead of hard-coding a room ID (QA data is rebuilt from time to time and
 * old IDs return 404). Read-only: only GET requests with the ABO session.
 *
 * Candidates: preferredRoomId first (if set), then every active room of every active facility (GET /facilities,
 * GET /facilities/{id}/resources). A room is usable when
 *   - GET /resources/{id} returns 200 and the room is active,
 *   - one weekday Room Rate window is at least minWindowMinutes long,
 *   - GET /resources/{id}/calendar has a bookable day in [today + fromDays, today + toDays].
 * Among usable rooms the one with the most add-ons wins (checkout tests compare add-on lines and prices).
 * Throws with every check result when no room is usable.
 */

export interface PickedRoom {
  roomId: string;
  roomName: string;
  facilityId: string;
  facilityName: string;
  addOns: number;
  /** check result per candidate (attached to the report) */
  checks: Record<string, string>;
}

export interface PickRoomOptions {
  preferredRoomId?: string;
  fromDays: number;
  toDays: number;
  minWindowMinutes: number;
}

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function dayFromToday(days: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return formatYmd(d);
}

/** '' when usable, otherwise the reason */
async function checkRoom(api: RoomRateApi, roomId: string, opts: PickRoomOptions): Promise<{ reason: string; addOns: number; name: string; facility: string }> {
  let name = '';
  let facility = '';
  try {
    const room = await api.room(roomId);
    name = room.name;
    facility = room.facility?.name ?? '';
    if (room.status && room.status !== 'active') return { reason: `status ${room.status}`, addOns: 0, name, facility };
    const plans: RatePlan[] = await api.ratePlans(roomId);
    const longest = Math.max(0, ...plans.filter((p) => p.applies.type === 'weekdays').map((p) => minutes(p.endTime) - minutes(p.startTime)));
    if (longest < opts.minWindowMinutes) {
      return { reason: `longest weekday Room Rate ${longest} min (< ${opts.minWindowMinutes})`, addOns: 0, name, facility };
    }
    const from = dayFromToday(opts.fromDays);
    const to = dayFromToday(opts.toDays);
    const days = await api.calendar(roomId, from, to);
    if (!days.some((d) => d.bookable)) return { reason: `no bookable day ${from}..${to}`, addOns: 0, name, facility };
    return { reason: '', addOns: room.equipment?.length ?? 0, name, facility };
  } catch (e) {
    return { reason: String(e).split('\n')[0].slice(0, 200), addOns: 0, name, facility };
  }
}

export async function pickBookableRoom(request: APIRequestContext, origin: string, opts: PickRoomOptions): Promise<PickedRoom> {
  const facilityApi = new FacilityApi(request, origin);
  const roomApi = new RoomRateApi(request, origin);
  const checks: Record<string, string> = {};

  // explicitly configured room: used when usable, never silently replaced
  if (opts.preferredRoomId) {
    const r = await checkRoom(roomApi, opts.preferredRoomId, opts);
    if (r.reason) throw new Error(`Configured room ${opts.preferredRoomId} is not usable: ${r.reason}`);
    const room = await roomApi.room(opts.preferredRoomId);
    return { roomId: opts.preferredRoomId, roomName: r.name, facilityId: room.facilityId, facilityName: r.facility, addOns: r.addOns, checks };
  }

  const facilities = await facilityApi.activeFacilities();
  let best: PickedRoom | undefined;
  for (const f of facilities) {
    const rooms = await roomApi.activeRooms(f.facilityId).catch(() => []);
    if (!rooms.length) checks[`facility ${f.name}`] = 'no active room';
    for (const room of rooms) {
      const r = await checkRoom(roomApi, room.resourceId, opts);
      checks[`${f.name} / ${r.name || room.name} (${room.resourceId})`] = r.reason || `usable, ${r.addOns} add-on(s)`;
      if (!r.reason && (!best || r.addOns > best.addOns)) {
        best = { roomId: room.resourceId, roomName: r.name, facilityId: f.facilityId, facilityName: f.name, addOns: r.addOns, checks };
      }
    }
  }
  if (!best) {
    throw new Error(
      `No bookable ABO room on QA (active facilities: ${facilities.map((f) => f.name).join(', ') || 'none'}). ` +
        `Checks: ${JSON.stringify(checks)}`
    );
  }
  return best;
}
