import { test, expect, Page } from '@playwright/test';
import { ngcomLoginAndNavigate } from '../utils/ngcomLogin';
import { AboBasePage } from './pages/AboBasePage';
import { BookRoomPanel } from './pages/BookRoomPanel';
import { SearchResultsPage } from './pages/SearchResultsPage';
import { RoomDetailPage } from './pages/RoomDetailPage';
import { EVN292_DATA, EVN292_TEXT, EVN292_FIXTURE } from './data/evn292.data';
import { RoomCard } from './pages/RoomCard';
import { withNoResultsFixture, closuresOn } from './helpers/evn292Fixture';
import { prepareSearchData, cleanupSearchData } from './helpers/evn292Base';
import { roomTypeName } from './helpers/evn295Rooms';
import { parseYmd, triggerLabel, formatYmd } from './helpers/date';
import { RoomRateApi, ApiRoom, matchesFilter, describePlans, EffectiveFilter } from './helpers/roomRate';

/**
 * EVN-292: [ABO] Search Results Page
 *
 * Login: reuses the session saved by ngcom-setup (chromium-ngcom project). No credentials in this file.
 * Data: read-only, except the two fallbacks below. No bookings are created.
 *   Shared preparation (beforeAll, tests/helpers/evn292Base.ts): only when no active facility has a room with a Room
 *   Type, the facility AUTO-EVN292-BASE with 2 rooms is prepared through Admin and cleaned up in afterAll.
 *   Test Case 5 first looks for a no-results combination in the existing data; only if there is none (or
 *   EVN292_FORCE_FIXTURE=1) it creates a test room in the AUTO-EVN292-FIXTURE facility through the Admin Portal
 *   (needs playwright/.auth/admin.json), then deletes the room and sets the facility back to Inactive
 *   (tests/helpers/evn292Fixture.ts).
 * Facilities / room types are NOT hard-coded: they are read at runtime from the 施設 filter, the room type tabs and
 *   GET /facilities/{id}/resources (see discoverFacilities), so the tests follow whatever data QA has.
 * Room Rate checks (Test Case 5 / 6 / 7 / 8): rules are read from GET /resources/{id}/rate-plans,
 *   the same data the Admin Portal shows in the Room Rate table.
 *   Test Case 6 compares against the date the page actually sends (the page always applies a default date).
 *   Closures (Test Case 6 / 7 / 8 / 11): rooms with a Full Day closure on the applied date are not expected. GET /closures
 *   is Admin only, so these tests also need a valid playwright/.auth/admin.json (read-only use).
 * Previously known QA bugs, both passing on QA 2026-12-22 (the tests still check them):
 *   - Test Case 9: the room type tabs did not filter the results.
 *   - Test Case 11: すべてクリア did not reset the room type tab to すべて (seen 2026-10).
 */

const NGCOM_BOOKING_URL =
  process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;

/** Attach a readable summary to the HTML report (helps when an assertion fails) */
async function attach(name: string, body: unknown): Promise<void> {
  await test.info().attach(name, {
    body: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
    contentType: 'text/plain',
  });
}

interface FacilityInfo {
  name: string;
  facilityId: string;
  rooms: ApiRoom[];
}

interface Facilities {
  all: FacilityInfo[];
  /** facility with the most active rooms (env EVN292_GRID_FACILITY overrides) */
  grid: FacilityInfo;
  /** another facility that has rooms, if any (env EVN292_OTHER_FACILITY overrides) */
  other?: FacilityInfo;
  /** an offered facility without any active room, if any (env EVN292_EMPTY_FACILITY overrides) */
  empty?: FacilityInfo;
}

/**
 * Read the facilities from the page instead of hard-coding them: open the results page, take every facility of the
 * 施設 filter and its active rooms from the API. Works with whatever facilities QA has at the time of the run.
 */
async function discoverFacilities(page: Page): Promise<{ results: SearchResultsPage; facilities: Facilities }> {
  const panel = new BookRoomPanel(page);
  await panel.open();
  const results = new SearchResultsPage(page);
  await panel.submit();
  await results.waitForResults();
  const api = new RoomRateApi(page.request, NGCOM_ORIGIN);
  const all: FacilityInfo[] = [];
  for (const f of await results.facilityOptions()) all.push({ ...f, rooms: await api.activeRooms(f.facilityId) });
  expect(all.length, 'the 施設 filter should offer at least one facility').toBeGreaterThan(0);
  const byName = (name: string) => {
    if (!name) return undefined;
    const f = all.find((x) => x.name === name);
    expect(f, `facility "${name}" (env override) should be offered in the 施設 filter`).toBeTruthy();
    return f;
  };
  // a facility whose rooms have a Room Type first (Test Case 9 / 11 need a type tab), then the most rooms
  const typed = (f: FacilityInfo) => Number(f.rooms.some((r) => r.roomTypeId));
  const withRooms = [...all].filter((f) => f.rooms.length > 0).sort((a, b) => typed(b) - typed(a) || b.rooms.length - a.rooms.length);
  const grid = byName(EVN292_DATA.gridFacility) ?? withRooms[0];
  expect(grid, `a facility with active rooms is needed; offered: ${all.map((f) => `${f.name} (${f.rooms.length})`).join(', ')}`).toBeTruthy();
  const other = byName(EVN292_DATA.otherFacility) ?? withRooms.find((f) => f.facilityId !== grid!.facilityId);
  const empty = byName(EVN292_DATA.emptyFacility) ?? all.find((f) => f.rooms.length === 0);
  const facilities: Facilities = { all, grid: grid!, other, empty };
  await attach('facilities (discovered)', {
    offered: all.map((f) => ({ name: f.name, activeRooms: f.rooms.map((r) => r.name) })),
    grid: grid!.name,
    other: other?.name ?? '(none)',
    empty: empty?.name ?? '(none)',
  });
  return { results, facilities };
}

/** Results page narrowed to the facility with the most rooms (discovered at runtime) */
async function openGrid(page: Page): Promise<{ results: SearchResultsPage; facility: FacilityInfo; facilities: Facilities }> {
  const { results, facilities } = await discoverFacilities(page);
  if (results.params().facilityId !== facilities.grid.facilityId) await results.selectFacility(facilities.grid.name);
  return { results, facility: facilities.grid, facilities };
}

/**
 * Test Case 5, step 1: look for a no-results combination in the existing QA data. For every facility that has rooms
 * (most rooms first): each room type tab except the first "all" tab, then each 所要時間 (longest first) with the
 * "all" tab. Stops at the first empty result. Everything is read from the page.
 */
async function findNoResultsWithExistingData(page: Page): Promise<{ results: SearchResultsPage; reached: string; tried: string[] }> {
  const { results, facilities } = await openGrid(page);
  const tried: string[] = [];
  const durations = (await results.durationGroup.getByText(/^\d+\D+$/).allInnerTexts()).map((t) => t.trim());
  const minutesOf = (label: string) => Number(label.replace(/\D+/g, ''));
  const withRooms = [facilities.grid, ...facilities.all.filter((x) => x.facilityId !== facilities.grid.facilityId && x.rooms.length > 0)];
  for (const f of withRooms) {
    if (results.params().facilityId !== f.facilityId) await results.selectFacility(f.name);
    const labels = await results.roomTypeLabels();
    for (const tab of labels.slice(1)) {
      await results.selectRoomTypeTab(tab);
      tried.push(`${f.name} + tab ${tab}`);
      if (await results.emptyState.isVisible()) return { results, reached: tried[tried.length - 1], tried };
    }
    await results.selectRoomTypeTab(labels[0]);
    for (const d of [...durations].sort((a, b) => minutesOf(b) - minutesOf(a))) {
      await results.selectDuration(minutesOf(d));
      tried.push(`${f.name} + ${d}`);
      if (await results.emptyState.isVisible()) return { results, reached: tried[tried.length - 1], tried };
    }
    await results.selectDuration(null);
  }
  return { results, reached: '', tried };
}

/** Room name -> Room Type name from the backend ('' = the room has no Room Type in Admin) */
async function backendRoomTypes(page: Page, rooms: ApiRoom[]): Promise<Map<string, string>> {
  const types = new Map<string, string>();
  for (const r of rooms) types.set(r.name, await roomTypeName(page.request, NGCOM_ORIGIN, r.roomTypeId ?? ''));
  return types;
}

/**
 * The room type tag of a card follows the backend: a room with a Room Type shows it as the second tag, a room without
 * one shows only the capacity tag. Waits for the tags (they need GET /room-types, which can arrive after the cards).
 * Returns the backend Room Type.
 */
async function expectCardRoomType(card: RoomCard, types: Map<string, string>): Promise<string> {
  const name = (await card.name.innerText()).trim();
  const expected = types.get(name);
  expect(expected, `Room "${name}" should be an active room of the facility`).toBeDefined();
  await expect(card.tags, expected ? `"${name}" should show its Room Type "${expected}"` : `"${name}" has no Room Type: only the capacity tag`).toHaveCount(expected ? 2 : 1);
  expect((await card.read()).roomType, `Room Type tag of "${name}"`).toBe(expected);
  return expected!;
}

/** Test Case 5 checks of the no-results page */
async function expectNoResultsPage(results: SearchResultsPage): Promise<void> {
  await expect(results.emptyState).toBeVisible();
  await expect(results.emptyState).toContainText(EVN292_TEXT.emptyTitle);
  await expect(results.emptyIllustration).toBeVisible();
  // A "no results" page, not an empty grid
  await expect(results.grid).toHaveCount(0);
  await expect(results.cards).toHaveCount(0);
  // Filters stay available so the user can change the search
  await expect(results.filterPanel).toBeVisible();
}

test.describe('EVN-292 [ABO] Search Results Page', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  /** Test facility prepared for an empty QA; undefined when the existing data is used */
  let testFacility: { id: string; name: string } | undefined;

  test.beforeAll(async ({ browser }, testInfo) => {
    test.setTimeout(20 * 60 * 1000);
    testFacility = await prepareSearchData(browser, testInfo.project.use, NGCOM_BOOKING_URL);
  });

  test.afterAll(async ({ browser }) => {
    test.setTimeout(3 * 60 * 1000);
    await cleanupSearchData(browser, testFacility);
  });

  test.beforeEach(async ({ page }) => {
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
  });

  // -------------------------------------------------------------------------
  // Results page
  // -------------------------------------------------------------------------

  test('1. View Search Results Page With Matching Results', async ({ page }) => {
    // the facility to search for is read from the 場所 dropdown / 施設 filter (any facility with rooms)
    const { facilities } = await discoverFacilities(page);
    const target = (EVN292_DATA.searchFacility && facilities.all.find((f) => f.name === EVN292_DATA.searchFacility)) || facilities.grid;
    // discoverFacilities left the page on the results page: go back to the booking page to search from 部屋を予約
    await page.goto(NGCOM_BOOKING_URL, { waitUntil: 'domcontentloaded' });
    const panel = new BookRoomPanel(page);
    await panel.open();
    await panel.selectFacility(target.name);
    await panel.submit();

    const results = new SearchResultsPage(page);
    await results.waitForResults();
    await expect(results.title).toHaveText(EVN292_TEXT.pageTitle);
    await expect(results.filterPanel).toBeVisible();
    await expect(results.emptyState).toBeHidden();
    await expect(results.resultsTitle).toHaveText(EVN292_TEXT.availableRooms);

    // The searched facility is pre-selected in the 施設 filter, and rooms are shown as cards
    await expect(results.facilityRadio(target.name)).toBeChecked();
    await expect(results.grid).toBeVisible();
    expect(await results.cards.count(), 'The search should return at least one room card').toBeGreaterThan(0);
    for (const card of await results.cardList()) {
      await expect(card.facility).toHaveText(target.name);
    }
  });

  test('2. Display Result Count In Available Rooms Header', async ({ page }) => {
    const { results } = await openGrid(page);
    await expect(results.resultsTitle).toHaveText(EVN292_TEXT.availableRooms);
    await expect(results.resultsCount).toHaveText(/^\s*\d+\s*件\s*$/);

    const headerCount = await results.count();
    const rendered = await results.cards.count();
    await attach('result-count', { headerCount, rendered, rooms: await results.cardNames() });
    expect(rendered, 'Header count must equal the number of rendered room cards').toBe(headerCount);
    expect(headerCount).toBeGreaterThan(0);
  });

  test('3. Display Room Information On Each Result Card', async ({ page }) => {
    const { results, facility } = await openGrid(page);
    const apiRooms = new Map(facility.rooms.map((r) => [r.name, r]));
    const types = await backendRoomTypes(page, facility.rooms);
    await attach('room types (backend)', Object.fromEntries(types));

    const cards = await results.cardList();
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const info = await card.read();
      await test.step(`Card: ${info.name}`, async () => {
        // Thumbnail: visible <img> whose alt is the room name, with a non-empty src
        await expect(card.image).toBeVisible();
        await expect(card.image).toHaveAttribute('alt', info.name);
        expect(info.imageSrc, 'Thumbnail src should not be empty').not.toBe('');
        // Capacity, room type, room name, facility
        expect(info.capacity, 'Capacity should be a positive number').toBeGreaterThan(0);
        await expectCardRoomType(card, types);
        expect(info.name).not.toBe('');
        expect(info.facility).toBe(facility.name);
        // Capacity and facility must match the backend data for this room
        const apiRoom = apiRooms.get(info.name);
        expect(apiRoom, `Room "${info.name}" should exist as an active room of ${facility.name}`).toBeTruthy();
        expect(info.capacity).toBe(apiRoom!.maximumCapacity);
        await expect(card.bookNowButton).toHaveText(EVN292_TEXT.bookNow);
      });
    }
  });

  test('4. Result Cards Show Max Three Per Row', async ({ page }) => {
    const { results } = await openGrid(page);
    const total = await results.cards.count();
    expect(total, 'the search should return at least one room').toBeGreaterThan(0);

    const rows = await results.cardsPerRow();
    await attach('cards-per-row', { viewport: page.viewportSize(), total, rows });
    // QA 2026-11-18: the ABO facilities have only 1-2 active rooms, so a second row cannot be formed.
    // With <= 3 cards they must all sit in ONE row; with more, cards must wrap after 3.
    if (total <= EVN292_DATA.maxCardsPerRow) {
      expect(rows, `${total} card(s) should fit in a single row`).toEqual([total]);
      test.info().annotations.push({ type: 'note', description: `Only ${total} room(s) on QA: wrapping after 3 cards not exercised` });
      return;
    }
    expect(rows.length, 'Cards should wrap onto more than one row').toBeGreaterThan(1);
    for (const [i, n] of rows.entries()) {
      expect(n, `Row ${i + 1} has ${n} cards`).toBeLessThanOrEqual(EVN292_DATA.maxCardsPerRow);
    }
    // Every row except the last is full (cards wrap only after 3)
    for (const n of rows.slice(0, -1)) expect(n).toBe(EVN292_DATA.maxCardsPerRow);
  });

  test('5. View No Search Results Page', async ({ page, browser }) => {
    // Agreed approach (2026-11-18, option B):
    //   1) Existing QA data first: start from a facility that has rooms and combine the filters the page really offers
    //      (room type tabs, 所要時間) until no room matches. The ABO results page has NO capacity / equipment filter.
    //   2) Only if no combination gives the no-results page (or EVN292_FORCE_FIXTURE=1): create a dedicated test room
    //      through the Admin Portal (bookable only 10:00 - 10:30), check it is shown with 指定なし and that 60分 returns
    //      the no-results page, then delete the room and set the fixture facility back to Inactive.
    //      Step 2 needs a valid Admin session (playwright/.auth/admin.json).
    test.setTimeout(15 * 60 * 1000);
    if (!EVN292_FIXTURE.force) {
      const existing = await findNoResultsWithExistingData(page);
      await attach('no-results-via (existing data)', { reached: existing.reached || '(none)', tried: existing.tried });
      if (existing.reached) {
        await expectNoResultsPage(existing.results);
        return;
      }
    }

    await withNoResultsFixture(browser, page.request, NGCOM_ORIGIN, async ({ facility, room }) => {
      const results = new SearchResultsPage(page);
      const url = `${NGCOM_BOOKING_URL}/rooms?facilityId=${facility.id}&durationId=any&tab=all`;
      // Admin changes reach ABO with a delay: reload until the new room is listed for its facility
      await expect
        .poll(
          async () => {
            await page.goto(url, { waitUntil: 'domcontentloaded' });
            await results.waitForResults().catch(() => undefined);
            return (await results.cardNames().catch(() => [] as string[])).includes(room.name);
          },
          { message: `ABO should list test room ${room.name} in ${facility.name}`, timeout: EVN292_FIXTURE.aboSyncTimeoutMs, intervals: [5000, 10000, 15000] }
        )
        .toBe(true);
      expect(results.params().facilityId).toBe(facility.id);

      await results.selectDuration(EVN292_FIXTURE.noResultMinutes);
      await attach('no-results-via (test room)', {
        facility: facility.name,
        room: room.name,
        rateWindow: EVN292_FIXTURE.rateWindow,
        duration: `${EVN292_FIXTURE.noResultMinutes} mins`,
      });
      await expectNoResultsPage(results);
    });
  });

  // -------------------------------------------------------------------------
  // Filters
  // -------------------------------------------------------------------------

  test('6. Filter Search Results By Facility', async ({ page }) => {
    const { results, facilities } = await openGrid(page);
    // every offered facility that has rooms (at least the grid facility); a single-facility QA still checks one
    const order = [facilities.other, facilities.grid].filter((f): f is FacilityInfo => !!f);
    if (!facilities.other) test.info().annotations.push({ type: 'note', description: 'Only one facility with rooms on QA: switching between facilities not exercised' });
    for (const f of order) {
      const facility = f.name;
      await test.step(`Facility: ${facility}`, async () => {
        const facilityId = await results.selectFacility(facility);
        expect(await results.cards.count(), `${facility} should return at least one room`).toBeGreaterThan(0);
        for (const card of await results.cardList()) {
          await expect(card.facility, 'Every returned room must belong to the selected facility').toHaveText(facility);
        }
        // The rooms shown are exactly the facility's active rooms that its Room Rates allow
        // for the date the page applies by default (the page always sends a date, even when none is chosen)
        await expectResultsMatchRoomRates(page, results, facilityId, `facility ${facility}`);
      });
    }
  });

  test('7. Filter Search Results By Date And Time', async ({ page }) => {
    const ymd = EVN292_DATA.testDate;
    const date = parseYmd(ymd);
    const { results, facility } = await openGrid(page);
    const facilityId = facility.facilityId;

    await results.selectDate(date, ymd);
    await expect(results.dateTrigger).toHaveText(triggerLabel(date));
    // The page must actually query with the chosen date (the picker has no time-of-day option)
    const applied = results.effectiveFilter();
    expect(applied.date && formatYmd(applied.date), 'The room query should use the selected date').toBe(ymd);

    await expectResultsMatchRoomRates(page, results, facilityId, `date ${ymd}`);
  });

  test('8. Filter Search Results By Duration', async ({ page }) => {
    const duration = EVN292_DATA.durationMinutes;
    const { results, facility } = await openGrid(page);
    const facilityId = facility.facilityId;

    await results.selectDuration(duration);
    await expect(results.durationRadio(duration)).toBeChecked();
    expect(results.effectiveFilter().durationMinutes, 'The room query should use the selected duration').toBe(duration);

    await expectResultsMatchRoomRates(page, results, facilityId, `duration ${duration} mins`);
  });


  test('9. Filter Search Results By Room Type', async ({ page }) => {
    // The room type tabs once changed the URL without filtering the rooms (QA bug, passing since 2026-12-22).
    // Tabs are read from the page (any language); the URL value is read after the click, nothing is mapped by hand.
    const { results, facility } = await openGrid(page);
    const types = await backendRoomTypes(page, facility.rooms);
    const before = await results.cardNames();
    // every card shows the Room Type the backend has for it (no tag when the room has none)
    const shownBefore = new Set<string>();
    for (const card of await results.cardList()) shownBefore.add(await expectCardRoomType(card, types));
    const labels = await results.roomTypeLabels();
    const allLabel = labels[0];
    const tabs = labels.slice(1);
    expect(tabs.length, `the results page should offer room type tabs besides "${allLabel}" (tabs: ${labels.join(', ')})`).toBeGreaterThan(0);
    // prefer a type that the shown rooms do not have: it exposes a filter that does nothing
    const type = (process.env.EVN292_ROOM_TYPE && tabs.find((t) => t === process.env.EVN292_ROOM_TYPE)) || tabs.find((t) => !shownBefore.has(t)) || tabs[0];

    const tabParam = await results.selectRoomTypeTab(type);
    expect(tabParam, `the URL "tab" value should change when "${type}" is chosen`).not.toBe('');
    const shownTypes: string[] = [];
    for (const card of await results.cardList()) shownTypes.push(await expectCardRoomType(card, types));
    await attach('room-type-filter', { tabs: labels, selected: type, tabParam, before, after: await results.cardNames(), shownTypes });

    // Either no rooms of that type (no results page), or every returned room is of that type
    // (a room without a Room Type must not be listed under a type tab)
    if (await results.emptyState.isVisible()) return;
    for (const t of shownTypes) {
      expect(t, `Every returned room must be of type "${type}"`).toBe(type);
    }
  });

  test('10. Room Type Filter Defaults To All', async ({ page }) => {
    // search a facility that has rooms: the first facility of the list can be empty
    const { facilities } = await discoverFacilities(page);
    await page.goto(NGCOM_BOOKING_URL, { waitUntil: 'domcontentloaded' });
    const panel = new BookRoomPanel(page);
    await panel.open();
    await panel.selectFacility(facilities.grid.name);
    await panel.submit();
    const results = new SearchResultsPage(page);
    await results.waitForResults();

    // the first tab is the "all" tab (すべて / All / ...): it is the only selected one on arrival
    const labels = await results.roomTypeLabels();
    expect(labels.length, 'room type tabs should be shown').toBeGreaterThan(0);
    await expect(results.selectedRoomTypeTab).toHaveCount(1);
    await expect(results.selectedRoomTypeTab, `the first tab "${labels[0]}" should be selected by default`).toHaveText(labels[0]);
    const allParam = results.params().tab;
    await attach('default-room-type', { labels, urlTab: allParam });
    // no room type is excluded before choosing one: every shown room is an active room of the facility, and every
    // room type of those rooms is shown together
    const facilityId = results.params().facilityId!;
    const all = (await new RoomRateApi(page.request, NGCOM_ORIGIN).activeRooms(facilityId)).map((r) => r.name);
    const shown = await results.cardNames();
    expect(shown.length, 'rooms are shown on arrival').toBeGreaterThan(0);
    expect(shown.filter((n) => !all.includes(n)), 'only active rooms of the facility are shown').toEqual([]);
  });

  test('11. Clear Applied Filters And Restore Full Result Set', async ({ page }) => {
    const { results } = await openGrid(page);
    // the page arrives with a default date in the URL; すべてクリア goes back to it
    const defaultDate = results.params().dateTime;

    // After clearing, the page goes back to the first facility in the list with no other filters
    const defaultFacility = await results.firstFacilityName();
    const defaultFacilityId = (await results.facilityRadio(defaultFacility).getAttribute('value'))!;

    // the "all" tab and its URL value, read before any filter is applied (language independent)
    const labels = await results.roomTypeLabels();
    const allLabel = labels[0];
    const allParam = results.params().tab;
    expect(labels.length, `a room type tab besides "${allLabel}" is needed (tabs: ${labels.join(', ')})`).toBeGreaterThan(1);

    // Apply every filter type
    await results.selectDate(parseYmd(EVN292_DATA.testDate), EVN292_DATA.testDate);
    await results.selectDuration(EVN292_DATA.durationMinutes);
    await results.selectRoomTypeTab(labels[1]);

    await results.clearAll(defaultFacilityId, defaultDate);
    await attach('url after clear', { defaultDate, url: page.url() });

    // All filters back to their defaults. The date goes back to the default date of the page (QA 2026-12-22), or is empty
    const clearedDate = results.params().dateTime;
    await expect(results.facilityRadio(defaultFacility)).toBeChecked();
    await expect(results.dateTrigger).toHaveText(clearedDate ? triggerLabel(parseYmd(clearedDate)) : EVN292_TEXT.datePlaceholder);
    await expect(results.durationRadio(null)).toBeChecked();
    const applied = results.effectiveFilter();
    expect(
      { date: applied.date && formatYmd(applied.date), durationMinutes: applied.durationMinutes },
      'Only the default date (if any) and no duration should be sent after clearing'
    ).toEqual({ date: clearedDate, durationMinutes: null });

    // ...and the full result set is shown: every active room of the default facility that is available on that date
    await expectResultsMatchRoomRates(page, results, defaultFacilityId, 'after clearing');
    expect(await results.count()).toBe(await results.cards.count());

    // The room type tab must be back on the "all" tab (it stayed on the previous type in 2026-10)
    await expect(results.selectedRoomTypeTab, `Room type should reset to "${allLabel}"`).toHaveText(allLabel);
    expect(results.params().tab, 'URL tab should be back to its value on arrival').toBe(allParam ?? 'all');
  });

  // -------------------------------------------------------------------------
  // Navigation
  // -------------------------------------------------------------------------

  test('12. Navigate From Room Card To Room Details Page', async ({ page }) => {
    const { results, facility } = await openGrid(page);
    const roomName = (await results.cards.first().getByTestId('book-room-card-room-name').innerText()).trim();

    await results.openRoomDetail(roomName);

    const detail = new RoomDetailPage(page);
    await detail.expectLoaded(roomName, facility.name);
    // The detail page belongs to that room: resourceId in the URL matches the backend
    expect(facility.rooms.find((r) => r.name === roomName)?.resourceId).toBe(detail.resourceId());
  });
});


// ---------------------------------------------------------------------------
// Room Rate assertion shared by Test Case 6 / 7 / 8
// ---------------------------------------------------------------------------

/**
 * Reads the date / duration the page actually sent to the backend, decides for every active room of the
 * facility whether its Room Rate allows them, then checks:
 *   - every room shown matches (a room whose Room Rate does not allow the filter must not appear);
 *   - every matching room is shown (none is missing).
 * Each room's Room Rate and the decision are attached to the report.
 */
async function expectResultsMatchRoomRates(page: Page, results: SearchResultsPage, facilityId: string, label: string): Promise<void> {
  const filter: EffectiveFilter = results.effectiveFilter();
  const api = new RoomRateApi(page.request, NGCOM_ORIGIN);
  const rooms: ApiRoom[] = await api.activeRooms(facilityId);
  const report: string[] = [];
  const expected: string[] = [];
  // Full Day closures on the applied date hide a room. A closure counts for a room when it is for the whole facility,
  // for the room itself, or for a room sharing a venue with it (a combined room is closed with its component room).
  // A partial-day closure leaves the rest of the day bookable, so it does not hide the room.
  const closures = filter.date ? await closuresOn(facilityId, formatYmd(filter.date)) : [];
  const venuesOf = (resourceId: string) => rooms.find((r) => r.resourceId === resourceId)?.venueIds ?? [];
  const closureOf = (room: ApiRoom) =>
    closures.find(
      (c) =>
        c.allDay &&
        (!c.room || c.room.resourceId === room.resourceId || venuesOf(c.room.resourceId).some((v) => (room.venueIds ?? []).includes(v)))
    );
  for (const room of rooms) {
    const plans = await api.ratePlans(room.resourceId);
    const closure = closureOf(room);
    const ok = matchesFilter(plans, filter) && !closure;
    if (ok) expected.push(room.name);
    const closed = closure ? `\nCLOSED ${closure.startDate} ~ ${closure.endDate} (${closure.room?.name ?? 'whole facility'})` : '';
    report.push(`${ok ? 'MATCH' : 'NO   '} ${room.name}\n${describePlans(plans) || '(no room rate)'}${closed}`);
  }
  const shown = await results.cardNames();
  const applied = `date=${filter.date ? formatYmd(filter.date) : '(none)'} duration=${filter.durationMinutes ?? '(any)'}`;
  await attach(`room-rates (${label})`, `Applied: ${applied}\n\n${report.join('\n\n')}\n\nShown: ${shown.join(', ') || '(none)'}`);

  const unexpected = shown.filter((n) => !expected.includes(n));
  const missing = expected.filter((n) => !shown.includes(n));
  expect(unexpected, `Rooms shown although their Room Rate does not allow ${applied} or they are closed that day`).toEqual([]);
  expect(missing, `Rooms whose Room Rate allows ${applied} (and not closed) but are not shown`).toEqual([]);
  if (expected.length === 0) await expect(results.emptyState).toBeVisible();
}

