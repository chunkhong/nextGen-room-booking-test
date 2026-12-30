import { expect, Page, Request, test } from '@playwright/test';
import { RoomDetailPage } from '../pages/RoomDetailPage';
import { BookingPage } from '../pages/BookingPage';
import { CheckoutPage, parseYen } from '../pages/CheckoutPage';
import { VeritransPopPage } from '../pages/VeritransPopPage';
import { RoomRateApi, API_HEADERS } from './roomRate';
import { cancelOwnBooking, findOwnBookingId } from './aboBooking';
import { BookingDetailApi } from './bookingDetailApi';
import { reportCleanupNeeded } from './cleanup';
import { formatYmd } from './date';
import { LOW_RISK_NEW_CARD, PAYMENT_CARDS, PAYMENT_DATA, PAYMENT_TEXT, PaymentCase, paymentPurpose } from '../data/payment.data';

/**
 * ABO Payment Module helpers (NGCOM-EVN-PAYMENT). Flow and selectors confirmed on QA 2026-11-03:
 *   room detail -> 部屋を予約 -> Step 1 slot -> Step 2 purpose + attendees -> チェックアウト (pending booking + order)
 *   -> お支払方法: 一般カード [登録済みのカード | 新しいクレジットカード] -> 設定する (POST /checkouts/{id}/payments)
 *   -> 利用規約 -> 確認して支払う (POST /checkouts/{id}/place-order) -> Veritrans POP (VeritransPopPage)
 *   -> success: /booking/checkout/{orderUuid}/success | failure: dialog 「カード認証に失敗しました」 + 「支払いを再試行」
 * Records: POST /compaymentas/v1/payment-details {refId:[注文ID]} (payment + transactions),
 *          GET /combookingas/v1/orders/{orderUuid} (payStatus unpaid / paid).
 */

export interface PendingCheckout {
  bookingNumber: string;
  orderNumber: string;
  /** order UUID in the checkout URL */
  orderUuid: string;
  url: string;
  total: number;
}

export type Outcome = 'success' | 'failed' | 'pending' | 'blocked';

export interface PaymentRecord {
  paymentId: string;
  status: string;
  capturedAmount: number;
  authorizedAmount: number;
  transactions: { transactionId: string; status: string; paymentMethodCode: string; amount?: { value: number } }[];
}

const SUCCESS_TX = /SUCCESS|AUTHORI[SZ]ED|CAPTURED|PAID|SETTLED|COMPLETED/i;
const PENDING_TX = /INITIATED|PENDING|AWAIT/i;

export function isSuccessfulTx(status: string): boolean {
  return SUCCESS_TX.test(status) && !/FAIL/i.test(status);
}

export function isPendingTx(status: string): boolean {
  return PENDING_TX.test(status);
}

export async function attach(name: string, body: unknown): Promise<void> {
  await test.info().attach(name, {
    body: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
    contentType: 'text/plain',
  });
}

/** Original test case data as annotations (shown for each test in the HTML report) */
export function describeCase(c: PaymentCase): void {
  const a = test.info().annotations;
  a.push({ type: 'TC', description: `TC${c.id} ${c.original}` });
  a.push({ type: 'Type', description: c.type });
  a.push({ type: 'Scenario', description: c.scenario });
  a.push({ type: 'Precondition', description: c.precondition });
  a.push({ type: 'Test data', description: c.data });
  a.push({ type: 'Expected result', description: c.expected });
  if (c.bug) a.push({ type: 'Related bug', description: c.bug });
  if (c.note) a.push({ type: 'Original note', description: c.note });
}

/** Actual result (annotation + console), written by every test before its final assertions */
export function actual(tc: number, text: string): void {
  test.info().annotations.push({ type: 'Actual result', description: text });
  console.log(`[PAYMENT] TC${tc}: ${text}`);
}

/** Approved test card data must be configured in .env; never invented */
export function requireCards(...keys: (keyof typeof PAYMENT_CARDS)[]): void {
  const missing = keys.filter((k) => !PAYMENT_CARDS[k]);
  if (missing.length) throw new Error(`Missing approved test card data in .env: ${missing.join(', ')}`);
}

export class PaymentApi {
  constructor(private readonly page: Page, private readonly origin: string) {}

  /** POST /compaymentas/v1/payment-details (same call the checkout page makes) */
  async records(orderNumber: string): Promise<PaymentRecord[]> {
    const res = await this.page.request.post(
      `${this.origin}/api/compaymentas/v1/payment-details?refType=ORDER&projection=DETAILED&reconcilePayment=false`,
      { headers: { ...API_HEADERS, 'content-type': 'application/json' }, data: { refId: [orderNumber] } }
    );
    if (res.status() === 404) return []; // confirmed: "Payment not found" before the first payment attempt
    if (!res.ok()) throw new Error(`payment-details ${orderNumber}: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`);
    const body = await res.json();
    return (Array.isArray(body) ? body : []) as PaymentRecord[];
  }

  /** payStatus of GET /combookingas/v1/orders/{orderUuid} ("unpaid" / "paid") */
  async payStatus(orderUuid: string): Promise<string> {
    const res = await this.page.request.get(`${this.origin}/api/combookingas/v1/orders/${orderUuid}`, { headers: API_HEADERS });
    if (!res.ok()) throw new Error(`GET /orders/${orderUuid}: HTTP ${res.status()}`);
    return (await res.json()).data?.payStatus ?? '';
  }

  /** Summary used by the assertions (attached to the report together with the raw records) */
  async summary(orderNumber: string): Promise<{
    records: number;
    successfulTx: number;
    pendingTx: number;
    captured: number;
    statuses: string[];
    raw: PaymentRecord[];
  }> {
    const raw = await this.records(orderNumber);
    const tx = raw.flatMap((r) => r.transactions ?? []);
    return {
      records: raw.length,
      successfulTx: tx.filter((t) => isSuccessfulTx(t.status)).length,
      pendingTx: tx.filter((t) => isPendingTx(t.status)).length,
      captured: raw.reduce((s, r) => s + (r.capturedAmount ?? 0) + (r.authorizedAmount ?? 0), 0),
      statuses: [...raw.map((r) => `payment:${r.status}`), ...tx.map((t) => `tx:${t.paymentMethodCode}:${t.status}`)],
      raw,
    };
  }

  /** Wait until the order is paid (the backend updates the order a little after the Thank You page) */
  async expectPaid(orderUuid: string, timeout = 90000): Promise<void> {
    await expect
      .poll(() => this.payStatus(orderUuid).catch(() => ''), { message: `order ${orderUuid} should become paid`, timeout })
      .toBe(PAYMENT_DATA.paidStatus);
  }
}

// ---------------------------------------------------------------------------
// Checkout page actions
// ---------------------------------------------------------------------------

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d;
}

/**
 * Room ID used by createPendingCheckout. Set once per worker by the beforeAll of NGCOM-EVN-PAYMENT
 * (setPaymentRoomId, from tests/helpers/paymentRoom.ts); nothing is hard-coded.
 */
let currentPaymentRoomId = '';

export function setPaymentRoomId(roomId: string): void {
  currentPaymentRoomId = roomId;
}

export function paymentRoomId(): string {
  if (!currentPaymentRoomId) throw new Error('PAYMENT: no test room was resolved in beforeAll (see the beforeAll error)');
  return currentPaymentRoomId;
}

/** Bookings created by this run (printed + attached; paid ones are cancelled by cleanupCreated) */
export interface CreatedBooking {
  tc: string;
  bookingNumber: string;
  orderNumber: string;
  orderUuid: string;
  paid: boolean;
}

export class PaymentFlow {
  readonly checkout: CheckoutPage;
  readonly pop: VeritransPopPage;
  readonly api: PaymentApi;

  constructor(readonly page: Page, private readonly origin: string, private readonly bookingUrl: string) {
    this.checkout = new CheckoutPage(page);
    this.pop = new VeritransPopPage(page);
    this.api = new PaymentApi(page, origin);
  }

  // ---------- locators ----------
  get failureDialog() {
    return this.page.getByRole('dialog').filter({ hasText: PAYMENT_TEXT.failureTitle });
  }

  /** 「お支払いを完了できませんでした」: the gateway was left without paying (no charge) */
  get incompleteDialog() {
    return this.page.getByRole('dialog').filter({ hasText: PAYMENT_TEXT.incompleteTitle });
  }

  get retryButton() {
    return this.failureDialog.getByRole('button', { name: PAYMENT_TEXT.retryButton });
  }

  /** 「支払い処理を実行中です」: the same order is being paid in another window */
  get inProgressDialog() {
    return this.page.getByRole('dialog').filter({ hasText: PAYMENT_TEXT.inProgressElsewhere });
  }

  get autoDebitRadio() {
    return this.page.getByRole('radio', { name: new RegExp(PAYMENT_TEXT.autoDebit) });
  }

  savedCardRadio() {
    return this.checkout.cardOption(PAYMENT_TEXT.savedCard).getByRole('radio');
  }

  newCardRadio() {
    return this.checkout.cardOption(PAYMENT_TEXT.newCard).getByRole('radio');
  }

  // ---------- booking ----------
  /**
   * Book the first free 30-minute slot on or after today + offset and click チェックアウト.
   * Creates ONE pending booking + order on QA; `onCreated` is called before anything else can fail.
   */
  async createPendingCheckout(tc: string, onCreated: (b: CreatedBooking) => void): Promise<PendingCheckout> {
    const roomId = paymentRoomId();
    const rooms = new RoomRateApi(this.page.request, this.origin);
    const room = await rooms.room(roomId);
    await this.page.goto(`${this.bookingUrl}/rooms/${roomId}`, { waitUntil: 'domcontentloaded' });
    const detail = new RoomDetailPage(this.page);
    await detail.expectLoaded(room.name, room.facility?.name ?? '');
    await detail.bookButton.click();
    const booking = new BookingPage(this.page);
    await booking.expectStep1();

    const from = addDays(new Date(), PAYMENT_DATA.dateOffsetDays);
    const days = await rooms.calendar(roomId, formatYmd(from), formatYmd(addDays(from, PAYMENT_DATA.searchDays)));
    let picked = false;
    for (const day of days.filter((d) => d.bookable)) {
      const [y, m, dd] = day.date.split('-').map(Number);
      await booking.selectDate(new Date(y, m - 1, dd));
      const slots = await booking.enabledSlots();
      if (slots.length) {
        await booking.clickSlot(slots[0]);
        picked = true;
        break;
      }
    }
    if (!picked) throw new Error(`No free slot from ${formatYmd(from)} (${PAYMENT_DATA.searchDays} days)`);
    await booking.goToStep2();
    await booking.fillMandatory(paymentPurpose(tc), 1);
    const created = this.page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/combookingas\/v1\/bookings$/.test(r.url()),
      { timeout: 60000 }
    );
    await booking.nextButton.click();
    const res = await created;
    expect(res.status(), `POST /bookings: ${(await res.text()).slice(0, 300)}`).toBe(201);

    await this.checkout.waitForLoaded();
    const ids = await this.checkout.readIds();
    const pending: PendingCheckout = {
      ...ids,
      orderUuid: this.checkout.orderUuid(),
      url: this.page.url(),
      total: parseYen(await this.checkout.totalAmount.innerText()),
    };
    onCreated({ tc, ...ids, orderUuid: pending.orderUuid, paid: false });
    await attach(`Created pending booking (${tc})`, pending);
    console.log(`[PAYMENT] ${tc}: 予約ID ${ids.bookingNumber} / 注文ID ${ids.orderNumber} / ${pending.url}`);
    return pending;
  }

  /** Reopen the checkout page of an existing order (same session) */
  async reopen(c: PendingCheckout): Promise<void> {
    await this.page.goto(c.url, { waitUntil: 'domcontentloaded' });
    await this.checkout.waitForLoaded();
  }

  // ---------- payment method ----------
  /** 一般カード -> 登録済みのカード | 新しいクレジットカード -> 設定する (waits for POST /checkouts/{id}/payments) */
  async setCardMethod(kind: 'saved' | 'new'): Promise<void> {
    await this.checkout.expandCardAccordion();
    const option = this.checkout.cardOption(kind === 'new' ? PAYMENT_TEXT.newCard : PAYMENT_TEXT.savedCard);
    await option.click();
    await expect(option.getByRole('radio')).toBeChecked();
    const writes: string[] = [];
    const onReq = (r: Request) => {
      if (r.method() !== 'GET' && /\/api\//.test(r.url()) && !/session-token/.test(r.url())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    };
    this.page.on('request', onReq);
    try {
      await this.checkout.savePaymentButton.click();
      // saved: the accordion collapses to the summary. A save request is not always sent (confirmed on QA when the
      // method did not change), so the summary is what is checked; requests are recorded for the report.
      await expect(this.checkout.cardAccordion).toBeHidden({ timeout: 30000 });
      if (kind === 'new') await expect(this.checkout.paymentMethod).toContainText(PAYMENT_TEXT.newCardSummary, { timeout: 20000 });
      else await expect(this.checkout.paymentMethod).not.toContainText(PAYMENT_TEXT.newCardSummary, { timeout: 20000 });
    } finally {
      this.page.off('request', onReq);
      await attach(`設定する (${kind === 'new' ? '新しいクレジットカード' : '登録済みのカード'}) requests`, writes);
    }
  }

  /**
   * 利用規約 + 確認して支払う. Returns where it leads (confirmed on QA 2026-11-03):
   *   'pop'     -> Veritrans popup (新しいクレジットカード)
   *   'success' -> Thank You page directly: with 登録済みのカード the saved card (= Low Risk card) is charged without
   *                any popup
   * Throws when the page leaves the booking checkout for the product cart /checkout (PAY-BUG-1).
   */
  async placeOrder(): Promise<'pop' | 'success'> {
    await this.checkout.setChecked(this.checkout.termsCheckbox, true);
    await expect(this.checkout.placeOrderButton).toBeEnabled({ timeout: 20000 });
    const placed = this.page
      .waitForResponse((r) => /\/checkouts\/[^/]+\/place-order$/.test(r.url()), { timeout: 60000 })
      .then(async (r) => ({ status: r.status(), body: (await r.text().catch(() => '')).slice(0, 400) }))
      .catch(() => undefined);
    await this.checkout.placeOrderButton.click();
    let where: 'pop' | 'success' | 'cart' | 'dialog' | undefined;
    try {
      await expect(async () => {
        const u = new URL(this.page.url());
        if (/\/booking\/checkout\/[^/]+\/success/.test(u.pathname)) where = 'success';
        // full-page redirect to the gateway (3-D Secure / authorize result, seen on QA with 登録済みのカード): wait for the return
        else if (/veritrans\.co\.jp$/.test(u.host)) throw new Error(`on the payment gateway page ${u.host}${u.pathname}`);
        else if (u.pathname === '/checkout' || u.pathname.startsWith('/checkout/')) where = 'cart';
        else if (await this.pop.iframe.isVisible().catch(() => false)) where = 'pop';
        else if (await this.failureDialog.or(this.inProgressDialog).first().isVisible().catch(() => false)) where = 'dialog';
        else throw new Error('waiting for the result of 確認して支払う');
      }).toPass({ timeout: 120000, intervals: [1000, 2000] });
    } catch (e) {
      where = undefined;
    }
    if (where === 'pop' || where === 'success') {
      await attach('確認して支払う', { where, placeOrder: await placed });
      return where;
    }
    await attach('placeOrder: no payment popup', {
      where,
      placeOrder: await placed,
      dialogs: await this.page.getByRole('dialog').allInnerTexts().catch(() => []),
      url: this.page.url(),
    });
    if (where === 'cart') {
      throw new Error(
        `確認して支払う left the booking checkout and opened ${this.page.url()} (product cart checkout 「お届け先・お支払方法の設定」). ` +
          'PAY-BUG-1 (EVN-569 related). Nothing was submitted there.'
      );
    }
    throw new Error(`確認して支払う did not open the payment popup (state: ${where ?? 'nothing shown'})`);
  }


  // ---------- pay ----------
  /**
   * Low Risk = the saved card **11. With 新しいクレジットカード: POP "Saved Cards" -> CONTINUE -> CVV -> CONFIRM PAYMENT.
   * With 登録済みのカード the card is charged by 確認して支払う directly (already on the Thank You page): no POP step.
   */
  async payWithLowRisk(): Promise<Outcome> {
    if (!/\/booking\/checkout\/[^/]+\/success/.test(this.page.url())) {
      await this.pop.useSavedCard(PAYMENT_CARDS.lowRiskLast2, PAYMENT_CARDS.cvv, LOW_RISK_NEW_CARD);
      await this.pop.confirm();
    }
    return this.waitForOutcome();
  }

  /** Method 2: Medium Risk = Use Another Card + card form, through to CONFIRM PAYMENT, then waits for the outcome */
  async payWithNewCard(number: string, opts: { cvv?: string; expiry?: string; skip3ds?: boolean } = {}): Promise<Outcome> {
    await this.pop.openNewCardForm();
    await this.pop.fillCard({
      number,
      expiry: opts.expiry ?? PAYMENT_CARDS.expiry,
      cvv: opts.cvv ?? PAYMENT_CARDS.cvv,
      holder: PAYMENT_CARDS.holder,
    });
    await this.pop.proceedButton.click();
    await this.pop.confirm();
    return this.waitForOutcome({ skip3ds: opts.skip3ds });
  }

  /**
   * Wait for the result of CONFIRM PAYMENT: Thank You page (success) or failure dialog (failed).
   * Clicks "OK" on the dummy 3-D Secure page unless skip3ds (TC18): then 'pending' is returned as soon as the
   * 3DS page is shown. Never re-submits a payment.
   */
  async waitForOutcome(opts: { skip3ds?: boolean; timeout?: number } = {}): Promise<Outcome> {
    let outcome: Outcome = 'pending';
    try {
      await expect(async () => {
        if (/\/booking\/checkout\/[^/]+\/success/.test(this.page.url())) {
          outcome = 'success';
          return;
        }
        if (await this.failureDialog.isVisible().catch(() => false)) {
          outcome = 'failed';
          return;
        }
        if (await this.inProgressDialog.isVisible().catch(() => false)) {
          outcome = 'blocked';
          return;
        }
        const ok = this.pop.threeDsFrame()?.getByRole('button', { name: 'OK' });
        if (ok && (await ok.isVisible().catch(() => false))) {
          if (opts.skip3ds) {
            outcome = 'pending';
            return;
          }
          await ok.click();
        }
        throw new Error('payment result not shown yet');
      }).toPass({ timeout: opts.timeout ?? 120000, intervals: [1000, 2000, 3000] });
    } catch (e) {
      // record what the ABO sees when no result is shown (diagnosis only; the caller decides from the records)
      await attach('Payment outcome: no result shown', {
        url: this.page.url(),
        dialogs: await this.page.getByRole('dialog').allInnerTexts().catch(() => []),
        pop: await this.pop.body.innerText({ timeout: 3000 }).catch(() => '(no popup)'),
        main: (await this.page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400),
      });
      throw e;
    }
    await attach('Payment outcome', { outcome, url: this.page.url() });
    return outcome;
  }

  /** Record every non-GET payment request (TC5 / TC20 / TC21 count them) */
  trackPaymentRequests(): string[] {
    const list: string[] = [];
    this.page.on('request', (r: Request) => {
      if (r.method() !== 'GET' && /place-order|\/checkouts\/[^/]+\/payments$|pop\/v1\/pay|4gtoken/.test(r.url())) {
        list.push(`${r.method()} ${new URL(r.url()).host}${new URL(r.url()).pathname}`);
      }
    });
    return list;
  }

  /** Own bookingId of a booking once it is listed (paid bookings only) */
  async bookingIdOf(bookingNumber: string): Promise<string> {
    return findOwnBookingId(this.page, this.origin, bookingNumber, 90000);
  }

  /**
   * After a failed payment: click 「支払いを再試行」 and report where it leads (does NOT pay):
   *   'pop'      -> the Veritrans popup is open again
   *   'checkout' -> back on the checkout page without the failure dialog
   */
  async retry(): Promise<'pop' | 'checkout'> {
    await expect(this.retryButton).toBeVisible({ timeout: 60000 });
    await this.retryButton.click();
    const pop = this.pop.continueButton.or(this.pop.proceedButton).first();
    let where: 'pop' | 'checkout' = 'checkout';
    await expect(async () => {
      if (await pop.isVisible().catch(() => false)) where = 'pop';
      else if ((await this.checkout.title.isVisible()) && !(await this.failureDialog.isVisible())) where = 'checkout';
      else throw new Error('waiting for the state after 支払いを再試行');
    }).toPass({ timeout: 60000, intervals: [1000, 2000] });
    await attach('After 支払いを再試行', { where, url: this.page.url() });
    return where;
  }

  /**
   * After a failed payment, get to the checkout page with the method choice available (no failure dialog,
   * popup closed). Used before choosing a DIFFERENT payment method.
   */
  async clearFailure(): Promise<void> {
    // after a reload the failure dialog is rendered a little later than the page (confirmed on QA): wait for it briefly
    await this.failureDialog.or(this.incompleteDialog).first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    if (await this.incompleteDialog.isVisible().catch(() => false)) {
      await this.incompleteDialog.getByRole('button', { name: PAYMENT_TEXT.backToMethodButton }).click();
      await expect(this.incompleteDialog).toBeHidden({ timeout: 30000 });
    }
    if (await this.failureDialog.isVisible().catch(() => false)) {
      if ((await this.retry()) === 'pop') {
        await this.pop.close();
        await expect(this.pop.iframe).toBeHidden({ timeout: 30000 });
      }
    }
    await expect(this.failureDialog).toBeHidden({ timeout: 30000 });
    await expect(this.checkout.title).toBeVisible();
  }

  /** After a failed payment, open the popup again for the SAME method (retry) */
  async retryToPop(): Promise<void> {
    if ((await this.retry()) === 'pop') return;
    // back on checkout: the method chosen before is still set (confirmed) -> only 確認して支払う is needed
    await this.checkout.setChecked(this.checkout.termsCheckbox, true);
    if (!(await this.checkout.placeOrderButton.isEnabled())) await this.setCardMethod('new');
    await this.placeOrder();
  }

  /** Successful payment transactions of an order right now (used to compare before / after an attempt) */
  async successfulTx(orderNumber: string): Promise<number> {
    return (await this.api.summary(orderNumber)).successfulTx;
  }
}

/**
 * Cleanup of everything this run created. Paid bookings are cancelled as the ABO (full refund) and verified
 * (cancelOwnBooking); pending (unpaid) bookings cannot be removed by the ABO on QA (confirmed 2026-10-30) and are
 * reported as "CLEANUP NEEDED". Never throws.
 */
/**
 * Confirmed on QA (PAY-BUG-6): right after a payment GET /bookings/{id}/cancellation returns cancellable:false for a
 * few minutes. Waits (max 5 minutes) until the booking is listed and cancellable. Returns whether it became cancellable.
 */
export async function waitUntilCancellable(page: Page, origin: string, bookingNumber: string): Promise<boolean> {
  const details = new BookingDetailApi(page.request, origin);
  return expect.poll(async () => {
    const item = (await details.list('upcoming').catch(() => [])).find((x) => x.bookingNumber === bookingNumber);
    return item ? (await details.cancellation(item.bookingId).catch(() => ({ cancellable: false }))).cancellable : false;
  }, { timeout: 5 * 60 * 1000, intervals: [10000, 20000, 30000] }).toBe(true).then(() => true).catch(() => false);
}

export async function cleanupCreated(page: Page, origin: string, created: CreatedBooking[]): Promise<void> {
  const api = new PaymentApi(page, origin);
  for (const b of created) {
    let status = await api.payStatus(b.orderUuid).catch(() => '');
    // already cancelled by the test itself (TC26) or earlier: refunded, nothing to do
    if (status === PAYMENT_DATA.cancelledStatus) {
      console.log(`[PAYMENT] cleanup: 予約ID ${b.bookingNumber} (${b.tc}) already cancelled (payStatus "cancelled")`);
      continue;
    }
    // payStatus is updated a little after the payment: decide on the payment records as well and poll payStatus
    const charged = await api.summary(b.orderNumber).then((s) => s.successfulTx > 0).catch(() => false);
    if ((charged || b.paid) && status !== PAYMENT_DATA.paidStatus) {
      await expect.poll(async () => (status = await api.payStatus(b.orderUuid).catch(() => '')), { timeout: 90000 })
        .toBe(PAYMENT_DATA.paidStatus).catch(() => {});
    }
    if (status === PAYMENT_DATA.paidStatus || b.paid || charged) {
      await waitUntilCancellable(page, origin, b.bookingNumber);
      const r = await cancelOwnBooking(page, origin, b.bookingNumber);
      await attach(`cleanup ${b.bookingNumber}`, r).catch(() => {});
      if (r.cancelled) console.log(`[PAYMENT] cleanup: cancelled PAID 予約ID ${b.bookingNumber} (${b.tc}) ${r.detail}`);
      else reportCleanupNeeded('PAYMENT', `PAID 予約ID ${b.bookingNumber} / 注文ID ${b.orderNumber} (${b.tc}) not cancelled: ${r.detail}`);
    } else {
      // TODO(backend): cancel pending bookings here once there is a confirmed way. The repository has none: GET
      // /bookings/{id}/cancellation answers cancellable:false and no Admin request for pending bookings is confirmed.
      reportCleanupNeeded(
        'PAYMENT',
        `unpaid pending 予約ID ${b.bookingNumber} / 注文ID ${b.orderNumber} (${b.tc}, payStatus "${status}") stays on QA ` +
          '(the ABO cannot cancel pending bookings)'
      );
    }
  }
}

