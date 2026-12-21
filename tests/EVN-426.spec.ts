import { test, expect, Page } from '@playwright/test';
import { listRooms, roomNames, escapeRegExp, RoomData, ADMIN_ORIGIN, CreatedData, createRoomViaUi } from './helpers/room.helpers';
import { AdminFacilityApi } from './helpers/facilityApi';
import {
  BookingSession,
  SessionPage,
  attach,
  gotoBookings,
  searchBookings,
  searchBox,
  pagination,
  noResults,
  bookingRows,
  bookingRow,
  expectTableMatches,
  expectAllPages,
  isListRequest,
  readListResponse,
  listBookingSessions,
  matchesSearchTerm,
  openBookingInfo,
  infoPanel,
  closeBookingInfo,
  expectPanelShows,
  guardWrites,
  WriteGuard,
  openAddBooking,
  openOptions,
  chooseOption,
  facilityBox,
  roomBox,
  bookingForBox,
  roomOptionsFor,
  pickDateAndTime,
  isCreateBooking,
  isCancelOf,
  createInternalBooking,
  cancelFromPanel,
  expectSessionStatus,
  findSession,
  BOOKING_LIST_LIMIT,
} from './helpers/bookingList';
import { EVN426_DATA, EVN426_TEXT, EVN426_BLOCKED } from './data/evn426.data';
import { API_BASE, API_HEADERS, NGCOM_BOOKING_URL, withAboPortal } from './helpers/room.helpers';
import { reportCleanupNeeded, cleanupResources } from './helpers/cleanup';
import { createPaidBooking, cancelOwnBooking } from './helpers/aboBooking';
import { AboBasePage } from './pages/AboBasePage';

/**
 * EVN-426: Desktop - [Admin] Room Booking List View (Test Cases 1-12 of the 13 Confluence scenarios;
 *   Test Case 13 "Reopen Closed Status Room Slot from Information Panel" was removed on request)
 *
 * Project: chromium-admin (reuses the Admin session from tests/admin.setup.ts). No credentials in this file.
 * Environment: ADMIN_ORIGIN from FACILITY_BOOKING_URL (QA: admin-qa.jp-preprod.ngcom.amway.net).
 * Selectors / APIs: confirmed in a read-only probe of the QA page on 2026-10-23, see tests/helpers/bookingList.ts.
 *   Items marked "assumed" in tests/data/evn426.data.ts were NOT seen on QA; a test using them fails with an
 *   "ASSUMED" message instead of passing silently.
 *
 * QA data:
 *   - Read-only tests (TC1-TC5, TC9, TC12): every non-GET /api/ request is aborted and the test asserts none happened.
 *   - TC8 / TC10 (always run, no switch): each creates ONE free Internal Use booking (Booking Purpose
 *     "AUTO-EVN426-...") on a room resolved at runtime (resolveBookingRoom: active room of an active facility with a
 *     weekday Room Rate; EVN426_FACILITY / EVN426_ROOM are preferences only); only POST /bookings and writes on that booking
 *     are let through. afterEach cancels whatever is still active; failures are reported as "CLEANUP NEEDED".
 *   - TC6 / TC7 need the "Another ABO" option (not on QA) -> skipped at runtime as BLOCKED.
 *   - Never automated: Place Order confirmation (TC7), refunds (TC11).
 */

/** A room the booking tests can use (resolved at runtime, nothing hard-coded) */
interface BookingRoom {
  facility: string;
  room: string;
  roomId: string;
}

/** Active facilities (Admin API, all pages) */
async function activeFacilityNames(page: Page): Promise<Map<string, string>> {
  const byName = new Map<string, string>();
  let next: string | undefined;
  for (let i = 0; i < 20; i++) {
    const res = await page.request.get(`${API_BASE}/facilities?status=active&limit=100${next ? `&next=${encodeURIComponent(next)}` : ''}`, { headers: API_HEADERS });
    if (!res.ok()) throw new Error(`GET /facilities failed: HTTP ${res.status()}`);
    const body = await res.json();
    const rows: { facilityId: string; name: string; status: string }[] = body.data?.facilities ?? [];
    for (const f of rows) if (f.status === 'active') byName.set(f.name, f.facilityId);
    next = body.pagination?.next || undefined;
    if (!next || rows.length === 0) break;
  }
  return byName;
}

/** Number of weekday Room Rate plans of a room (a room without rates has no bookable start time) */
async function weekdayRatePlans(page: Page, roomId: string): Promise<number> {
  const res = await page.request.get(`${API_BASE}/resources/${roomId}/rate-plans`, { headers: API_HEADERS });
  if (!res.ok()) return 0;
  const plans: { applies?: { type?: string } }[] = (await res.json()).data?.ratePlans ?? [];
  return plans.filter((p) => p.applies?.type === 'weekdays').length;
}

/**
 * Usable single rooms: active, in an active facility, with at least one weekday Room Rate. The preferred
 * facility / room (env) come first, then the API order. `exclude` keeps rooms apart (TC11 must not use the TC8 room).
 */
async function usableRooms(page: Page, exclude: string[] = [], prefer = { facility: '', room: '' }): Promise<BookingRoom[]> {
  const facilities = await activeFacilityNames(page);
  const rooms = (await listRooms(page)).filter(
    (r) => r.status === 'active' && r.type === 'single-room' && !!r.facility?.name && facilities.has(r.facility.name) && !exclude.includes(r.resourceId)
  );
  const rank = (r: RoomData) => (r.facility?.name === prefer.facility ? 0 : 2) + (roomNames(r).includes(prefer.room) ? 0 : 1);
  const out: BookingRoom[] = [];
  for (const r of [...rooms].sort((a, b) => rank(a) - rank(b))) {
    if ((await weekdayRatePlans(page, r.resourceId)) === 0) continue;
    out.push({ facility: r.facility!.name, room: roomNames(r)[0], roomId: r.resourceId });
    if (out.length >= 3) break;
  }
  return out;
}

/** TC1 / TC8 / TC10 / TC12 room (EVN426_FACILITY / EVN426_ROOM are preferences only) */
async function resolveBookingRoom(page: Page): Promise<BookingRoom> {
  const [room] = await usableRooms(page, [], { facility: EVN426_DATA.facilityName, room: EVN426_DATA.roomName });
  if (!room) throw new Error('No active room with a weekday Room Rate in an active facility on QA');
  if (EVN426_DATA.roomName && room.room !== EVN426_DATA.roomName) {
    test.info().annotations.push({ type: 'data', description: `EVN426_ROOM "${EVN426_DATA.roomName}" is not usable, used "${room.room}"` });
  }
  await attach('booking-room', room);
  return room;
}

test.describe('EVN-426 [Admin] Room Booking List View', () => {
  test.describe.configure({ timeout: 5 * 60 * 1000 });

  /** Bookings created by the current test that still have to be cancelled */
  let toCleanUp: BookingSession[] = [];
  /** TC11: paid ABO test bookings (by 予約ID) to cancel on the ABO Portal if the Admin cancel did not happen */
  let paidToCleanUp: string[] = [];
  /** TC5: temporary rooms / facilities created because QA had fewer than 2 facilities with active rooms */
  let tempRooms: CreatedData = { roomIds: [], combinedIds: [] };
  let tempFacilityIds: { id: string; name: string }[] = [];

  test.beforeAll(async ({ browser }, testInfo) => {
    // Leftovers of an interrupted run: active Internal Use bookings created by TC8 / TC10 (purpose "AUTO-EVN426-...").
    // The list has no purpose field, so candidates are the internal bookings on the test room; the purpose is read
    // from GET /bookings/{id} and only AUTO-EVN426- ones are cancelled (same UI flow as afterEach, verified).
    const context = await browser.newContext(testInfo.project.use);
    const page = await context.newPage();
    try {
      // the leftover check needs the test room; when none is usable the check is skipped (each test reports why)
      const target = await resolveBookingRoom(page).catch(() => undefined);
      const candidates = (await listBookingSessions(page)).bookingSessions.filter(
        (s) =>
          !!target &&
          s.status !== 'cancelled' &&
          s.booking.subject.type === 'internal' &&
          s.facility.name === target.facility &&
          s.resource.name === target.room
      );
      for (const s of candidates) {
        const res = await page.request.get(`${API_BASE}/bookings/${s.bookingId}`, { headers: API_HEADERS });
        const purpose: string = res.ok() ? (await res.json()).data?.bookingSessions?.[0]?.activity?.bookingPurpose ?? '' : '';
        if (!purpose.startsWith(`${EVN426_DATA.purposePrefix}-`)) continue;
        console.log(`[EVN-426] leftover ${s.bookingNumber} (${purpose}): cancelling`);
        await cancelSession(page, s);
      }
    } catch (e) {
      console.log(`[EVN-426] leftover check failed: ${String(e).slice(0, 200)}`);
    } finally {
      await context.close();
    }
  });

  test.beforeEach(() => {
    toCleanUp = [];
    paidToCleanUp = [];
    tempRooms = { roomIds: [], combinedIds: [] };
    tempFacilityIds = [];
  });

  /** Cancel one booking through the Booking Information panel and verify; never throws (reports CLEANUP NEEDED) */
  async function cancelSession(page: Page, s: BookingSession): Promise<void> {
    try {
      const current = await findSession(page, s.bookingNumber);
      if (!current || current.status === 'cancelled') return;
      // only writes on THIS booking are let through during cleanup
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await guardWrites(page, isCancelOf(s.bookingId));
      await gotoBookings(page);
      await searchBookings(page, s.bookingNumber);
      const panel = await openBookingInfo(page, current);
      await cancelFromPanel(page, panel);
      await expectSessionStatus(page, s.bookingNumber, 'cancelled');
      console.log(`[EVN-426] cleanup: cancelled ${s.bookingNumber}`);
    } catch (e) {
      const msg = `${s.bookingNumber} (${s.facility.name} / ${s.resource.name} ${s.bookingDate} ${s.bookingStart}) not cancelled: ${String(e).slice(0, 300)}`;
      reportCleanupNeeded('EVN-426', msg);
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    }
  }

  test.afterEach(async ({ page, browser }) => {
    // TC5: temporary rooms first (deleted, verified), then their temporary facilities (QA cannot delete facilities:
    // retire() tries DELETE, then deactivates). Never fails the test; problems are reported as CLEANUP NEEDED.
    if (tempRooms.roomIds.length || tempFacilityIds.length) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await cleanupResources('EVN-426', page.request, API_BASE, API_HEADERS,
        tempRooms.roomIds.map((id) => ({ path: `/resources/${id}`, label: `temporary Room ${id}` })));
      const api = new AdminFacilityApi(page.request, ADMIN_ORIGIN);
      for (const f of tempFacilityIds) {
        const r = await api.retire(f.id);
        if (!r.ok) reportCleanupNeeded('EVN-426', `temporary Facility ${f.name} (${f.id}): ${r.detail}`);
        else console.log(`[EVN-426] temporary Facility ${f.name}: ${r.detail}`);
      }
    }
    // TC11: a paid test booking that is still active is cancelled as the ABO (the way MyBookings / Room 15 clean up)
    for (const bookingNumber of paidToCleanUp) {
      const s = await findSession(page, bookingNumber).catch(() => undefined);
      if (s && s.status === 'cancelled') continue;
      await withAboPortal(browser, async (abo) => {
        const r = await cancelOwnBooking(abo, new URL(NGCOM_BOOKING_URL).origin, bookingNumber);
        if (r.cancelled) console.log(`[EVN-426] cleanup: paid test booking ${bookingNumber} ${r.detail}`);
        else reportCleanupNeeded('EVN-426', `paid test booking ${bookingNumber} not cancelled: ${r.detail}`);
      }).catch((e) => reportCleanupNeeded('EVN-426', `paid test booking ${bookingNumber} cleanup failed: ${String(e).slice(0, 300)}`));
    }
    if (toCleanUp.length === 0) return;
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    for (const s of toCleanUp) await cancelSession(page, s);
  });

  /** Assert a read-only test did not try to write (aborted requests are listed in the report) */
  async function expectNoWrites(guard: WriteGuard): Promise<void> {
    await attach('aborted-write-requests', guard.aborted);
    expect(guard.aborted, 'read-only test: the page must not send any write request').toEqual([]);
  }

  async function tickFilters(page: Page, testIds: string[]): Promise<void> {
    await page.getByRole('main').getByRole('button', { name: 'Filters', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog).toBeVisible();
    // soft: a missing option is reported, but the rest of the filter flow still runs
    for (const option of EVN426_TEXT.filterOptions) {
      await expect.soft(dialog, `the Filters dialog should offer "${option}"`).toContainText(option);
    }
    const apply = page.getByTestId(EVN426_TEXT.filterApplyTestId);
    const anyTicked = (await dialog.locator('[data-testid^="booking-filter-option-"]:checked').count()) > 0;
    if (!anyTicked) await expect(apply, 'Apply stays disabled until an option is ticked').toBeDisabled();
    for (const id of testIds) await dialog.getByTestId(id).check({ force: true });
    await expect(apply).toBeEnabled();
    await apply.click();
    await expect(dialog).toBeHidden();
  }

  /**
   * Choose a value of a ticked filter. Confirmed (Facility): after Apply the toolbar shows a multi-select
   * textbox "Facilities" with a list of checkboxes named "<icon> <facility name>".
   * The control of "Booking For" is assumed to have the same structure (name from EVN426_TEXT.filterControl).
   */
  async function chooseFilterValue(page: Page, control: string, value: string): Promise<void> {
    const main = page.getByRole('main');
    const box = main.getByRole('textbox', { name: control, exact: true });
    await expect(box, `filter control "${control}" should appear in the toolbar after Apply`).toBeVisible();
    const option = main.getByRole('checkbox', { name: new RegExp(`(^|\\s)${escapeRegExp(value)}$`) });
    if (!(await option.isVisible())) await box.click();
    // the checkbox list is a scroll container; the input itself is visually hidden (styled label), so click via DOM event
    await option.dispatchEvent('click');
    await expect(option).toBeChecked();
  }

  async function searchWithFilters(page: Page): Promise<SessionPage> {
    const res = page.waitForResponse(isListRequest());
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    return readListResponse(await res);
  }

  async function expectRowsOnly(page: Page, expected: BookingSession[], texts: string[]): Promise<void> {
    const shown = Math.min(expected.length, 50);
    await expect(bookingRows(page)).toHaveCount(shown);
    for (const row of await bookingRows(page).allInnerTexts()) {
      for (const t of texts) expect(row, `every row should match the filter "${t}"`).toContain(t);
    }
    // Pagination label (confirmed with the team as the intended design): while a next page exists the label shows
    // "rows so far + 1" ("1-50 of 51", next page "51-100 of 101"), not the real total; only the last page shows the
    // real total. So page 1 shows "1-50 of 51" when there are more than 50 matches, else "1-n of n".
    const label = expected.length > shown ? `1-${shown} of ${shown + 1}` : `1-${shown} of ${expected.length}`;
    await expect(pagination(page), `pagination for ${expected.length} matching bookings`).toHaveText(label);
  }

  // -------------------------------------------------------------------------
  // TC1 - TC4: list view (read-only)
  // -------------------------------------------------------------------------

  test('Test Case 1: Filter and Search the Booking Order List', async ({ page }) => {
    // Expected results come from the API, not from the page: listBookingSessions reads all pages (100 per request)
    const all = await listBookingSessions(page);
    expect(all.total, `more than ${BOOKING_LIST_LIMIT} bookings: raise BOOKING_LIST_LIMIT in tests/helpers/bookingList.ts`).toBeLessThanOrEqual(BOOKING_LIST_LIMIT);
    expect(all.bookingSessions.length, 'the API list should contain every booking').toBe(all.total);
    const target = await resolveBookingRoom(page);
    const facility = target.facility;
    let sessions = all.bookingSessions;
    const internalOn = (list: BookingSession[]) => list.filter((s) => s.facility.name === facility && s.booking.subject.type === 'internal');
    if (internalOn(sessions).length === 0) {
      // no Internal Use booking on the facility: create ONE free Internal Use booking as test data
      // (only POST /bookings is let through; cancelled again in afterEach), then re-read the expected lists.
      const createGuard = await guardWrites(page, isCreateBooking);
      await gotoBookings(page);
      const { session } = await createInternalBooking(
        page, facility, target.room, EVN426_DATA.daysAhead, `${EVN426_DATA.purposePrefix}-TC1-${Date.now()}`, EVN426_DATA.windowDays
      );
      toCleanUp.push(session);
      console.log(`[EVN-426] TC1 created ${session.bookingNumber} as filter test data`);
      expect(createGuard.aborted, 'unexpected writes while creating the TC1 test booking').toEqual([]);
      await page.unrouteAll({ behavior: 'wait' });
      sessions = (await listBookingSessions(page)).bookingSessions;
    }
    const byFacility = sessions.filter((s) => s.facility.name === facility);
    const combined = internalOn(sessions);
    await attach('expected-from-api', { facility, byFacility: byFacility.length, facilityAndInternal: combined.length });
    expect(combined.length, `an Internal Use booking on "${facility}" is needed for the combined filter`).toBeGreaterThan(0);

    // from here on the test is read-only
    const guard = await guardWrites(page);
    await gotoBookings(page);
    // single filter: Facility
    await tickFilters(page, [EVN426_TEXT.filterOptionTestId.facility]);
    await chooseFilterValue(page, EVN426_TEXT.filterControl.facility, facility);
    await searchWithFilters(page);
    await expectRowsOnly(page, byFacility, [facility]);

    // combined filters: Facility + Booking For = Internal Use
    await tickFilters(page, [EVN426_TEXT.filterOptionTestId.bookingFor]);
    await chooseFilterValue(page, EVN426_TEXT.filterControl.bookingFor, EVN426_TEXT.internalUse);
    await searchWithFilters(page);
    await expectRowsOnly(page, combined, [facility, EVN426_TEXT.internalUse]);

    // "Booking Time" was removed / hidden on purpose by the frontend (confirmed with the team): not offered any more
    await page.getByRole('main').getByRole('button', { name: 'Filters', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog).toBeVisible();
    await expect(dialog, 'the Filters dialog no longer offers "Booking Time"').not.toContainText('Booking Time');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expectNoWrites(guard);
  });

  test('Test Case 2: Filter and Search the Booking Order List With No Results', async ({ page }) => {
    const guard = await guardWrites(page);
    const first = await gotoBookings(page);
    const abo = first.bookingSessions.find((s) => s.booking.subject.type !== 'internal' && s.booking.subject.reserveFor);
    const any = first.bookingSessions[0];
    expect(any, 'the booking list should not be empty').toBeTruthy();
    expect(abo, 'page 1 should contain an ABO booking to search for').toBeTruthy();

    // ABO Name: QA 2026-11-17 - the search finds the full-width Latin name (e.g. "ＳＹＬＶＡＮ　ＷＥＮＤＥＬＬ") but
    // returns NO rows for a kanji name (e.g. "美美智 美美智", also not for "美美智") -> known bug, reported.
    // Both kinds of names on page 1 are searched; a kanji name without results fails the test (soft, so every
    // other search step still runs).
    const names = [...new Set(first.bookingSessions.map((s) => s.booking.subject.reserveForName).filter((n): n is string => !!n))];
    expect(names.length, 'page 1 should contain an ABO name to search for').toBeGreaterThan(0);

    const terms: { field: string; term: string }[] = [
      { field: 'Booking ID', term: any.bookingNumber },
      { field: 'ABO #', term: abo!.booking.subject.reserveFor! },
      ...names.map((n) => ({ field: 'ABO Name', term: n })),
    ];
    for (const { field, term } of terms) {
      await test.step(`search by ${field}: ${term}`, async () => {
        expect(term, `${field} of the sample booking`).not.toBe('');
        const data = await searchBookings(page, term);
        if (field === 'ABO Name' && data.bookingSessions.length === 0) {
          expect.soft(data.bookingSessions.length, `BUG: search by ABO Name "${term}" returns no bookings`).toBeGreaterThan(0);
          return;
        }
        expect(data.bookingSessions.length, `search by ${field} "${term}" should find bookings`).toBeGreaterThan(0);
        for (const s of data.bookingSessions) {
          expect(matchesSearchTerm(s, term), `${s.bookingNumber} does not contain "${term}"`).toBe(true);
        }
        if (field === 'Booking ID') expect(data.bookingSessions.map((s) => s.bookingNumber)).toEqual([term]);
        await expectTableMatches(page, data);
      });
    }

    await test.step('search with no match shows the empty state', async () => {
      const data = await searchBookings(page, `ZZ-EVN426-NONE-${Date.now()}`);
      expect(data.bookingSessions).toEqual([]);
      await expect(noResults(page)).toBeVisible();
      await expect(page.getByRole('main')).toContainText('Please try refining your search terms or filters.');
      await expect(bookingRows(page)).toHaveCount(0);
    });

    await test.step('Reset restores the full list', async () => {
      const res = page.waitForResponse(isListRequest({ searchTerm: null }));
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      const data = await readListResponse(await res);
      await expect(searchBox(page)).toHaveValue('');
      await expectTableMatches(page, data);
    });
    await expectNoWrites(guard);
  });


  test('Test Case 3: Refresh the Booking Order List', async ({ page }) => {
    const guard = await guardWrites(page);
    await gotoBookings(page);
    // Proof of "no full page reload": a window marker survives and the main frame does not navigate
    await page.evaluate(() => ((window as unknown as Record<string, number>).__evn426Marker = 426));
    let navigations = 0;
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) navigations++;
    });

    const res = page.waitForResponse(isListRequest({ searchTerm: null }));
    await page.getByRole('main').getByRole('button', { name: /Refresh/ }).click();
    const data = await readListResponse(await res);

    expect(navigations, 'Refresh must not navigate the page').toBe(0);
    expect(
      await page.evaluate(() => (window as unknown as Record<string, number>).__evn426Marker),
      'window state lost: the page was fully reloaded'
    ).toBe(426);
    await expectTableMatches(page, data);
    // page through the refreshed list: the last page shows the real total, and all rows equal the backend list
    const shown = await expectAllPages(page, data);
    const backend = await listBookingSessions(page);
    await attach('refresh-totals', { refreshedTotal: data.total, backendTotal: backend.total, rowsOverAllPages: shown.length });
    expect(data.total, 'refreshed total equals the current backend total').toBe(backend.total);
    expect([...shown].sort(), 'rows over all pages equal the backend list').toEqual(
      backend.bookingSessions.map((s) => s.bookingNumber).sort()
    );
    await expectNoWrites(guard);
  });

  test('Test Case 4: Toggle Between List View and Calendar View', async ({ page }) => {
    const guard = await guardWrites(page);
    await gotoBookings(page);
    // Confirmed 2026-11-17: the List / Calendar toggle is rendered (two icons), but marked aria-disabled="true" on QA;
    // clicking the calendar icon keeps the list view.
    const toggle = page.getByTestId(EVN426_TEXT.viewToggleTestId);
    await expect(toggle, 'the List / Calendar view toggle should be shown next to the search box').toBeVisible();
    const items = toggle.locator('li');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0).locator('.fa-list'), 'first toggle = list view').toHaveCount(1);
    await expect(items.nth(1).locator('.fa-calendar-day'), 'second toggle = calendar view').toHaveCount(1);
    await expect(items.nth(0), 'list view is selected by default').toHaveClass(/active-tab/);
    await attach('view-toggle-aria-disabled', (await toggle.getAttribute('aria-disabled')) ?? '(none)');

    await expect(toggle, 'the view toggle should be enabled').not.toHaveAttribute('aria-disabled', 'true');
    await items.nth(1).click();
    await expect(items.nth(1), 'calendar view becomes active').toHaveClass(/active-tab/);
    await items.nth(0).click();
    await expect(items.nth(0), 'list view becomes active again').toHaveClass(/active-tab/);
    await expect(pagination(page).or(noResults(page))).toBeVisible();
    await expectNoWrites(guard);
  });

  // -------------------------------------------------------------------------
  // TC5 - TC8: Add Booking drawer
  // -------------------------------------------------------------------------

  test('Test Case 5: Restrict the Room Selection to the Chosen Facility', async ({ page }) => {
    // Expected rooms come from GET /resources (active single / combined rooms of each facility). Two different
    // facilities with active rooms are taken from the API; missing ones are created first (writes only during setup).
    const { facility, other } = await ensureTwoFacilitiesWithRooms(page);
    const guard = await guardWrites(page);
    const rooms = (await listRooms(page)).filter((r) => r.status === 'active');
    // the page collapses repeated spaces in names (API "Virence  Audi Pack A 土日祝" is shown as "Virence Audi Pack A 土日祝"),
    // so names from the API and from the page are compared with whitespace normalised
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
    const namesOf = (name: string) => rooms.filter((r) => r.facility?.name === name).flatMap((r) => roomNames(r)).map(norm);
    const expected = namesOf(facility);
    const otherRooms = namesOf(other).filter((n) => !expected.includes(n));
    await attach('rooms-from-api', { [facility]: expected, [other]: otherRooms });
    expect(expected.length, `"${facility}" needs active rooms`).toBeGreaterThan(0);
    expect(otherRooms.length, `"${other}" needs active rooms that ${facility} does not have`).toBeGreaterThan(0);

    await gotoBookings(page);
    const drawer = await openAddBooking(page);
    await expect(roomBox(drawer), 'Room is disabled until a Facility is chosen').toBeDisabled();

    const shown = (await roomOptionsFor(drawer, facility)).map(norm);
    await attach('room-options-shown', shown);
    expect(shown.length).toBeGreaterThan(0);
    for (const name of shown) expect(expected, `"${name}" is not a room of ${facility}`).toContain(name);
    for (const name of otherRooms) expect(shown, `room of ${other} must not be offered`).not.toContain(name);

    // switching the facility replaces the list
    const shownOther = (await roomOptionsFor(drawer, other)).map(norm);
    for (const name of shownOther) expect(namesOf(other), `"${name}" is not a room of ${other}`).toContain(name);
    for (const name of expected.filter((n) => !namesOf(other).includes(n))) {
      expect(shownOther, `room of ${facility} must not be offered for ${other}`).not.toContain(name);
    }
    await drawer.getByRole('button', { name: 'Cancel', exact: true }).last().click();
    await expectNoWrites(guard);
  });


  /**
   * TC5: two different active facilities that each have active rooms ("create only what is missing"):
   *   - >= 2 such facilities in GET /resources: the first two (only facilities the Add Booking dropdown offers);
   *   - 1: it is kept, one temporary Facility + one active Room are created as the other one;
   *   - 0: two temporary Facilities, each with one active Room.
   * Temporary data is named `${EVN426_DATA.tempPrefix}-{timestamp}-{n}` and registered for afterEach cleanup right
   * after creation. Rooms are created through the Admin Add Room page (createRoomViaUi, same flow as Room Management).
   */
  async function ensureTwoFacilitiesWithRooms(page: Page): Promise<{ facility: string; other: string }> {
    const active = await activeFacilityNames(page);
    const withRooms: string[] = [];
    for (const r of (await listRooms(page)).filter((x) => x.status === 'active')) {
      const name = r.facility?.name;
      if (name && active.has(name) && !withRooms.includes(name)) withRooms.push(name);
    }
    // only facilities the Add Booking drawer offers can be tested
    await gotoBookings(page);
    const drawer = await openAddBooking(page);
    const offered = await openOptions(drawer, facilityBox(drawer));
    await drawer.getByRole('button', { name: 'Cancel', exact: true }).last().click();
    const chosen = withRooms.filter((n) => offered.includes(n)).slice(0, 2);
    const api = new AdminFacilityApi(page.request, ADMIN_ORIGIN);
    const t = EVN426_DATA.tempFacility;
    while (chosen.length < 2) {
      const name = `${EVN426_DATA.tempPrefix}-${Date.now()}-${chosen.length + 1}`;
      const res = await api.create({
        name,
        description: t.description,
        contactNo: t.contactNo,
        address: { ...t.address },
        operationHours: t.operationHours.map((h) => ({ ...h, days: [...h.days] })),
        facilityMap: t.facilityMap,
      });
      if (!res.ok) throw new Error(`creating temporary Facility ${name} failed: ${res.detail}`);
      tempFacilityIds.push({ id: res.facilityId, name });
      await expect
        .poll(async () => (await activeFacilityNames(page)).has(name), { message: `temporary Facility ${name} should be active`, timeout: 60000 })
        .toBe(true);
      const room = await createRoomViaUi(page, tempRooms, { facilityName: name, nameLabel: 'EVN426' });
      expect(room.facilityName, `the temporary room must be created in ${name}`).toBe(name);
      chosen.push(name);
    }
    await attach('tc5-facilities', { withActiveRooms: withRooms, offeredByDrawer: offered, chosen, created: tempFacilityIds });
    return { facility: chosen[0], other: chosen[1] };
  }

  /** Open the drawer for the test facility / room and return the Booking For options (nothing is saved) */
  async function bookingForOptions(page: Page) {
    const target = await resolveBookingRoom(page);
    await gotoBookings(page);
    const drawer = await openAddBooking(page);
    await chooseOption(drawer, facilityBox(drawer), target.facility);
    await chooseOption(drawer, roomBox(drawer), target.room);
    const options = await openOptions(drawer, bookingForBox(drawer));
    await attach('booking-for-options', options);
    return { drawer, options };
  }

  test('Test Case 6: Create a Booking on Behalf of Another ABO', async ({ page }) => {
    const guard = await guardWrites(page);
    const { options } = await bookingForOptions(page);
    await expectNoWrites(guard);
    // Confirmed 2026-11-17: "Booking For" is a read-only dropdown whose only option is "Internal Use"
    expect(options, `${EVN426_BLOCKED.anotherAbo} Options seen: ${options.join(', ')}`).toContain(EVN426_TEXT.anotherAbo);
    expect(EVN426_DATA.anotherAboNumber, EVN426_BLOCKED.aboNumber).not.toBe('');
    // The option exists but the "Another ABO" create flow (checkout via commerce) has never been seen on QA.
    throw new Error('"Another ABO" is now offered on QA: confirm the checkout flow (TC7) before automating creation.');
  });

  test('Test Case 7: Proceed to Checkout and Review the Booking Summary', async ({ page }) => {
    const guard = await guardWrites(page);
    const { drawer, options } = await bookingForOptions(page);
    await expectNoWrites(guard);
    expect(options, `${EVN426_BLOCKED.anotherAbo} Options seen: ${options.join(', ')}`).toContain(EVN426_TEXT.anotherAbo);
    expect(EVN426_DATA.anotherAboNumber, EVN426_BLOCKED.aboNumber).not.toBe('');
    // Summary check only; every write stays aborted, so neither checkout processing nor Place Order is triggered.
    await chooseOption(drawer, bookingForBox(drawer), EVN426_TEXT.anotherAbo);
    const when = await pickDateAndTime(drawer, EVN426_DATA.daysAhead, EVN426_DATA.windowDays);
    await drawer.getByRole('textbox', { name: EVN426_TEXT.bookingPurpose }).fill(`${EVN426_DATA.purposePrefix}-TC7`);
    await drawer.getByRole('textbox', { name: EVN426_TEXT.aboNumberField }).fill(EVN426_DATA.anotherAboNumber);
    await expect(drawer, 'summary shows the chosen time').toContainText(`${when.start}-${when.end}`);
    await expect(drawer.getByRole('button', { name: EVN426_TEXT.continueToCheckout })).toBeEnabled();
    await expectNoWrites(guard);
    // Place Order is never confirmed (it creates a real commerce order / payment)
    test.info().annotations.push({ type: 'note', description: EVN426_BLOCKED.placeOrder });
  });

  test('Test Case 8: Create an Internal Use Booking', async ({ page }) => {
    const target = await resolveBookingRoom(page);
    const guard = await guardWrites(page, isCreateBooking);
    await gotoBookings(page);
    const purpose = `${EVN426_DATA.purposePrefix}-TC8-${Date.now()}`;
    const { session, selection } = await createInternalBooking(
      page, target.facility, target.room, EVN426_DATA.daysAhead, purpose, EVN426_DATA.windowDays
    );
    toCleanUp.push(session);
    console.log(`[EVN-426] TC8 created ${session.bookingNumber} (${JSON.stringify(selection)})`);
    await attach('created-booking', session);
    await expect(page.getByRole('dialog').filter({ hasText: EVN426_TEXT.bookingPurpose })).toBeHidden();

    // saved record: Internal Use, no ABO linked, free, booked
    expect(session.booking.subject.type).toBe('internal');
    expect(session.order?.paymentStatus).toBe('free');
    expect(session.status).toBe('booked');

    // list + side panel
    await searchBookings(page, session.bookingNumber);
    await expect(bookingRow(page, session.bookingNumber)).toContainText(EVN426_TEXT.internalUse);
    const panel = await openBookingInfo(page, session);
    await expectPanelShows(panel, session);
    await expect(panel).toContainText(purpose);
    await expect(panel).not.toContainText('ABO Number');
    await expect(panel).toContainText(/Total\s*FREE/);
    expect(guard.aborted, 'unexpected writes').toEqual([]);
    await attach('allowed-writes', guard.allowed);
  });


  // -------------------------------------------------------------------------
  // TC9 - TC12: Booking Information side panel
  // -------------------------------------------------------------------------

  test('Test Case 9: View Booking Information from the Order List', async ({ page }) => {
    const guard = await guardWrites(page);
    const data = await gotoBookings(page);
    // one Internal Use and one ABO booking from page 1 (any status) - values compared against the API record
    const samples = [
      data.bookingSessions.find((s) => s.booking.subject.type === 'internal'),
      data.bookingSessions.find((s) => s.booking.subject.type !== 'internal'),
    ].filter((s): s is BookingSession => !!s);
    expect(samples.length, 'the booking list should not be empty').toBeGreaterThan(0);

    for (const s of samples) {
      await test.step(`${s.bookingNumber} (${s.booking.subject.type})`, async () => {
        const panel = await openBookingInfo(page, s);
        await expectPanelShows(panel, s);
        await closeBookingInfo(page);
      });
    }
    await expectNoWrites(guard);
  });

  test('Test Case 10: Cancel a Booking from the Booking Information Panel', async ({ page }) => {
    // Only a booking created by this test is cancelled (never an existing user booking)
    const target = await resolveBookingRoom(page);
    const guard = await guardWrites(page, isCreateBooking);
    await gotoBookings(page);
    const { session } = await createInternalBooking(
      page, target.facility, target.room, EVN426_DATA.daysAhead, `${EVN426_DATA.purposePrefix}-TC10-${Date.now()}`, EVN426_DATA.windowDays
    );
    toCleanUp.push(session);
    console.log(`[EVN-426] TC10 created ${session.bookingNumber}`);

    await page.unrouteAll({ behavior: 'wait' });
    const cancelGuard = await guardWrites(page, isCancelOf(session.bookingId));
    await gotoBookings(page);
    await searchBookings(page, session.bookingNumber);
    const panel = await openBookingInfo(page, session);
    const dialogs = await cancelFromPanel(page, panel);
    await attach('cancel-confirmation-dialogs', dialogs.length ? dialogs : '(no confirmation dialog appeared)');

    const cancelled = await expectSessionStatus(page, session.bookingNumber, 'cancelled');
    expect(cancelGuard.allowed.length, 'a cancel request for this booking was sent').toBeGreaterThan(0);
    expect([...guard.aborted, ...cancelGuard.aborted], 'unexpected writes').toEqual([]);
    await attach('allowed-writes', [...guard.allowed, ...cancelGuard.allowed]);

    // the UI shows the system's cancelled label after re-reading the list
    await gotoBookings(page);
    await searchBookings(page, session.bookingNumber);
    await expect(bookingRow(page, session.bookingNumber)).toContainText(EVN426_TEXT.statusLabel.cancelled);
    const after = await openBookingInfo(page, cancelled);
    await expect(after).toContainText(EVN426_TEXT.statusLabel.cancelled);
    await expect(after.getByRole('button', { name: EVN426_TEXT.cancelBooking })).toHaveCount(0);
  });

  test('Test Case 11: Trigger Refund Processing on a Cancelled Booking', async ({ page, browser }) => {
    // Approved by the user (2026-11-17): real payment + refund on QA, ONLY on a booking made by this test.
    // 1) As the ABO test account (NGCOM_USERNAME, address55@gmail.com) book and pay one slot (Room 15/18 flow).
    // 2) In the Admin Portal cancel exactly that booking with "Cancel Booking" (only writes on it are let through).
    // 3) Check in the Booking Information panel that it is cancelled and the refund amount is shown.
    test.setTimeout(10 * 60 * 1000);
    // a usable room other than the Internal Use test room (so the paid booking never blocks TC8 / TC10 slots);
    // EVN426_PAID_ROOM is a preference only
    const internal = await resolveBookingRoom(page);
    const [paid] = await usableRooms(page, [internal.roomId], { facility: EVN426_DATA.facilityName, room: EVN426_DATA.paidRoomName });
    expect(paid, 'a second active room with a weekday Room Rate (other than the Internal Use test room) is needed').toBeTruthy();
    await attach('paid-room', paid);
    const roomRef = { id: paid!.roomId, name: paid!.room };

    // 1) paid ABO test booking (registered for cleanup before paying)
    let bookingNumber = '';
    await withAboPortal(browser, async (abo) => {
      await AboBasePage.dismissConsentOverlay(abo);
      const created = await createPaidBooking(abo, {
        origin: new URL(NGCOM_BOOKING_URL).origin,
        bookingUrl: NGCOM_BOOKING_URL,
        roomId: roomRef.id,
        offsetDays: EVN426_DATA.paidOffsetDays,
        purpose: `${EVN426_DATA.purposePrefix}-TC11-${Date.now()}`,
        cvv: EVN426_DATA.cvv,
        slotCount: 1,
        acceptPaidWithoutThankYou: true,
        onCheckout: (ids) => {
          bookingNumber = ids.bookingNumber;
          paidToCleanUp.push(ids.bookingNumber);
        },
      });
      console.log(`[EVN-426] TC11 paid test booking ${created.bookingNumber} (${created.slot}) on ${roomRef.name}`);
      await attach('paid-test-booking', created);
    });

    // the Admin list must show it as booked + paid before it is cancelled
    let session: BookingSession | undefined;
    await expect
      .poll(async () => {
        session = await findSession(page, bookingNumber);
        return session ? `${session.status}/${session.order?.paymentStatus}` : 'not listed';
      }, { message: `${bookingNumber} should be booked + paid in the Admin list`, timeout: 120000, intervals: [5000] })
      .toBe('booked/paid');

    // 2) cancel it from the Admin panel; only writes on THIS booking are let through
    const guard = await guardWrites(page, isCancelOf(session!.bookingId));
    await gotoBookings(page);
    await searchBookings(page, bookingNumber);
    const before = await page.request.get(`${API_BASE}/bookings/${session!.bookingId}/cancellation`, { headers: API_HEADERS });
    const quote = before.ok() ? (await before.json()).data : undefined;
    await attach('cancellation-quote-before', quote ?? `HTTP ${before.status()}`);
    const panel = await openBookingInfo(page, session!);
    await expect(panel).toContainText(EVN426_TEXT.statusLabel.booked);
    // The button state comes from GET /bookings/{id}/cancellation. Right after paying it was seen disabled for 10 s
    // (QA 2026-11-17, V1794908631024) while the user sees it enabled manually: re-open the panel until the
    // cancellation answer has arrived and the button is enabled (max 2 min); every observed state is attached.
    const states: string[] = [];
    const cancelButton = () => infoPanel(page).getByRole('button', { name: EVN426_TEXT.cancelBooking });
    await expect
      .poll(
        async () => {
          if (await cancelButton().isEnabled().catch(() => false)) return 'enabled';
          await closeBookingInfo(page).catch(() => {});
          const answer = page
            .waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/bookings/${session!.bookingId}/cancellation`), { timeout: 20000 })
            .then(async (r) => `HTTP ${r.status()} ${(await r.text()).slice(0, 200)}`)
            .catch(() => 'no /cancellation request');
          await bookingRow(page, bookingNumber).first().getByRole('button', { name: 'Expand Row' }).first().click();
          const got = await answer;
          await page.waitForTimeout(1000);
          const enabled = await cancelButton().isEnabled().catch(() => false);
          states.push(`${new Date().toISOString()} ${enabled ? 'enabled' : 'disabled'} | ${got}`);
          return enabled ? 'enabled' : 'disabled';
        },
        { message: 'Cancel Booking should become enabled for the paid test booking', timeout: 120000, intervals: [5000] }
      )
      .toBe('enabled')
      .finally(() => attach('cancel-button-states', states));
    const dialogs = await cancelFromPanel(page, infoPanel(page));
    await attach('cancel-flow', dialogs);
    const cancelled = await expectSessionStatus(page, bookingNumber, 'cancelled');
    expect(guard.allowed.length, 'a cancel request for the test booking was sent').toBeGreaterThan(0);
    expect(guard.aborted, 'no write on any other booking').toEqual([]);

    // 3) Booking Information panel after the cancellation: status + refund amount
    await page.unrouteAll({ behavior: 'wait' });
    await gotoBookings(page);
    await searchBookings(page, bookingNumber);
    await expect(bookingRow(page, bookingNumber)).toContainText(EVN426_TEXT.statusLabel.cancelled);
    const after = await openBookingInfo(page, cancelled);
    await attach('panel-after-cancel', (await after.innerText()).replace(/\s+/g, ' '));
    await expect(after, 'the panel shows the cancelled status').toContainText(EVN426_TEXT.statusLabel.cancelled);
    await expect(after.getByRole('button', { name: EVN426_TEXT.cancelBooking })).toHaveCount(0);
    expect(cancelled.order?.paymentStatus, 'payment status after the Admin cancel').toMatch(EVN426_TEXT.refundedPaymentStatus);
    await expect(after, 'the panel shows a refund').toContainText(EVN426_TEXT.refundLabel);
    if (quote?.refund?.price !== undefined) {
      const amount = Number(quote.refund.price).toLocaleString('en-US');
      await expect(after, `the panel shows the refund amount ${amount} (cancellation quote before cancelling)`).toContainText(amount);
    }
  });

  test('Test Case 12: Prevent Cancellation of an Already Cancelled or Completed Booking', async ({ page }) => {
    // QA 2026-11-17 has no cancelled booking: create one free Internal Use booking, cancel it, then check that the
    // cancelled booking can no longer be cancelled ("Completed" has no status of its own on QA; not assumed).
    const target = await resolveBookingRoom(page);
    const createGuard = await guardWrites(page, isCreateBooking);
    await gotoBookings(page);
    const { session } = await createInternalBooking(
      page, target.facility, target.room, EVN426_DATA.daysAhead, `${EVN426_DATA.purposePrefix}-TC12-${Date.now()}`, EVN426_DATA.windowDays
    );
    toCleanUp.push(session);
    console.log(`[EVN-426] TC12 created ${session.bookingNumber}`);
    await page.unrouteAll({ behavior: 'wait' });
    const cancelGuard = await guardWrites(page, isCancelOf(session.bookingId));
    await gotoBookings(page);
    await searchBookings(page, session.bookingNumber);
    await cancelFromPanel(page, await openBookingInfo(page, session));
    const cancelled = await expectSessionStatus(page, session.bookingNumber, 'cancelled');
    expect([...createGuard.aborted, ...cancelGuard.aborted], 'unexpected writes').toEqual([]);

    // from here on: read-only
    await page.unrouteAll({ behavior: 'wait' });
    const guard = await guardWrites(page);
    await gotoBookings(page);
    await searchBookings(page, cancelled.bookingNumber);
    const before = await findSession(page, cancelled.bookingNumber);
    const panel = await openBookingInfo(page, cancelled);
    await expect(panel).toContainText(EVN426_TEXT.statusLabel.cancelled);
    const cancelButton = panel.getByRole('button', { name: EVN426_TEXT.cancelBooking });
    // blocked = button absent or disabled (confirmed: absent for cancelled bookings on 2026-10-23)
    if ((await cancelButton.count()) > 0) await expect(cancelButton).toBeDisabled();
    await attach('cancel-button-count', await cancelButton.count());
    await closeBookingInfo(page);

    expect(await findSession(page, cancelled.bookingNumber), 'booking data must not change').toEqual(before);
    await expectNoWrites(guard);
  });
});

