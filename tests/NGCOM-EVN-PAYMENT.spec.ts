import { test, expect, Page, Browser, TestInfo } from '@playwright/test';
import { ngcomLoginAndNavigate } from '../utils/ngcomLogin';
import { AboBasePage } from './pages/AboBasePage';
import { BookingDetailPage } from './pages/BookingDetailPage';
import { cancelOwnBooking, cancelLeftoverOwnBookings } from './helpers/aboBooking';
import {
  PaymentFlow, PendingCheckout, CreatedBooking, attach, actual, describeCase, requireCards, cleanupCreated, waitUntilCancellable,
  setPaymentRoomId,
} from './helpers/paymentFlow';
import { resolvePaymentRoom, cleanupPaymentRoom, PaymentRoom } from './helpers/paymentRoom';
import {
  PAYMENT_CASES, PAYMENT_CARDS, PAYMENT_TEXT, PAYMENT_BLOCKED, PAYMENT_FAIL, PAYMENT_METHOD_UI, PAYMENT_DATA, AUTO_DEBIT_CODES,
  LOW_RISK_NEW_CARD,
} from './data/payment.data';

/**
 * ABO Payment Module - TC1-TC31 without TC7 (30 tests; TC7 is not in the manual test table and was removed)
 *
 * Project: chromium-ngcom (reuses the ABO login of ngcom-setup). QA only: NGCOM_BOOKING_URL must be a *.qa.* host.
 * Card data: .env only (tests/data/payment.data.ts). Payment methods (user, 2026-11-03):
 *   Low Risk  -> saved card **11 in Veritrans "Saved Cards" (success); account without a saved card: the full
 *                Low Risk number (NGCOM_CARD_LOW_RISK_NUMBER) is typed into the card form
 *   Medium Risk 1 / 2 -> "Use Another Card" + card form (declined after the dummy 3-D Secure page)
 * QA data created:
 *   - each test (except TC1/2/4/6, which share ONE pending checkout, and TC14/TC15/TC16/TC18/TC19, which do not run on QA)
 *     creates ONE pending booking;
 *     pending bookings cannot be cancelled by the ABO on QA -> reported as "CLEANUP NEEDED".
 *   - tests that pay successfully: the PAID booking is cancelled again in afterEach (full refund) and verified.
 *   Every 予約ID / 注文ID is printed to the console and attached to the report.
 * Payments are never re-submitted automatically: every payment step waits for the real outcome and checks
 * POST /compaymentas/v1/payment-details + GET /orders/{id} before asserting.
 * BLOCKED tests (TC15 / TC16 / TC19) are skipped with the exact reason; they are never reported as passed.
 * Agreed Fail results (manual test table): TC14 and TC18 (Unable to test) fail on purpose with the reason;
 * TC24 fails while special characters are accepted in the Cardholder Name.
 */

const NGCOM_BOOKING_URL = process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;

/** Safety: never run against anything that is not a QA host */
function assertQa(): void {
  if (!/\.qa\./i.test(new URL(NGCOM_ORIGIN).host)) {
    throw new Error(`NGCOM-EVN-PAYMENT only runs on QA; NGCOM_BOOKING_URL is ${NGCOM_BOOKING_URL}`);
  }
}

const created: CreatedBooking[] = [];
/** Test room resolved once per worker in beforeAll (never hard-coded) */
let paymentRoom: PaymentRoom | undefined;

function register(list: CreatedBooking[]) {
  return (b: CreatedBooking) => {
    list.push(b);
    created.push(b);
  };
}

/** Title in the report: "Test Case N: <name>" */
function title(id: number): string {
  return `Test Case ${id}: ${PAYMENT_CASES[id].title}`;
}

/** Second ABO session (same user, separate browser context) for TC21 / TC25 / TC26 / TC30 */
async function openSecondSession(browser: Browser, info: TestInfo): Promise<PaymentFlow> {
  const ctx = await browser.newContext(info.project.use);
  const p = await ctx.newPage();
  await AboBasePage.dismissConsentOverlay(p);
  await ngcomLoginAndNavigate(p, NGCOM_BOOKING_URL);
  return new PaymentFlow(p, NGCOM_ORIGIN, NGCOM_BOOKING_URL);
}

async function startPage(page: Page): Promise<PaymentFlow> {
  await AboBasePage.dismissConsentOverlay(page);
  await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
  return new PaymentFlow(page, NGCOM_ORIGIN, NGCOM_BOOKING_URL);
}

test.beforeAll(async ({ browser }, info) => {
  assertQa();
  // finding a room is quick; creating one through Admin (facility + Add Room + ABO sync) takes a few minutes
  test.setTimeout(16 * 60 * 1000);
  // Test room: ABO lookup first, Admin creates a facility / room when none is usable (tests/helpers/paymentRoom.ts)
  paymentRoom = await resolvePaymentRoom(browser, info.project.use, NGCOM_BOOKING_URL, {
    fromDays: PAYMENT_DATA.dateOffsetDays,
    toDays: PAYMENT_DATA.dateOffsetDays + PAYMENT_DATA.searchDays,
    preferredRoomId: PAYMENT_DATA.roomId || undefined,
  });
  setPaymentRoomId(paymentRoom.roomId);
  // Leftovers of an interrupted run: PAID own bookings with purpose "AUTO-PAYMENT ..." (cancelled + verified)
  const ctx = await browser.newContext(info.project.use);
  const p = await ctx.newPage();
  try {
    await AboBasePage.dismissConsentOverlay(p);
    await ngcomLoginAndNavigate(p, NGCOM_BOOKING_URL);
    await cancelLeftoverOwnBookings(p, NGCOM_ORIGIN, 'PAYMENT', [PAYMENT_DATA.purposePrefix]);
  } finally {
    await ctx.close();
  }
});

test.afterAll(async ({ browser }) => {
  if (created.length) {
    console.log(`[PAYMENT] Bookings created in this run:\n${created.map((c) => JSON.stringify(c)).join('\n')}`);
  }
  await cleanupPaymentRoom(browser, paymentRoom);
});

/**
 * TC1 / TC2 / TC4 / TC6 only look at the checkout page and never submit a payment, so they share ONE pending
 * checkout (created by the first of them that runs) instead of creating 4 un-removable pending bookings.
 * Each test still opens its own page and can run alone.
 */
let sharedCheckout: PendingCheckout | undefined;
const sharedCreated: CreatedBooking[] = [];

async function sharedPendingCheckout(flow: PaymentFlow): Promise<PendingCheckout> {
  if (sharedCheckout) {
    await flow.reopen(sharedCheckout);
    return sharedCheckout;
  }
  sharedCheckout = await flow.createPendingCheckout('SHARED-TC1-2-4-6', register(sharedCreated));
  return sharedCheckout;
}

/** Captures the payment-method list the checkout page loads (POST applicable-payment-method-providers) */
type ProviderEntry = { paymentMethod: { code: string }; invalid: boolean; errorCode: string; invalidMessage: string };
function captureProviders(page: Page): Promise<ProviderEntry[]> {
  return page
    .waitForResponse((r) => /applicable-payment-method-providers/.test(r.url()) && r.request().method() === 'POST', { timeout: 60000 })
    .then((r) => r.json() as Promise<ProviderEntry[]>);
}

// ===========================================================================
// Payment Method (TC1-TC10)
// ===========================================================================

test.describe('ABO Payment - Payment Method (TC1-TC10)', () => {
  test.describe.configure({ timeout: 8 * 60 * 1000 });
  let mine: CreatedBooking[] = [];

  test.beforeEach(() => {
    mine = [];
  });

  test.afterEach(async ({ page }) => {
    await cleanupCreated(page, NGCOM_ORIGIN, mine);
  });

  test(title(1), async ({ page }) => {
    describeCase(PAYMENT_CASES[1]);
    const flow = await startPage(page);
    let providers = captureProviders(page);
    const c = await sharedPendingCheckout(flow);
    let methods = await providers.catch(() => undefined);
    if (!methods) {
      providers = captureProviders(page);
      await flow.reopen(c);
      methods = await providers;
    }
    const list = methods.map((m) => ({ code: m.paymentMethod.code, invalid: m.invalid, errorCode: m.errorCode, invalidMessage: m.invalidMessage }));
    await attach('applicable-payment-method-providers', list);
    expect(list.length, 'the API should return at least one payment method').toBeGreaterThan(0);

    await flow.checkout.expandCardAccordion();
    const section = flow.checkout.paymentMethod;
    for (const m of list) {
      const label = PAYMENT_METHOD_UI[m.code];
      expect(label, `UI label of payment method ${m.code} is unknown (add it to PAYMENT_METHOD_UI)`).toBeTruthy();
      await expect(section.getByText(label, { exact: true }).first(), `${m.code} (${label}) should be shown`).toBeVisible();
    }
    // eligible methods are selectable; ineligible ones are shown disabled with the reason
    const card = list.find((m) => m.code === 'CREDIT_DEBIT_CARD');
    if (card && !card.invalid) {
      await expect(flow.savedCardRadio()).toBeEnabled();
      await expect(flow.newCardRadio()).toBeEnabled();
    }
    const autoDebit = list.find((m) => AUTO_DEBIT_CODES.includes(m.code));
    if (autoDebit?.invalid) {
      await expect(flow.autoDebitRadio).toBeDisabled();
      await expect(section).toContainText(PAYMENT_TEXT.autoDebitDisabledNote);
    } else if (autoDebit) {
      await expect(flow.autoDebitRadio).toBeEnabled();
    }
    for (const brand of PAYMENT_TEXT.acceptedBrands) await expect(section.getByRole('img', { name: brand })).toBeVisible();
    actual(1, `API returned ${list.map((m) => `${m.code}${m.invalid ? ` (not available: ${m.errorCode})` : ''}`).join(', ')}; ` +
      `page shows ${list.map((m) => PAYMENT_METHOD_UI[m.code]).join(' / ')} (一般カード: 登録済みのカード / 新しいクレジットカード, Mastercard / VISA); ` +
      `availability matches the API. Booking ${c.bookingNumber}`);
  });

  test(title(2), async ({ page }) => {
    describeCase(PAYMENT_CASES[2]);
    const flow = await startPage(page);
    const c = await sharedPendingCheckout(flow);
    await flow.checkout.expandCardAccordion();
    const newCard = flow.checkout.cardOption(PAYMENT_TEXT.newCard);
    const saved = flow.checkout.cardOption(PAYMENT_TEXT.savedCard);

    await newCard.click();
    await expect(flow.newCardRadio()).toBeChecked();
    await expect(newCard).toContainText(PAYMENT_TEXT.newCardNotice);
    await expect(flow.checkout.paymentMethod.getByText(PAYMENT_TEXT.installments)).toBeVisible();
    await expect(flow.checkout.savePaymentButton).toBeVisible();

    await saved.click();
    await expect(flow.savedCardRadio()).toBeChecked();
    await expect(flow.newCardRadio()).not.toBeChecked();
    await expect(flow.checkout.savePaymentButton).toBeVisible();
    await attach('Payment section (登録済みのカード)', await flow.checkout.paymentMethod.ariaSnapshot());
    actual(2, `after choosing 新しいクレジットカード the new card notice 「${PAYMENT_TEXT.newCardNotice}」, お支払回数 and 設定する are shown; ` +
      `after choosing 登録済みのカード the radio switches correctly. The card form itself is on the Veritrans payment page (see TC22-TC24). Booking ${c.bookingNumber}`);
  });

  test(title(3), async ({ page }) => {
    describeCase(PAYMENT_CASES[3]);
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC3', register(mine));
    await flow.setCardMethod('new');
    await expect(flow.checkout.paymentMethod).toContainText(PAYMENT_TEXT.newCardSummary);

    // leave the payment page (back arrow), then come back to the same order
    await flow.checkout.backButton.click();
    await page.waitForURL((u) => !u.pathname.includes('/booking/checkout/'), { timeout: 30000 });
    await flow.reopen(c);
    await attach('Payment section after returning', await flow.checkout.paymentMethod.ariaSnapshot());
    await expect(flow.checkout.paymentMethod, 'the chosen method should still be selected').toContainText(PAYMENT_TEXT.newCardSummary);
    const summary = (await flow.checkout.paymentMethod.innerText()).replace(/\s+/g, ' ');
    actual(3, `after setting 新しいクレジットカード, leaving the checkout page and coming back, the payment section shows: "${summary.slice(0, 120)}"`);
  });

  test(title(4), async ({ page }) => {
    describeCase(PAYMENT_CASES[4]);
    const flow = await startPage(page);
    const c = await sharedPendingCheckout(flow);
    const placeOrders: string[] = [];
    page.on('request', (r) => { if (/place-order/.test(r.url())) placeOrders.push(r.url()); });

    // open the method choice but do not set it (no 設定する); accept the terms
    await flow.checkout.expandCardAccordion();
    await flow.checkout.setChecked(flow.checkout.termsCheckbox, true);
    await expect(flow.checkout.placeOrderButton, '確認して支払う should be disabled without a payment method').toBeDisabled();
    await flow.checkout.placeOrderButton.click({ force: true }).catch(() => {});
    await expect(flow.pop.iframe).toHaveCount(0);
    expect(placeOrders, 'no place-order request without a payment method').toHaveLength(0);
    actual(4, `without a payment method 「確認して支払う」 is disabled; a forced click sends no place-order request and opens no payment page. Booking ${c.bookingNumber}`);
    await flow.checkout.setChecked(flow.checkout.termsCheckbox, false);
  });

  test(title(5), async ({ page }) => {
    describeCase(PAYMENT_CASES[5]);
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC5', register(mine));
    await flow.setCardMethod('new');
    const before = await flow.api.summary(c.orderNumber);

    // payment gateway (Veritrans) unavailable: every request to *.veritrans.co.jp fails
    const blocked: string[] = [];
    await page.route(/veritrans\.co\.jp/, (route) => { blocked.push(route.request().url()); return route.abort('connectionrefused'); });
    await flow.checkout.setChecked(flow.checkout.termsCheckbox, true);
    const clickedAt = Date.now();
    await flow.checkout.placeOrderButton.click();

    // the failure is reported by a dialog on the checkout page. Confirmed texts: 「お支払いを完了できませんでした」
    // (2026-12-08) and 「カード認証に失敗しました」. The gateway timeout can take longer than 60 s, so wait up to 180 s
    // WITHOUT reloading, and record after how many seconds the message appears.
    const message = flow.incompleteDialog.or(flow.failureDialog)
      .or(page.getByRole('dialog').or(page.getByRole('alert')).filter({ hasText: PAYMENT_TEXT.errorPattern })).first();
    const shown = await message.waitFor({ state: 'visible', timeout: 180000 }).then(() => true).catch(() => false);
    const shownAfterSec = shown ? Math.round((Date.now() - clickedAt) / 1000) : null;
    const text = shown ? (await message.innerText()).replace(/\s+/g, ' ') : '';
    await attach('TC5 page after gateway failure', { shown, shownAfterSec, text, blocked: blocked.slice(0, 10), main: await page.locator('main').ariaSnapshot() });
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    const after = await flow.api.summary(c.orderNumber);
    const payStatus = await flow.api.payStatus(c.orderUuid);
    await attach('TC5 payment records', { before: before.statuses, after: after.statuses, payStatus });

    // only when nothing was shown on the page: reopen it and record what the ABO sees then
    let afterReload = false;
    let reloadText = '';
    if (!shown) {
      await flow.reopen(c);
      const reloadDialog = flow.incompleteDialog.or(flow.failureDialog).first();
      afterReload = await reloadDialog.waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false);
      reloadText = afterReload ? (await reloadDialog.innerText()).replace(/\s+/g, ' ') : '';
    }
    // the ABO can switch to another method (登録済みのカード) after closing the failure state; no payment is made
    let switched = true;
    await flow.clearFailure().then(() => flow.setCardMethod('saved'))
      .catch(async (e) => { switched = false; await attach('TC5 switch error', String(e).slice(0, 500)); });
    actual(5, `gateway requests aborted (${blocked.length}); staying on the page (no reload, up to 180 s): ` +
      `${shown ? `shown after ${shownAfterSec} s: "${text.slice(0, 120)}"` : 'nothing shown'}; ` +
      `${shown ? '' : `after reopening: ${afterReload ? `"${reloadText.slice(0, 120)}"` : 'no message'}; `}` +
      `payStatus=${payStatus}, successful transactions=${after.successfulTx}; switch to 登録済みのカード: ${switched ? 'possible' : 'failed'}`);
    expect(after.successfulTx, 'no successful payment may be recorded').toBe(0);
    expect(payStatus).not.toBe(PAYMENT_DATA.paidStatus);
    expect(switched, 'the ABO should be able to switch to another payment method').toBe(true);
    expect(shown, 'a clear error message should be shown on the page when the payment gateway is unavailable').toBe(true);
  });

  test(title(6), async ({ page }) => {
    describeCase(PAYMENT_CASES[6]);
    const flow = await startPage(page);
    const c = await sharedPendingCheckout(flow);
    await page.route(/applicable-payment-method-providers/, (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ errorMessage: 'automation: simulated failure' }) })
    );
    const failed = page.waitForResponse((r) => /applicable-payment-method-providers/.test(r.url()), { timeout: 60000 });
    await page.goto(c.url, { waitUntil: 'domcontentloaded' });
    await expect(flow.checkout.title).toBeVisible({ timeout: 60000 });
    expect((await failed).status()).toBe(500);
    await expect(flow.checkout.paymentMethod).toHaveAttribute('aria-busy', 'false', { timeout: 30000 }).catch(() => {});

    const section = flow.checkout.paymentMethod;
    const sectionText = (await section.innerText()).replace(/\s+/g, ' ');
    const errorShown = await page.getByText(PAYMENT_TEXT.errorPattern).first().isVisible().catch(() => false);
    const radios = await section.getByRole('radio').count();
    const placeEnabled = await flow.checkout.placeOrderButton.isEnabled();
    await attach('TC6 page', { sectionText, errorShown, radios, placeEnabled, main: await page.locator('main').ariaSnapshot() });
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    actual(6, `after the payment methods API returned 500: payment section "${sectionText.slice(0, 100)}", ${radios} radio options, ` +
      `error message ${errorShown ? 'shown' : 'not shown'}, 確認して支払う ${placeEnabled ? 'clickable' : 'disabled'}. Booking ${c.bookingNumber}`);
    expect(placeEnabled, 'payment must not be possible without payment methods').toBe(false);
    expect(errorShown, 'a fallback page or an error state should be shown').toBe(true);
  });

  // TC7 (Block A Payment Method Disabled In The Backend With A Stale Client Cache) removed: not in the manual test table

  test(title(8), async ({ page }) => {
    describeCase(PAYMENT_CASES[8]);
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC8', register(mine));
    // 1. choose and SET 新しいクレジットカード
    await flow.setCardMethod('new');
    await expect(flow.checkout.paymentMethod).toContainText(PAYMENT_TEXT.newCardSummary);
    // 2. change to 登録済みのカード before confirming
    await flow.setCardMethod('saved');
    const summary = (await flow.checkout.paymentMethod.innerText()).replace(/\s+/g, ' ');
    // 3. the saved method is what the server has, and the new-card state is gone
    await flow.checkout.expandCardAccordion();
    await expect(flow.savedCardRadio()).toBeChecked();
    await expect(flow.newCardRadio()).not.toBeChecked();
    await expect(flow.checkout.cardOption(PAYMENT_TEXT.newCard)).not.toContainText(PAYMENT_TEXT.newCardNotice);
    // reload: what is kept is the method saved last
    await flow.reopen(c);
    const reloaded = (await flow.checkout.paymentMethod.innerText()).replace(/\s+/g, ' ');
    await attach('TC8 summaries', { afterSwitch: summary, afterReload: reloaded });
    actual(8, `set 新しいクレジットカード, then switched to 登録済みのカード: summary "${summary.slice(0, 80)}"; after reopening "${reloaded.slice(0, 80)}"`);
    expect(summary, 'the previous method (new card) must not remain').not.toContain(PAYMENT_TEXT.newCardSummary);
    expect(reloaded, 'the previous method (new card) must not come back after reload').not.toContain(PAYMENT_TEXT.newCardSummary);
  });

  test(title(9), async ({ page }) => {
    describeCase(PAYMENT_CASES[9]);
    requireCards('cvv');
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC9', register(mine));
    // 1. go to the payment gateway with 新しいクレジットカード, then come back without paying (close POP)
    await flow.setCardMethod('new');
    await flow.placeOrder();
    await flow.pop.waitForSavedCards();
    await flow.pop.close();
    await flow.reopen(c);
    // after leaving the gateway without paying: QA showed 「カード認証に失敗しました」 (2026-11) and
    // 「お支払いを完了できませんでした」 (2026-12-08); either one is recorded
    const abandonDialog = flow.failureDialog.or(flow.incompleteDialog).first();
    const failureAfterAbandon = await abandonDialog.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false);
    const abandonText = failureAfterAbandon ? (await abandonDialog.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120) : '';
    const afterAbandon = await flow.api.summary(c.orderNumber);
    await attach('TC9 after abandoning the gateway', { failureAfterAbandon, abandonText, statuses: afterAbandon.statuses });
    // 2. choose another method and pay
    await flow.clearFailure();
    await flow.setCardMethod('saved');
    await flow.placeOrder();
    const outcome = await flow.payWithLowRisk();
    if (outcome === 'success') await markPaid(mine, flow, c);
    const final = await flow.api.summary(c.orderNumber);
    await attach('TC9 records', { afterAbandon: afterAbandon.statuses, final: final.statuses });
    actual(9, `after leaving the gateway: message ${failureAfterAbandon ? `shown 「${abandonText}」` : 'none'}, ` +
      `${afterAbandon.records} payment records, ${afterAbandon.pendingTx} pending transactions; ` +
      `payment with 登録済みのカード: ${outcome}; final: ${final.records} records, ${final.successfulTx} successful, ${final.pendingTx} pending`);
    expect(outcome).toBe('success');
    expect(final.successfulTx, 'exactly one successful transaction').toBe(1);
    expect(final.pendingTx, 'no unfinished / pending transaction may be left').toBe(0);
  });

  test(title(10), async ({ page }) => {
    describeCase(PAYMENT_CASES[10]);
    requireCards('mediumRisk1', 'cvv');
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC10', register(mine));
    await flow.setCardMethod('new');
    await flow.placeOrder();
    const first = await flow.payWithNewCard(PAYMENT_CARDS.mediumRisk1);
    expect(first, 'precondition: the first payment (Medium Risk 1) fails').toBe('failed');
    const afterFail = await flow.api.summary(c.orderNumber);

    // another payment method: 登録済みのカード (Low Risk)
    await flow.clearFailure();
    await flow.setCardMethod('saved');
    await flow.placeOrder();
    const second = await flow.payWithLowRisk();
    if (second === 'success') await markPaid(mine, flow, c);
    const final = await flow.api.summary(c.orderNumber);
    await attach('TC10 records', { afterFail: afterFail.statuses, final: final.statuses, raw: final.raw });
    actual(10, `first attempt (Medium Risk 1) ${first}; then 登録済みのカード ${second}; ${final.records} payment records, ${final.successfulTx} successful transactions`);
    expect(second).toBe('success');
    expect(final.records, 'only one payment record linked to the order').toBe(1);
    expect(final.successfulTx).toBe(1);
  });
});

/** After a successful payment: the order must be paid (GET /orders) and the booking is cancelled in afterEach */
async function markPaid(list: CreatedBooking[], flow: PaymentFlow, c: PendingCheckout): Promise<void> {
  for (const b of list) if (b.bookingNumber === c.bookingNumber) b.paid = true;
  for (const b of created) if (b.bookingNumber === c.bookingNumber) b.paid = true;
  await flow.api.expectPaid(c.orderUuid);
  console.log(`[PAYMENT] PAID 予約ID ${c.bookingNumber} / 注文ID ${c.orderNumber} (cancelled in afterEach)`);
}

/**
 * Precondition of TC25 / TC26 / TC30: pay the order in the OTHER session (Low Risk card).
 * If the UI shows no result but the payment records show the charge, the precondition is met; the missing UI result
 * is recorded as a finding. Never pays twice.
 */
async function payInOtherSession(list: CreatedBooking[], b: PaymentFlow, c: PendingCheckout): Promise<string> {
  const ui = await b.placeOrder().then(() => b.payWithLowRisk())
    .catch(async (e) => { await attach('other session: payment step error', String(e).slice(0, 500)); return 'no-result-shown'; });
  const charged = (await b.api.summary(c.orderNumber)).successfulTx > 0;
  if (ui !== 'success' && charged) {
    test.info().annotations.push({
      type: 'finding',
      description: `the payment in the other session succeeded (a successful transaction is recorded), but the page showed no result (${ui}).`,
    });
  }
  expect(charged, `precondition: the order is paid in the other session (UI: ${ui})`).toBe(true);
  await markPaid(list, b, c);
  return ui;
}

// ===========================================================================
// Card (TC11-TC18)
// ===========================================================================

test.describe('ABO Payment - Card (TC11-TC18)', () => {
  test.describe.configure({ timeout: 8 * 60 * 1000 });
  let mine: CreatedBooking[] = [];

  test.beforeEach(() => {
    mine = [];
  });

  test.afterEach(async ({ page }) => {
    await cleanupCreated(page, NGCOM_ORIGIN, mine);
  });

  test(title(11), async ({ page }) => {
    describeCase(PAYMENT_CASES[11]);
    requireCards('cvv');
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC11', register(mine));
    expect(await flow.api.payStatus(c.orderUuid)).toBe(PAYMENT_DATA.unpaidStatus);
    await flow.setCardMethod('new');
    await flow.placeOrder();
    const outcome = await flow.payWithLowRisk();
    expect(outcome, 'payment with the Low Risk card should succeed').toBe('success');
    await markPaid(mine, flow, c);
    const main = page.getByTestId('main-content-test-id');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(/ありがとうございます/, { timeout: 30000 });
    await expect(main).toContainText(c.bookingNumber);
    const s = await flow.api.summary(c.orderNumber);
    actual(11, `Low Risk card payment succeeded, the Thank You page shows 予約ID ${c.bookingNumber}; order payStatus=paid; ${s.successfulTx} successful transactions`);
    expect(await flow.api.payStatus(c.orderUuid)).toBe(PAYMENT_DATA.paidStatus);
  });

  test(title(12), async ({ page }) => {
    describeCase(PAYMENT_CASES[12]);
    requireCards('mediumRisk1', 'cvv');
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC12', register(mine));
    await flow.setCardMethod('new');
    await flow.placeOrder();
    await flow.pop.openNewCardForm();
    // valid prefix, wrong check digit -> Luhn checksum fails
    const n = PAYMENT_CARDS.mediumRisk1;
    const invalid = n.slice(0, -1) + String((Number(n.slice(-1)) + 1) % 10);
    await flow.pop.fillCard({ number: invalid, expiry: PAYMENT_CARDS.expiry, cvv: PAYMENT_CARDS.cvv, holder: PAYMENT_CARDS.holder });
    await expect(flow.pop.invalidCardNumber, 'the card number field should show a checksum error').toBeVisible({ timeout: 15000 });
    const before = await flow.api.summary(c.orderNumber);
    await flow.pop.proceedButton.click();
    const reached = await flow.pop.reachedConfirmation();
    const after = await flow.api.summary(c.orderNumber);
    actual(12, `a card number failing the Luhn check shows "Invalid card number"; after Proceed To Confirm the confirmation page was ${reached ? 'reached' : 'not reached'}; ` +
      `${after.successfulTx} successful transactions`);
    expect(reached, 'the invalid card number must be stopped before submission').toBe(false);
    expect(after.successfulTx).toBe(before.successfulTx);
  });

  test(title(13), async ({ page }) => {
    describeCase(PAYMENT_CASES[13]);
    requireCards('mediumRisk1', 'cvv');
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC13', register(mine));
    await flow.setCardMethod('new');
    await flow.placeOrder();
    await flow.pop.openNewCardForm();
    await flow.pop.fillCard({ number: PAYMENT_CARDS.mediumRisk1, expiry: PAYMENT_CARDS.expiredExpiry, cvv: PAYMENT_CARDS.cvv, holder: PAYMENT_CARDS.holder });
    await flow.pop.proceedButton.click();
    const reached = await flow.pop.reachedConfirmation();
    let outcome = 'blocked-in-form';
    if (reached) {
      // the form accepted the expired date: the payment step must still be refused
      await flow.pop.confirm();
      outcome = await flow.waitForOutcome();
    }
    const formText = reached ? '' : (await flow.pop.body.innerText()).replace(/\s+/g, ' ').slice(0, 200);
    const s = await flow.api.summary(c.orderNumber);
    const payStatus = await flow.api.payStatus(c.orderUuid);
    await attach('TC13', { reached, outcome, formText, statuses: s.statuses, payStatus });
    actual(13, `expired date ${PAYMENT_CARDS.expiredExpiry}: the form ${reached ? 'did not block it (confirmation page reached)' : 'blocked it'}; result ${outcome}; ` +
      `payStatus=${payStatus}, ${s.successfulTx} successful transactions`);
    expect(outcome, 'payment with an expired card must not succeed').not.toBe('success');
    expect(s.successfulTx).toBe(0);
    expect(payStatus).not.toBe(PAYMENT_DATA.paidStatus);
    expect.soft(reached, 'expected: the expired date is rejected by validation before submission').toBe(false);
  });

  test(title(14), async () => {
    describeCase(PAYMENT_CASES[14]);
    // Agreed final result: FAIL (not executed on QA, nothing is created or paid). Fails on purpose with the agreed reason.
    actual(14, `Fail - ${PAYMENT_FAIL.tc14}`);
    test.info().annotations.push({ type: 'Final result: Fail', description: PAYMENT_FAIL.tc14 });
    expect(false, `Final result: Fail - ${PAYMENT_FAIL.tc14}`).toBe(true);
  });

  test(title(15), async () => {
    describeCase(PAYMENT_CASES[15]);
    actual(15, 'BLOCKED: Not able to verify in QA, as we are using test data, any CVV will pass');
    test.info().annotations.push({ type: 'BLOCKED', description: PAYMENT_BLOCKED.tc15 });
    test.skip(true, PAYMENT_BLOCKED.tc15);
  });

  test(title(16), async () => {
    describeCase(PAYMENT_CASES[16]);
    const card = process.env.NGCOM_CARD_INSUFFICIENT_FUNDS || '';
    actual(16, card ? 'an insufficient-funds test card is configured, but the failure text is not confirmed: confirm it manually before adding assertions' : 'BLOCKED: no insufficient-funds test card');
    test.info().annotations.push({ type: 'BLOCKED', description: PAYMENT_BLOCKED.tc16 });
    test.skip(true, PAYMENT_BLOCKED.tc16);
  });

  test(title(17), async ({ page }) => {
    describeCase(PAYMENT_CASES[17]);
    requireCards('mediumRisk1', 'cvv');
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC17', register(mine));
    await flow.setCardMethod('new');
    await flow.placeOrder();
    const outcome = await flow.payWithNewCard(PAYMENT_CARDS.mediumRisk1);
    expect(outcome, 'the issuer declines the Medium Risk card').toBe('failed');
    const text = (await flow.failureDialog.innerText()).replace(/\s+/g, ' ');
    const pageText = await page.locator('body').innerText();
    const s = await flow.api.summary(c.orderNumber);
    const n = PAYMENT_CARDS.mediumRisk1;
    // sensitive data: full card number, its first 6 digits (BIN), the CVV or a raw gateway / issuer code
    const leaks = [n, n.replace(/(\d{4})(?=\d)/g, '$1 '), n.slice(0, 6), `CVV ${PAYMENT_CARDS.cvv}`].filter((v) => pageText.includes(v));
    const rawCode = /\b[A-Z]{1,2}\d{3,}\b|MA\d{2}|gateway|veritrans|issuer|stack|exception/i.test(text);
    await attach('TC17', { outcome, text, leaks, rawCode, statuses: s.statuses });
    actual(17, `Medium Risk 1 declined; message "${text}"; sensitive data on the page: ${leaks.length ? leaks.join(', ') : 'none'}; ` +
      `raw error code: ${rawCode ? 'yes' : 'no'}; ${s.successfulTx} successful transactions`);
    expect(text).toContain(PAYMENT_TEXT.failureTitle);
    expect(leaks, 'no card data may be shown').toHaveLength(0);
    expect(rawCode, 'the message must be generic (no gateway / issuer codes)').toBe(false);
    expect(s.successfulTx).toBe(0);
  });

  test(title(18), async () => {
    describeCase(PAYMENT_CASES[18]);
    // Manual test table: Fail (Unable to test). Not executed on QA (nothing is created or paid): the QA 3-D Secure page
    // is a dummy page with only an "OK" button, so a missing / expired verification code cannot be produced.
    actual(18, `Fail - ${PAYMENT_FAIL.tc18}`);
    test.info().annotations.push({ type: 'Final result: Fail', description: PAYMENT_FAIL.tc18 });
    expect(false, `Final result: Fail - ${PAYMENT_FAIL.tc18}`).toBe(true);
  });
});

// ===========================================================================
// Timing and Session (TC19-TC21)
// ===========================================================================

test.describe('ABO Payment - Timing and Session (TC19-TC21)', () => {
  test.describe.configure({ timeout: 10 * 60 * 1000 });
  let mine: CreatedBooking[] = [];

  test.beforeEach(() => {
    mine = [];
  });

  test.afterEach(async ({ page }) => {
    await cleanupCreated(page, NGCOM_ORIGIN, mine);
  });

  test(title(19), async () => {
    describeCase(PAYMENT_CASES[19]);
    actual(19, 'BLOCKED: a session that is "about to expire" cannot be produced on QA');
    test.info().annotations.push({ type: 'BLOCKED', description: PAYMENT_BLOCKED.tc19 });
    test.skip(true, PAYMENT_BLOCKED.tc19);
  });

  test(title(20), async ({ page }) => {
    describeCase(PAYMENT_CASES[20]);
    requireCards('cvv');
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC20', register(mine));
    await flow.setCardMethod('new');
    const requests = flow.trackPaymentRequests();
    await flow.checkout.setChecked(flow.checkout.termsCheckbox, true);
    // the button is enabled shortly after the terms checkbox: the 3 fast clicks must start on an ENABLED button
    await expect(flow.checkout.placeOrderButton).toBeEnabled({ timeout: 20000 });
    // 確認して支払う clicked 3 times quickly
    for (let i = 0; i < 3; i++) await flow.checkout.placeOrderButton.click({ force: true, noWaitAfter: true, timeout: 5000 }).catch(() => {});
    await expect(flow.pop.iframe).toHaveCount(1, { timeout: 60000 });
    await flow.pop.useSavedCard(PAYMENT_CARDS.lowRiskLast2, PAYMENT_CARDS.cvv, LOW_RISK_NEW_CARD);
    await expect(flow.pop.confirmButton).toBeVisible({ timeout: 30000 });
    // CONFIRM PAYMENT clicked 3 times quickly
    for (let i = 0; i < 3; i++) await flow.pop.confirmButton.click({ force: true, noWaitAfter: true, timeout: 5000 }).catch(() => {});
    // the UI may not reach a final state after multiple clicks (seen on QA): the payment records decide
    const outcome = await flow.waitForOutcome().catch(() => 'no-result-shown' as const);
    let s = await flow.api.summary(c.orderNumber);
    if (s.successfulTx > 0) {
      for (const b of mine) if (b.bookingNumber === c.bookingNumber) b.paid = true;
      await flow.api.expectPaid(c.orderUuid).catch(() => {});
      s = await flow.api.summary(c.orderNumber);
    }
    const placeOrders = requests.filter((r) => /place-order/.test(r)).length;
    const gatewayPays = requests.filter((r) => /pop\/v1\/pay/.test(r)).length;
    const pageText = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
    await attach('TC20', { outcome, requests, statuses: s.statuses, url: page.url(), pageText });
    actual(20, `both buttons clicked 3 times quickly: page result ${outcome} (URL ${page.url().replace(/^https:\/\/[^/]+/, '')}); ` +
      `${placeOrders} place-order requests, ${gatewayPays} gateway payment requests; ${s.records} payment records, ${s.successfulTx} successful transactions`);
    expect(s.successfulTx, 'only one payment transaction').toBe(1);
    expect(gatewayPays, 'the gateway should receive only one payment request').toBeLessThanOrEqual(1);
    expect.soft(outcome, 'after the (single) successful payment the Thank You page should be shown').toBe('success');
  });

  test(title(21), async ({ page, browser }, info) => {
    describeCase(PAYMENT_CASES[21]);
    requireCards('cvv');
    const a = await startPage(page);
    const c = await a.createPendingCheckout('TC21', register(mine));
    await a.setCardMethod('new');
    const b = await openSecondSession(browser, info);
    try {
      await b.reopen(c);
      // both sessions try to pay the same order with the Low Risk card: A first, then B while A's payment runs.
      // Each step is allowed to be refused (that is the expected protection); nothing is retried.
      const step = async (name: string, f: () => Promise<unknown>) =>
        f().then((v) => String(v)).catch(async (e) => { await attach(`TC21 ${name} refused`, String(e).slice(0, 500)); return 'blocked'; });
      const openA = await step('A 確認して支払う', () => a.placeOrder());
      await b.checkout.setChecked(b.checkout.termsCheckbox, true);
      const openB = (await b.checkout.placeOrderButton.isEnabled()) ? await step('B 確認して支払う', () => b.placeOrder()) : 'disabled';
      const outA = openA === 'blocked' ? 'blocked' : await step('A payment', () => a.payWithLowRisk());
      const outB = openB === 'blocked' || openB === 'disabled' ? openB : await step('B payment', () => b.payWithLowRisk());
      const inProgressShown = (await a.inProgressDialog.isVisible().catch(() => false)) || (await b.inProgressDialog.isVisible().catch(() => false));
      let s = await a.api.summary(c.orderNumber);
      if (s.successfulTx > 0) {
        for (const x of mine) if (x.bookingNumber === c.bookingNumber) x.paid = true;
        await a.api.expectPaid(c.orderUuid).catch(() => {});
        s = await a.api.summary(c.orderNumber);
      }
      await attach('TC21', { openA, openB, outA, outB, inProgressShown, statuses: s.statuses });
      actual(21, `session A: open ${openA}, payment ${outA}; session B: open ${openB}, payment ${outB}; ` +
        `「${PAYMENT_TEXT.inProgressElsewhere}」 message ${inProgressShown ? 'shown' : 'not shown'}; ${s.records} payment records, ${s.successfulTx} successful transactions`);
      expect(s.successfulTx, 'the order is paid exactly once').toBe(1);
      expect([outA, outB].filter((o) => o === 'success').length, 'only one session may succeed').toBeLessThanOrEqual(1);
    } finally {
      await b.page.context().close();
    }
  });
});

// ===========================================================================
// Data Validation (TC22-TC26)
// ===========================================================================

test.describe('ABO Payment - Data Validation (TC22-TC26)', () => {
  test.describe.configure({ timeout: 10 * 60 * 1000 });
  let mine: CreatedBooking[] = [];

  test.beforeEach(() => {
    mine = [];
  });

  test.afterEach(async ({ page }) => {
    await cleanupCreated(page, NGCOM_ORIGIN, mine);
  });

  test(title(22), async ({ page }) => {
    describeCase(PAYMENT_CASES[22]);
    requireCards('mediumRisk1', 'cvv');
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC22', register(mine));
    await flow.setCardMethod('new');
    await flow.placeOrder();
    await flow.pop.openNewCardForm();
    const full = { number: PAYMENT_CARDS.mediumRisk1, expiry: PAYMENT_CARDS.expiry, cvv: PAYMENT_CARDS.cvv, holder: PAYMENT_CARDS.holder };
    const fields = { number: flow.pop.cardNumber, expiry: flow.pop.expiry, cvv: flow.pop.cvv, holder: flow.pop.holder } as const;
    const results: Record<string, boolean> = {};
    // empty form, then each field left empty in turn (the other three filled)
    results.all = await flow.pop.proceedButton.click().then(() => flow.pop.reachedConfirmation(5000));
    for (const empty of Object.keys(fields) as (keyof typeof fields)[]) {
      if (results[empty] !== undefined) continue;
      for (const k of Object.keys(fields) as (keyof typeof fields)[]) await flow.pop.clear(fields[k]);
      await flow.pop.fillCard({ ...full, [empty]: '' });
      await flow.pop.proceedButton.click();
      results[empty] = await flow.pop.reachedConfirmation(5000);
      if (results[empty]) break; // reached confirmation: stop here, nothing is submitted without CONFIRM PAYMENT
    }
    const s = await flow.api.summary(c.orderNumber);
    await attach('TC22 reached confirmation with empty field', results);
    actual(22, `confirmation page reached with an empty field: ${Object.entries(results).map(([k, v]) => `${k}=${v ? 'reached (not blocked)' : 'blocked'}`).join(', ')}; ` +
      `${s.successfulTx} successful transactions`);
    for (const [field, reached] of Object.entries(results)) {
      expect.soft(reached, `submission with empty "${field}" must be blocked`).toBe(false);
    }
    expect(s.successfulTx).toBe(0);
  });

  test(title(23), async ({ page }) => {
    describeCase(PAYMENT_CASES[23]);
    requireCards('mediumRisk1', 'cvv');
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC23', register(mine));
    await flow.setCardMethod('new');
    await flow.placeOrder();
    await flow.pop.openNewCardForm();

    // valid data for the other fields; one numeric field at a time gets letters / symbols, then the form is submitted.
    // CONFIRM PAYMENT is never clicked: if the form is accepted the test stops at the confirmation page (no payment).
    const valid = { number: PAYMENT_CARDS.mediumRisk1, expiry: PAYMENT_CARDS.expiry, cvv: PAYMENT_CARDS.cvv, holder: PAYMENT_CARDS.holder };
    const n = PAYMENT_CARDS.mediumRisk1;
    const invalid = {
      number: `${n.slice(0, 8)}ab!@#${n.slice(8)}`,
      expiry: '12a!',
      cvv: '1a!@',
    } as const;
    const fields = { number: flow.pop.cardNumber, expiry: flow.pop.expiry, cvv: flow.pop.cvv, holder: flow.pop.holder } as const;
    type Result = { field: string; typed: string; value: string; errorShown: boolean; error: string; reachedConfirmation: boolean };
    const results: Result[] = [];

    for (const field of Object.keys(invalid) as (keyof typeof invalid)[]) {
      // reference: the same field with a VALID value (all fields valid), focus moved away
      for (const k of Object.keys(fields) as (keyof typeof fields)[]) await flow.pop.clear(fields[k]);
      await flow.pop.fillCard(valid);
      await fields.holder.press('Tab');
      const validState = await flow.pop.errorMarkers(fields[field]);
      // now the field with letters / symbols, then submit
      await flow.pop.clear(fields[field]);
      await fields[field].pressSequentially(invalid[field]);
      const value = await fields[field].inputValue();
      await flow.pop.proceedButton.click();
      const reachedConfirmation = await flow.pop.reachedConfirmation(5000);
      let error = '';
      if (!reachedConfirmation) {
        // error = a message text (e.g. "Invalid card number") or the field shown in its error style (red highlight)
        if (await flow.pop.formError.isVisible().catch(() => false)) error = `message "${(await flow.pop.formError.innerText()).trim()}"`;
        else {
          const after = await flow.pop.errorMarkers(fields[field]);
          if (after !== validState) error = 'field shown in an error state (red, no text)';
          await attach(`TC23 ${field} field state`, { valid: validState, afterSubmit: after });
        }
      }
      results.push({ field, typed: invalid[field], value, errorShown: !!error, error, reachedConfirmation });
      if (reachedConfirmation) break; // accepted: stop here, never confirm the payment
    }

    const s = await flow.api.summary(c.orderNumber);
    const payStatus = await flow.api.payStatus(c.orderUuid);
    await attach('TC23 submit with letters / symbols', { results, statuses: s.statuses, payStatus });
    actual(23, results.map((r) => `${r.field} typed "${r.typed}" (value "${r.value}") then submitted: ${r.reachedConfirmation ? 'confirmation page reached (not blocked)' :
      r.errorShown ? `blocked, ${r.error}` : 'confirmation page not reached, but no error shown'}`).join('; ') +
      `; payStatus=${payStatus}, ${s.successfulTx} successful transactions`);
    for (const r of results) {
      expect.soft(r.reachedConfirmation, `${r.field}: submission with letters / symbols must be blocked`).toBe(false);
      expect.soft(r.errorShown, `${r.field}: an error message should be shown`).toBe(true);
    }
    expect(s.successfulTx, 'no payment may succeed').toBe(0);
    expect(payStatus).not.toBe(PAYMENT_DATA.paidStatus);
  });

  test(title(24), async ({ page }) => {
    describeCase(PAYMENT_CASES[24]);
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout('TC24', register(mine));
    await flow.setCardMethod('new');
    await flow.placeOrder();
    await flow.pop.openNewCardForm();
    const holder = flow.pop.holder;
    const maxLength = Number(await holder.getAttribute('maxlength')) || 0;
    const long = 'A'.repeat(60);
    await holder.fill(long);
    const longValue = await holder.inputValue();
    await flow.pop.clear(holder);
    const special = 'TARO <>!@#$% YAMADA';
    await holder.pressSequentially(special);
    const specialValue = await holder.inputValue();
    const specialError = await flow.pop.body.getByText(/invalid|無効|使用できません|半角/i).first().isVisible().catch(() => false);
    await attach('TC24', { maxLength, longLength: longValue.length, specialValue, specialError });
    // special characters are blocked when they are removed from the value or an error message is shown
    const specialBlocked = specialValue !== special || specialError;
    actual(24, `name maxlength=${maxLength || 'none'}; 60 characters typed, ${longValue.length} kept; ` +
      `value after typing special characters "${specialValue}", error message ${specialError ? 'shown' : 'not shown'}` +
      `${specialBlocked ? '' : `, special characters not blocked -> Fail (${PAYMENT_FAIL.tc24})`}. Booking ${c.bookingNumber}`);
    // length: limited by maxlength
    expect(maxLength, 'the name field should limit the length').toBeGreaterThan(0);
    expect(longValue.length, 'over-long input is cut at maxlength').toBeLessThanOrEqual(maxLength);
    // special characters: must be rejected (manual test table: Fail, accepted on QA; Payment Team controls the field)
    if (!specialBlocked) test.info().annotations.push({ type: 'Final result: Fail', description: PAYMENT_FAIL.tc24 });
    expect(specialBlocked, `special characters "<>!@#$%" should be rejected in the Cardholder Name - ${PAYMENT_FAIL.tc24}`).toBe(true);
  });

  test(title(25), async ({ page, browser }, info) => {
    describeCase(PAYMENT_CASES[25]);
    requireCards('cvv');
    const a = await startPage(page);
    const c = await a.createPendingCheckout('TC25', register(mine));
    await a.setCardMethod('saved');
    // other channel: the same order is paid in a separate session
    const b = await openSecondSession(browser, info);
    try {
      await b.reopen(c);
      await payInOtherSession(mine, b, c);
    } finally {
      await b.page.context().close();
    }
    const r = await tryToPayAgain(a, c);
    actual(25, `the order was paid in another session; paying again on the original page: ${r.summary}`);
    expect(r.outcome, 'paying an already paid order again must be blocked').not.toBe('success');
    expect(r.successfulTx, 'still only one successful payment').toBe(1);
  });

  test(title(26), async ({ page, browser }, info) => {
    describeCase(PAYMENT_CASES[26]);
    requireCards('cvv');
    const a = await startPage(page);
    const c = await a.createPendingCheckout('TC26', register(mine));
    await a.setCardMethod('saved');
    // in another session: pay (QA only lets the ABO cancel paid bookings) and then cancel the booking
    const b = await openSecondSession(browser, info);
    try {
      await b.reopen(c);
      await payInOtherSession(mine, b, c);
      await waitUntilCancellable(b.page, NGCOM_ORIGIN, c.bookingNumber);
      const cancelled = await cancelOwnBooking(b.page, NGCOM_ORIGIN, c.bookingNumber);
      await attach('TC26 cancellation', cancelled);
      expect(cancelled.cancelled, `precondition: the booking is cancelled (${cancelled.detail})`).toBe(true);
      const bookingId = cancelled.bookingId!;
      const detail = new BookingDetailPage(b.page);
      await detail.goto(NGCOM_ORIGIN, bookingId);
      await attach('TC26 booking detail after cancel', await b.page.locator('main').innerText().catch(() => ''));
    } finally {
      await b.page.context().close();
    }
    // the payment page in session A is still open: try to pay the cancelled order
    const r = await tryToPayAgain(a, c);
    actual(26, `the order was cancelled in another session; paying again on the original page: ${r.summary}`);
    expect(r.outcome, 'a cancelled order must not be paid').not.toBe('success');
    expect(r.successfulTx, 'no new successful payment after cancelling').toBeLessThanOrEqual(1);
  });
});

/**
 * The page that was left open tries to pay an order that is already paid / cancelled elsewhere.
 * Stops at the first point where the system refuses (button disabled, place-order error, popup not opened,
 * payment failed). Uses only the saved Low Risk card.
 */
async function tryToPayAgain(flow: PaymentFlow, c: PendingCheckout): Promise<{ outcome: string; successfulTx: number; summary: string }> {
  const before = await flow.successfulTx(c.orderNumber);
  const placeOrder: number[] = [];
  flow.page.on('response', (r) => { if (/place-order/.test(r.url())) placeOrder.push(r.status()); });
  let outcome = 'blocked-before-payment';
  const enabled = await flow.checkout.setChecked(flow.checkout.termsCheckbox, true)
    .then(() => flow.checkout.placeOrderButton.isEnabled()).catch(() => false);
  if (enabled) {
    // placeOrder throws when the system refuses (no popup / dialog / redirect): that is the expected protection
    outcome = await flow.placeOrder()
      .then(() => flow.payWithLowRisk())
      .catch(async (e) => { await attach('payment step refused', String(e).slice(0, 400)); return 'blocked'; });
  }
  const message = (await flow.page.getByRole('dialog').or(flow.page.getByRole('alert')).allInnerTexts().catch(() => []))
    .join(' | ').replace(/\s+/g, ' ').slice(0, 200);
  const s = await flow.api.summary(c.orderNumber);
  await attach('Second payment attempt', { enabled, placeOrder, outcome, message, before, statuses: s.statuses, url: flow.page.url() });
  return {
    outcome,
    successfulTx: s.successfulTx,
    summary: `確認して支払う ${enabled ? 'clickable' : 'disabled'}, place-order ${placeOrder.join('/') || 'not sent'}, result ${outcome}, ` +
      `message "${message}", successful transactions ${before} -> ${s.successfulTx}`,
  };
}

// ===========================================================================
// Retry Payment (TC27-TC31)
// ===========================================================================

test.describe('ABO Payment - Retry Payment (TC27-TC31)', () => {
  test.describe.configure({ timeout: 10 * 60 * 1000 });
  let mine: CreatedBooking[] = [];

  test.beforeEach(() => {
    mine = [];
  });

  test.afterEach(async ({ page }) => {
    await cleanupCreated(page, NGCOM_ORIGIN, mine);
  });

  /** Pending checkout whose first payment (Medium Risk card) failed; failure dialog is shown */
  async function failedFirstPayment(page: Page, tc: string, card: 'mediumRisk1' | 'mediumRisk2'): Promise<{ flow: PaymentFlow; c: PendingCheckout }> {
    requireCards(card, 'cvv');
    const flow = await startPage(page);
    const c = await flow.createPendingCheckout(tc, register(mine));
    await flow.setCardMethod('new');
    await flow.placeOrder();
    const first = await flow.payWithNewCard(PAYMENT_CARDS[card]);
    expect(first, `precondition: the first payment (${card}) fails`).toBe('failed');
    return { flow, c };
  }

  test(title(27), async ({ page }) => {
    describeCase(PAYMENT_CASES[27]);
    const { flow, c } = await failedFirstPayment(page, 'TC27', 'mediumRisk1');
    // the failure notice on the checkout page (shown right after the failed attempt; this is NOT the retry page)
    const atFailure = (await flow.failureDialog.innerText()).replace(/\s+/g, ' ');

    // enter the retry payment page the way the ABO does: 「支払いを再試行」 -> 確認して支払う.
    // Nothing is paid: the test only looks at the page it lands on (no card is entered, CONFIRM PAYMENT is never clicked).
    const retryError = await flow.retryToPop().then(() => '').catch((e) => String(e).slice(0, 300));
    const retryUrl = page.url();
    const onBookingCheckout = /\/booking\/checkout\//.test(new URL(retryUrl).pathname);
    const retryPageText = [
      (await page.locator('main').innerText().catch(() => '')),
      (await flow.pop.body.innerText({ timeout: 3000 }).catch(() => '')),
      ...(await page.getByRole('dialog').allInnerTexts().catch(() => [])),
    ].join(' ').replace(/\s+/g, ' ');
    const reasonShown = retryPageText.includes(PAYMENT_TEXT.failureTitle);

    const records = await flow.api.summary(c.orderNumber);
    const reasonFromApi = records.raw
      .map((r) => (r as unknown as { latestTxnFailureReason?: string }).latestTxnFailureReason ?? '')
      .filter(Boolean);
    await attach('TC27', { atFailure, retryError, retryUrl, reasonShown, retryPageText: retryPageText.slice(0, 600), reasonFromApi, statuses: records.statuses });
    actual(27, `checkout page message at the failure "${atFailure}"; after 支払いを再試行 -> 確認して支払う the page is ${retryUrl.replace(/^https:\/\/[^/]+/, '')}` +
      `${onBookingCheckout ? '' : ' (product cart checkout, PAY-BUG-1)'}; the retry payment page ${reasonShown ? 'shows' : 'does not show'} the original failure reason; ` +
      `API failure reason field latestTxnFailureReason: ${reasonFromApi.join(', ') || '(empty)'}`);
    expect.soft(onBookingCheckout, 'the retry payment page must belong to the booking checkout (PAY-BUG-1: redirected to /checkout)').toBe(true);
    expect(reasonShown, 'the retry payment page should show why the previous attempt failed').toBe(true);
  });

  test(title(28), async ({ page }) => {
    describeCase(PAYMENT_CASES[28]);
    const { flow, c } = await failedFirstPayment(page, 'TC28', 'mediumRisk1');
    // problem "solved": retry with the SAME method (一般カード / 新しいクレジットカード) and the approved success card
    await flow.retryToPop();
    const outcome = await flow.payWithLowRisk();
    if (outcome === 'success') await markPaid(mine, flow, c);
    const s = await flow.api.summary(c.orderNumber);
    actual(28, `after Medium Risk 1 failed, 支払いを再試行 and payment with the same method: ${outcome}; ` +
      `${s.records} payment records, ${s.successfulTx} successful transactions`);
    expect(outcome).toBe('success');
    expect(await flow.api.payStatus(c.orderUuid)).toBe(PAYMENT_DATA.paidStatus);
  });

  test(title(29), async ({ page }) => {
    describeCase(PAYMENT_CASES[29]);
    const { flow, c } = await failedFirstPayment(page, 'TC29', 'mediumRisk1');
    await flow.clearFailure();
    await flow.setCardMethod('saved');
    await flow.placeOrder();
    const outcome = await flow.payWithLowRisk();
    if (outcome === 'success') await markPaid(mine, flow, c);
    const thankYou = outcome === 'success' ? await page.getByTestId('main-content-test-id').innerText() : '';
    const s = await flow.api.summary(c.orderNumber);
    actual(29, `after the failure, payment with 登録済みのカード: ${outcome}; the Thank You page ${thankYou.includes(c.bookingNumber) ? 'shows' : 'does not show'} the original 予約ID ` +
      `${c.bookingNumber}; ${s.records} payment records (注文ID ${c.orderNumber})`);
    expect(outcome).toBe('success');
    expect(thankYou, 'the payment belongs to the same booking').toContain(c.bookingNumber);
    expect(await flow.api.payStatus(c.orderUuid), 'the same order is paid').toBe(PAYMENT_DATA.paidStatus);
    expect(s.successfulTx).toBe(1);
  });

  test(title(30), async ({ page, browser }, info) => {
    describeCase(PAYMENT_CASES[30]);
    const { flow, c } = await failedFirstPayment(page, 'TC30', 'mediumRisk1');
    // the retry page stays open (failure dialog shown); the order is paid in another session
    const b = await openSecondSession(browser, info);
    try {
      await b.reopen(c);
      await b.clearFailure();
      await b.setCardMethod('saved');
      await payInOtherSession(mine, b, c);
    } finally {
      await b.page.context().close();
    }
    // back on the still-open retry page
    await flow.clearFailure().catch(async (e) => attach('TC30 retry page state', String(e).slice(0, 300)));
    const r = await tryToPayAgain(flow, c);
    actual(30, `after the first failure the order was paid in another session; paying again on the original retry page: ${r.summary}`);
    expect(r.outcome, 'retrying an already paid order must be blocked').not.toBe('success');
    expect(r.successfulTx, 'still only one successful payment').toBe(1);
  });

  test(title(31), async ({ page }) => {
    describeCase(PAYMENT_CASES[31]);
    requireCards('mediumRisk1');
    const { flow, c } = await failedFirstPayment(page, 'TC31', 'mediumRisk1');
    const after1 = await flow.api.summary(c.orderNumber);
    // retry 1: Medium Risk 1 again (fails again; Medium Risk 2 is NOT declined on QA, confirmed 2026-11-03)
    await flow.retryToPop();
    const second = await flow.payWithNewCard(PAYMENT_CARDS.mediumRisk1);
    const after2 = await flow.api.summary(c.orderNumber);
    expect(second, 'precondition: the second attempt fails').toBe('failed');
    // retry 2: Low Risk (succeeds)
    await flow.retryToPop();
    const third = await flow.payWithLowRisk();
    if (third === 'success') await markPaid(mine, flow, c);
    const final = await flow.api.summary(c.orderNumber);
    await attach('TC31 records per attempt', { after1: after1.statuses, after2: after2.statuses, final: final.statuses, raw: final.raw });
    actual(31, `Medium Risk 1 failed -> Medium Risk 1 ${second} -> Low Risk ${third}; payment records ${after1.records}/${after2.records}/${final.records}; ` +
      `final successful transactions ${final.successfulTx}`);
    expect(third).toBe('success');
    expect(final.records, 'one payment record for the order').toBe(1);
    expect(final.successfulTx, 'one valid (successful) payment').toBe(1);
    expect(await flow.api.payStatus(c.orderUuid)).toBe(PAYMENT_DATA.paidStatus);
  });
});
