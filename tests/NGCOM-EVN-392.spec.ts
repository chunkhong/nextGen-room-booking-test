import { test, expect, Page } from '@playwright/test';
import { ngcomLoginAndNavigate, switchToTab } from '../utils/ngcomLogin';
import { AboBasePage } from './pages/AboBasePage';
import { FacilityDetailPage } from './pages/FacilityDetailPage';
import { SearchResultsPage } from './pages/SearchResultsPage';
import { RoomDetailPage } from './pages/RoomDetailPage';
import { BookingPage } from './pages/BookingPage';
import { FacilityApi, ApiFacility, expectedHours } from './helpers/facilityApi';
import { roomTypeName } from './helpers/evn295Rooms';
import { FacilityData, resolveFacilities, cleanupFacilities } from './helpers/evn392Fixture';
import { formatYmd, pickerDayLabel, triggerLabel } from './helpers/date';
import { EVN392_DATA, EVN392_TEXT } from './data/evn392.data';

/**
 * EVN-392: Desktop - [ABO] Facility Detail Page
 *
 * Login: reuses the ABO session saved by ngcom-setup (chromium-ngcom project). No credentials in this file.
 * Safety: the tests are read-only. beforeEach aborts every non-GET combookingas request, so no booking can be created.
 *   Test Case 6 stops at Step 1 of the booking modal (no slot, no checkout, no payment).
 * Test data (beforeAll, tests/helpers/evn392Fixture.ts): existing facilities first, chosen at runtime (no fixed name);
 *   what is missing is created through Admin (session playwright/.auth/admin.json, override EVN392_ADMIN_AUTH_FILE):
 *   a facility with 5 bookable rooms, and an empty facility for TC4. afterAll deletes the rooms and deactivates the
 *   facilities. Without Admin access the tests that need the missing data FAIL with the reason (no skip).
 *   TC3 room type: the type of the first active room that has one (env EVN392_ROOM_TYPE overrides).
 * Expected values (name, address, hours, images, rooms) are read from the same API the page uses.
 * Known QA differences these tests expose (expected to FAIL until fixed, same as the manual QA result):
 *   - Test Case 2: the Share icon of the Figma design is not on the page (QA 2026-12-23).
 *   - Test Case 3: dates before the 1-week booking window are not greyed out and can be selected (QA 2026-12-23).
 * Previously known QA bugs, passing on QA 2026-12-23 (the tests still check them):
 *   - Test Case 1: the room type icons area was empty.
 *   - Test Case 3: the results page did not filter by the room type chosen on the facility page (EVN-292 bug).
 */

const NGCOM_BOOKING_URL = process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;

/** Facilities used by the tests, resolved once in beforeAll */
const data: FacilityData = { facilityId: '', manyRoomsFacilityId: '', emptyFacilityId: '', seeded: [] };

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

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function attach(name: string, body: unknown): Promise<void> {
  await test.info().attach(name, {
    body: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
    contentType: 'text/plain',
  });
}

/** Open the facility through the real UI: 施設 tab -> click the facility card */
async function openFromFacilitiesTab(page: Page, facilityName: string): Promise<FacilityDetailPage> {
  await switchToTab(page, EVN392_TEXT.facilitiesTab);
  const card = page
    .getByRole('main')
    .getByRole('button')
    .filter({ has: page.getByRole('heading', { name: facilityName, exact: true }) })
    .first();
  await expect(card).toBeVisible({ timeout: 30000 });
  await card.click();
  await page.waitForURL(/\/booking\/facilities\/[^/?#]+$/, { timeout: 30000 });
  const detail = new FacilityDetailPage(page);
  await detail.waitForLoaded();
  return detail;
}

test.describe('EVN-392 [ABO] Facility Detail Page', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  let api: FacilityApi;
  const blocked: string[] = [];

  test.beforeAll(async ({ browser }, testInfo) => {
    // creating 5 rooms through the Admin UI takes several minutes (only when QA has no such facility)
    test.setTimeout(25 * 60 * 1000);
    await resolveFacilities(browser, testInfo.project.use, NGCOM_BOOKING_URL, data);
  });

  test.afterAll(async ({ browser }) => {
    test.setTimeout(4 * 60 * 1000);
    await cleanupFacilities(browser, data);
  });

  test.beforeEach(async ({ page }) => {
    blocked.length = 0;
    await AboBasePage.dismissConsentOverlay(page);
    // Safety net: never let a test create / change data
    await page.route('**/api/combookingas/**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fallback();
      blocked.push(`${req.method()} ${req.url()}`);
      return route.abort();
    });
    api = new FacilityApi(page.request, NGCOM_ORIGIN);
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
  });

  test.afterEach(async () => {
    if (blocked.length) await attach('Aborted non-GET requests', blocked);
  });

  test('Test Case 1: Facility details are shown (gallery, room type icons, name, description, map, address, hours, contact)', async ({ page }) => {
    const facility: ApiFacility = await api.facility(data.facilityId);
    await attach('Facility (API)', facility);
    const detail = await openFromFacilitiesTab(page, facility.name);
    expect(detail.facilityId()).toBe(data.facilityId);

    // Gallery: no minimum number of images (agreed 2026-11-19). Checks scale with what the facility has:
    //   0 images: no thumbnails; 1+: main image = first image, one thumbnail each, first active; 2+: navigation works
    const images = (facility.images ?? []).map((i) => i.imageUrl);
    await expect(detail.thumbnails).toHaveCount(images.length);
    if (images.length > 0) {
      await expect(detail.mainImage).toHaveAttribute('src', images[0]);
      for (let i = 0; i < images.length; i++) await expect(detail.thumbnailImage(i)).toHaveAttribute('src', images[i]);
      await expect(detail.thumbnail(0)).toHaveAttribute('aria-current', 'true');
    }
    if (images.length > 1) {
      // Next / thumbnail click / previous change the main image and the active thumbnail
      await detail.nextImageButton.click();
      await expect(detail.mainImage).toHaveAttribute('src', images[1]);
      await expect(detail.thumbnail(1)).toHaveAttribute('aria-current', 'true');
      const last = images.length - 1;
      await detail.thumbnail(last).click();
      await expect(detail.mainImage).toHaveAttribute('src', images[last]);
      await expect(detail.thumbnail(last)).toHaveAttribute('aria-current', 'true');
      await expect(detail.activeThumbnail).toHaveCount(1);
      await detail.prevImageButton.click();
      await expect(detail.mainImage).toHaveAttribute('src', images[last - 1]);
    }

    // Name, description, address, hours, contact
    await expect(detail.name).toHaveText(facility.name);
    await expect(detail.description).toHaveText(facility.description);
    await expect(detail.address).toContainText(EVN392_TEXT.addressLabel);
    await expect(detail.address).toContainText(facility.address.line1);
    await expect(detail.address).toContainText(facility.address.postalCode);
    await expect(detail.address).toContainText(facility.address.city);
    const hours = expectedHours(facility);
    await expect(detail.hours).toContainText(EVN392_TEXT.hoursLabel);
    await expect(detail.hoursRows).toHaveCount(hours.length);
    for (let i = 0; i < hours.length; i++) {
      await expect(detail.hoursRows.nth(i)).toHaveText(new RegExp(`^\\s*${hours[i].day}\\s*${escapeRe(hours[i].hours)}\\s*$`));
    }
    await expect(detail.contact).toContainText(EVN392_TEXT.contactLabel);
    // Admin Portal stores the Contact Phone Number starting with 0 (e.g. "0432423423") and the page shows the same number;
    // only the ABO facility API returns it with +81, without or with the leading 0 ("+81 432423423" / "+81 052312312"),
    // so the API value is normalized to a single leading 0 before comparing
    await expect(detail.contact).toContainText(facility.contactNo.replace(/^\+81\s*0?/, '0'));

    // Room type icons (bug on QA: the amenities area is rendered but empty)
    await expect.soft(detail.amenities.locator('*'), 'Room type icons should be shown above the facility name').not.toHaveCount(0);

    // Map (facility has a map location): shown and loaded without the Google Maps error
    expect(facility.facilityMap, 'Test data needs a facility with a map location').not.toBe('');
    await expect(detail.map, 'The map should be shown').toBeVisible();
    await expect(detail.map, 'The map should load without the Google Maps error').not.toContainText(EVN392_TEXT.mapError, { timeout: 10000 });
  });

  // Expected to FAIL until the Share icon of the Figma design is built (manual QA result: Fail). Not skipped on purpose.
  test('Test Case 2: Share copies / shares the facility link', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: NGCOM_ORIGIN });
    // Record a native share call if the page uses navigator.share (Chromium desktop has none by default)
    await page.addInitScript(() => {
      (window as unknown as { __shared: unknown[] }).__shared = [];
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data: unknown) => { (window as unknown as { __shared: unknown[] }).__shared.push(data); },
      });
    });
    const facility = await api.facility(data.facilityId);
    const detail = new FacilityDetailPage(page);
    await detail.goto(NGCOM_BOOKING_URL, data.facilityId);
    const facilityUrl = page.url();
    await page.evaluate(() => navigator.clipboard.writeText('EVN392-SENTINEL'));

    await expect(detail.shareButton, 'FAIL: the facility detail page has no Share icon (Figma design), so it cannot be clicked').toBeVisible();
    await detail.shareButton.click();

    // Expected: the facility link is shared (native share) or copied to the clipboard
    const shared = async () => {
      const calls = await page.evaluate(() => (window as unknown as { __shared: { url?: string }[] }).__shared);
      const clip = await page.evaluate(() => navigator.clipboard.readText());
      return { calls, clip };
    };
    await expect
      .poll(async () => {
        const { calls, clip } = await shared();
        return calls.some((c) => (c.url ?? '').includes(data.facilityId)) || clip.includes(data.facilityId);
      }, { message: `施設を共有 should share or copy the link of "${facility.name}" (${facilityUrl})`, timeout: 10000 })
      .toBe(true);
    await attach('Share result', await shared());
    // Sharing must not navigate away
    expect(page.url()).toBe(facilityUrl);
  });

  test('Test Case 3: Search form - pick date and room type, Find Room opens results with the filters applied', async ({ page }) => {
    const facility = await api.facility(data.facilityId);
    const detail = new FacilityDetailPage(page);
    await detail.goto(NGCOM_BOOKING_URL, data.facilityId);

    // Default values
    await expect(detail.dateTrigger).toContainText(EVN392_TEXT.dateLabel);
    await expect(detail.dateTrigger).toContainText(triggerLabel(addDays(today(), EVN392_DATA.defaultDateOffsetDays)));
    await expect(detail.roomTypeInput).toHaveValue(EVN392_TEXT.allRoomTypes);

    // Calendar: every day from the 1st of this month up to today + minimum lead time must be disabled, the first allowed
    // day is enabled. All days are read before asserting (soft), so the report lists every wrong day and the search
    // steps below still run.
    await detail.openDatePicker();
    const firstAllowed = addDays(today(), EVN392_DATA.minLeadDays);
    const selectableTooEarly: string[] = [];
    for (let d = new Date(today().getFullYear(), today().getMonth(), 1); d < firstAllowed; d = addDays(d, 1)) {
      await detail.goToMonth(d);
      if (await detail.dayButton(d).isEnabled()) selectableTooEarly.push(formatYmd(d));
    }
    await attach('Dates before the booking window that can be selected', selectableTooEarly);
    expect
      .soft(selectableTooEarly, `dates before ${formatYmd(firstAllowed)} (today + ${EVN392_DATA.minLeadDays} days) must be greyed out and not selectable`)
      .toEqual([]);
    await detail.goToMonth(firstAllowed);
    await expect(detail.dayButton(firstAllowed)).toBeEnabled();

    // Choose a date and a room type. The type must be used by a room of this facility: the results page only shows tabs
    // for types that have rooms, so a type without rooms (e.g. one just added on QA) has no tab to check.
    // Env EVN392_ROOM_TYPE forces a type.
    const date = addDays(today(), EVN392_DATA.searchDateOffsetDays);
    await detail.selectDate(date);
    await expect(detail.dateTrigger).toContainText(triggerLabel(date));
    const typeId = (await api.rooms(data.facilityId)).find((r) => r.roomTypeId)?.roomTypeId ?? '';
    const typeWithRooms = EVN392_DATA.roomType || (await roomTypeName(page.request, NGCOM_ORIGIN, typeId));
    expect(typeWithRooms, `"${facility.name}" needs an active room with a Room Type`).not.toBe('');
    const roomType = await detail.selectRoomType(typeWithRooms);
    await attach('Room type chosen', roomType);

    // Find Room -> search results with the same facility / date / room type.
    // The URL "tab" value of a type is not hard-coded any more: it must just not be the "all" tab.
    const results = new SearchResultsPage(page);
    await detail.findRoom();
    const params = results.params();
    await attach('Results URL', page.url());
    expect(params).toMatchObject({ facilityId: data.facilityId, dateTime: formatYmd(date) });
    expect(params.tab, `URL tab should be the room type "${roomType}", not all`).toBeTruthy();
    expect(params.tab, `URL tab should be the room type "${roomType}", not all`).not.toBe('all');
    await results.waitForResults();
    await expect(results.facilityRadio(facility.name)).toBeChecked();
    await expect(results.dateTrigger).toContainText(triggerLabel(date));
    await expect(results.selectedRoomTypeTab).toHaveText(new RegExp(`^\\s*${escapeRe(roomType)}\\s*$`));
    // Every result belongs to the facility and has the chosen room type (bug on QA: room type is not filtered, EVN-292)
    for (const card of await results.cardList()) {
      const info = await card.read();
      expect(info.facility).toBe(facility.name);
      expect.soft(info.roomType, `"${info.name}" should be a ${roomType} room`).toBe(roomType);
    }
  });

  test('Test Case 4: Rooms section - room cards, carousel, View All and empty state', async ({ page }) => {
    if (data.tc4Problem) throw new Error(`Test Case 4 data is missing and could not be created: ${data.tc4Problem}`);
    const rooms = await api.rooms(data.manyRoomsFacilityId);
    await attach('Rooms (API)', rooms.map((r) => `${r.name} | ${r.maximumCapacity}`));
    expect(rooms.length, 'Test data needs a facility with more rooms than fit on one screen').toBeGreaterThan(4);
    const detail = new FacilityDetailPage(page);
    await detail.goto(NGCOM_BOOKING_URL, data.manyRoomsFacilityId);
    const facility = await api.facility(data.manyRoomsFacilityId);

    // One card per active room, each with the facility, capacity and 予約する
    await expect(detail.roomsTitle).toHaveText(EVN392_TEXT.roomsTitle);
    await expect(detail.roomCards).toHaveCount(rooms.length, { timeout: 30000 });
    // names are compared with collapsed whitespace: the page renders "A  B" as "A B"
    const collapse = (names: string[]) => names.map((n) => n.replace(/\s+/g, ' ').trim()).sort();
    const shownNames = await detail.roomNames();
    await attach('Room cards (page)', shownNames);
    expect(collapse(shownNames)).toEqual(collapse(rooms.map((r) => r.name)));
    for (const room of rooms) {
      const info = await detail.roomCard(room.name).read();
      expect(info.facility).toBe(facility.name);
      expect(info.capacity).toBe(room.maximumCapacity);
      await expect(detail.roomCard(room.name).bookNowButton).toHaveText(EVN392_TEXT.bookNow);
    }

    // Carousel: only part of the list fits; right arrow moves it, left arrow appears and moves it back
    const visible = await detail.visibleCardCount();
    expect(visible).toBeGreaterThan(0);
    expect(visible).toBeLessThan(rooms.length);
    await expect(detail.carouselRight).toBeVisible();
    await expect(detail.carouselLeft).toHaveCount(0);
    expect(await detail.activeDotIndex()).toBe(0);
    const before = await detail.cardLefts();
    await detail.carouselRight.click();
    await expect.poll(async () => (await detail.cardLefts())[0]).toBeLessThan(before[0]);
    await expect.poll(() => detail.activeDotIndex()).toBe(1);
    await expect(detail.carouselLeft).toBeVisible();
    await detail.carouselLeft.click();
    await expect.poll(async () => (await detail.cardLefts())[0]).toBe(before[0]);
    await expect.poll(() => detail.activeDotIndex()).toBe(0);

    // View All -> search results for this facility, all room types
    await expect(detail.viewAllLink).toHaveText(EVN392_TEXT.viewAll);
    const results = new SearchResultsPage(page);
    await detail.viewAllLink.click();
    await page.waitForURL(/\/booking\/rooms\?/, { timeout: 30000 });
    expect(results.params()).toMatchObject({ facilityId: data.manyRoomsFacilityId, tab: 'all' });
    await results.waitForResults();
    await expect(results.facilityRadio(facility.name)).toBeChecked();

    // Empty state: facility with no active rooms (none on QA -> a clear failure instead of a request to /facilities/)
    expect(data.emptyFacilityId, 'QA needs an active facility without active rooms for the empty state (or set EVN392_EMPTY_FACILITY_ID)').not.toBe('');
    const emptyRooms = await api.rooms(data.emptyFacilityId);
    expect(emptyRooms, 'Empty-state facility must have no active rooms').toHaveLength(0);
    await detail.goto(NGCOM_BOOKING_URL, data.emptyFacilityId);
    await expect(detail.roomsSection).toContainText(EVN392_TEXT.noRooms, { timeout: 30000 });
    await expect(detail.roomCards).toHaveCount(0);
  });

  test('Test Case 5: Find Room with the default values (date field shows a date or the "Select Date" placeholder)', async ({ page }) => {
    const facility = await api.facility(data.facilityId);
    const detail = new FacilityDetailPage(page);
    await detail.goto(NGCOM_BOOKING_URL, data.facilityId);

    // The date field is never blank: it shows the 日時 label and either a date or the placeholder 日時を選択 ("Select Date")
    const defaultDate = addDays(today(), EVN392_DATA.defaultDateOffsetDays);
    const triggerText = (await detail.dateTrigger.innerText()).replace(/\s+/g, ' ').trim();
    await attach('Date field text', triggerText);
    expect(triggerText).toMatch(new RegExp(`^${EVN392_TEXT.dateLabel}\\s+(${escapeRe(triggerLabel(defaultDate))}|日時を選択|Select Date)$`));

    // The calendar marks the same date as selected
    await detail.openDatePicker();
    await detail.goToMonth(defaultDate);
    await expect(detail.dayButton(defaultDate)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(detail.datePicker).toBeHidden();

    // Find Room without changing anything -> this facility, default date, all room types
    const results = new SearchResultsPage(page);
    await detail.findRoom();
    await attach('Results URL', page.url());
    expect(results.params()).toMatchObject({ facilityId: data.facilityId, tab: 'all' });
    const dateTime = results.params().dateTime;
    if (dateTime) expect(dateTime).toBe(formatYmd(defaultDate));
    await results.waitForResults();
    await expect(results.facilityRadio(facility.name)).toBeChecked();
    for (const card of await results.cardList()) expect((await card.read()).facility).toBe(facility.name);
  });

  test('Test Case 6: Book Now on a room card opens that room and the booking flow (stops before payment)', async ({ page }) => {
    const facility = await api.facility(data.manyRoomsFacilityId);
    const rooms = await api.rooms(data.manyRoomsFacilityId);
    expect(rooms.length, `${facility.name} needs at least one active room for Book Now`).toBeGreaterThan(0);
    // env EVN392_BOOK_ROOM picks a room by name, otherwise the first active room
    const room = EVN392_DATA.bookRoomName ? rooms.find((r) => r.name === EVN392_DATA.bookRoomName) : rooms[0];
    expect(room, `Room "${EVN392_DATA.bookRoomName}" must be active in ${facility.name}`).toBeTruthy();
    const detail = new FacilityDetailPage(page);
    await detail.goto(NGCOM_BOOKING_URL, data.manyRoomsFacilityId);

    // Card shows the room; bring it into view (it may sit off-screen in the carousel) and click 予約する
    const card = detail.roomCard(room!.name);
    await expect(card.name).toHaveText(room!.name);
    await card.root.scrollIntoViewIfNeeded();
    await card.bookNowButton.click();

    // Room detail page of the same room
    await page.waitForURL(new RegExp(`/booking/rooms/${room!.resourceId}$`), { timeout: 30000 });
    const roomPage = new RoomDetailPage(page);
    expect(roomPage.resourceId()).toBe(room!.resourceId);
    await roomPage.expectLoaded(room!.name, facility.name);

    // Booking flow Step 1 opens for this room; stop here (no slot, no checkout, no payment)
    const booking = new BookingPage(page);
    await roomPage.bookButton.click();
    await booking.expectStep1();
    await expect(booking.dialog).toBeVisible();
    await booking.closeButton.click();
    await expect(booking.dialog).toHaveCount(0);
    expect(blocked, 'No booking request may be sent').toEqual([]);
  });
});
