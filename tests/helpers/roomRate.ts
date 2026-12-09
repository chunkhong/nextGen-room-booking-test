import { APIRequestContext } from '@playwright/test';

/**
 * Room Rate(房间费率 / 可预约规则)读取与判断。
 *
 * 数据来源(已确认): GET {origin}/api/combookingas/v1/resources/{resourceId}/rate-plans
 *   - Admin Portal 房间详情页的 Room Rate 表格就是这个接口的数据;
 *   - ABO Portal 的登录态也可以直接读取(不需要 Admin 登录 / MFA)。
 * 返回示例:
 *   { applies: { type: 'weekdays', days: ['Mon',...] }, startTime: '09:00', endTime: '23:00',
 *     pricing: { incrementMinutes: 30, incrementPrice: 1100, ... } }
 *   { applies: { type: 'holidays' }, ... }   // Public Holiday Rate
 * 页面上的 Min Duration("30 mins")对应 pricing.incrementMinutes。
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
}

/** GET /resources/{id} (EVN-396). equipment = the add-ons shown on Step 2 */
export interface ApiRoomDetail extends ApiRoom {
  equipment?: { equipmentId: string; name: string; price: number }[];
}

/** ABO 前端调用 combookingas 时带的固定业务头(不是凭据;认证由 storageState 的 cookie 提供) */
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
    if (!res.ok()) throw new Error(`GET ${path} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`);
    return (await res.json()).data as T;
  }

  /** 设施下全部 Active 房间(不带日期 / 时长条件) */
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

  /** Bookable days in [from, to] (EVN-396), dates as YYYY-MM-DD */
  async calendar(resourceId: string, from: string, to: string): Promise<{ date: string; bookable: boolean }[]> {
    const data = await this.getJson<{ days: { date: string; bookable: boolean }[] }>(
      `/resources/${resourceId}/calendar?from=${from}&to=${to}`
    );
    return data.days ?? [];
  }
}

// ---------------------------------------------------------------------------
// 纯判断逻辑(不访问页面 / 接口,便于单独理解)
// ---------------------------------------------------------------------------

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** 按星期适用于该日期的费率("weekdays" 类型且 days 包含该日的星期)。Public Holiday 费率不参与判断 */
export function plansForDate(plans: RatePlan[], date: Date): RatePlan[] {
  const code = WEEKDAY_CODES[date.getDay()];
  return plans.filter((p) => p.applies.type === 'weekdays' && (p.applies.days ?? []).includes(code));
}

/** 日期规则: 至少有一条费率在该日期可预约 */
export function isBookableOnDate(plans: RatePlan[], date: Date): boolean {
  return plansForDate(plans, date).length > 0;
}

/**
 * 最短时长(Admin 表格的 Min Duration)与时长步长:
 *   - pricing.incrementMinutes > 0: 按 increment 计费(如 30 mins),base 为起始时长(通常 0);
 *   - incrementMinutes = 0 时只有 base 时长一档(如 Isoftstone PJ: base 60 mins)。
 */
export function minDurationOf(plan: RatePlan): number {
  const { baseDurationMinutes: base, incrementMinutes: inc } = plan.pricing;
  return base > 0 ? base : inc;
}

/**
 * 某条费率能否预约 durationMinutes 分钟(规则已与业务确认: 时段比所选时长短的房间不应出现在结果中):
 *   - 时段长度 (endTime - startTime) >= 所选时长;
 *   - 所选时长 >= 最短时长;
 *   - 所选时长可以由 base + n × increment 组成(increment 为 0 时为 base 的整数倍)。
 */
function planSupports(plan: RatePlan, durationMinutes: number): boolean {
  const window = minutes(plan.endTime) - minutes(plan.startTime);
  const { baseDurationMinutes: base, incrementMinutes: inc } = plan.pricing;
  const min = minDurationOf(plan);
  if (min <= 0 || window < durationMinutes || durationMinutes < min) return false;
  return inc > 0 ? (durationMinutes - base) % inc === 0 : durationMinutes % base === 0;
}

/**
 * 时长规则: 存在一条适用的费率能预约该时长。
 * date 为 null 时不限星期(只要任一 "weekdays" 费率满足即可)。
 */
export function supportsDuration(plans: RatePlan[], durationMinutes: number, date: Date | null = null): boolean {
  const candidates = date ? plansForDate(plans, date) : plans.filter((p) => p.applies.type === 'weekdays');
  return candidates.some((p) => planSupports(p, durationMinutes));
}

/** 页面实际生效的筛选条件(来自前端发出的房间查询请求) */
export interface EffectiveFilter {
  /** dateTimeFrom;null = 没有日期条件 */
  date: Date | null;
  /** durationMinutes;null = 指定なし */
  durationMinutes: number | null;
}

/** 按 Room Rate 判断房间是否应出现在结果中(没有任何条件时: 所有 Active 房间都应出现) */
export function matchesFilter(plans: RatePlan[], filter: EffectiveFilter): boolean {
  if (filter.date && !isBookableOnDate(plans, filter.date)) return false;
  if (filter.durationMinutes !== null && !supportsDuration(plans, filter.durationMinutes, filter.date)) return false;
  return true;
}

/** 报告用: 把费率整理成与 Admin Portal Room Rate 表格一致的可读文本 */
export function describePlans(plans: RatePlan[]): string {
  return plans
    .map((p) => {
      const days = p.applies.type === 'holidays' ? 'Holiday' : (p.applies.days ?? []).join(', ');
      const price = p.pricing.incrementMinutes > 0 ? p.pricing.incrementPrice : p.pricing.basePrice;
      return `${p.name} | ${days} | ${p.startTime} - ${p.endTime} | ${minDurationOf(p)} mins | ${price}`;
    })
    .join('\n');
}
