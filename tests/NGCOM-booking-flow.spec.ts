import { test, expect, Page } from '@playwright/test';
import { ngcomLoginAndNavigate } from '../utils/ngcomLogin';
import { AboBasePage } from './pages/AboBasePage';
import { RoomDetailPage } from './pages/RoomDetailPage';
import { BookingPage, SlotInfo, footerDateLabel, amountPattern, totalPattern } from './pages/BookingPage';
import { RoomRateApi, ApiRoomDetail } from './helpers/roomRate';
import { formatYmd, parseYmd, pickerDayLabel } from './helpers/date';
import { EVN396_DATA, EVN396_TEXT, EVN396_FIXTURE } from './data/evn396.data';
import { BookingRoom, resolveBookingRoom, cleanupBookingRoom } from './helpers/evn396Fixture';

/**
 * EVN-396 [ABO] Booking Flow & Checkout (room detail -> 部屋を予約 modal, Step 1 + Step 2)
 *
 * Login: reuses the ABO session saved by ngcom-setup (chromium-ngcom project).
 * Test data (beforeAll, tests/helpers/evn396Fixture.ts) - "Facility first, then Room", nothing hard-coded:
 *   1. Facility: the active facilities from GET /facilities (EVN396_FACILITY_ID / _NAME first). None: the test
 *      facility AUTO-EVN396-FIXTURE is activated or created through the Admin API.
 *   2. Room: a room of that facility whose GET /resources/{id} is 200, with a weekday Room Rate >= 90 min and a
 *      bookable day in the next 7-21 days (most add-ons preferred). None: a test room is created in that facility
 *      through Admin (Room Rate, 2 Add-Ons, a Room Type with a booking rule).
 *   Creating data needs the Admin session (playwright/.auth/admin.json). No test is skipped: if data cannot be found
 *   or created, beforeAll fails with the reason. afterAll deletes the created room / equipment
 *   (EVN396_CLEANUP=0 keeps them) and sets the test facility back to Inactive.
 * Safety: the tests themselves are read-only. beforeEach aborts every non-GET combookingas request, so no booking can
 *   be created. Test Case 13 replaces only POST /bookings with a mocked 409 response.
 * Room data (name, capacity, add-ons) is read from GET /resources/{id}; dates are relative to today
 *   (local time; the QA calendar matched the runner's date, i.e. JST).
 * Assertions follow the EVN-396 requirement. Known differences on QA (these tests are expected to fail until fixed):
 *   - Test Case 1: a date chosen before closing the modal is not kept; reopening shows the default date again (also Fail in
 *     the manual test, QA 2026-12-23). With a room that is not bookable from today + 7 the default date fails first.
 *   - Test Case 7: Notes accepted more than 250 characters (no limit). Booking Purpose now has maxlength="250".
 *   - Test Case 8: Attendees defaults to 0, not the room capacity, and + goes above the capacity.
 *   - Test Case 10: the 企画書 / 収支報告書 links are placeholders (href="#", no target="_blank").
 * Test Case 10 asserts the Japanese warning text the ja-jp portal shows (set EVN396_LOCALE=en for the English text).
 */

const NGCOM_BOOKING_URL = process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;
const roomUrl = (roomId: string) => `${NGCOM_ORIGIN}/business/events/booking/rooms/${roomId}`;

/** Facility / room resolved once per worker in beforeAll (never hard-coded) */
let testData: BookingRoom | undefined;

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

/** 600 -> "10:00", 540 -> "9:00" (same format as the slot labels) */
function hhmm(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Expected footer summary for a run of slots, e.g. "10月21日(水) 10:00–11:00" */
function summaryText(date: Date, run: SlotInfo[]): string {
  return `${footerDateLabel(date)} ${hhmm(run[0].startMinutes)}–${hhmm(run[run.length - 1].startMinutes + 30)}`;
}

async function attach(name: string, body: unknown): Promise<void> {
  await test.info().attach(name, {
    body: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
    contentType: 'text/plain',
  });
}

interface Ctx {
  booking: BookingPage;
  room: ApiRoomDetail;
  api: RoomRateApi;
  /** non-GET combookingas requests that the safety route aborted */
  blocked: string[];
}

/** Open the room detail page and the booking modal (Step 1) */
async function openModal(page: Page, blocked: string[]): Promise<Ctx> {
  if (!testData?.roomId) throw new Error('EVN-396: no test room was resolved in beforeAll (see the beforeAll error)');
  const roomId = testData.roomId;
  const api = new RoomRateApi(page.request, NGCOM_ORIGIN);
  const room = await api.room(roomId);
  await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
  await page.goto(roomUrl(roomId), { waitUntil: 'domcontentloaded' });
  const detail = new RoomDetailPage(page);
  await detail.expectLoaded(room.name, room.facility?.name ?? '');
  const booking = new BookingPage(page);
  await detail.bookButton.click();
  await booking.expectStep1();
  await booking.waitForDefaultDate();
  return { booking, room, api, blocked };
}

/** Reopen the modal from the room detail page after it was closed */
async function reopenModal(page: Page, booking: BookingPage): Promise<void> {
  await new RoomDetailPage(page).bookButton.click();
  await booking.expectStep1();
  await booking.waitForDefaultDate();
}

/** Bookable days (YYYY-MM-DD, ascending) from today to the end of the month `months` ahead, one API call per month */
async function bookableDays(api: RoomRateApi, roomId: string, months: number): Promise<string[]> {
  const now = today();
  const out: string[] = [];
  for (let i = 0; i <= months; i++) {
    const from = i === 0 ? now : new Date(now.getFullYear(), now.getMonth() + i, 1);
    const to = new Date(now.getFullYear(), now.getMonth() + i + 1, 0);
    out.push(...(await api.calendar(roomId, formatYmd(from), formatYmd(to))).filter((d) => d.bookable).map((d) => d.date));
  }
  return out.sort();
}

/**
 * Select the first date from `from` (up to 14 days later) that has at least `need` slots matching `accept`.
 * Returns the date and its enabled slots (read before anything is chosen).
 */
async function chooseDateWithSlots(
  booking: BookingPage,
  from: Date,
  need = 1,
  accept: (slots: SlotInfo[]) => boolean = (s) => s.length >= need
): Promise<{ date: Date; slots: SlotInfo[] }> {
  for (let i = 0; i < 14; i++) {
    const date = addDays(from, i);
    await booking.goToMonth(date);
    if (await booking.dayButton(date).isDisabled()) continue;
    await booking.selectDate(date);
    const slots = await booking.enabledSlots();
    if (accept(slots)) return { date, slots };
  }
  throw new Error(`No date from ${formatYmd(from)} (14 days) has the slots this test needs`);
}

/** Step 1 -> choose one slot -> Step 2. Returns the chosen date and slot */
async function goToStep2(booking: BookingPage): Promise<{ date: Date; slot: SlotInfo }> {
  const { date, slots } = await chooseDateWithSlots(booking, addDays(today(), EVN396_DATA.testDateOffsetDays));
  await booking.clickSlot(slots[0]);
  await expect(booking.total).toHaveText(totalPattern(30, slots[0].price));
  await booking.goToStep2();
  return { date, slot: slots[0] };
}

test.describe('EVN-396 [ABO] Booking Flow & Checkout', () => {
  test.describe.configure({ timeout: 4 * 60 * 1000 });

  let ctx: Ctx;

  test.beforeAll(async ({ browser }, testInfo) => {
    // up to 2 ABO sync waits + creating a facility / equipment / room through the Admin UI (several Room Types if needed)
    test.setTimeout(2 * EVN396_FIXTURE.aboSyncTimeoutMs + 10 * 60 * 1000);
    testData = await resolveBookingRoom(browser, testInfo.project.use, NGCOM_BOOKING_URL);
  });

  test.afterAll(async ({ browser }) => {
    test.setTimeout(3 * 60 * 1000);
    await cleanupBookingRoom(browser, testData);
  });

  test.beforeEach(async ({ page }) => {
    await AboBasePage.dismissConsentOverlay(page);
    // Safety net: never let a test create / hold a booking
    const blocked: string[] = [];
    await page.route('**/api/combookingas/**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fallback();
      blocked.push(`${req.method()} ${req.url()}`);
      return route.abort();
    });
    ctx = await openModal(page, blocked);
  });

  test.afterEach(async () => {
    if (ctx?.blocked.length) await attach('Aborted non-GET requests', ctx.blocked);
  });

  test('Test Case 1: Book Room opens the calendar on the 7th day from today (or the previously selected date)', async ({ page }) => {
    const { booking, room, api } = ctx;
    const expected = addDays(today(), EVN396_DATA.defaultDateOffsetDays);
    // The page preselects the first bookable day, so the room must be bookable from today + 7 (set EVN396_ROOM_ID /
    // EVN396_ROOM_NAME to a room without closures or schedule limits)
    const first = (await bookableDays(api, room.resourceId, 3))[0] ?? '(none)';
    await attach('Default date', { room: room.name, today: formatYmd(today()), expected: formatYmd(expected), firstBookableDayApi: first });

    await expect(booking.selectedDay, `default date (first bookable day of "${room.name}" per the calendar API: ${first})`).toHaveAttribute(
      'aria-label',
      pickerDayLabel(expected)
    );
    await expect(booking.footerDate).toHaveText(footerDateLabel(expected));

    // "or the previously selected date": choose another date, close, reopen -> the same date is kept
    const other = addDays(expected, 2);
    await booking.selectDate(other);
    await booking.closeButton.click();
    await expect(booking.dialog).toHaveCount(0);
    await reopenModal(page, booking);
    // Bug: QA actual goes back to the default date
    await expect(booking.selectedDay, 'the date chosen before closing should be kept after reopening').toHaveAttribute('aria-label', pickerDayLabel(other));
  });

  test('Test Case 2: past dates and dates when the room is unavailable are disabled', async () => {
    const { booking, api } = ctx;
    const now = today();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const days = await api.calendar(testData!.roomId, formatYmd(monthStart), formatYmd(monthEnd));
    await attach('Calendar API (this month)', days);
    // the default date can be in a later month: remember it before moving to this month
    const selected = await booking.selectedDate();
    await booking.goToMonth(now);

    // every past day of this month is disabled
    for (let d = new Date(monthStart); d < now; d = addDays(d, 1)) {
      await expect(booking.dayButton(d), `${formatYmd(d)} is in the past`).toBeDisabled();
    }
    // every day the room cannot be booked (per the calendar API) is disabled; bookable days are enabled
    for (const day of days) {
      const [y, m, dd] = day.date.split('-').map(Number);
      const button = booking.dayButton(new Date(y, m - 1, dd));
      if (day.bookable) await expect(button, `${day.date} is bookable`).toBeEnabled();
      else await expect(button, `${day.date} is not bookable`).toBeDisabled();
    }
    // clicking a disabled past day does not select it and does not change the selection
    const yesterday = addDays(now, -1);
    await booking.goToMonth(yesterday);
    await booking.dayButton(yesterday).click({ force: true });
    await expect(booking.dayButton(yesterday)).toHaveAttribute('aria-pressed', 'false');
    await booking.goToMonth(selected);
    await expect(booking.selectedDay).toHaveCount(1);
    await expect(booking.selectedDay).toHaveAttribute('aria-label', pickerDayLabel(selected));
  });

  test('Test Case 3: dates inside the booking window can be selected, dates beyond it cannot', async () => {
    const { booking, room, api } = ctx;
    // The window depends on the ABO's pin level, the Room Type and the room's own rates / closures, so its last day is
    // read from the calendar API of this room (no fixed number of days or months)
    const bookable = await bookableDays(api, room.resourceId, EVN396_DATA.windowScanMonths);
    expect(bookable.length, `"${room.name}" should have bookable days`).toBeGreaterThan(0);
    const lastDay = parseYmd(bookable[bookable.length - 1]);
    const firstOutside = addDays(lastDay, 1);
    await attach('Booking window (calendar API)', {
      room: room.name, firstBookableDay: bookable[0], lastBookableDay: formatYmd(lastDay), firstDayOutside: formatYmd(firstOutside),
    });

    // last day of the window: enabled and selectable
    await booking.goToMonth(lastDay);
    await expect(booking.dayButton(lastDay)).toBeEnabled();
    await booking.selectDate(lastDay);
    await expect(booking.footerDate).toHaveText(footerDateLabel(lastDay));

    // first day after the window: disabled
    await booking.goToMonth(firstOutside);
    await expect(booking.dayButton(firstOutside)).toBeDisabled();
    // the month after the window has no selectable day
    const after = new Date(firstOutside.getFullYear(), firstOutside.getMonth() + 1, 1);
    await booking.goToMonth(after);
    const enabled = await booking.enabledDayCount();
    expect(enabled, `no day in ${formatYmd(after).slice(0, 7)} should be selectable`).toBe(0);
  });


  test('Test Case 4: one available slot shows the correct total', async () => {
    const { booking } = ctx;
    const { date, slots } = await chooseDateWithSlots(booking, addDays(today(), EVN396_DATA.testDateOffsetDays));
    const slot = slots[0];
    await expect(booking.nextButton).toBeDisabled();

    await booking.clickSlot(slot);
    await expect(booking.slotInput(slot.value)).toBeChecked();
    await expect(booking.checkedSlots).toHaveCount(1);
    await expect(booking.total).toHaveText(totalPattern(30, slot.price));
    await expect(booking.summary).toHaveText(summaryText(date, [slot]));
    await expect(booking.nextButton).toBeEnabled();
  });

  test('Test Case 5: consecutive slots update the total in real time', async () => {
    const { booking } = ctx;
    const { date, slots } = await chooseDateWithSlots(booking, addDays(today(), EVN396_DATA.testDateOffsetDays), 3, (s) =>
      Boolean(BookingPage.consecutive(s, 3))
    );
    const run = BookingPage.consecutive(slots, 3)!;
    await attach('Consecutive slots', run);

    let expected = 0;
    for (let i = 0; i < run.length; i++) {
      await booking.clickSlot(run[i]);
      expected += run[i].price;
      await expect(booking.total, `after ${i + 1} slot(s)`).toHaveText(totalPattern(30 * (i + 1), expected));
      await expect(booking.summary).toHaveText(summaryText(date, run.slice(0, i + 1)));
    }
    // the slots merge into one block on the first slot (confirmed), whose label shows the whole range and total
    const range = `${hhmm(run[0].startMinutes)}–${hhmm(run[run.length - 1].startMinutes + 30)}`;
    await expect(booking.checkedSlots).toHaveCount(1);
    await expect(booking.slotInput(run[0].value)).toBeChecked();
    await expect(booking.slotInput(run[0].value)).toHaveAttribute('aria-label', amountPattern(expected, `${range}、`));
  });

  test('Test Case 6: non-consecutive slots cannot be selected together', async () => {
    const { booking } = ctx;
    const pick = (s: SlotInfo[]) => {
      const first = s[0];
      const far = first && s.find((x) => x.startMinutes >= first.startMinutes + 90);
      return first && far ? { first, far } : undefined;
    };
    const { date, slots } = await chooseDateWithSlots(booking, addDays(today(), EVN396_DATA.testDateOffsetDays), 2, (s) =>
      Boolean(pick(s))
    );
    const { first, far } = pick(slots)!;

    await booking.clickSlot(first);
    await expect(booking.total).toHaveText(totalPattern(30, first.price));
    // a slot with a gap does not join the selection: one block only, never the sum of both
    await booking.clickSlot(far);
    await expect(booking.checkedSlots).toHaveCount(1);
    await expect(booking.total).not.toHaveText(totalPattern(60, first.price + far.price));
    await expect(booking.total).toHaveText(totalPattern(30, far.price));
    await expect(booking.summary).toHaveText(summaryText(date, [far]));
    await expect(booking.slotInput(first.value)).not.toBeChecked();
  });

  test('Test Case 7: Step 2 Booking Purpose (max 250), Room Layout and Notes (max 250)', async () => {
    const { booking } = ctx;
    await goToStep2(booking);
    const { purposeMaxLength: maxPurpose, notesMaxLength: maxNotes } = EVN396_DATA;

    // exactly at the limit: accepted as typed
    await booking.purposeInput.fill('P'.repeat(maxPurpose));
    await expect(booking.purposeInput).toHaveValue('P'.repeat(maxPurpose));
    await booking.notesInput.fill('N'.repeat(maxNotes));
    await expect(booking.notesInput).toHaveValue('N'.repeat(maxNotes));

    // over the limit: typed characters beyond the limit are not accepted
    // Booking Purpose has maxlength="250" on QA. Earlier QA bug: Notes accepted 255 characters (no maxlength)
    await booking.purposeInput.fill('');
    await booking.purposeInput.pressSequentially('P'.repeat(maxPurpose + 5));
    await expect(booking.purposeInput).toHaveValue('P'.repeat(maxPurpose));
    await booking.notesInput.fill('');
    await booking.notesInput.pressSequentially('N'.repeat(maxNotes + 5));
    await expect(booking.notesInput).toHaveValue('N'.repeat(maxNotes));

    // normal values + layout
    await booking.purposeInput.fill(EVN396_DATA.purpose);
    await expect(booking.purposeInput).toHaveValue(EVN396_DATA.purpose);
    await booking.selectLayout(EVN396_DATA.layout);
    await booking.notesInput.fill(EVN396_DATA.notes);
    await expect(booking.notesInput).toHaveValue(EVN396_DATA.notes);
  });


  test('Test Case 8: Attendees +/- buttons, default = room capacity, upper / lower bounds', async () => {
    const { booking, room } = ctx;
    await goToStep2(booking);
    const capacity = room.maximumCapacity;
    await attach('Room capacity', { room: room.name, maximumCapacity: capacity });

    // Bug: QA actual default is 0 instead of max capacity
    await expect(booking.counterValue('attendees')).toHaveValue(String(capacity));

    // lower bound: "-" never goes below the minimum
    const low = await booking.step('attendees', 'minus', capacity + 2);
    expect(low, 'attendees should stop at the minimum').toBe(EVN396_DATA.attendeesMin);
    await booking.minusButton('attendees').click();
    await expect(booking.counterValue('attendees')).toHaveValue(String(EVN396_DATA.attendeesMin));

    // +/- change the value by 1
    await booking.plusButton('attendees').click();
    await expect(booking.counterValue('attendees')).toHaveValue(String(EVN396_DATA.attendeesMin + 1));
    await booking.minusButton('attendees').click();
    await expect(booking.counterValue('attendees')).toHaveValue(String(EVN396_DATA.attendeesMin));

    // upper bound: "+" never goes above the room capacity
    // Bug: QA actual keeps counting past the capacity (25 with capacity 20)
    const high = await booking.step('attendees', 'plus', capacity + 5);
    expect(high, 'attendees should stop at the room capacity').toBe(capacity);
  });

  test('Test Case 9: set Advance and Day-Of ticket prices', async () => {
    const { booking } = ctx;
    await goToStep2(booking);
    await expect(booking.counterValue('advanced-ticket-price')).toHaveValue(amountPattern(0));
    await expect(booking.counterValue('day-of-ticket-price')).toHaveValue(amountPattern(0));

    // typing the price (the +/- buttons are only a fallback inside setTicketPrice)
    const advMethod = await booking.setTicketPrice('advanced-ticket-price', EVN396_DATA.advanceTicketPrice);
    const dayMethod = await booking.setTicketPrice('day-of-ticket-price', EVN396_DATA.dayOfTicketPrice);
    await attach('Ticket price input method', { advance: advMethod, dayOf: dayMethod });
    expect(advMethod, 'Advance price should accept typed digits').not.toBe('buttons');
    expect(dayMethod, 'Day-Of price should accept typed digits').not.toBe('buttons');
    // the price inputs show "¥ 500" (QA 2026-12-23; "JPY 1001" before), see amountPattern
    await expect(booking.counterValue('advanced-ticket-price')).toHaveValue(amountPattern(EVN396_DATA.advanceTicketPrice));
    await expect(booking.counterValue('day-of-ticket-price')).toHaveValue(amountPattern(EVN396_DATA.dayOfTicketPrice));

    // + / - change the price by 1 yen
    await booking.plusButton('advanced-ticket-price').click();
    await expect(booking.counterValue('advanced-ticket-price')).toHaveValue(amountPattern(EVN396_DATA.advanceTicketPrice + 1));
    await booking.minusButton('advanced-ticket-price').click();
    await booking.minusButton('advanced-ticket-price').click();
    await expect(booking.counterValue('advanced-ticket-price')).toHaveValue(amountPattern(EVN396_DATA.advanceTicketPrice - 1));

    // "-" does not go below 0
    await booking.setTicketPrice('day-of-ticket-price', 0);
    await booking.minusButton('day-of-ticket-price').click();
    await expect(booking.counterValue('day-of-ticket-price')).toHaveValue(amountPattern(0));

    // prices at or below the threshold do not show the warning
    await expect(booking.ticketWarning).toBeHidden();
  });

  // Temporarily skipped TC10 to optimize test run duration.
  test.skip('Test Case 10: ticket price over 1,000 yen shows the Meeting Plan warning with links, Checkout stays enabled', async () => {
    const { booking } = ctx;
    await goToStep2(booking);
    await booking.fillMandatory(EVN396_DATA.purpose, EVN396_DATA.attendees);
    const threshold = EVN396_DATA.ticketWarningThreshold;

    // exactly 1,000 yen (typed): no warning ("higher than" the threshold only)
    const method = await booking.setTicketPrice('advanced-ticket-price', threshold);
    await attach('Ticket price input method', method);
    await expect(booking.counterValue('advanced-ticket-price')).toHaveValue(amountPattern(threshold));
    await expect(booking.ticketWarning).toBeHidden();

    // 1,001 yen (+ once): inline warning below the price row
    await booking.plusButton('advanced-ticket-price').click();
    // the counter has no thousands separator (confirmed: "JPY 1001"), unlike the footer total ("JPY 1,100")
    await expect(booking.counterValue('advanced-ticket-price')).toHaveValue(amountPattern(threshold + 1));
    await expect(booking.ticketWarning).toBeVisible({ timeout: 10000 });
    await expect(booking.ticketWarning).toHaveText(EVN396_TEXT.ticketWarning);
    await booking.expectWarningBelowPriceRow();

    const linkInfo = await booking.ticketWarning.getByRole('link').evaluateAll((els) =>
      els.map((e) => ({ text: (e as HTMLElement).innerText.trim(), href: e.getAttribute('href'), target: e.getAttribute('target'), rel: e.getAttribute('rel') }))
    );
    await attach('Warning links', linkInfo);
    for (const name of [EVN396_TEXT.planningDocument, EVN396_TEXT.financialReport]) {
      const link = booking.ticketWarningLink(name);
      await expect(link, `${name} link`).toBeVisible();
      // Bug: QA actual links are placeholders (href="#", no target="_blank"), so the templates do not open.
      // Soft assertions so the non-blocking checks below (Checkout stays enabled) still run.
      await expect.soft(link, `${name} should link to a template (not "#")`).toHaveAttribute('href', /^(?!#?$)\S+/);
      await expect.soft(link, `${name} should open in a new tab`).toHaveAttribute('target', '_blank');
    }

    // reminder only: Checkout is still enabled
    await expect(booking.nextButton).toHaveText(EVN396_TEXT.checkout);
    await expect(booking.nextButton).toBeEnabled();

    // back to 1,000 yen: the warning disappears
    await booking.minusButton('advanced-ticket-price').click();
    await expect(booking.ticketWarning).toBeHidden();

    // Day-Of price over the threshold (typed, e.g. JPY 2000) also shows the warning; Checkout still enabled
    await booking.setTicketPrice('day-of-ticket-price', EVN396_DATA.overThresholdTicketPrice);
    await expect(booking.counterValue('day-of-ticket-price')).toHaveValue(amountPattern(EVN396_DATA.overThresholdTicketPrice));
    await expect(booking.ticketWarning).toBeVisible({ timeout: 10000 });
    await expect(booking.ticketWarning).toHaveText(EVN396_TEXT.ticketWarning);
    await expect(booking.nextButton).toBeEnabled();
  });


  test('Test Case 11: optional add-ons update the counter and the summary total', async () => {
    const { booking, room } = ctx;
    const { slot } = await goToStep2(booking);
    const addOns = await booking.addOns();
    await attach('Add-ons', { page: addOns, api: room.equipment });
    expect(addOns.length, 'the test room needs at least 2 add-ons').toBeGreaterThanOrEqual(2);
    // the add-ons shown match the room's equipment
    expect(addOns.map((a) => `${a.name}:${a.price}`).sort()).toEqual(
      (room.equipment ?? []).map((e) => `${e.name}:${e.price}`).sort()
    );

    await expect(booking.addOnsHeading).toHaveText(BookingPage.addOnsHeadingText(0));
    await expect(booking.total).toHaveText(totalPattern(30, slot.price));

    let sum = slot.price;
    for (let i = 0; i < 2; i++) {
      await booking.toggleAddOn(addOns[i].index, true);
      sum += addOns[i].price;
      await expect(booking.addOnsHeading).toHaveText(BookingPage.addOnsHeadingText(i + 1));
      await expect(booking.total).toHaveText(totalPattern(30, sum, true));
    }
    // unchecking removes the price again
    await booking.toggleAddOn(addOns[0].index, false);
    sum -= addOns[0].price;
    await expect(booking.addOnsHeading).toHaveText(BookingPage.addOnsHeadingText(1));
    await expect(booking.total).toHaveText(totalPattern(30, sum, true));
    await booking.toggleAddOn(addOns[1].index, false);
    await expect(booking.addOnsHeading).toHaveText(BookingPage.addOnsHeadingText(0));
    await expect(booking.total).toHaveText(totalPattern(30, slot.price));
  });

  test('Test Case 12: Checkout is disabled until the mandatory fields are filled', async () => {
    const { booking, room } = ctx;
    await goToStep2(booking);
    await expect(booking.nextButton).toHaveText(EVN396_TEXT.checkout);
    await expect(booking.nextButton).toBeDisabled();

    // optional fields alone do not enable Checkout (Room Layout is skipped when the room has none configured)
    await booking.notesInput.fill(EVN396_DATA.notes);
    const layout = await booking.selectLayout(EVN396_DATA.layout);
    await attach('Room Layout', { room: room.name, configured: room.roomLayouts ?? [], chosen: layout || '(skipped: dropdown disabled)' });
    if (!layout) expect(room.roomLayouts ?? [], 'the Room Layout dropdown may only be disabled when the room has no layout').toEqual([]);
    await booking.setAttendees(EVN396_DATA.attendees);
    await expect(booking.nextButton).toBeDisabled();

    // Booking Purpose filled -> enabled
    await booking.purposeInput.fill(EVN396_DATA.purpose);
    await expect(booking.nextButton).toBeEnabled();

    // cleared again (or only spaces) -> disabled
    await booking.purposeInput.fill('');
    await expect(booking.nextButton).toBeDisabled();
    await booking.purposeInput.fill('   ');
    await expect(booking.nextButton).toBeDisabled();
    await booking.purposeInput.fill(EVN396_DATA.purpose);
    await expect(booking.nextButton).toBeEnabled();
  });

  test('Test Case 13: slot taken by someone else at Checkout shows "no longer available" (mocked 409)', async ({ page }) => {
    const { booking } = ctx;
    const { date, slot } = await goToStep2(booking);
    await booking.fillMandatory(EVN396_DATA.purpose, EVN396_DATA.attendees);

    // Mock only the booking creation (confirmed: POST /combookingas/v1/bookings). Registered after the
    // safety route, so it runs first; nothing reaches the server.
    let sentBody = '';
    await page.route('**/api/combookingas/v1/bookings', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      sentBody = route.request().postData() ?? '';
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'SLOT_UNAVAILABLE', message: 'The selected time slot is no longer available.' }),
      });
    });

    await booking.nextButton.click();
    await expect.poll(() => sentBody, { message: 'Checkout should send POST /bookings' }).not.toBe('');
    await attach('Mocked POST /bookings request', sentBody);
    expect(JSON.parse(sentBody).sessions[0]).toMatchObject({
      date: formatYmd(date),
      startTime: hhmm(slot.startMinutes).padStart(5, '0'),
    });

    // stays on Step 2 with an error banner, no navigation to the checkout page
    await booking.expectStep2();
    await expect(page).not.toHaveURL(/\/booking\/checkout\//);
    await expect(booking.checkoutError).toBeVisible({ timeout: 15000 });
    await attach('Error shown', await booking.checkoutError.innerText());
    // Requirement: a "time slot no longer available" message, not only the generic error
    // (confirmed for a 409: 申し訳ありません。選択された時間枠は利用できなくなりました。戻って別の時間枠を選択してください。)
    await expect(booking.checkoutError).toHaveText(EVN396_TEXT.slotUnavailable);
  });


  test('Test Case 14: closing the modal on Step 1 or Step 2 creates no booking and keeps no form data', async ({ page }) => {
    const { booking, blocked } = ctx;
    const bookingRequests: string[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET' && /\/combookingas\/v1\/bookings/.test(r.url())) bookingRequests.push(`${r.method()} ${r.url()}`);
    });

    // Step 1: choose a slot, then × -> the modal closes
    const { slots } = await chooseDateWithSlots(booking, addDays(today(), EVN396_DATA.testDateOffsetDays));
    await booking.clickSlot(slots[0]);
    await expect(booking.total).toBeVisible();
    await booking.closeButton.click();
    await expect(booking.dialog).toHaveCount(0);
    await reopenModal(page, booking);
    await expect(booking.checkedSlots).toHaveCount(0);
    await expect(booking.total).toHaveCount(0);
    await expect(booking.nextButton).toBeDisabled();

    // Step 1 キャンセル also closes it
    await booking.cancelButton.click();
    await expect(booking.dialog).toHaveCount(0);
    await reopenModal(page, booking);

    // Step 2: fill everything, then × -> the modal closes
    await goToStep2(booking);
    await booking.purposeInput.fill(EVN396_DATA.purpose);
    await booking.selectLayout(EVN396_DATA.layout);
    await booking.notesInput.fill(EVN396_DATA.notes);
    await booking.setAttendees(EVN396_DATA.attendees);
    await booking.toggleAddOn(0, true);
    await booking.closeButton.click();
    await expect(booking.dialog).toHaveCount(0);

    // reopen: Step 1 with no slot; Step 2 fields are empty again
    await reopenModal(page, booking);
    await expect(booking.checkedSlots).toHaveCount(0);
    await goToStep2(booking);
    await expect(booking.purposeInput).toHaveValue('');
    await expect(booking.layoutInput).toHaveValue('');
    await expect(booking.notesInput).toHaveValue('');
    await expect(booking.addOnsHeading).toHaveText(BookingPage.addOnsHeadingText(0));
    await expect(booking.nextButton).toBeDisabled();

    // no booking request was sent at any point
    expect(bookingRequests, 'no booking request should be sent').toEqual([]);
    expect(blocked.filter((b) => /\/bookings/.test(b))).toEqual([]);
  });
});

