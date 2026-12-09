import { test, expect, Page, Browser, TestInfo, request as playwrightRequest } from '@playwright/test';
import * as fs from 'fs';
import { ngcomLoginAndNavigate, switchToTab } from '../utils/ngcomLogin';
import { ADMIN_AUTH_FILE } from '../utils/adminAuth';
import { AboBasePage } from './pages/AboBasePage';
import { FacilityDetailPage } from './pages/FacilityDetailPage';
import { SearchResultsPage } from './pages/SearchResultsPage';
import { RoomDetailPage } from './pages/RoomDetailPage';
import { BookingPage } from './pages/BookingPage';
import { FacilityApi, AdminFacilityApi, ApiFacility, expectedHours } from './helpers/facilityApi';
import { reportCleanupNeeded } from './helpers/cleanup';
import { formatYmd, pickerDayLabel, triggerLabel } from './helpers/date';
import { EVN392_DATA, EVN392_TEXT, EVN392_SEED } from './data/evn392.data';

/**
 * EVN-392: Desktop - [ABO] Facility Detail Page
 *
 * Login: reuses the ABO session saved by ngcom-setup (chromium-ngcom project). No credentials in this file.
 * Safety: the tests are read-only. beforeEach aborts every non-GET combookingas request, so no booking can be created.
 *   Test Case 6 stops at Step 1 of the booking modal (no slot, no checkout, no payment).
 * Test data (beforeAll, see resolveFacilities):
 *   - main facility (TC1 / TC2 / TC3 / TC5): the default facility EVN392_DATA.defaultFacilityName ('Amway Plaza Tokyo')
 *     is opened first and the GET /facilities/{id} response the page sends is checked. It is used if it has at least
 *     one active room. Otherwise the tests switch to the fallback facility AUTO-EVN392-FIXTURE: created through the
 *     Admin API the first time, re-activated by later runs, deactivated again in afterAll (QA cannot delete
 *     facilities). Admin session playwright/.auth/admin.json (override EVN392_ADMIN_AUTH_FILE).
 *     The number of images is not a precondition: TC1 checks the gallery for however many images there are;
 *   - TC4 / TC6: the active facility with the most rooms, and one without rooms (env EVN392_*_FACILITY_ID overrides);
 *   - TC3 room type: the first valid option of the facility page dropdown (env EVN392_ROOM_TYPE overrides);
 *   - if the fallback cannot be created because the session has no Admin permission, every test is skipped with
 *     EVN392_SEED.noDataMessage instead of failing on a 404.
 * Expected values (name, address, hours, images, rooms) are read from the same API the page uses.
 * Known QA differences these tests expose (expected to fail until fixed):
 *   - Test Case 1: the room type icons area is empty, and Google Maps shows "Oops! Something went wrong".
 *   - Test Case 2: 施設を共有 does nothing (no copied link, no share sheet, no message).
 *   - Test Case 3: the results page does not filter by the room type chosen on the facility page (EVN-292 bug).
 */

const NGCOM_BOOKING_URL = process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;
const ADMIN_ORIGIN = new URL(
  process.env.FACILITY_BOOKING_URL || 'https://admin-qa.jp-preprod.ngcom.amway.net/en-us/affiliate/booking?tab=facilities'
).origin;
const ADMIN_STATE = process.env.EVN392_ADMIN_AUTH_FILE || ADMIN_AUTH_FILE;
const FORCE_SEED = process.env.EVN392_FORCE_SEED === '1';

/** Facility IDs used by the tests, resolved once in beforeAll */
interface ResolvedData {
  facilityId: string;
  manyRoomsFacilityId: string;
  /** '' when QA has no active facility without rooms (TC4 then fails on its empty-state part with a clear message) */
  emptyFacilityId: string;
  /** facility created by this run (retired in afterAll) */
  createdFacilityId?: string;
  /** set when the tests cannot run: they are skipped with this message */
  skipReason?: string;
}

const data: ResolvedData = { facilityId: '', manyRoomsFacilityId: '', emptyFacilityId: '' };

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

/**
 * Pick the TC4 / TC6 facilities from the active list (ABO session). Rooms are counted with the same query the page
 * uses. Env EVN392_*_FACILITY_ID overrides each choice.
 */
async function pickFacilities(api: FacilityApi, facilities: ApiFacility[]): Promise<Pick<ResolvedData, 'manyRoomsFacilityId' | 'emptyFacilityId'>> {
  const withRooms: { f: ApiFacility; rooms: number }[] = [];
  for (const f of facilities) withRooms.push({ f, rooms: (await api.rooms(f.facilityId)).length });
  const most = [...withRooms].sort((a, b) => b.rooms - a.rooms)[0];
  return {
    manyRoomsFacilityId: EVN392_DATA.manyRoomsFacilityId || most.f.facilityId,
    emptyFacilityId: EVN392_DATA.emptyFacilityId || (withRooms.find((x) => x.rooms === 0)?.f.facilityId ?? ''),
  };
}

/**
 * Main facility, step 1: open the default facility (EVN392_DATA.defaultFacilityName) and check the
 * GET /api/combookingas/v1/facilities/{id} response the page sends, plus its active rooms.
 * Usable = the page loads with HTTP 200 and the facility has at least one active room (room types come from rooms).
 * The number of images is not checked (agreed 2026-11-19). Never throws: problems become `reason`.
 */
async function checkDefaultFacility(
  page: Page,
  api: FacilityApi,
  active: ApiFacility[]
): Promise<{ usable: boolean; facilityId?: string; reason: string; images?: number; rooms?: string[] }> {
  const name = EVN392_DATA.defaultFacilityName;
  const listed = active.find((f) => f.name === name);
  if (!listed) return { usable: false, reason: `"${name}" is not in the active facility list` };
  try {
    const facility = await new FacilityDetailPage(page).gotoAndReadFacility<ApiFacility>(NGCOM_BOOKING_URL, listed.facilityId);
    const rooms = (await api.rooms(listed.facilityId)).map((r) => r.name);
    const images = (facility.images ?? []).length;
    if (rooms.length === 0) return { usable: false, facilityId: listed.facilityId, reason: `"${name}" has no active room`, images, rooms };
    return { usable: true, facilityId: listed.facilityId, reason: `"${name}" has ${rooms.length} active room(s)`, images, rooms };
  } catch (e) {
    return { usable: false, facilityId: listed.facilityId, reason: `"${name}" could not be read: ${String(e).slice(0, 200)}` };
  }
}

/**
 * No active facility on QA: provide the fixed test facility through the Admin API
 * (re-activate it if an earlier run created it, otherwise create it).
 * Returns its ID, or a skip reason when the session has no permission to create data.
 * Any other failure (e.g. HTTP 400 = the API contract changed) throws: that is a real problem, not missing data.
 */
async function seedFacility(): Promise<{ facilityId?: string; skipReason?: string; detail: string }> {
  if (!fs.existsSync(ADMIN_STATE)) {
    return { skipReason: EVN392_SEED.noDataMessage, detail: `no Admin session file (${ADMIN_STATE}); run the admin-setup project` };
  }
  const ctx = await playwrightRequest.newContext({ storageState: ADMIN_STATE, ignoreHTTPSErrors: true });
  try {
    const admin = new AdminFacilityApi(ctx, ADMIN_ORIGIN);
    const existing = await admin.findByName(EVN392_SEED.facilityName);
    if (existing) {
      if (existing.status === 'active') return { facilityId: existing.facilityId, detail: `reused active ${existing.facilityId}` };
      const r = await admin.setStatus(existing.facilityId, 'active');
      if (r.ok) return { facilityId: existing.facilityId, detail: `re-activated ${existing.facilityId} (${r.detail})` };
      if (r.noPermission) return { skipReason: EVN392_SEED.noDataMessage, detail: r.detail };
      throw new Error(`Re-activating the EVN-392 test facility failed: ${r.detail}`);
    }
    const result = await admin.create({
      name: EVN392_SEED.facilityName,
      description: EVN392_SEED.description,
      contactNo: EVN392_SEED.contactNo,
      address: { ...EVN392_SEED.address },
      operationHours: EVN392_SEED.operationHours.map((h) => ({ ...h, days: [...h.days] })),
      facilityMap: EVN392_SEED.facilityMap,
    });
    if (result.ok) return { facilityId: result.facilityId, detail: `created ${result.facilityId}` };
    if (result.noPermission) return { skipReason: EVN392_SEED.noDataMessage, detail: result.detail };
    throw new Error(`Creating the EVN-392 test facility failed: ${result.detail}`);
  } finally {
    await ctx.dispose();
  }
}

/**
 * Resolve the facility IDs once for the whole file (see the file header):
 *   - main facility (TC1 / TC2 / TC3 / TC5): the default facility if usable, otherwise the fallback facility
 *     EVN392_SEED.facilityName (activated through the Admin API, created the first time);
 *   - TC4 / TC6 facilities: picked from the active list; the main facility when the list is empty.
 */
async function resolveFacilities(browser: Browser, testInfo: TestInfo): Promise<void> {
  const context = await browser.newContext(testInfo.project.use);
  try {
    const page = await context.newPage();
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
    const api = new FacilityApi(page.request, NGCOM_ORIGIN);
    const active = await api.activeFacilities();
    const log: Record<string, unknown> = { activeFacilities: active.map((f) => `${f.facilityId} ${f.name}`), forceSeed: FORCE_SEED };

    // TC4 / TC6 always come from the active list (the fallback only replaces the main facility)
    if (active.length > 0) Object.assign(data, await pickFacilities(api, active));

    if (EVN392_DATA.facilityId) {
      data.facilityId = EVN392_DATA.facilityId;
      log.main = 'env EVN392_FACILITY_ID';
    } else {
      const check = FORCE_SEED ? { usable: false, reason: 'EVN392_FORCE_SEED=1' } : await checkDefaultFacility(page, api, active);
      log.defaultFacility = check;
      if (check.usable && check.facilityId) {
        data.facilityId = check.facilityId;
      } else {
        // Default facility missing or without rooms: switch to the fallback facility instead of failing an assertion
        const seeded = await seedFacility();
        log.fallback = seeded.detail;
        if (seeded.skipReason) {
          data.skipReason = `${seeded.skipReason} (default facility: ${check.reason}; fallback: ${seeded.detail})`;
        } else {
          const id = seeded.facilityId!;
          data.createdFacilityId = id;
          // Admin changes reach ABO with a delay: wait until ABO returns the facility before the tests use it
          await expect
            .poll(() => api.facilityStatus(id), { message: `ABO should return the fallback facility ${id}`, timeout: EVN392_SEED.aboSyncTimeoutMs, intervals: [3000, 5000, 10000] })
            .toBe(200);
          data.facilityId = id;
        }
      }
    }
    // No active facility at all: TC4 / TC6 use the main facility too
    if (!data.manyRoomsFacilityId) data.manyRoomsFacilityId = data.facilityId;
    if (!data.emptyFacilityId && active.length === 0) data.emptyFacilityId = data.facilityId;
    log.resolved = { ...data };
    console.log(`[EVN-392] test data: ${JSON.stringify(log)}`);
  } finally {
    await context.close();
  }
}

/** afterAll: retire the facility created by this run. Never throws; leftovers are reported as CLEANUP NEEDED. */
async function retireCreatedFacility(): Promise<void> {
  const id = data.createdFacilityId;
  if (!id) return;
  const ctx = await playwrightRequest.newContext({ storageState: ADMIN_STATE, ignoreHTTPSErrors: true });
  try {
    const outcome = await new AdminFacilityApi(ctx, ADMIN_ORIGIN).retire(id);
    if (outcome.ok) console.log(`[EVN-392] cleanup: facility ${id} ${outcome.detail}`);
    else reportCleanupNeeded('EVN-392', `test facility ${id}: ${outcome.detail}`);
  } finally {
    await ctx.dispose();
  }
}

test.describe('EVN-392 [ABO] Facility Detail Page', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  let api: FacilityApi;
  const blocked: string[] = [];

  test.beforeAll(async ({ browser }, testInfo) => {
    test.setTimeout(EVN392_SEED.aboSyncTimeoutMs + 2 * 60 * 1000);
    await resolveFacilities(browser, testInfo);
    // No facility and no permission to create one: skip every test with a clear reason instead of a 404
    test.skip(!!data.skipReason, data.skipReason);
  });

  test.afterAll(async () => {
    await retireCreatedFacility();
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
    await expect(detail.contact).toContainText(facility.contactNo);

    // Room type icons (bug on QA: the amenities area is rendered but empty)
    await expect.soft(detail.amenities.locator('*'), 'Room type icons should be shown above the facility name').not.toHaveCount(0);

    // Map (facility has a map location; bug on QA: Google Maps fails to load)
    expect(facility.facilityMap, 'Test data needs a facility with a map location').not.toBe('');
    await expect.soft(detail.map, 'The map should be shown').toBeVisible();
    await expect.soft(detail.map, 'The map should load without the Google Maps error').not.toContainText(EVN392_TEXT.mapError, { timeout: 10000 });
  });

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

    await expect(detail.shareButton).toBeVisible();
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

    // Calendar: days before today + minimum lead time are disabled, the first allowed day is enabled
    await detail.openDatePicker();
    const firstAllowed = addDays(today(), EVN392_DATA.minLeadDays);
    await detail.goToMonth(firstAllowed);
    const monthStart = new Date(firstAllowed.getFullYear(), firstAllowed.getMonth(), 1);
    for (let d = new Date(monthStart); d < firstAllowed; d = addDays(d, 1)) {
      await expect(detail.dayButton(d), `${formatYmd(d)} is before the minimum lead time`).toBeDisabled();
    }
    await expect(detail.dayButton(firstAllowed)).toBeEnabled();

    // Choose a date and a room type (room type read from the dropdown: first valid option, or env EVN392_ROOM_TYPE)
    const date = addDays(today(), EVN392_DATA.searchDateOffsetDays);
    await detail.selectDate(date);
    await expect(detail.dateTrigger).toContainText(triggerLabel(date));
    const roomType = await detail.selectRoomType(EVN392_DATA.roomType || undefined);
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
    const rooms = await api.rooms(data.manyRoomsFacilityId);
    await attach('Rooms (API)', rooms.map((r) => `${r.name} | ${r.maximumCapacity}`));
    expect(rooms.length, 'Test data needs a facility with more rooms than fit on one screen').toBeGreaterThan(4);
    const detail = new FacilityDetailPage(page);
    await detail.goto(NGCOM_BOOKING_URL, data.manyRoomsFacilityId);
    const facility = await api.facility(data.manyRoomsFacilityId);

    // One card per active room, each with the facility, capacity and 予約する
    await expect(detail.roomsTitle).toHaveText(EVN392_TEXT.roomsTitle);
    await expect(detail.roomCards).toHaveCount(rooms.length, { timeout: 30000 });
    expect((await detail.roomNames()).sort()).toEqual(rooms.map((r) => r.name).sort());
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
