import { test, expect, Page, Response } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { ngcomLoginAndNavigate } from '../utils/ngcomLogin';
import { AboBasePage } from './pages/AboBasePage';
import { RoomDetailPage } from './pages/RoomDetailPage';
import { BookingPage, SlotInfo } from './pages/BookingPage';
import { CheckoutPage, checkoutDateTime, yenPattern } from './pages/CheckoutPage';
import { RoomRateApi, ApiRoomDetail, API_HEADERS } from './helpers/roomRate';
import { formatYmd, parseYmd } from './helpers/date';
import { confirmAndPay, readThankYouIds, successUrlPattern, ConfirmedIds } from './helpers/checkoutPayment';
import { cancelOwnBooking, cancelLeftoverOwnBookings } from './helpers/aboBooking';
import { reportCleanupNeeded } from './helpers/cleanup';
import { resolvePaymentRoom, cleanupPaymentRoom, PaymentRoom } from './helpers/paymentRoom';
import { PaymentFlow, requireCards, cleanupCreated, waitUntilCancellable, CreatedBooking as PaymentBooking } from './helpers/paymentFlow';
import { PAYMENT_CARDS } from './data/payment.data';
import { EVN337_DATA, EVN337_TEXT, EVN337_BLOCKED, evn337Purpose } from './data/evn337.data';

/**
 * EVN-337: Desktop - [ABO] Checkout Page (TC1-TC11, numbering of the EVN-337 test table 2026-11-20)
 *
 * Login: reuses the ABO session saved by ngcom-setup (chromium-ngcom project). No credentials in this file.
 * Test room: NOT hard-coded. The file-level beforeAll goes through every active room of every active facility
 *   (tests/helpers/paymentRoom.ts) and uses an existing one with enough free slots (most add-ons wins). Only when none
 *   qualifies, a room with an add-on is created through the Admin Portal (needs playwright/.auth/admin.json) and deleted in afterAll. EVN337_ROOM_ID forces one.
 *   Name, facility, capacity, layout, prices and add-ons are read from the API / the page at runtime.
 * QA data this spec creates:
 *   - TC1-TC4 and TC11: each test clicks チェックアウト once -> 1 unpaid (pending) booking per test. Pending bookings
 *     cannot be cancelled by the ABO on QA (cancellable:false) -> reported as "CLEANUP NEEDED".
 *   - TC5-TC8: ONE real paid booking per run (TC5 pays, TC6-TC8 reuse it), cancelled again in afterAll (full refund).
 *   - TC10: one pending booking whose payment is declined (Medium Risk 1 card, no charge).
 *   Every created 予約ID / 注文ID is printed to the console and attached to the HTML report.
 * Safety route (TC1-TC4): only the requests the flow needs are let through:
 *   POST /combookingas/v1/bookings (チェックアウト), the session-token refresh and the payment-method lookup the
 *   checkout page sends on load. Everything else that is not GET is aborted and listed in the report.
 *   The payment tests do not block anything; they log every non-GET request instead.
 * Hold checks (TC2 / TC3): GET /resources/{id}/slots status "booked" + bookable false, and disabled in the modal.
 *   TC11 waits the full hold period (EVN337_DATA.holdMinutes + buffer, about 32 minutes) and then tries to pay.
 * No test is skipped. Expected results (EVN-337 test table):
 *   TC1-TC3 Pass | TC4 Fail (Not Ready) | TC5 / TC6 Pass | TC7 / TC8 / TC9 Fail (Not Ready) | TC10 - | TC11 Pass
 */

const NGCOM_BOOKING_URL = process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;

/** Room resolved once per worker in the file-level beforeAll: an existing room with free slots, or a created one */
let picked: PaymentRoom | undefined;

function roomId(): string {
  if (!picked?.roomId) throw new Error('EVN-337: no test room was picked in beforeAll (see the beforeAll error)');
  return picked.roomId;
}

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(16 * 60 * 1000);
  picked = await resolvePaymentRoom(browser, testInfo.project.use, NGCOM_BOOKING_URL, {
    preferredRoomId: EVN337_DATA.roomId,
    fromDays: EVN337_DATA.minOffsetDays,
    toDays: Math.max(...Object.values(EVN337_DATA.dateOffsetDays)) + EVN337_DATA.searchDays,
    minWindowMinutes: EVN337_DATA.slotCount * 30,
    minFreeSlots: EVN337_DATA.minFreeSlots,
    minAddOns: EVN337_DATA.fixture.minAddOns,
    fixture: EVN337_DATA.fixture,
  });
  console.log(`[EVN-337] test room: ${picked.facilityName} / ${picked.roomName} (${picked.roomId}), ${picked.source}`);
});


/** Non-GET requests the checkout flow needs (confirmed in the Step 2 probe) */
const FLOW_POSTS = [
  /\/api\/combookingas\/v1\/bookings$/,
  /\/api\/comgluuoidc\/v1\/session-token$/,
  /\/api\/compaymentas\/v1\/applicable-payment-method-providers/,
];

function today(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

/** 840 -> "14:00" (two-digit hour, as on the checkout page and in the API) */
function hhmm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

async function attach(name: string, body: unknown): Promise<void> {
  await test.info().attach(name, {
    body: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
    contentType: 'text/plain',
  });
}

/** Everything chosen in the booking modal: the expected values for the checkout page */
interface Selection {
  date: Date;
  slots: SlotInfo[];
  start: string;
  end: string;
  minutes: number;
  roomPrice: number;
  purpose: string;
  /** Room Layout actually chosen on Step 2 (read from the dropdown, not hard-coded) */
  layout: string;
  addOns: { name: string; price: number }[];
}

/** One booking this run created (printed and attached for cleanup) */
interface CreatedBooking {
  test: string;
  bookingNumber: string;
  orderNumber: string;
  orderUuid: string;
  slot: string;
  paid: boolean;
  /** Playwright testId of the test that created it (set by recordCreated) */
  testId?: string;
}

const created: CreatedBooking[] = [];

async function recordCreated(entry: CreatedBooking): Promise<void> {
  created.push({ ...entry, testId: test.info().testId });
  console.log(
    `[EVN-337] ${entry.test}: 予約ID ${entry.bookingNumber} / 注文ID ${entry.orderNumber} / ${entry.slot} / ` +
      `${entry.paid ? 'PAID (cancelled in afterAll)' : 'unpaid / pending (cannot be cancelled by the test, stays in QA)'} / orderId ${entry.orderUuid}`
  );
  await attach(`Created booking (${entry.test})`, entry);
}

/**
 * Safety route for TC1-TC4: lets the checkout flow through and aborts every other non-GET request on our site.
 * Not used by the payment tests: aborting an unknown request in the middle of a real payment could leave a charged
 * but unfinished order, so the approved payment run lets everything through and logs it (like NGCOM-BookAndPay).
 * Returns the list of aborted requests (attached to the report by afterEach).
 */
async function installSafetyRoute(page: Page): Promise<string[]> {
  const aborted: string[] = [];
  const host = new URL(NGCOM_ORIGIN).host;
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();
    if (req.method() === 'GET' || new URL(url).host !== host) return route.fallback();
    if (FLOW_POSTS.some((p) => p.test(url))) return route.fallback();
    aborted.push(`${req.method()} ${url}`);
    return route.abort();
  });
  return aborted;
}

/** Status of the chosen slots in GET /resources/{id}/slots?date= (hold check) */
async function slotStatuses(page: Page, date: Date, starts: string[]): Promise<{ startTime: string; status: string; bookable: boolean }[]> {
  const res = await page.request.get(
    `${NGCOM_ORIGIN}/api/combookingas/v1/resources/${roomId()}/slots?date=${formatYmd(date)}`,
    { headers: API_HEADERS }
  );
  expect(res.ok(), `GET slots failed: HTTP ${res.status()}`).toBeTruthy();
  const timeline: { startTime: string; status: string; bookable: boolean }[] = (await res.json()).data?.timeline ?? [];
  return timeline
    .filter((t) => starts.includes(t.startTime))
    .map((t) => ({ startTime: t.startTime, status: t.status, bookable: t.bookable }));
}

/** Open the room detail page and the booking modal on Step 1 */
async function openModal(page: Page, room: ApiRoomDetail): Promise<BookingPage> {
  await page.goto(`${NGCOM_BOOKING_URL}/rooms/${roomId()}`, { waitUntil: 'domcontentloaded' });
  const detail = new RoomDetailPage(page);
  await detail.expectLoaded(room.name, room.facility?.name ?? '');
  const booking = new BookingPage(page);
  await detail.bookButton.click();
  await booking.expectStep1();
  await booking.waitForDefaultDate();
  return booking;
}

/**
 * Step 1: a day with `slotCount` back-to-back free slots. Days on or after today + offset come first; when the booking
 * window of the room ends before that, the latest day before the offset is used (not earlier than minOffsetDays).
 * Slots from `earliestStartMinutes` are preferred (away from popular morning slots); when the room has no such run
 * that day (e.g. it closes earlier), any free run of the day is used. Days without a free slot are skipped by API.
 */
async function chooseSlots(booking: BookingPage, api: RoomRateApi, offsetDays: number): Promise<{ date: Date; slots: SlotInfo[] }> {
  const from = formatYmd(addDays(today(), offsetDays));
  const first = formatYmd(addDays(today(), EVN337_DATA.minOffsetDays));
  const last = formatYmd(addDays(today(), offsetDays + EVN337_DATA.searchDays));
  const days = (await api.calendar(roomId(), first, last)).filter((d) => d.bookable).map((d) => d.date).sort();
  for (const day of [...days.filter((d) => d >= from), ...days.filter((d) => d < from).reverse()]) {
    if ((await api.freeSlots(roomId(), day)).length < EVN337_DATA.slotCount) continue;
    const date = parseYmd(day);
    await booking.selectDate(date);
    const free = await booking.enabledSlots();
    const late = free.filter((s) => s.startMinutes >= EVN337_DATA.earliestStartMinutes);
    const run = BookingPage.consecutive(late, EVN337_DATA.slotCount) ?? BookingPage.consecutive(free, EVN337_DATA.slotCount);
    if (run) return { date, slots: run };
  }
  throw new Error(`No ${EVN337_DATA.slotCount} free slot(s) in a row on room ${roomId()} from ${first} to ${last}`);
}

/**
 * Booking modal -> チェックアウト -> checkout page. Fills every Step 2 field and selects every add-on, so TC1 can
 * compare all of them. Creates ONE pending booking (recorded for the report).
 */
async function goToCheckout(
  page: Page,
  api: RoomRateApi,
  room: ApiRoomDetail,
  tc: string,
  offsetDays: number
): Promise<{ checkout: CheckoutPage; sel: Selection; booking: BookingPage }> {
  const booking = await openModal(page, room);
  const { date, slots } = await chooseSlots(booking, api, offsetDays);
  for (const s of slots) await booking.clickSlot(s);
  await booking.goToStep2();

  const purpose = evn337Purpose(tc);
  await booking.purposeInput.fill(purpose);
  const layoutChoices = EVN337_DATA.layout ? [EVN337_DATA.layout] : await booking.layoutLabels();
  let layout = await booking.selectLayout(layoutChoices[0] ?? '');
  await booking.notesInput.fill(EVN337_DATA.notes);
  await booking.setAttendees(EVN337_DATA.attendees);
  await booking.setTicketPrice('advanced-ticket-price', EVN337_DATA.advanceTicketPrice);
  await booking.setTicketPrice('day-of-ticket-price', EVN337_DATA.dayOfTicketPrice);
  const addOns = await booking.addOns();
  for (const a of addOns) await booking.toggleAddOn(a.index, true);
  await expect(booking.nextButton).toHaveText(new RegExp(EVN337_TEXT.checkout));

  const minutes = slots.length * 30;
  const sel: Selection = {
    date,
    slots,
    start: hhmm(slots[0].startMinutes),
    end: hhmm(slots[slots.length - 1].startMinutes + 30),
    minutes,
    roomPrice: slots.reduce((sum, s) => sum + s.price, 0),
    purpose,
    layout,
    addOns: addOns.map(({ name, price }) => ({ name, price })),
  };

  // チェックアウト. QA rejects some layouts with HTTP 400 "roomLayout has an unsupported value" (seen 2026-11-20 on
  // Tech Park Room A): a rejected request creates nothing, so the next layout option of the page is tried.
  const rejected: string[] = [];
  let res: Response | undefined;
  for (let i = 0; i < layoutChoices.length || i === 0; i++) {
    if (i > 0) layout = await booking.selectLayout(layoutChoices[i]);
    const posted = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/combookingas\/v1\/bookings$/.test(r.url()),
      { timeout: 60000 }
    );
    await booking.nextButton.click();
    res = await posted;
    if (res.status() !== 400 || !/roomLayout/.test(await res.text())) break;
    rejected.push(`${layout}: ${(res.request().postData() ?? '').match(/"roomLayout":"?([^",}]*)/)?.[1] ?? '?'}`);
  }
  if (rejected.length) {
    test.info().annotations.push({ type: 'Note', description: `Room Layouts rejected by POST /bookings (HTTP 400 roomLayout): ${rejected.join(' | ')}` });
    await attach('Rejected Room Layouts', rejected);
  }
  sel.layout = layout;
  expect(res!.status(), `POST /bookings: ${(await res!.text()).slice(0, 300)}`).toBe(201);

  const checkout = new CheckoutPage(page);
  await checkout.waitForLoaded();
  const ids = await checkout.readIds();
  await recordCreated({
    test: tc,
    bookingNumber: ids.bookingNumber,
    orderNumber: ids.orderNumber,
    orderUuid: checkout.orderUuid(),
    slot: `${formatYmd(date)} ${sel.start}-${sel.end}`,
    paid: false,
  });
  return { checkout, sel, booking };
}

test.describe('EVN-337 [ABO] Checkout Page - without payment (TC1-TC4)', () => {
  test.describe.configure({ timeout: 4 * 60 * 1000 });

  let api: RoomRateApi;
  let room: ApiRoomDetail;
  let aborted: string[] = [];

  test.beforeEach(async ({ page }) => {
    await AboBasePage.dismissConsentOverlay(page);
    aborted = await installSafetyRoute(page);
    api = new RoomRateApi(page.request, NGCOM_ORIGIN);
    room = await api.room(roomId());
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
  });

  test.afterEach(async () => {
    if (aborted.length) await attach('Aborted non-GET requests', aborted);
    // TODO(backend): cancel pending bookings here once there is a confirmed way. The repository has none: GET
    // /bookings/{id}/cancellation answers cancellable:false for them, and the Admin "Cancel Booking" flow (cancelFromPanel
    // in bookingList.ts) is only confirmed for booked bookings. Until then they are reported.
    for (const c of created.filter((b) => !b.paid && b.testId === test.info().testId)) {
      reportCleanupNeeded(
        'EVN-337',
        `unpaid (pending) booking 予約ID ${c.bookingNumber} / 注文ID ${c.orderNumber} (${c.slot}) stays in QA: ` +
          'pending bookings are not cancellable (cancellable:false) and are not released by the system'
      );
    }
  });

  test('Test Case 1: Review Booking And Order Details On Checkout Page', async ({ page }) => {
    const { checkout, sel } = await goToCheckout(page, api, room, 'TC1', EVN337_DATA.dateOffsetDays.tc1);
    await attach('Selected in the modal', sel);

    // Room summary
    await expect(checkout.roomName).toHaveText(room.name);
    await expect(checkout.facility).toHaveText(room.facility?.name ?? '');
    await expect(checkout.roomImage).toBeVisible();
    await expect(checkout.roomTags.nth(0)).toHaveText(String(room.maximumCapacity));
    // second tag: since the QA data rebuild it is the room type badge (e.g. 会議室, class room-type-badge-tag), no longer
    // the layout; the chosen layout is checked in the booking details field below
    await expect(checkout.roomTags.nth(1)).toHaveText(/\S/);
    await attach('Room summary tags', await checkout.roomTags.allInnerTexts());

    // Booking details (values typed in Step 2)
    await expect(checkout.field('date-time')).toContainText(checkoutDateTime(sel.date, sel.start, sel.end, sel.minutes));
    await expect(checkout.field('booking-purpose')).toContainText(sel.purpose);
    // the layout chosen in Step 2; none when the room has no Room Layout configured (the dropdown is disabled then)
    if (sel.layout) await expect(checkout.field('room-layout')).toContainText(sel.layout);
    else expect(room.roomLayouts ?? [], 'Step 2 offered no layout, so the room should have none configured').toEqual([]);
    await expect(checkout.field('notes')).toContainText(EVN337_DATA.notes);
    await expect(checkout.field('attendees')).toContainText(String(EVN337_DATA.attendees));
    // ticket prices: the currency label changed with the QA data rebuild ("JPY 500" -> "500 円"); both are accepted
    const price = (n: number) => `(?:JPY ${n.toLocaleString('en-US')}|${n.toLocaleString('en-US')} 円)`;
    await expect(checkout.field('ticket-prices')).toContainText(
      new RegExp(`前売: ${price(EVN337_DATA.advanceTicketPrice)}, 当日: ${price(EVN337_DATA.dayOfTicketPrice)}`)
    );
    // add-ons in the booking details: the same names as chosen, in any order (none chosen: no add-on is listed)
    const names = (list: string[]) => list.map((n) => n.replace(/\s+/g, ' ').trim()).sort();
    await expect(checkout.summaryAddOns).toHaveCount(sel.addOns.length);
    expect(names(await checkout.summaryAddOns.allInnerTexts()), 'add-ons in the booking details').toEqual(names(sel.addOns.map((a) => a.name)));

    // Payment method section is shown, the new card option is available
    await expect(checkout.paymentMethod).toBeVisible();
    await checkout.expandCardAccordion();
    await expect(checkout.cardOption(EVN337_TEXT.newCard)).toBeVisible();

    // Order summary: room line, each paid add-on with its API price, total = room + add-ons
    const expectedAddOns = (room.equipment ?? []).filter((e) => sel.addOns.some((a) => a.name === e.name));
    expect(expectedAddOns.length, 'every add-on selected in the modal should exist in GET /resources/{id}').toBe(sel.addOns.length);
    await expect(checkout.roomLine).toContainText(`${sel.start}–${sel.end}`);
    await expect(checkout.roomAmount).toHaveText(yenPattern(sel.roomPrice));
    // Add-on lines are found by name: the page sorts them differently from the booking modal.
    // No add-on chosen (e.g. the room has none): no line is shown and the total is the room price.
    await expect(checkout.orderAddOnLines).toHaveCount(sel.addOns.length);
    for (const addOn of sel.addOns) {
      const apiPrice = expectedAddOns.find((e) => e.name === addOn.name)!.price;
      await expect(checkout.orderAddOnLine(addOn.name), `one order line for add-on "${addOn.name}"`).toHaveCount(1);
      await expect(checkout.orderAddOnAmount(addOn.name), `price of add-on "${addOn.name}"`).toHaveText(yenPattern(apiPrice));
    }
    if (sel.addOns.length === 0) await expect(checkout.totalAmount, 'without add-ons the total is the room price').toHaveText(yenPattern(sel.roomPrice));
    const total = sel.roomPrice + expectedAddOns.reduce((sum, e) => sum + e.price, 0);
    await expect(checkout.totalAmount).toHaveText(yenPattern(total));

    // Free add-ons: checked with the lines above when the room has one (price 0 -> ¥0 line); recorded either way
    const free = (room.equipment ?? []).filter((e) => e.price === 0);
    if (!free.length) test.info().annotations.push({ type: 'Note', description: EVN337_BLOCKED.freeAddOn });
    await attach('Free add-ons on this room (API)', free);
  });

  test('Test Case 2: Reach Checkout Page And Hold Room', async ({ page }) => {
    // The hold right after entering checkout is asserted (API + modal); the 30-minute expiry is TC11.
    test.info().annotations.push({ type: 'Note', description: EVN337_BLOCKED.holdChecked });
    const { sel } = await goToCheckout(page, api, room, 'TC2', EVN337_DATA.dateOffsetDays.tc2);
    const starts = sel.slots.map((s) => hhmm(s.startMinutes));

    // API: the held slots are no longer free
    const statuses = await slotStatuses(page, sel.date, starts);
    await attach('Slot status after entering checkout', { at: new Date().toISOString(), statuses });
    expect(statuses).toHaveLength(starts.length);
    for (const s of statuses) expect(s, `slot ${s.startTime} should be held`).toMatchObject({ status: 'booked', bookable: false });

    // UI: reopening the modal for the same day shows the held slots as not selectable
    const booking = await openModal(page, room);
    await booking.selectDate(sel.date);
    for (const s of sel.slots) await expect(booking.slotInput(s.value), `${s.time} should not be selectable`).toBeDisabled();
  });

  test('Test Case 3: Leave Checkout Page Will Not Release Room', async ({ page }) => {
    // The hold right after leaving is asserted (API + modal); the 30-minute expiry is TC11.
    test.info().annotations.push({ type: 'Note', description: EVN337_BLOCKED.holdChecked });
    const { checkout, sel } = await goToCheckout(page, api, room, 'TC3', EVN337_DATA.dateOffsetDays.tc3);
    const starts = sel.slots.map((s) => hhmm(s.startMinutes));
    const before = await slotStatuses(page, sel.date, starts);

    // Back arrow -> confirm leaving when the page asks (a confirmation dialog is accepted if shown; QA leaves at once)
    await expect(checkout.backButton).toBeVisible();
    await checkout.backButton.click();
    const dialog = page.getByRole('dialog').first();
    const hasDialog = await dialog.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false);
    if (hasDialog) {
      await attach('Leave dialog', await dialog.ariaSnapshot());
      await dialog.getByRole('button').filter({ hasText: /離れる|はい|OK|確認|leave/i }).first().click();
    }
    await page.waitForURL((u) => !/\/booking\/checkout\//.test(u.pathname), { timeout: 30000 });
    const leftAt = new Date().toISOString();

    // Right after leaving: the slots are still held
    const after = await slotStatuses(page, sel.date, starts);
    await attach('Slot status (hold check)', { beforeLeave: before, leftAt, leaveDialog: hasDialog, afterLeave: after, url: page.url() });
    expect(after).toHaveLength(starts.length);
    for (const s of after) {
      expect(s, `slot ${s.startTime} should still be held right after leaving checkout`).toMatchObject({ status: 'booked', bookable: false });
    }
    // ...and the modal still shows them as not selectable
    const booking = await openModal(page, room);
    await booking.selectDate(sel.date);
    for (const s of sel.slots) {
      await expect(booking.slotInput(s.value), `${s.time} should still not be selectable after leaving`).toBeDisabled();
    }
  });

  test('Test Case 4: View Terms And Conditions From Checkout Page', async ({ page, context }) => {
    const { checkout } = await goToCheckout(page, api, room, 'TC4', EVN337_DATA.dateOffsetDays.tc4);

    // Initial state: 利用規約 is NOT checked by default (confirmed as correct by the product side, 2026-10-20)
    await expect(checkout.termsCheckbox, '利用規約に同意します should be unchecked by default').not.toBeChecked();
    await expect(checkout.placeOrderButton, '確認して支払う should be disabled until the terms are accepted').toBeDisabled();

    // Fill the checkout: new card chosen, terms accepted, marketing opted in
    await checkout.chooseNewCard();
    await checkout.setChecked(checkout.termsCheckbox, true);
    await checkout.setChecked(checkout.marketingCheckbox, true);
    const before = await checkout.formState();
    const urlBefore = page.url();

    // Open 利用規約: expected a terms page (new tab or same tab) or a terms dialog
    const popup = context.waitForEvent('page', { timeout: 10000 }).catch(() => null);
    await checkout.termsLink.click();
    const newTab = await popup;
    const dialogOpen = await page.getByRole('dialog').first().isVisible().catch(() => false);
    const sameTab = page.url() !== urlBefore;
    await attach('After clicking 利用規約', { newTab: newTab?.url() ?? null, dialogOpen, sameTabUrl: page.url() });
    expect.soft(Boolean(newTab) || dialogOpen || sameTab, 'Clicking 利用規約 should open the terms (QA: it only toggles the checkbox)').toBe(true);

    // Come back from the terms
    if (newTab) await newTab.close();
    if (dialogOpen) await page.keyboard.press('Escape');
    if (sameTab) await page.goBack({ waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(urlBefore);
    await checkout.waitForLoaded();

    // Every entry is kept (clicking the link text must not change the terms box either)
    const after = await checkout.formState();
    await attach('Checkout entries', { before, after });
    expect(after).toEqual(before);
  });
});

test.describe('EVN-337 [ABO] Checkout Page - payment (TC5-TC8, one shared paid booking)', () => {
  // TC5 pays once; TC6-TC8 reopen its Thank You page. Not serial: TC7 failing (Not Ready) must not skip TC8.
  // A failed test restarts the worker, so the paid booking is shared through a small state file and is cancelled
  // only after TC8 ran (or at once when TC5 itself failed after a possible charge).
  test.describe.configure({ timeout: 6 * 60 * 1000 });

  let page: Page;
  let stateFile = '';
  let tc8Done = false;
  /** Every non-GET request during payment (attached to the report) */
  const paymentRequests: string[] = [];

  interface PaidState { bookingNumber: string; orderNumber: string; slot: string; roomName: string; thankYouUrl: string; at: number }
  const readState = (): PaidState | undefined => {
    try {
      return JSON.parse(fs.readFileSync(stateFile, 'utf8')) as PaidState;
    } catch {
      return undefined;
    }
  };
  /** The paid booking of TC5 and its Thank You page (reopened when this worker did not run TC5) */
  async function paidThankYou(): Promise<PaidState> {
    const s = readState();
    if (!s) throw new Error('EVN-337: no paid booking from Test Case 5 (see the Test Case 5 result)');
    if (page.url() !== s.thankYouUrl) await page.goto(s.thankYouUrl, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(successUrlPattern());
    return s;
  }

  test.beforeAll(async ({ browser }, testInfo) => {
    stateFile = path.join(testInfo.project.outputDir, 'evn337-paid-booking.json');
    const old = readState();
    if (old && Date.now() - old.at > 60 * 60 * 1000) fs.rmSync(stateFile, { force: true });
    // Leftovers of an interrupted run (paid bookings whose purpose starts with "EVN-337 TC5"), cancelled as the ABO.
    // Skipped while this run's TC5 booking is still in use by TC6-TC8 (state file present).
    if (!readState()) {
      const context = await browser.newContext(testInfo.project.use);
      const p = await context.newPage();
      try {
        await AboBasePage.dismissConsentOverlay(p);
        await ngcomLoginAndNavigate(p, NGCOM_BOOKING_URL);
        await cancelLeftoverOwnBookings(p, NGCOM_ORIGIN, 'EVN-337', ['EVN-337 TC5 ']);
      } finally {
        await context.close();
      }
    }
    // Same settings as the project (storageState = saved ABO login, Desktop Chrome)
    const ctx = await browser.newContext(testInfo.project.use);
    page = await ctx.newPage();
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
    page.on('request', (r) => {
      if (r.method() !== 'GET' && new URL(r.url()).host === new URL(NGCOM_ORIGIN).host) paymentRequests.push(`${r.method()} ${r.url()}`);
    });
    page.on('response', (r) => {
      if (r.request().method() !== 'GET' && /pay|checkout|order|booking/i.test(r.url())) paymentRequests.push(`  -> ${r.status()} ${r.url()}`);
    });
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.title.startsWith('Test Case 8')) tc8Done = true;
  });

  test.afterAll(async () => {
    test.setTimeout(8 * 60 * 1000);
    if (paymentRequests.length) console.log(`[EVN-337] Non-GET requests during payment:\n${paymentRequests.join('\n')}`);
    // the paid TC5 booking after TC8 ran; or a TC5 booking of this worker without state (TC5 failed after a possible charge)
    const s = readState();
    const toCancel: { bookingNumber: string; orderNumber: string; slot: string }[] = [];
    if (s && tc8Done) toCancel.push(s);
    if (!s) toCancel.push(...created.filter((b) => b.test === 'TC5'));
    for (const c of toCancel) {
      // QA returns cancellable:false for a few minutes right after a payment (PAY-BUG-6): wait before cancelling
      await waitUntilCancellable(page, NGCOM_ORIGIN, c.bookingNumber);
      const r = await cancelOwnBooking(page, NGCOM_ORIGIN, c.bookingNumber);
      await attach(`Cleanup (${c.bookingNumber})`, r);
      if (r.cancelled) {
        console.log(`[EVN-337] cleanup: cancelled PAID 予約ID ${c.bookingNumber} / 注文ID ${c.orderNumber} (${r.detail})`);
      } else {
        const msg = `PAID 予約ID ${c.bookingNumber} / 注文ID ${c.orderNumber} (${c.slot}) not cancelled: ${r.detail}`;
        test.info().annotations.push({ type: 'CLEANUP NEEDED', description: msg });
        console.log(`[EVN-337] CLEANUP NEEDED: ${msg}`);
      }
    }
    if (s && tc8Done) fs.rmSync(stateFile, { force: true });
    await page?.context().close();
  });

  test('Test Case 5: Place Order And Complete Payment Successfully', async () => {
    fs.rmSync(stateFile, { force: true });
    const api = new RoomRateApi(page.request, NGCOM_ORIGIN);
    const room = await api.room(roomId());
    const { checkout } = await goToCheckout(page, api, room, 'TC5', EVN337_DATA.dateOffsetDays.payment);
    const checkoutIds = await checkout.readIds();
    const entry = created.find((c) => c.bookingNumber === checkoutIds.bookingNumber)!;

    // 確認して支払う is disabled until the terms are accepted
    if (!(await checkout.termsCheckbox.isChecked())) await expect(checkout.placeOrderButton).toBeDisabled();
    await confirmAndPay(page, checkout, { cvv: EVN337_DATA.cvv, marketing: true });

    // Payment accepted -> the booking is confirmed (Thank You page)
    await page.waitForURL(successUrlPattern(), { timeout: 90000 });
    entry.paid = true;
    const state: PaidState = { ...checkoutIds, slot: entry.slot, roomName: room.name, thankYouUrl: page.url(), at: Date.now() };
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(state));
    console.log(`[EVN-337] TC5: PAID 予約ID ${checkoutIds.bookingNumber} / 注文ID ${checkoutIds.orderNumber} (cancelled after TC8)`);
    await attach('Paid booking', state);
    await attach('Non-GET requests during payment', paymentRequests);
  });

  test('Test Case 6: Payment Success And Thank You Page', async () => {
    const s = await paidThankYou();
    const main = page.getByTestId('main-content-test-id');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(EVN337_TEXT.thankYouHeading, { timeout: 30000 });
    await expect(main).toContainText(EVN337_TEXT.confirmationMail);
    await expect(main.getByRole('heading', { name: s.roomName })).toBeVisible();
    const thankYouIds: ConfirmedIds = await readThankYouIds(main);
    await attach('Thank You page IDs', { thankYou: thankYouIds, checkout: s });
    expect(thankYouIds.bookingNumber, 'Booking ID should match the checkout page').toBe(s.bookingNumber);
    expect(thankYouIds.orderNumber, 'Order ID should match the checkout page').toBe(s.orderNumber);
  });

  test('Test Case 7: View Booking in Thank You Page', async () => {
    // Expected Fail (Not Ready) until the Thank You page has a View Booking button
    const s = await paidThankYou();
    const main = page.getByTestId('main-content-test-id');
    const viewBooking = main.getByRole('button', { name: EVN337_TEXT.viewBooking }).or(main.getByRole('link', { name: EVN337_TEXT.viewBooking })).first();
    await attach('Thank You page', await main.ariaSnapshot());
    await expect(viewBooking, 'Thank You page should have a View Booking button').toBeVisible({ timeout: 20000 });
    await viewBooking.click();
    await page.waitForURL(/\/booking\/my-bookings\/[^/?#]+/, { timeout: 30000 });
    await expect(page.getByTestId('booking-detail-page-title')).toHaveText(EVN337_TEXT.bookingDetailTitle, { timeout: 30000 });
    await expect(page.getByTestId('booking-detail-booking-summary-card-booking-id')).toContainText(s.bookingNumber, { timeout: 20000 });
    await expect(page.getByTestId('booking-detail-order-summary-card-order-id')).toContainText(s.orderNumber);
  });

  test('Test Case 8: Share Booking in Thank You Page', async () => {
    // Expected Fail (Not Ready) until the Thank You page has a Share button with a platform choice
    await paidThankYou();
    const main = page.getByTestId('main-content-test-id');
    await attach('Thank You page', await main.ariaSnapshot().catch(() => '(not loaded)'));
    const share = main.getByRole('button', { name: EVN337_TEXT.share }).or(main.getByRole('link', { name: EVN337_TEXT.share })).first();
    await expect(share, 'Thank You page should have a Share button').toBeVisible({ timeout: 20000 });

    // Requirement: the ABO can choose one of several platforms (share sheet / menu / dialog / new tab)
    const popup = page.context().waitForEvent('page', { timeout: 10000 }).catch(() => null);
    await share.click();
    const sheet = page.getByRole('dialog').or(page.getByRole('menu')).or(page.getByRole('listbox')).first();
    const sheetShown = await sheet.waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false);
    const newTab = await popup;
    const options = sheetShown ? await sheet.getByRole('button').or(sheet.getByRole('link')).or(sheet.getByRole('menuitem')).allInnerTexts() : [];
    await attach('After clicking Share', { sheetShown, options, newTab: newTab?.url() ?? null });
    await newTab?.close();
    expect(sheetShown || Boolean(newTab), 'clicking Share should open a share choice').toBe(true);
    if (sheetShown) expect(options.length, 'the share choice should list several platforms').toBeGreaterThan(1);
  });
});

test.describe('EVN-337 [ABO] Checkout Page - email (TC9)', () => {
  test('Test Case 9: Email Received after success payment', async () => {
    // Expected Fail (Not Ready). Not skipped: the test fails with the reason until an e-mail check is available.
    test.info().annotations.push({ type: 'Expected: Fail (Not Ready)', description: EVN337_BLOCKED.emailNotReady });
    throw new Error(EVN337_BLOCKED.emailNotReady);
  });
});

/**
 * TC10 / TC11 create their own pending booking. Cleanup (cleanupCreated): a booking that was charged after all is
 * cancelled as the ABO (full refund); pending ones cannot be removed on QA and are reported as "CLEANUP NEEDED".
 */
test.describe('EVN-337 [ABO] Checkout Page - payment failed / reservation expired (TC10, TC11)', () => {
  let mine: PaymentBooking[] = [];

  test.beforeEach(async ({ page }) => {
    mine = [];
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
  });

  test.afterEach(async ({ page }) => {
    await cleanupCreated(page, NGCOM_ORIGIN, mine);
  });

  /** Checkout for this test; the booking is registered for cleanup before anything else can fail */
  async function checkoutFor(page: Page, tc: string, offset: number): Promise<{ checkout: CheckoutPage; sel: Selection; orderUuid: string; ids: { bookingNumber: string; orderNumber: string } }> {
    const api = new RoomRateApi(page.request, NGCOM_ORIGIN);
    const room = await api.room(roomId());
    const { checkout, sel } = await goToCheckout(page, api, room, tc, offset);
    const ids = await checkout.readIds();
    const orderUuid = checkout.orderUuid();
    mine.push({ tc, ...ids, orderUuid, paid: false });
    return { checkout, sel, orderUuid, ids };
  }

  test('Test Case 10: Place Order And Payment Failed', async ({ page }) => {
    test.setTimeout(6 * 60 * 1000);
    test.info().annotations.push({ type: 'Note', description: EVN337_BLOCKED.paymentFailureCard });
    requireCards('mediumRisk1', 'cvv');
    const { ids } = await checkoutFor(page, 'TC10', EVN337_DATA.dateOffsetDays.tc10);
    const flow = new PaymentFlow(page, NGCOM_ORIGIN, NGCOM_BOOKING_URL);
    await flow.setCardMethod('new');
    expect(await flow.placeOrder(), '確認して支払う should open the payment popup').toBe('pop');
    const outcome = await flow.payWithNewCard(PAYMENT_CARDS.mediumRisk1);

    const summary = await flow.api.summary(ids.orderNumber);
    const shown = await page.getByRole('dialog').or(page.locator('main')).filter({ hasText: EVN337_TEXT.errorPage }).first().innerText().catch(() => '');
    await attach('TC10 result', { outcome, shown: shown.replace(/\s+/g, ' ').slice(0, 500), statuses: summary.statuses, url: page.url() });
    expect(outcome, 'the payment should be declined').toBe('failed');
    expect(summary.successfulTx, 'no successful charge').toBe(0);
    await expect(page).not.toHaveURL(successUrlPattern());
    // Requirement: a "Something Went Wrong" page / message with an error code
    expect(shown, 'an error page or message should be shown').toMatch(EVN337_TEXT.errorPage);
    expect(shown, 'the error should state an error code').toMatch(EVN337_TEXT.errorCode);
  });

  test('Test Case 11: Did not proceed payment in checkout page in limited period 30mins', async ({ page }) => {
    const waitMinutes = EVN337_DATA.holdMinutes + EVN337_DATA.holdBufferMinutes;
    test.setTimeout((waitMinutes + 12) * 60 * 1000);
    const { sel, orderUuid, ids } = await checkoutFor(page, 'TC11', EVN337_DATA.dateOffsetDays.tc11);
    const starts = sel.slots.map((s) => hhmm(s.startMinutes));
    const heldAt = new Date().toISOString();
    const held = await slotStatuses(page, sel.date, starts);

    // Do nothing on the checkout page until the reservation period is over
    console.log(`[EVN-337] TC11: waiting ${waitMinutes} minutes on the checkout page (予約ID ${ids.bookingNumber})`);
    await page.waitForTimeout(waitMinutes * 60 * 1000);
    const released = await slotStatuses(page, sel.date, starts);

    // Then try to pay. The new-card popup is never filled in, so no charge can happen even if the order did not expire.
    const flow = new PaymentFlow(page, NGCOM_ORIGIN, NGCOM_BOOKING_URL);
    let where = '';
    let error = '';
    try {
      await flow.setCardMethod('new');
      where = await flow.placeOrder();
    } catch (e) {
      error = String(e).split('\n')[0].slice(0, 300);
    }
    if (where === 'pop') await flow.pop.close().catch(() => {});
    const pageText = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
    const payStatus = await flow.api.payStatus(orderUuid).catch((e) => String(e));
    await attach('TC11 result', { heldAt, held, waitMinutes, released, where, error, payStatus, expiredText: pageText.match(EVN337_TEXT.orderExpired)?.[0] ?? null, url: page.url() });

    expect(held.every((s) => s.status === 'booked' && !s.bookable), 'precondition: the slots are held after entering checkout').toBe(true);
    // Requirement: paying after the reservation period triggers "order expires" -> the order cannot be paid any more
    expect(where, 'paying after the reservation period should not reach the payment popup / Thank You page').not.toMatch(/^(pop|success)$/);
    expect(payStatus, 'the expired order is not paid').not.toBe('paid');
    // the wording of the expiry message is not specified: recorded, and a note is added when none is recognised
    if (!EVN337_TEXT.orderExpired.test(pageText)) {
      test.info().annotations.push({ type: 'Note', description: `No "expired" wording recognised on the page after ${waitMinutes} min (see "TC11 result")` });
    }
  });
});

test.afterAll(async ({ browser }) => {
  if (created.length) console.log(`[EVN-337] Bookings created in this run:\n${created.map((c) => JSON.stringify(c)).join('\n')}`);
  // the backend may refuse to delete a room that still has pending bookings: then it is reported as CLEANUP NEEDED
  test.setTimeout(3 * 60 * 1000);
  await cleanupPaymentRoom(browser, picked, { deleteRooms: EVN337_DATA.fixture.cleanup });
});
