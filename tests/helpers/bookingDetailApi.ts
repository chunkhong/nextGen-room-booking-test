import { APIRequestContext } from '@playwright/test';
import { API_HEADERS } from './roomRate';

/**
 * EVN-311 read-only API helpers (GET only), ABO Portal session (storageState of ngcom-setup).
 * Endpoints and fields confirmed on QA (2026-10-28):
 *   GET /booking-sessions?view=upcoming|past&limit=100       -> data.bookingSessions[] (limit max 100, confirmed 2026-10-30)
 *   GET /bookings/{bookingId}                                 -> data.bookNumber, bookStatus, bookingSessions[0]
 *       session: bookDate, timeFrom, timeTo, activity {bookingPurpose, attendeeCount, notes?, roomLayout?,
 *                ticketPrices {advance, dayOf}}, addOns? [{name, qty}], facility {id, name}, resource {id, name}
 *   GET /bookings/{bookingId}/orders                          -> data[0]: ngcOrderId, payStatus, totalPrice, currency,
 *       orderItems [{orderType: slot|addon, unitPrice, qty, orderItemDesc}], documents [{id, type: invoice}]
 *   GET /bookings/{bookingId}/cancellation                    -> data {cancellable, dayLeft, refund?, charge?}
 *   Another ABO's booking: GET /bookings/{id} -> 403
 */

export interface BookingListItem {
  bookingId: string;
  bookingNumber: string;
  status: string;
  bookingDate: string;
  /** confirmed 2026-10-30: the ABO list also returns facility / resource of each session */
  resource?: { resourceId: string; name: string };
  facility?: { facilityId: string; name: string };
}

export interface BookingDetail {
  bookingId: string;
  bookNumber: string;
  bookStatus: string;
  session: {
    bookDate: string;
    timeFrom: string;
    timeTo: string;
    activity: {
      bookingPurpose?: string;
      attendeeCount?: number;
      notes?: string;
      roomLayout?: string;
      ticketPrices?: { advance: number; dayOf: number };
    };
    addOns?: { id: string; name: string; qty: number }[];
    facility: { id: string; name: string };
    resource: { id: string; name: string };
  };
}

export interface OrderItem {
  orderType: 'slot' | 'addon' | string;
  unitPrice: number;
  qty: number;
  orderItemDesc: string;
}

export interface Order {
  orderId: string;
  ngcOrderId: string;
  payStatus: string;
  totalPrice: number;
  currency: string;
  orderItems: OrderItem[];
  documents?: { id: string; type: string }[];
}

export interface Cancellation {
  cancellable: boolean;
  dayLeft: number;
  refund?: { price: number; currency: string };
  charge?: { price: number; currency: string };
}

export class BookingDetailApi {
  private readonly base: string;

  constructor(private readonly request: APIRequestContext, origin: string) {
    this.base = `${origin}/api/combookingas/v1`;
  }

  async status(path: string): Promise<number> {
    return (await this.request.get(`${this.base}${path}`, { headers: API_HEADERS })).status();
  }

  private async get<T>(path: string): Promise<T> {
    const res = await this.request.get(`${this.base}${path}`, { headers: API_HEADERS });
    if (!res.ok()) throw new Error(`GET ${path} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`);
    return (await res.json()).data as T;
  }

  async list(view: 'upcoming' | 'past'): Promise<BookingListItem[]> {
    const data = await this.get<{ bookingSessions: BookingListItem[] }>(`/booking-sessions?view=${view}&limit=100`);
    return data.bookingSessions ?? [];
  }

  async booking(bookingId: string): Promise<BookingDetail> {
    const data = await this.get<Omit<BookingDetail, 'session'> & { bookingSessions: BookingDetail['session'][] }>(
      `/bookings/${bookingId}`
    );
    return { bookingId: data.bookingId, bookNumber: data.bookNumber, bookStatus: data.bookStatus, session: data.bookingSessions[0] };
  }

  async order(bookingId: string): Promise<Order | undefined> {
    return (await this.get<Order[]>(`/bookings/${bookingId}/orders`))[0];
  }

  async cancellation(bookingId: string): Promise<Cancellation> {
    return this.get<Cancellation>(`/bookings/${bookingId}/cancellation`);
  }

  /** First own booking (upcoming first, then past) that matches the predicate; loads booking + order */
  async find(
    predicate: (b: BookingDetail, o: Order | undefined, c: Cancellation) => boolean,
    views: ('upcoming' | 'past')[] = ['upcoming', 'past']
  ): Promise<{ booking: BookingDetail; order: Order | undefined; cancellation: Cancellation } | undefined> {
    for (const view of views) {
      for (const item of await this.list(view)) {
        if (item.status !== 'booked') continue;
        const booking = await this.booking(item.bookingId);
        const order = await this.order(item.bookingId);
        const cancellation = await this.cancellation(item.bookingId);
        if (predicate(booking, order, cancellation)) return { booking, order, cancellation };
      }
    }
    return undefined;
  }
}

/** 35555 -> "￥35,555" (confirmed format in 注文概要) */
export function formatYen(n: number): string {
  return `￥${n.toLocaleString('en-US')}`;
}

/** Exact amount in either format seen on QA: "￥35,555" (until 2026-12-03) or "35,555 円" (since 2026-12-03) */
export function yenPattern(n: number): RegExp {
  const v = n.toLocaleString('en-US').replace(/,/g, '\\,');
  return new RegExp(`^\\s*(?:[￥¥]\\s*${v}|${v}\\s*円)\\s*$`);
}

/** "2026-11-22", "11:00" (JST) -> "20261122T020000Z" (confirmed DTSTART format of the .ics file) */
export function icsUtc(date: string, time: string): string {
  const d = new Date(`${date}T${time}:00+09:00`);
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}
