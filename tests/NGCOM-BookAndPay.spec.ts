import { test, expect, Page, Locator, FrameLocator } from '@playwright/test';
import { ngcomLoginAndNavigate, switchToTab } from '../utils/ngcomLogin';
import { cancelOwnBooking, cancelLeftoverOwnBookings } from './helpers/aboBooking';
import { reportCleanupNeeded } from './helpers/cleanup';

/**
 * Target: NGCOM Room Booking - book a room and pay with a credit card (E2E)
 * Flow: 部屋を予約 -> すべて表示 -> 施設: Pinnacle Petaling Jaya -> Jaya Meeting Room (Pinnacle) -> 予約する
 *       -> room details 部屋を予約
 *       -> 日時の選択(1/2) -> 予約内容の追加(2/2) -> チェックアウト
 *       -> [お支払方法の変更] -> 新しいクレジットカード -> 設定する (wait until saved) -> 確認して支払う
 *       -> Veritrans iframe: CONTINUE -> CVV -> PROCEED TO CONFIRM -> CONFIRM PAYMENT
 * All selectors come from probes of the real pages.
 * Note: this test creates a real booking and a (test card) payment on QA.
 * Cleanup: the 予約ID is registered as soon as it is read on the checkout page; afterEach cancels the booking as the ABO on the booking details page and confirms it through the API
 *       (tests/helpers/aboBooking.ts cancelOwnBooking); on failure the report is marked "CLEANUP NEEDED".
 */

const NGCOM_BOOKING_URL =
  process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;

const TAB_NAMES = { bookRoom: '部屋を予約', myBookings: '予約一覧' } as const;

const TEST_DATA = {
  roomName: 'Jaya Meeting Room (Pinnacle)',
  location: 'Pinnacle Petaling Jaya',
  purpose: `E2E 自動テスト ${Date.now()}`,
  /** Preferred layout; the first available layout is used when the room does not offer it */
  layout: 'Boardroom',
  cvv: process.env.NGCOM_TEST_CARD_CVV || '123',
} as const;

const PANEL = 'booking-flow-modal-panel-addBookingDetails';

test.describe('NGCOM Room Booking - Book and Pay', () => {
  /** 予約ID of bookings this test created (registered on the checkout page, before paying) */
  let toCleanUp: string[] = [];

  test.beforeAll(async ({ browser }, testInfo) => {
    // Leftovers of an interrupted run: own upcoming bookings with purpose "E2E 自動テスト ..." (verified cancel)
    const context = await browser.newContext(testInfo.project.use);
    const p = await context.newPage();
    try {
      await dismissConsentOverlay(p);
      await ngcomLoginAndNavigate(p, NGCOM_BOOKING_URL);
      await cancelLeftoverOwnBookings(p, NGCOM_ORIGIN, 'BookAndPay', ['E2E 自動テスト ']);
    } finally {
      await context.close();
    }
  });

  test.beforeEach(() => {
    toCleanUp = [];
  });

  test.afterEach(async ({ page }) => {
    for (const bookingNumber of toCleanUp) {
      const r = await cancelOwnBooking(page, NGCOM_ORIGIN, bookingNumber);
      await test.info().attach(`cleanup (${bookingNumber})`, { body: JSON.stringify(r, null, 2), contentType: 'text/plain' });
      if (r.cancelled) console.log(`[BookAndPay] cleanup: ${bookingNumber} ${r.detail}`);
      else reportCleanupNeeded('BookAndPay', `予約ID ${bookingNumber} not cancelled: ${r.detail}`);
    }
  });

  test('Book Jaya Meeting Room (Pinnacle) and pay successfully with a credit card', async ({ page }) => {
    test.setTimeout(5 * 60 * 1000);
    await dismissConsentOverlay(page);

    // ---- 1. Log in and open 部屋を予約 ----
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
    await switchToTab(page, TAB_NAMES.bookRoom);

    await openRoomFromFacilityList(page, TEST_DATA.location, TEST_DATA.roomName);

    // ---- 2. Room details page ----
    await expect(tid(page, 'room-information-room-name')).toHaveText(TEST_DATA.roomName, { timeout: 30000 });
    await expect(tid(page, 'room-information-facility')).toHaveText(TEST_DATA.location);
    await tid(page, 'room-book-cta-button').click();

    // ---- 3. 日時の選択 (1/2) ----
    await expect(tid(page, 'booking-flow-modal-step-title')).toContainText('(1/2)', { timeout: 20000 });
    await expect(tid(page, 'booking-flow-modal-room-test-id')).toHaveValue(TEST_DATA.roomName);
    await selectFirstAvailableSlot(page);
    await expect(nextButton(page)).toBeEnabled();
    await nextButton(page).click();

    // ---- 4. 予約内容の追加 (2/2) ----
    await expect(tid(page, 'booking-flow-modal-step-title')).toContainText('(2/2)', { timeout: 20000 });
    await tid(page, `${PANEL}-purpose`).fill(TEST_DATA.purpose);
    await selectLayout(page, TEST_DATA.layout);

    // the "+" button of each stepper is looked up inside the container of its label (参加者数 is required; the ticket price steppers may not exist, depending on the room)
    await incrementCounter(page, '参加者数');
    await incrementCounter(page, '前売りチケット価格', { optional: true });
    await incrementCounter(page, '当日チケット価格', { optional: true });

    await expect(nextButton(page)).toHaveText(/チェックアウト/);
    await expect(nextButton(page)).toBeEnabled();
    await nextButton(page).click();

    // ---- 5. チェックアウト page ----
    await page.waitForURL(/\/booking\/checkout\//, { timeout: 60000 });
    await expect(tid(page, 'booking-checkout-page-title')).toHaveText('チェックアウト', { timeout: 30000 });

    const bookingId = await readId(tid(page, 'booking-checkout-booking-summary-card-booking-id'), /予約ID[:：]\s*(\S+)/);
    const orderId = await readId(tid(page, 'booking-checkout-order-summary-card-order-id'), /注文ID[:：]\s*(\S+)/);
    console.log(`予約ID: ${bookingId} / 注文ID: ${orderId}`);
    // registered before paying: afterEach cancels it even if a later step fails
    toCleanUp.push(bookingId);
    await expect(tid(page, 'booking-checkout-booking-summary-card-room-name')).toHaveText(TEST_DATA.roomName);
    await expect(tid(page, 'booking-checkout-booking-summary-card-field-booking-purpose')).toContainText(TEST_DATA.purpose);

    // open the 一般カード accordion -> choose 新しいクレジットカード
    // (when a payment method already exists the page only shows a summary + 「お支払方法の変更」, which must be clicked before the accordion appears; confirmed 2026-10-29)
    const cardAccordion = tid(page, 'credit-card-accordion-jp-testid');
    const changePayment = page.getByRole('link', { name: 'お支払方法の変更', exact: true }).last();
    await expect(cardAccordion.or(changePayment).first()).toBeVisible({ timeout: 30000 });
    if (!(await cardAccordion.isVisible())) {
      await changePayment.click();
      await expect(cardAccordion).toBeVisible({ timeout: 20000 });
    }
    const accordionBtn = tid(cardAccordion, 'accordion-test-id').first();
    if ((await accordionBtn.getAttribute('aria-expanded')) !== 'true') await accordionBtn.click();
    const newCardOption = tid(cardAccordion, 'card-radio-test-id').filter({ hasText: '新しいクレジットカード' }).first();
    await expect(newCardOption).toBeVisible({ timeout: 20000 });
    await newCardOption.click();
    await expect(newCardOption.getByRole('radio')).toBeChecked();

    // 設定する: wait until it is saved before clicking 確認して支払う
    const savePayment = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/checkouts\/[^/]+\/payments$/.test(r.url()),
      { timeout: 30000 }
    );
    await cardAccordion.getByRole('button', { name: '設定する' }).click();
    expect((await savePayment).ok(), '設定する failed to save the payment method').toBeTruthy();
    // after saving, the payment method section collapses to the summary "新しいカードで支払う"
    await expect(tid(page, 'checkout-payment-method')).toContainText('新しいカードで支払う', { timeout: 20000 });

    // 利用規約 checkbox
    const terms = tid(page, 'checkout-terms-input');
    if (!(await terms.isChecked())) await terms.check({ force: true });
    await expect(terms).toBeChecked();

    const placeOrderBtn = tid(page, 'place-order-btn');
    await expect(placeOrderBtn).toBeEnabled({ timeout: 20000 });
    await placeOrderBtn.click();

    // ---- 6. Veritrans payment iframe ----
    await completeVeritransPayment(page.frameLocator('iframe#pop-veritrans'), TEST_DATA.cvv);

    // ---- 7. Assert the payment succeeded: /checkout/<id>/success page ----
    await page.waitForURL(/\/booking\/checkout\/[^/]+\/success/, { timeout: 90000 });
    const main = tid(page, 'main-content-test-id');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(/ありがとうございます/, { timeout: 30000 });
    await expect(main).toContainText('ご予約の確認メール');
    await expect(main).toContainText(`予約ID: ${bookingId}`);
    await expect(main.getByRole('heading', { name: TEST_DATA.roomName })).toBeVisible();
    await expect(main).toContainText(TEST_DATA.purpose);

    // ---- 8. Read 予約ID / 注文ID / booked slot from the confirmation page (ありがとうございます！) ----
    const confirmed = await readConfirmationDetails(main);
    console.log(
      `payment succeeded: ${page.url()} / 予約ID: ${confirmed.bookingId} / 注文ID: ${confirmed.orderId} / 日時: ${confirmed.slot.raw}`
    );
    // the IDs of the confirmation page must match the checkout page
    expect(confirmed.bookingId, 'the 予約ID of the confirmation page differs from the checkout page').toBe(bookingId);
    expect(confirmed.orderId, 'the 注文ID of the confirmation page differs from the checkout page').toBe(orderId);

    // ---- 9. 予約一覧 -> find the booking card in 今後の予約 -> 予約・注文詳細 ----
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
    await switchToTab(page, TAB_NAMES.myBookings);
    await openBookingFromMyBookings(page, TEST_DATA.roomName, confirmed.slot);

    // ---- 10. Details page: 予約ID / 注文ID match the confirmation page ----
    await assertBookingDetailIds(page, confirmed, TEST_DATA.roomName);
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function tid(root: Page | Locator, testId: string): Locator {
  return root.getByTestId(testId);
}

function nextButton(page: Page): Locator {
  return tid(page, 'booking-flow-modal-next');
}

/** The Tealium GDPR consent dialog (#__tealiumGDPRecModal) blocks clicks: remove it when it appears */
async function dismissConsentOverlay(page: Page): Promise<void> {
  await page.addLocatorHandler(page.locator('#__tealiumGDPRecModal #cp-modal'), async () => {
    await page.locator('#__tealiumGDPRecModal').evaluate((el) => el.remove());
  });
}

/** Choose the first available slot; when the day has none, try the following selectable days */
async function selectFirstAvailableSlot(page: Page): Promise<void> {
  const calendar = tid(page, 'booking-flow-modal-calendar');
  const slots = tid(page, 'booking-flow-modal-slots').locator('input[type="radio"]:not([disabled])');
  await expect(tid(page, 'booking-flow-modal-slots')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1000);

  if (!(await slots.count())) {
    const days = calendar.getByRole('button', { name: /^\d{1,2} \d{1,2}月 \d{4}$/ });
    const total = await days.count();
    for (let i = 0; i < total && !(await slots.count()); i++) {
      const day = days.nth(i);
      if ((await day.isDisabled()) || (await day.getAttribute('aria-pressed')) === 'true') continue;
      await day.click();
      await page.waitForTimeout(1500);
    }
  }
  expect(await slots.count(), 'no bookable slot was found').toBeGreaterThan(0);
  await slots.first().check({ force: true });
  await expect(slots.first()).toBeChecked();
}

/**
 * 部屋を予約 tab -> すべて表示 -> choose the facility in the 施設 filter on the left -> find the room card in the results -> 予約する
 */
async function openRoomFromFacilityList(page: Page, facility: string, roomName: string): Promise<void> {
  // 1. click "すべて表示" (top right) to open the full list (the element is a <span>, not a link: located by testid + text)
  const viewAll = tid(page, 'book-venue-panel-available-action');
  await expect(viewAll).toHaveText('すべて表示', { timeout: 30000 });
  await viewAll.click();
  await page.waitForURL(/\/booking\/rooms/, { timeout: 30000 });
  await expect(tid(page, 'search-results-header-title')).toHaveText('検索結果', { timeout: 30000 });

  // 2. choose the target facility in the "施設" filter on the left.
  //    The radio is a hidden custom input; a forced check does not work, the visible text label of the group must be clicked.
  const facilityGroup = tid(page, 'search-filter-facility-group');
  const facilityRadio = facilityGroup.getByRole('radio', { name: facility, exact: true });
  await facilityGroup.getByText(facility, { exact: true }).click();
  await expect(facilityRadio).toBeChecked({ timeout: 20000 });

  // wait until the results show the rooms of that facility
  const grid = tid(page, 'book-room-grid');
  await expect(tid(grid, 'book-room-card-location').first()).toHaveText(facility, { timeout: 30000 });

  // 3. locate the card by its exact room name (so combined rooms like "Gourmet Studio (Pinnacle) + Meeting Room" do not match)
  const card = tid(grid, 'book-room-card')
    .filter({ has: tid(page, 'book-room-card-room-name').getByText(roomName, { exact: true }) })
    .first();
  await expect(card).toBeVisible({ timeout: 20000 });
  await expect(tid(card, 'book-room-card-location')).toHaveText(facility);

  // 4. click "予約する" on that card
  await card.getByRole('button', { name: '予約する' }).click();
}

/** Choose the preferred layout; the first available layout when the room does not offer it */
async function selectLayout(page: Page, preferred: string): Promise<void> {
  const input = tid(page, `${PANEL}-layout-test-id`);
  await input.click();
  const options = tid(page, `${PANEL}-layout-result-test-id`);
  await expect(options.first()).toBeVisible({ timeout: 10000 });
  const preferredOption = options.filter({ hasText: new RegExp(`^\\s*${preferred}\\s*$`) });
  const target = (await preferredOption.count()) ? preferredOption.first() : options.first();
  const text = (await target.innerText()).trim();
  await target.click();
  await expect(input).toHaveValue(text);
}

/** Click the "+" button of the stepper of the given label (参加者数 / 前売りチケット価格 / 当日チケット価格) */
async function incrementCounter(page: Page, label: string, opts: { optional?: boolean } = {}): Promise<void> {
  const plus = tid(page, `${PANEL}-counters`).getByRole('button', { name: `${label}を増やす`, exact: true });
  if (opts.optional && !(await plus.isVisible().catch(() => false))) return;
  await expect(plus).toBeVisible({ timeout: 10000 });
  await plus.click();
}

/** Booked slot, parsed from the 日時 field of the confirmation page (e.g. "Monday, October 12, 2026 11:00–11:30（0.5時間）") */
interface BookingSlot {
  raw: string;
  /** English month (October) */
  month: string;
  day: string;
  start: string;
  end: string;
}

interface ConfirmedBooking {
  bookingId: string;
  orderId: string;
  slot: BookingSlot;
}

const BOOKING_ID_PATTERN = /予約ID[:：]\s*([A-Z]\d+)/;
const ORDER_ID_PATTERN = /注文ID[:：]\s*(\d+)/;
const DATE_TIME_PATTERN = /[A-Z][a-z]+day, ([A-Z][a-z]+) (\d{1,2}), \d{4} (\d{2}:\d{2})\s*[–-]\s*(\d{2}:\d{2})/;

/** Read 予約ID / 注文ID / 日時 from the confirmation page (ありがとうございます！) */
async function readConfirmationDetails(main: Locator): Promise<ConfirmedBooking> {
  await expect(main).toContainText(BOOKING_ID_PATTERN, { timeout: 20000 });
  await expect(main).toContainText(ORDER_ID_PATTERN, { timeout: 20000 });
  await expect(main).toContainText(DATE_TIME_PATTERN, { timeout: 20000 });

  const text = await main.innerText();
  const bookingId = text.match(BOOKING_ID_PATTERN)?.[1];
  const orderId = text.match(ORDER_ID_PATTERN)?.[1];
  const dt = text.match(DATE_TIME_PATTERN);
  if (!bookingId || !orderId || !dt) throw new Error('cannot read 予約ID / 注文ID / 日時 on the confirmation page');

  return {
    bookingId,
    orderId,
    slot: { raw: dt[0], month: dt[1], day: dt[2], start: dt[3], end: dt[4] },
  };
}

/**
 * 予約一覧 tab -> in 今後の予約 locate the card by room name (exact) + date and slot (exact) -> click to open 予約・注文詳細
 * Card date row format: "Mon, Oct 12 09:00–09:30"
 *
 * After a successful payment the backend updates the booking list with a delay (opening the list right after paying still shows old data),
 * so expect.toPass() polls: every retry reloads the page and switches to the 予約一覧 tab again to refresh the list,
 * until the target card appears (up to 120 s).
 * Room name + slot must both match: the same slot may have bookings of other rooms (e.g. Virence Room 1).
 */
async function openBookingFromMyBookings(page: Page, roomName: string, slot: BookingSlot): Promise<void> {
  const myBookingsTab = page.getByRole('tab', { name: TAB_NAMES.myBookings });
  const upcoming = tid(page, 'my-bookings-panel-upcoming');

  // exact date row match, e.g. /^\s*\w{3}, Oct 12\s+12:00\s*[–-]\s*12:30\s*$/
  const dateRow = new RegExp(
    `^\\s*\\w{3},\\s*${slot.month.slice(0, 3)}\\s+${slot.day}\\s+${slot.start}\\s*[–-]\\s*${slot.end}\\s*$`
  );
  const card = tid(upcoming, 'book-room-card')
    .filter({ has: tid(page, 'book-room-card-room-name').getByText(roomName, { exact: true }) })
    .filter({ has: tid(page, 'book-room-card-date-row').filter({ hasText: dateRow }) })
    .first();

  let attempt = 0;
  await expect(async () => {
    attempt++;
    // the first check uses the current list; every retry reloads to get the latest data
    if (attempt > 1) {
      await page.reload({ waitUntil: 'domcontentloaded' });
    }
    // after a reload the page is back on the 部屋を予約 tab; switch to 予約一覧 again
    if ((await myBookingsTab.getAttribute('aria-selected', { timeout: 15000 })) !== 'true') {
      await myBookingsTab.click({ timeout: 15000 });
    }
    await expect(myBookingsTab).toHaveAttribute('aria-selected', 'true', { timeout: 10000 });

    // wait until 今後の予約 is loaded (the subtitle "N 件" means the data is rendered)
    await expect(tid(upcoming, 'my-bookings-panel-upcoming-title')).toHaveText('今後の予約', { timeout: 15000 });
    await expect(tid(upcoming, 'my-bookings-panel-upcoming-subtitle')).toHaveText(/\d+\s*件/, { timeout: 15000 });
    await expect(tid(upcoming, 'book-room-card').first()).toBeVisible({ timeout: 15000 });

    const total = (await tid(upcoming, 'my-bookings-panel-upcoming-subtitle').innerText()).trim();
    console.log(`[予約一覧] attempt ${attempt}: looking for ${roomName} / ${slot.raw} (今後の予約: ${total})`);

    await expect(card, `no booking card for ${roomName} / ${slot.raw} in 今後の予約`).toBeVisible({ timeout: 5000 });
  }).toPass({ timeout: 120000, intervals: [3000, 5000] });

  await card.scrollIntoViewIfNeeded();
  await expect(tid(card, 'book-room-card-room-name')).toHaveText(roomName);
  await expect(tid(card, 'book-room-card-date-row')).toHaveText(dateRow);
  await card.click();
  await page.waitForURL(/\/booking\/my-bookings\/[^/?#]+/, { timeout: 30000 });
  await expect(tid(page, 'booking-detail-page-title')).toHaveText('予約・注文詳細', { timeout: 30000 });
}

/** 予約・注文詳細 page: 予約ID / 注文ID must match the confirmation page; the room name and slot are checked too */
async function assertBookingDetailIds(page: Page, expected: ConfirmedBooking, roomName: string): Promise<void> {
  const summary = tid(page, 'booking-detail-booking-summary-card');
  const order = tid(page, 'booking-detail-order-summary-card');

  await expect(tid(summary, 'booking-detail-booking-summary-card-booking-id')).toHaveText(
    new RegExp(`^\\s*予約ID[:：]\\s*${expected.bookingId}\\s*$`),
    { timeout: 20000 }
  );
  await expect(tid(order, 'booking-detail-order-summary-card-order-id')).toHaveText(
    new RegExp(`^\\s*注文ID[:：]\\s*${expected.orderId}\\s*$`),
    { timeout: 20000 }
  );
  await expect(tid(summary, 'booking-detail-booking-summary-card-room-name')).toHaveText(roomName);
  await expect(tid(summary, 'booking-detail-booking-summary-card-field-date-time')).toContainText(
    new RegExp(`${expected.slot.start}\\s*[–-]\\s*${expected.slot.end}`)
  );
}

async function readId(locator: Locator, pattern: RegExp): Promise<string> {
  await expect(locator).toHaveText(pattern, { timeout: 20000 });
  const m = (await locator.innerText()).match(pattern);
  if (!m) throw new Error(`cannot read the ID: ${pattern}`);
  return m[1];
}

/** Veritrans POP: saved card CONTINUE -> CVV -> PROCEED TO CONFIRM -> CONFIRM PAYMENT */
async function completeVeritransPayment(pay: FrameLocator, cvv: string): Promise<void> {
  const continueBtn = pay.getByRole('button', { name: /^continue$/i });
  await expect(continueBtn).toBeVisible({ timeout: 60000 });
  await continueBtn.click();

  // the only editable tel input of the view-card page is the CVV (card number / expiry are read-only text)
  const cvvInput = pay.locator('input[type="tel"]').first();
  await expect(cvvInput).toBeVisible({ timeout: 30000 });
  await cvvInput.fill(cvv);

  const proceedBtn = pay.getByRole('button', { name: /proceed to confirm/i });
  await expect(proceedBtn).toBeEnabled({ timeout: 15000 });
  await proceedBtn.click();

  const confirmBtn = pay.getByRole('button', { name: /confirm payment/i });
  await expect(confirmBtn).toBeVisible({ timeout: 30000 });
  await confirmBtn.click();
}
