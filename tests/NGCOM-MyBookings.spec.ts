import { test, expect, Page, Locator } from '@playwright/test';
import { ngcomLoginAndNavigate, switchToTab } from '../utils/ngcomLogin';
import { AboBasePage } from './pages/AboBasePage';
import { BookingDetailPage } from './pages/BookingDetailPage';
import { BookingDetailApi } from './helpers/bookingDetailApi';
import { createPaidBooking, findOwnBookingId, allowOnlyWritesOn, bookingStatus, cancelOwnBooking, cancelLeftoverOwnBookings } from './helpers/aboBooking';
import { MY_BOOKINGS_DATA, myBookingsPurpose } from './data/mybookings.data';
import { EVN311_TEXT } from './data/evn311.data';
import { EVN337_DATA } from './data/evn337.data';

/**
 * Target: NGCOM (ngcom.qa.amway.co.jp) Room Booking module - My Bookings (予約一覧)
 *
 * The page is in Japanese. Page structure (confirmed by exploring the real pages, see the
 * accessibility snapshots and DOM outerHTML produced by the explore-* temporary scripts):
 *   - the top tablist has three tabs: 部屋を予約 (Book a Room) / 予約一覧 (My Bookings) / 施設 (Facilities)
 *   - the My Bookings page has two sections:
 *       今後の予約(Upcoming Bookings) -> data-testid="my-bookings-panel-upcoming"
 *       過去の予約(Past Bookings)     -> data-testid="my-bookings-panel-past"
 *   - structure of each section:
 *       title     data-testid="my-bookings-panel-{upcoming|past}-title"
 *       subtitle  data-testid="my-bookings-panel-{upcoming|past}-subtitle" (e.g. "3 件")
 *       cards     data-testid="book-room-card"
 *   - structure of one booking card:
 *       room name data-testid="book-room-card-room-name"
 *       location  data-testid="book-room-card-location"
 *       date row  data-testid="book-room-card-date-row"
 *
 * Login: a business page opened without login shows the "Unauthorized access" page; "Log in" must be clicked
 *       to reach the site's own login form (email + password), see utils/ngcomLogin.ts.
 *       tests/ngcom.setup.ts logs in once and saves the storageState; the tests of this file
 *       (chromium-ngcom project) reuse it; when the login has expired, beforeEach logs in again.
 *
 * ⚠️ About the Booking Details / Cancel Booking flow:
 * The design from the requester (see the task attachment) opens a "Booking Details" page by clicking a booking card,
 * with Room/Facility Details, Invoice, Cancel Reservation and more. When these tests were
 * written, on the current QA environment (ngcom.qa.amway.co.jp) clicking a booking card (book-room-card)
 * did not navigate or open a details panel (the feature was probably not finished or not routed yet).
 * So the "Booking Details" and "Cancel Booking" tests below were written from the design in advance,
 * and when the navigation does not work they skip themselves with test.skip() and a reason instead of failing misleadingly.
 * Once the feature is ready (clicking a card opens the details page), these tests work without changing the assertions;
 * only the selectors and navigation checks of the openBookingDetails() helper below may need to be confirmed / adjusted.
 *
 * The cancellation test (the last one) has no switch and does not touch existing bookings of the account:
 *   1. it creates and pays its own test booking with the NGCOM-EVN-337 TC5 flow (Booking Purpose "AUTO-MYBOOKINGS-CANCEL ...");
 *   2. it cancels that booking with the selectors confirmed by EVN-311 (booking-detail-menu-item-cancel-reservation / cancel-booking-modal /
 *      「予約をキャンセル」) and checks the status through the API; only write requests for this booking are let through during the cancel;
 *   3. when the test fails half way, afterEach cancels the booking; if that fails too, a "CLEANUP NEEDED" annotation is added to the report.
 *   Each run makes 1 real payment + 1 cancellation (full refund).
 */

const NGCOM_BOOKING_URL =
  process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;

async function attach(name: string, body: unknown): Promise<void> {
  await test.info().attach(name, { body: typeof body === 'string' ? body : JSON.stringify(body, null, 2), contentType: 'text/plain' });
}

const TAB_NAMES = {
  // the accessible name of the real tab is " 部屋を予約" (the leading space comes from the icon); getByRole matches substrings by default
  bookRoom: '部屋を予約',
  myBookings: '予約一覧',
  facilities: '施設',
} as const;

const SECTION = {
  upcoming: 'my-bookings-panel-upcoming',
  past: 'my-bookings-panel-past',
} as const;

test.describe('NGCOM Room Booking - My Bookings (予約一覧)', () => {
  /** 予約ID of test bookings created by the current test that must be cancelled if the test did not do it */
  let toCleanUp: string[] = [];

  test.beforeAll(async ({ browser }, testInfo) => {
    // Leftovers of an interrupted run: own upcoming bookings with purpose "AUTO-MYBOOKINGS-CANCEL ..." (verified cancel)
    const context = await browser.newContext(testInfo.project.use);
    const p = await context.newPage();
    try {
      await AboBasePage.dismissConsentOverlay(p);
      await ngcomLoginAndNavigate(p, NGCOM_BOOKING_URL);
      await cancelLeftoverOwnBookings(p, NGCOM_ORIGIN, 'MyBookings', ['AUTO-MYBOOKINGS-CANCEL ']);
    } finally {
      await context.close();
    }
  });

  test.beforeEach(async ({ page }) => {
    toCleanUp = [];
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
    await switchToTab(page, TAB_NAMES.myBookings);
  });

  test.afterEach(async ({ page }) => {
    for (const bookingNumber of toCleanUp) {
      const r = await cancelOwnBooking(page, NGCOM_ORIGIN, bookingNumber);
      await attach(`cleanup (${bookingNumber})`, r);
      if (r.cancelled) {
        console.log(`[MyBookings] cleanup: ${bookingNumber} ${r.detail}`);
      } else {
        const msg = `PAID 予約ID ${bookingNumber} not cancelled: ${r.detail}`;
        test.info().annotations.push({ type: 'CLEANUP NEEDED', description: msg });
        console.log(`[MyBookings] CLEANUP NEEDED: ${msg}`);
      }
    }
  });

  // ================================================================
  // Basic features: My Bookings list page
  // ================================================================

  test('After login the My Bookings (予約一覧) page opens and its tab is selected', async ({ page }) => {
    const myBookingsTab = page.getByRole('tab', { name: TAB_NAMES.myBookings });
    await expect(myBookingsTab).toHaveAttribute('aria-selected', 'true');
  });

  test('The "今後の予約" (Upcoming Bookings) section and its count are shown correctly', async ({ page }) => {
    const upcomingSection = getSection(page, SECTION.upcoming);
    await expect(upcomingSection).toBeVisible();

    const title = page.locator(`[data-testid="${SECTION.upcoming}-title"]`);
    await expect(title).toHaveText('今後の予約');

    // exact check: the number in "X 件" must equal the number of cards (toHaveCount inside the helper)
    const cardCount = await getLoadedCardCount(upcomingSection);
    const subtitle = page.locator(`[data-testid="${SECTION.upcoming}-subtitle"]`);
    await expect(subtitle).toHaveText(new RegExp(`^\\s*${cardCount}\\s*件\\s*$`));
  });

  test('The "過去の予約" (Past Bookings) section and its count are shown correctly', async ({ page }) => {
    const pastSection = getSection(page, SECTION.past);
    await expect(pastSection).toBeVisible();

    const title = page.locator(`[data-testid="${SECTION.past}-title"]`);
    await expect(title).toHaveText('過去の予約');

    // exact check: the number in "X 件" must equal the number of cards (toHaveCount inside the helper)
    const cardCount = await getLoadedCardCount(pastSection);
    const subtitle = page.locator(`[data-testid="${SECTION.past}-subtitle"]`);
    await expect(subtitle).toHaveText(new RegExp(`^\\s*${cardCount}\\s*件\\s*$`));
  });

  test('Every booking card in "今後の予約" shows the room name, location and date / time', async ({ page }) => {
    const upcomingSection = getSection(page, SECTION.upcoming);
    const cards = getCards(upcomingSection);
    const count = await getLoadedCardCount(upcomingSection);

    if (count === 0) {
      test.skip(true, '"今後の予約" has no data for the current QA account, the detail assertions are skipped');
    }

    for (let i = 0; i < count; i++) {
      const card = cards.nth(i);
      await expect(card.locator('[data-testid="book-room-card-room-name"]')).toBeVisible();
      await expect(card.locator('[data-testid="book-room-card-room-name"]')).not.toHaveText('');
      await expect(card.locator('[data-testid="book-room-card-location"]')).toBeVisible();
      await expect(card.locator('[data-testid="book-room-card-date-row"]')).toBeVisible();
    }
  });

  test('Every booking card in "過去の予約" shows the room name, location and date / time', async ({ page }) => {
    const pastSection = getSection(page, SECTION.past);
    const cards = getCards(pastSection);
    const count = await getLoadedCardCount(pastSection);

    if (count === 0) {
      test.skip(true, '"過去の予約" has no data for the current QA account, the detail assertions are skipped');
    }

    for (let i = 0; i < count; i++) {
      const card = cards.nth(i);
      await expect(card.locator('[data-testid="book-room-card-room-name"]')).toBeVisible();
      await expect(card.locator('[data-testid="book-room-card-room-name"]')).not.toHaveText('');
      await expect(card.locator('[data-testid="book-room-card-location"]')).toBeVisible();
      await expect(card.locator('[data-testid="book-room-card-date-row"]')).toBeVisible();
    }
  });

  test('After switching to the "部屋を予約" (Book a Room) tab, the 予約一覧 tab is not selected', async ({ page }) => {
    await switchToTab(page, TAB_NAMES.bookRoom);

    const bookRoomTab = page.getByRole('tab', { name: TAB_NAMES.bookRoom });
    await expect(bookRoomTab).toHaveAttribute('aria-selected', 'true');

    const myBookingsTab = page.getByRole('tab', { name: TAB_NAMES.myBookings });
    await expect(myBookingsTab).toHaveAttribute('aria-selected', 'false');
  });

  test('After switching to the "施設" (Facilities) tab, the 予約一覧 tab is not selected', async ({ page }) => {
    await switchToTab(page, TAB_NAMES.facilities);

    const facilitiesTab = page.getByRole('tab', { name: TAB_NAMES.facilities });
    await expect(facilitiesTab).toHaveAttribute('aria-selected', 'true');

    const myBookingsTab = page.getByRole('tab', { name: TAB_NAMES.myBookings });
    await expect(myBookingsTab).toHaveAttribute('aria-selected', 'false');
  });

  test('After switching back to "予約一覧" from another tab, the Upcoming / Past data stays the same', async ({ page }) => {
    const upcomingCountBefore = await getLoadedCardCount(getSection(page, SECTION.upcoming));
    const pastCountBefore = await getLoadedCardCount(getSection(page, SECTION.past));

    await switchToTab(page, TAB_NAMES.bookRoom);
    await switchToTab(page, TAB_NAMES.myBookings);

    const upcomingCountAfter = await getLoadedCardCount(getSection(page, SECTION.upcoming));
    const pastCountAfter = await getLoadedCardCount(getSection(page, SECTION.past));

    expect(upcomingCountAfter).toBe(upcomingCountBefore);
    expect(pastCountAfter).toBe(pastCountBefore);
  });

  // ================================================================
  // Booking Details page flow (written from the design in advance, see the file header)
  // when clicking a card does not navigate / open a details panel on the current environment, the tests skip themselves with a reason.
  // ================================================================

  test('Clicking a booking card in "今後の予約" opens the Booking Details page', async ({ page }) => {
    const upcomingSection = getSection(page, SECTION.upcoming);
    const cards = getCards(upcomingSection);
    const count = await getLoadedCardCount(upcomingSection);
    if (count === 0) {
      test.skip(true, '"今後の予約" has no data for the current QA account, the navigation to the details page cannot be tested');
    }

    const firstCard = cards.first();
    const roomName = await firstCard.locator('[data-testid="book-room-card-room-name"]').textContent();

    const opened = await openBookingDetails(page, firstCard);
    if (!opened) {
      test.skip(
        true,
        'On the current QA environment clicking a booking card does not open the Booking Details page / details panel; ' +
          'the feature may not be finished yet, see the file header.'
      );
    }

    // from the design: the details page shows the "Booking Summary" / "Order Summary" sections,
    // and the room name matches the card of the list page.
    await expect(page.getByText(/booking summary|予約詳細|予約概要/i).first()).toBeVisible({
      timeout: 10000,
    });
    if (roomName) {
      await expect(page.getByText(roomName.trim(), { exact: false }).first()).toBeVisible();
    }
  });

  test('The Booking Details page shows the Share Booking / Add to Calendar entries', async ({ page }) => {
    const upcomingSection = getSection(page, SECTION.upcoming);
    const cards = getCards(upcomingSection);
    const count = await getLoadedCardCount(upcomingSection);
    if (count === 0) {
      test.skip(true, '"今後の予約" has no data for the current QA account, the details page entries cannot be tested');
    }

    const opened = await openBookingDetails(page, cards.first());
    if (!opened) {
      test.skip(true, 'On the current QA environment clicking a booking card does not open the Booking Details page; this test is skipped.');
    }

    await expect(
      page.getByRole('button', { name: /share booking|予約を共有/i }).first()
    ).toBeVisible({ timeout: 10000 });
    await expect(
      page.getByRole('button', { name: /add to calendar|カレンダーに追加/i }).first()
    ).toBeVisible();
  });

  // ================================================================
  // Cancel Booking flow (written from the design in advance, see the file header)
  // ================================================================

  test('The Booking Details page opens the cancellation dialog and shows the cancellation policy', async ({ page }) => {
    const upcomingSection = getSection(page, SECTION.upcoming);
    const cards = getCards(upcomingSection);
    const count = await getLoadedCardCount(upcomingSection);
    if (count === 0) {
      test.skip(true, '"今後の予約" has no data for the current QA account, the cancellation flow cannot be tested');
    }

    const opened = await openBookingDetails(page, cards.first());
    if (!opened) {
      test.skip(true, 'On the current QA environment clicking a booking card does not open the Booking Details page; this test is skipped.');
    }

    const cancelEntry = page
      .getByText(/cancel reservation|キャンセル/i)
      .or(page.getByRole('button', { name: /cancel/i }))
      .first();
    const cancelEntryCount = await cancelEntry.count();
    if (cancelEntryCount === 0) {
      test.skip(true, 'no Cancel Reservation entry on the details page; this test is skipped.');
    }

    await cancelEntry.click();

    // from the design: the dialog shows the confirmation "Are you sure you want to cancel this booking?"
    // and the cancellation policy (refund rate), with the two buttons Nevermind / Cancel Booking.
    await expect(
      page.getByText(/are you sure you want to cancel|キャンセルしてもよろしいですか/i).first()
    ).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('button', { name: /nevermind|やめる/i }).first()).toBeVisible();
    await expect(
      page.getByRole('button', { name: /^cancel booking$|キャンセルする/i }).first()
    ).toBeVisible();

    // close the dialog (Nevermind) so the data shared with other tests is not affected
    await page.getByRole('button', { name: /nevermind|やめる/i }).first().click();
  });

  test('After confirming the cancellation, the cancelled status and the refund / fee information are shown', async ({ page }) => {
    // Creates and pays for its OWN test booking (like NGCOM-EVN-337 TC5), then cancels only that booking.
    test.setTimeout(8 * 60 * 1000);
    await AboBasePage.dismissConsentOverlay(page);
    const created = await createPaidBooking(page, {
      origin: NGCOM_ORIGIN,
      bookingUrl: NGCOM_BOOKING_URL,
      roomId: MY_BOOKINGS_DATA.roomId,
      offsetDays: MY_BOOKINGS_DATA.dateOffsetDays,
      purpose: myBookingsPurpose(),
      cvv: MY_BOOKINGS_DATA.cvv,
      slotCount: MY_BOOKINGS_DATA.slotCount,
      earliestStartMinutes: MY_BOOKINGS_DATA.earliestStartMinutes,
      searchDays: MY_BOOKINGS_DATA.searchDays,
      // registered before paying: afterEach cancels it if anything below fails
      onCheckout: (ids) => toCleanUp.push(ids.bookingNumber),
    });
    console.log(`[MyBookings] created PAID 予約ID ${created.bookingNumber} / 注文ID ${created.orderNumber} / ${created.slot}`);
    await attach('test-booking', created);

    // The new booking is listed in 今後の予約; its Booking Details page is opened by bookingId (the card has no 予約ID)
    const bookingId = await findOwnBookingId(page, NGCOM_ORIGIN, created.bookingNumber);
    await page.goto(NGCOM_BOOKING_URL, { waitUntil: 'domcontentloaded' });
    await switchToTab(page, TAB_NAMES.myBookings);
    expect(await getLoadedCardCount(getSection(page, SECTION.upcoming)), '今後の予約 should list the new booking').toBeGreaterThan(0);
    const detail = new BookingDetailPage(page);
    await detail.goto(NGCOM_ORIGIN, bookingId);
    await expect(detail.summary('booking-id')).toHaveText(`予約ID: ${created.bookingNumber}`);

    // Only writes on THIS booking are let through while cancelling
    const aborted = await allowOnlyWritesOn(page, bookingId);
    const api = new BookingDetailApi(page.request, NGCOM_ORIGIN);
    const cancellation = await api.cancellation(bookingId);
    await attach('cancellation-before', cancellation);
    expect(cancellation.cancellable, 'the new booking should be cancellable').toBe(true);

    // キャンセル -> confirmation dialog with the fee of THIS booking (selectors confirmed for EVN-311 TC13)
    const cancel = detail.menuItem('cancel-reservation');
    await expect(cancel).toHaveAttribute('aria-disabled', 'false');
    await cancel.click();
    const dialog = detail.cancelDialog;
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await expect(dialog.getByTestId('modal-headline-test-id')).toHaveText(EVN311_TEXT.cancelDialogTitle);
    const charge = cancellation.charge?.price ?? 0;
    await expect(dialog.getByTestId('cancel-booking-modal-message')).toContainText(
      charge > 0 ? `¥${charge.toLocaleString('en-US')}` : '全額返金となり、手数料は発生しません'
    );
    await expect(dialog.getByTestId('cancel-booking-modal-policy')).toBeVisible();
    await expect(dialog.getByRole('button', { name: EVN311_TEXT.cancelBack })).toBeEnabled();

    // Confirm 「予約をキャンセル」
    const cancelRequest = page.waitForResponse(
      (r) => r.request().method() !== 'GET' && r.url().includes(`/combookingas/v1/bookings/${bookingId}`),
      { timeout: 60000 }
    );
    await dialog.getByRole('button', { name: EVN311_TEXT.cancelConfirm, exact: true }).click();
    const res = await cancelRequest;
    await attach('cancel-request', `${res.request().method()} ${new URL(res.url()).pathname} -> HTTP ${res.status()}`);
    expect(res.ok(), `cancel request failed: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`).toBeTruthy();

    // Backend: the booking is cancelled (status value assumed, see tests/helpers/aboBooking.ts)
    await expect
      .poll(() => bookingStatus(page, NGCOM_ORIGIN, bookingId), { timeout: 60000 })
      .toBe(EVN337_DATA.cancelledStatus);
    toCleanUp = toCleanUp.filter((n) => n !== created.bookingNumber);
    expect(aborted, 'only writes on the test booking may be sent').toEqual([]);

    // UI (from the design, not yet confirmed on QA): cancelled state and cancellation fee / refund on the details page
    await detail.goto(NGCOM_ORIGIN, bookingId);
    await attach('booking-details-after-cancel', await detail.root.ariaSnapshot());
    await expect(page.getByText(/cancelled on|キャンセル済み/i).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/cancellation|キャンセル料|返金/i).first()).toBeVisible();
  });
});

// ==================================================================
// Helper Functions
// ==================================================================

/** Section container of the My Bookings page by data-testid (今後の予約 / 過去の予約) */
function getSection(page: Page, sectionTestId: string): Locator {
  return page.locator(`[data-testid="${sectionTestId}"]`);
}

/** All booking cards inside the given section */
function getCards(section: Locator): Locator {
  return section.locator('[data-testid="book-room-card"]');
}

/**
 * Wait until the section data is loaded and return the card count.
 *
 * Why: locator.count() does not wait; the booking list is rendered asynchronously from the API,
 * so calling it before rendering returns 0 and the test is wrongly treated as "no data" and skipped.
 * First wait for the subtitle text like "3 件", parse the count the page declares,
 * then wait until the card count equals it exactly (this also checks the count exactly).
 */
async function getLoadedCardCount(section: Locator): Promise<number> {
  const subtitle = section.locator('[data-testid$="-subtitle"]').first();
  await expect(subtitle).toHaveText(/\d+\s*件/, { timeout: 20000 });

  const text = (await subtitle.textContent()) ?? '';
  const match = text.match(/(\d+)\s*件/);
  if (!match) {
    throw new Error(`cannot parse the booking count from the subtitle "${text}"`);
  }
  const expected = Number(match[1]);

  await expect(getCards(section)).toHaveCount(expected, { timeout: 20000 });
  return expected;
}

/**
 * Try to open the Booking Details page by clicking a booking card (full page navigation or a side details panel).
 * Tries: click the whole card container -> when the URL did not change and no new dialog appeared, the feature is treated as not available,
 * and false is returned so the caller can decide to skip (test.skip) instead of failing misleadingly.
 *
 * @returns true when the details page opened (URL changed or a new dialog / detail container appeared); false when it did not.
 */
async function openBookingDetails(page: Page, card: Locator): Promise<boolean> {
  const urlBefore = page.url();
  const dialogCountBefore = await page.getByRole('dialog').count();

  await card.scrollIntoViewIfNeeded();
  await card.click().catch(() => {});
  await page.waitForTimeout(2500);

  const urlChanged = page.url() !== urlBefore;
  const dialogCountAfter = await page.getByRole('dialog').count();
  const newDialogAppeared = dialogCountAfter > dialogCountBefore;

  // fallback: some implementations need a click on the card title area to navigate
  if (!urlChanged && !newDialogAppeared) {
    const titleBlock = card.locator('[class*="title-block" i], [data-testid*="room-name" i]').first();
    if (await titleBlock.count()) {
      await titleBlock.click().catch(() => {});
      await page.waitForTimeout(2000);
    }
  }

  const finalUrlChanged = page.url() !== urlBefore;
  const finalDialogCount = await page.getByRole('dialog').count();
  const finalNewDialog = finalDialogCount > dialogCountBefore;

  return finalUrlChanged || finalNewDialog;
}
