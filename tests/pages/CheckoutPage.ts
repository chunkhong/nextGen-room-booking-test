import { expect, Locator } from '@playwright/test';
import { AboBasePage } from './AboBasePage';
import { EVN337_TEXT } from '../data/evn337.data';
import { longDateSource } from '../helpers/date';

/** "￥2,500" / "JPY 500" / "2,500 円" (since 2026-12-03) -> 2500 / 500 / 2500 */
export function parseYen(text: string): number {
  const m = /(?:￥|¥|JPY\s*)([\d,]+)|([\d,]+)\s*円/.exec(text);
  if (!m) throw new Error(`No yen amount in "${text}"`);
  return Number((m[1] ?? m[2]).replace(/,/g, ''));
}

/** 2500 -> "￥2,500" (format used on the checkout page, confirmed) */
export function formatYen(value: number): string {
  return `￥${value.toLocaleString('en-US')}`;
}

/** Exact amount in either format seen on QA: "￥2,500" (until 2026-12-03) or "2,500 円" (since 2026-12-03) */
export function yenPattern(value: number): RegExp {
  const v = value.toLocaleString('en-US').replace(/,/g, '\\,');
  return new RegExp(`^\\s*(?:[￥¥]\\s*${v}|${v}\\s*円)\\s*$`);
}

/**
 * Checkout date line, e.g. "2027年2月22日月曜日 14:00–15:00（1時間）" (QA since 2026-12-23) or
 * "Saturday, December 19, 2026 14:00–14:30（0.5時間）" (before)
 */
export function checkoutDateTime(date: Date, start: string, end: string, minutes: number): RegExp {
  return new RegExp(`${longDateSource(date)} ${start}–${end}（${String(minutes / 60).replace('.', '\\.')}時間）`);
}

/**
 * ABO Portal - checkout page /business/events/booking/checkout/{orderId}
 * Reached by チェックアウト on Step 2 of the booking modal (POST /combookingas/v1/bookings creates a pending booking).
 * All testids below were confirmed on QA (2026-10-20):
 *   header:   back-button-test-id (chevron, outside <main>; goes straight to /booking, no leave dialog)
 *   booking:  booking-checkout-booking-summary-card-{booking-id | room-name | location | image | field-*} , add-on-{i}
 *   order:    booking-checkout-order-summary-card-{order-id | line-room | amount-room | line-add-on-{i} |
 *             amount-add-on-{i} | total-amount}
 *   payment:  checkout-payment-method > credit-card-accordion-jp-testid > accordion-test-id, card-radio-test-id,
 *             設定する (button-test-id). Since 2026-10-29 the page can open with only a summary + link 「お支払方法の変更」;
 *             the accordion is rendered after clicking that link (handled by expandCardAccordion)
 *   footer:   checkout-terms-input, checkout-terms-link (a <span>, not a link), checkout-marketing-input, place-order-btn
 */
export class CheckoutPage extends AboBasePage {
  // ---------- page ----------
  get title(): Locator {
    return this.tid('booking-checkout-page-title');
  }

  get backButton(): Locator {
    return this.tid('back-button-test-id');
  }

  /** orderId (UUID) from the URL */
  orderUuid(): string {
    const m = /\/booking\/checkout\/([^/?#]+)/.exec(new URL(this.page.url()).pathname);
    if (!m) throw new Error(`Not on a checkout page: ${this.page.url()}`);
    return m[1];
  }

  async waitForLoaded(): Promise<void> {
    await this.page.waitForURL(/\/booking\/checkout\/[^/?#]+$/, { timeout: 60000 });
    await expect(this.title).toHaveText(EVN337_TEXT.pageTitle, { timeout: AboBasePage.TIMEOUT });
    await expect(this.bookingId).toHaveText(EVN337_TEXT.bookingIdPattern, { timeout: AboBasePage.TIMEOUT });
  }

  // ---------- booking summary ----------
  private summary(part: string): Locator {
    return this.tid(`booking-checkout-booking-summary-card-${part}`);
  }

  get bookingId(): Locator {
    return this.summary('booking-id');
  }

  get roomName(): Locator {
    return this.summary('room-name');
  }

  get facility(): Locator {
    return this.summary('location');
  }

  get roomImage(): Locator {
    return this.summary('image');
  }

  /** tag-testid in the room summary: [0] capacity, [1] layout (confirmed) */
  get roomTags(): Locator {
    return this.summary('room-summary').getByTestId('tag-testid');
  }

  field(name: 'date-time' | 'booking-purpose' | 'room-layout' | 'notes' | 'attendees' | 'ticket-prices' | 'add-ons'): Locator {
    return this.summary(`field-${name}`);
  }

  get summaryAddOns(): Locator {
    return this.field('add-ons').locator('[data-testid^="booking-checkout-booking-summary-card-add-on-"]');
  }

  // ---------- order summary ----------
  private order(part: string): Locator {
    return this.tid(`booking-checkout-order-summary-card-${part}`);
  }

  get orderId(): Locator {
    return this.order('order-id');
  }

  get roomLine(): Locator {
    return this.order('line-room');
  }

  get roomAmount(): Locator {
    return this.order('amount-room');
  }

  get orderAddOnLines(): Locator {
    return this.order('add-ons').locator('[data-testid^="booking-checkout-order-summary-card-line-add-on-"]');
  }

  /** Order summary line of one add-on, by its exact name ("hi" must not match "hihi"); the order of the lines is not fixed */
  orderAddOnLine(name: string): Locator {
    return this.orderAddOnLines.filter({ has: this.page.getByText(name, { exact: true }) });
  }

  /** Amount inside an add-on line, e.g. "200 円" */
  orderAddOnAmount(name: string): Locator {
    return this.orderAddOnLine(name).getByTestId(/^booking-checkout-order-summary-card-amount-add-on-\d+$/);
  }

  get totalAmount(): Locator {
    return this.order('total-amount');
  }

  // ---------- payment method ----------
  get paymentMethod(): Locator {
    return this.tid('checkout-payment-method');
  }

  get cardAccordion(): Locator {
    return this.tid('credit-card-accordion-jp-testid');
  }

  get cardAccordionButton(): Locator {
    return this.tid('accordion-test-id', this.cardAccordion).first();
  }

  /** 保存されたカード / 新しいクレジットカード options (label card-radio-test-id wraps a radio) */
  cardOption(label: string): Locator {
    return this.tid('card-radio-test-id', this.cardAccordion).filter({ hasText: label }).first();
  }

  get savePaymentButton(): Locator {
    return this.cardAccordion.getByRole('button', { name: EVN337_TEXT.savePayment, exact: true });
  }

  /**
   * 「お支払方法の変更」 (confirmed on QA 2026-10-29). When the account already has a payment method, the checkout page
   * opens with only a summary (e.g. 新しいカードで支払う / お支払回数: 一括) and the card accordion is NOT rendered
   * until this link is clicked.
   */
  get changePaymentLink(): Locator {
    return this.page.getByRole('link', { name: EVN337_TEXT.changePayment, exact: true }).last();
  }

  /** Show the card choice: click 「お支払方法の変更」 first if only the summary is shown, then expand the accordion */
  async expandCardAccordion(): Promise<void> {
    await expect(this.cardAccordion.or(this.changePaymentLink).first()).toBeVisible({ timeout: AboBasePage.TIMEOUT });
    if (!(await this.cardAccordion.isVisible())) {
      await this.changePaymentLink.click();
      await this.expectVisible(this.cardAccordion, 20000);
    }
    if ((await this.cardAccordionButton.getAttribute('aria-expanded')) !== 'true') await this.cardAccordionButton.click();
    await this.expectVisible(this.cardOption(EVN337_TEXT.newCard), 20000);
  }

  /** Choose 新しいクレジットカード (does not save; 設定する is a separate step) */
  async chooseNewCard(): Promise<void> {
    await this.expandCardAccordion();
    const option = this.cardOption(EVN337_TEXT.newCard);
    await option.click();
    await expect(option.getByRole('radio')).toBeChecked();
  }

  // ---------- footer ----------
  get termsCheckbox(): Locator {
    return this.tid('checkout-terms-input');
  }

  /** "利用規約。" text: a <span> inside the checkbox label (confirmed: clicking it only toggles the checkbox) */
  get termsLink(): Locator {
    return this.tid('checkout-terms-link');
  }

  get marketingCheckbox(): Locator {
    return this.tid('checkout-marketing-input');
  }

  get placeOrderButton(): Locator {
    return this.tid('place-order-btn');
  }

  /** The checkbox input is covered by a custom box, so it is set directly */
  async setChecked(box: Locator, checked: boolean): Promise<void> {
    if ((await box.isChecked()) !== checked) await box.click({ force: true });
    await expect(box).toBeChecked({ checked });
  }

  /** Snapshot of everything the ABO can change on the page (TC4 compares before / after) */
  async formState(): Promise<{ terms: boolean; marketing: boolean; newCard: boolean | null }> {
    const newCardRadio = this.cardOption(EVN337_TEXT.newCard).getByRole('radio');
    return {
      terms: await this.termsCheckbox.isChecked(),
      marketing: await this.marketingCheckbox.isChecked(),
      newCard: (await newCardRadio.count()) ? await newCardRadio.isChecked() : null,
    };
  }

  /** 予約ID (e.g. V1792501538976) and 注文ID (e.g. 990027185) shown on the page */
  async readIds(): Promise<{ bookingNumber: string; orderNumber: string }> {
    const read = async (locator: Locator, pattern: RegExp) => {
      await expect(locator).toHaveText(pattern, { timeout: AboBasePage.TIMEOUT });
      const m = pattern.exec(await locator.innerText());
      if (!m) throw new Error(`Cannot read ${pattern} from the checkout page`);
      return m[1];
    };
    return {
      bookingNumber: await read(this.bookingId, EVN337_TEXT.bookingIdPattern),
      orderNumber: await read(this.orderId, EVN337_TEXT.orderIdPattern),
    };
  }
}
