import { APIRequestContext } from '@playwright/test';
import { FacilityApi } from './facilityApi';
import { RoomRateApi, RatePlan } from './roomRate';
import { formatYmd } from './date';
import { NoDataError, isServiceFailure, serviceFailure } from './apiError';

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
 * No usable room: throws NoDataError with every check result. When a request failed (5xx, network) and no usable room
 * was found, throws a service failure instead: the result is then unknown, not empty.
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
  /** Also require this many free 30-minute slots in the range (GET /resources/{id}/slots); not checked when omitted */
  minFreeSlots?: number;
}

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function dayFromToday(days: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return formatYmd(d);
}

export interface RoomCheck {
  /** '' when usable */
  reason: string;
  /** which check failed: room data, Room Rate, bookable days / slots, or the request itself */
  stage: '' | 'room' | 'rate' | 'calendar' | 'error';
  /** the check could not be done because the service failed */
  serviceFailed?: boolean;
  addOns: number;
  name: string;
  facility: string;
}

export async function checkBookableRoom(api: RoomRateApi, roomId: string, opts: PickRoomOptions): Promise<RoomCheck> {
  let name = '';
  let facility = '';
  try {
    const room = await api.room(roomId);
    name = room.name;
    facility = room.facility?.name ?? '';
    if (room.status && room.status !== 'active') return { reason: `status ${room.status}`, stage: 'room', addOns: 0, name, facility };
    const plans: RatePlan[] = await api.ratePlans(roomId);
    const longest = Math.max(0, ...plans.filter((p) => p.applies.type === 'weekdays').map((p) => minutes(p.endTime) - minutes(p.startTime)));
    if (longest < opts.minWindowMinutes) {
      return { reason: `longest weekday Room Rate ${longest} min (< ${opts.minWindowMinutes})`, stage: 'rate', addOns: 0, name, facility };
    }
    const from = dayFromToday(opts.fromDays);
    const to = dayFromToday(opts.toDays);
    const days = await api.calendar(roomId, from, to);
    if (!days.some((d) => d.bookable)) return { reason: `no bookable day ${from}..${to}`, stage: 'calendar', addOns: 0, name, facility };
    if (opts.minFreeSlots) {
      let free = 0;
      for (const d of days.filter((x) => x.bookable)) {
        free += (await api.freeSlots(roomId, d.date)).length;
        if (free >= opts.minFreeSlots) break;
      }
      if (free < opts.minFreeSlots) return { reason: `only ${free} free slot(s) ${from}..${to} (< ${opts.minFreeSlots})`, stage: 'calendar', addOns: 0, name, facility };
    }
    return { reason: '', stage: '', addOns: room.equipment?.length ?? 0, name, facility };
  } catch (e) {
    return { reason: String(e).split('\n')[0].slice(0, 200), stage: 'error', serviceFailed: isServiceFailure(e), addOns: 0, name, facility };
  }
}

export async function pickBookableRoom(request: APIRequestContext, origin: string, opts: PickRoomOptions): Promise<PickedRoom> {
  const facilityApi = new FacilityApi(request, origin);
  const roomApi = new RoomRateApi(request, origin);
  const checks: Record<string, string> = {};

  // explicitly configured room: used when usable, never silently replaced
  if (opts.preferredRoomId) {
    const r = await checkBookableRoom(roomApi, opts.preferredRoomId, opts);
    if (r.reason) throw new Error(`Configured room ${opts.preferredRoomId} is not usable: ${r.reason}`);
    const room = await roomApi.room(opts.preferredRoomId);
    return { roomId: opts.preferredRoomId, roomName: r.name, facilityId: room.facilityId, facilityName: r.facility, addOns: r.addOns, checks };
  }

  const facilities = await facilityApi.activeFacilities();
  let best: PickedRoom | undefined;
  const failures: string[] = [];
  for (const f of facilities) {
    const rooms = await roomApi.activeRooms(f.facilityId).catch((e) => {
      failures.push(`rooms of ${f.name}: ${String(e).split('\n')[0].slice(0, 200)}`);
      return [];
    });
    if (!rooms.length) checks[`facility ${f.name}`] = 'no active room';
    for (const room of rooms) {
      const r = await checkBookableRoom(roomApi, room.resourceId, opts);
      if (r.serviceFailed) failures.push(`${f.name} / ${room.name}: ${r.reason}`);
      checks[`${f.name} / ${r.name || room.name} (${room.resourceId})`] = r.reason || `usable, ${r.addOns} add-on(s)`;
      if (!r.reason && (!best || r.addOns > best.addOns)) {
        best = { roomId: room.resourceId, roomName: r.name, facilityId: f.facilityId, facilityName: f.name, addOns: r.addOns, checks };
      }
    }
  }
  if (!best) {
    if (failures.length) throw serviceFailure('looking for a bookable room', failures.slice(0, 5).join(' | '));
    throw new NoDataError(
      `No bookable ABO room on QA (active facilities: ${facilities.map((f) => f.name).join(', ') || 'none'}). ` +
        `Checks: ${JSON.stringify(checks)}`
    );
  }
  return best;
}
