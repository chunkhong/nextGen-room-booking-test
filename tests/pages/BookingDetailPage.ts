import { expect, Locator, Page } from '@playwright/test';
import { AboBasePage } from './AboBasePage';
import { EVN311_TEXT } from '../data/evn311.data';

/**
 * ABO Portal - Booking Details page /business/events/booking/my-bookings/{bookingId}
 * Opened from 予約一覧 (book-room-card) or by URL. All testids below were confirmed on QA (2026-10-28).
 * While loading, the page renders skeletons with the same section testids (…-skeleton), so the page is only
 * "loaded" when the booking ID and the total amount are shown.
 */
export class BookingDetailPage extends AboBasePage {
  static url(origin: string, bookingId: string): string {
    return `${origin}/business/events/booking/my-bookings/${bookingId}`;
  }

  get root(): Locator {
    return this.tid('booking-detail-page');
  }

  get title(): Locator {
    return this.tid('booking-detail-page-title');
  }

  /** 予約概要 card field: booking-detail-booking-summary-card-{name} */
  summary(name: string): Locator {
    return this.tid(`booking-detail-booking-summary-card-${name}`);
  }

  /** 予約概要 field with label + value: booking-detail-booking-summary-card-field-{name} */
  field(name: string): Locator {
    return this.summary(`field-${name}`);
  }

  /** 注文概要 card element: booking-detail-order-summary-card-{name} */
  order(name: string): Locator {
    return this.tid(`booking-detail-order-summary-card-${name}`);
  }

  /** Right-hand menu item: booking-detail-menu-item-{name} (role=button span, aria-disabled when not available) */
  menuItem(name: 'room-details' | 'facility-details' | 'invoice' | 'view-map' | 'cancel-reservation'): Locator {
    return this.tid(`booking-detail-menu-item-${name}`);
  }

  get addToCalendar(): Locator {
    return this.order('add-to-calendar');
  }

  get paymentMethod(): Locator {
    return this.tid('booking-detail-payment-method');
  }

  get cancelDialog(): Locator {
    return this.tid('cancel-booking-modal');
  }

  async goto(origin: string, bookingId: string): Promise<void> {
    await this.page.goto(BookingDetailPage.url(origin, bookingId), { waitUntil: 'domcontentloaded' });
    await this.waitLoaded();
  }

  /** Real content (not the skeleton): booking ID and total amount are rendered ("￥8,000" or, since 2026-12-03, "8,000 円") */
  async waitLoaded(): Promise<void> {
    await expect(this.title).toHaveText(EVN311_TEXT.pageTitle, { timeout: AboBasePage.TIMEOUT });
    await expect(this.summary('booking-id')).toHaveText(EVN311_TEXT.bookingIdPattern, { timeout: 45000 });
    await expect(this.order('total-amount')).toHaveText(/[￥¥]\s*[\d,]+|[\d,]+\s*円/, { timeout: 45000 });
  }

  /** Value of a labelled field: the field text without its label */
  async fieldValue(name: string, label: string): Promise<string> {
    const text = (await this.field(name).innerText()).replace(/\s+/g, ' ').trim();
    return text.startsWith(label) ? text.slice(label.length).trim() : text;
  }
}

/** "￥35,555" / "¥26,667" / "35,555 円" -> 35555 */
export function yen(text: string): number {
  const m = /[￥¥]\s*([\d,]+)|([\d,]+)\s*円/.exec(text);
  if (!m) throw new Error(`No yen amount in "${text}"`);
  return Number((m[1] ?? m[2]).replace(/,/g, ''));
}
