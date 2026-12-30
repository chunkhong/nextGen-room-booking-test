import { APIRequestContext } from '@playwright/test';
import { formatYmd, parseYmd } from './date';
import { ApiError } from './apiError';

/**
 * Room Rate (room rates / booking rules): reading and checking.
 *
 * Data source (confirmed): GET {origin}/api/combookingas/v1/resources/{resourceId}/rate-plans
 *   - the Room Rate table on the Admin Portal room details page shows the data of this API;
 *   - the ABO Portal login can read it directly too (no Admin login / MFA needed).
 * Response example:
 *   { applies: { type: 'weekdays', days: ['Mon',...] }, startTime: '09:00', endTime: '23:00',
 *     pricing: { incrementMinutes: 30, incrementPrice: 1100, ... } }
 *   { applies: { type: 'holidays' }, ... }   // Public Holiday Rate
 * Min Duration on the page ("30 mins") is pricing.incrementMinutes.
 */

export interface RatePlan {
  ratePlanId: string;
  name: string;
  applies: { type: 'weekdays' | 'holidays' | string; days?: string[] };
  startTime: string;
  endTime: string;
  pricing: { type: string; baseDurationMinutes: number; basePrice: number; incrementMinutes: number; incrementPrice: number };
}

export interface ApiRoom {
  resourceId: string;
  type: 'single-room' | 'combined-room';
  name: string;
  facilityId: string;
  facility?: { name: string };
  maximumCapacity: number;
  status: string;
  /** Missing when the room has no Room Type in Admin; the name comes from GET /room-types */
  roomTypeId?: string;
  /** Physical venues; a combined room lists the venues of its component rooms */
  venueIds?: string[];
}

/** GET /resources/{id} (EVN-396). equipment = the add-ons shown on Step 2 */
export interface ApiRoomDetail extends ApiRoom {
  equipment?: { equipmentId: string; name: string; price: number }[];
  /** Layouts configured in Admin; empty = the Room Layout dropdown on Step 2 is disabled */
  roomLayouts?: string[];
}

/** Fixed business headers the ABO frontend sends to combookingas (not credentials; authentication comes from the storageState cookies) */
export const API_HEADERS = {
  'x-amway-channel': 'WEB',
  'x-amway-tenant': '070',
  'x-amway-country': 'jp',
  'x-amway-vertical': 'DEFAULT',
  'accept-language': 'ja-jp',
};

const WEEKDAY_CODES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export class RoomRateApi {
  private readonly base: string;

  constructor(private readonly request: APIRequestContext, origin: string) {
    this.base = `${origin}/api/combookingas/v1`;
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await this.request.get(`${this.base}${path}`, { headers: API_HEADERS });
    if (!res.ok()) throw new ApiError(`GET ${path} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`, res.status());
    return (await res.json()).data as T;
  }

  /** All Active rooms of the facility (no date / duration condition) */
  async activeRooms(facilityId: string): Promise<ApiRoom[]> {
    const data = await this.getJson<{ resources: ApiRoom[] }>(`/facilities/${facilityId}/resources?status=active&limit=50`);
    return data.resources ?? [];
  }

  async ratePlans(resourceId: string): Promise<RatePlan[]> {
    const data = await this.getJson<{ ratePlans: RatePlan[] }>(`/resources/${resourceId}/rate-plans`);
    return data.ratePlans ?? [];
  }

  /** Room details (EVN-396): name, facility, maximumCapacity, equipment (add-ons with prices) */
  async room(resourceId: string): Promise<ApiRoomDetail> {
    return this.getJson<ApiRoomDetail>(`/resources/${resourceId}`);
  }

  /** Bookable days in [from, to] (EVN-396), dates as YYYY-MM-DD. Read in 31-day parts: QA answers 400 for long ranges */
  async calendar(resourceId: string, from: string, to: string): Promise<{ date: string; bookable: boolean }[]> {
    const out: { date: string; bookable: boolean }[] = [];
    const end = parseYmd(to);
    for (let start = parseYmd(from); start <= end; ) {
      const last = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 30);
      const data = await this.getJson<{ days: { date: string; bookable: boolean }[] }>(
        `/resources/${resourceId}/calendar?from=${formatYmd(start)}&to=${formatYmd(last < end ? last : end)}`
      );
      out.push(...(data.days ?? []));
      start = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
    }
    return out;
  }

  /** Start times (minutes from midnight, ascending) of the free 30-minute slots of one day */
  async freeSlots(resourceId: string, ymd: string): Promise<number[]> {
    const data = await this.getJson<{ timeline: { startTime: string; bookable: boolean }[] }>(`/resources/${resourceId}/slots?date=${ymd}`);
    return (data.timeline ?? []).filter((t) => t.bookable).map((t) => minutes(t.startTime)).sort((a, b) => a - b);
  }
}

// ---------------------------------------------------------------------------
// Pure rules (no page / API access, easy to read on their own)
// ---------------------------------------------------------------------------

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Rates that apply to the date by weekday ("weekdays" type and days contains the weekday of the date). Public Holiday rates are ignored */
export function plansForDate(plans: RatePlan[], date: Date): RatePlan[] {
  const code = WEEKDAY_CODES[date.getDay()];
  return plans.filter((p) => p.applies.type === 'weekdays' && (p.applies.days ?? []).includes(code));
}

/** Date rule: at least one rate is bookable on the date */
export function isBookableOnDate(plans: RatePlan[], date: Date): boolean {
  return plansForDate(plans, date).length > 0;
}

/**
 * Minimum duration (Min Duration of the Admin table) and duration step:
 *   - pricing.incrementMinutes > 0: charged per increment (e.g. 30 mins), base is the starting duration (usually 0);
 *   - incrementMinutes = 0: only the base duration (e.g. Isoftstone PJ: base 60 mins).
 */
export function minDurationOf(plan: RatePlan): number {
  const { baseDurationMinutes: base, incrementMinutes: inc } = plan.pricing;
  return base > 0 ? base : inc;
}

/**
 * Whether a rate can book durationMinutes minutes (rule confirmed with the business: rooms whose window is shorter than the chosen duration must not be listed):
 *   - window length (endTime - startTime) >= chosen duration;
 *   - chosen duration >= minimum duration;
 *   - the chosen duration can be made of base + n × increment (a multiple of base when increment is 0).
 */
function planSupports(plan: RatePlan, durationMinutes: number): boolean {
  const window = minutes(plan.endTime) - minutes(plan.startTime);
  const { baseDurationMinutes: base, incrementMinutes: inc } = plan.pricing;
  const min = minDurationOf(plan);
  if (min <= 0 || window < durationMinutes || durationMinutes < min) return false;
  return inc > 0 ? (durationMinutes - base) % inc === 0 : durationMinutes % base === 0;
}

/**
 * Duration rule: an applicable rate can book the duration.
 * With date null any weekday counts (any "weekdays" rate is enough).
 */
export function supportsDuration(plans: RatePlan[], durationMinutes: number, date: Date | null = null): boolean {
  const candidates = date ? plansForDate(plans, date) : plans.filter((p) => p.applies.type === 'weekdays');
  return candidates.some((p) => planSupports(p, durationMinutes));
}

/** Filter conditions actually applied by the page (from the room query the frontend sends) */
export interface EffectiveFilter {
  /** dateTimeFrom; null = no date condition */
  date: Date | null;
  /** durationMinutes;null = 指定なし */
  durationMinutes: number | null;
}

/** Whether a room should be listed according to its Room Rate (with no condition: every Active room is listed) */
export function matchesFilter(plans: RatePlan[], filter: EffectiveFilter): boolean {
  if (filter.date && !isBookableOnDate(plans, filter.date)) return false;
  if (filter.durationMinutes !== null && !supportsDuration(plans, filter.durationMinutes, filter.date)) return false;
  return true;
}

/** For the report: rates as readable text in the same shape as the Admin Portal Room Rate table */
export function describePlans(plans: RatePlan[]): string {
  return plans
    .map((p) => {
      const days = p.applies.type === 'holidays' ? 'Holiday' : (p.applies.days ?? []).join(', ');
      const price = p.pricing.incrementMinutes > 0 ? p.pricing.incrementPrice : p.pricing.basePrice;
      return `${p.name} | ${days} | ${p.startTime} - ${p.endTime} | ${minDurationOf(p)} mins | ${price}`;
    })
    .join('\n');
}
