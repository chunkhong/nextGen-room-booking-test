import { test, expect, Page, Locator, Response, Route } from '@playwright/test';
import { ADMIN_ORIGIN, API_BASE, API_HEADERS, PAGE_READY_TIMEOUT, escapeRegExp } from './room.helpers';
import { parseYmd } from './date';
import { EVN426_TEXT } from '../data/evn426.data';

/**
 * EVN-426 Admin Room Booking List View helpers (used by tests/EVN-426.spec.ts).
 *
 * Every selector / API below was confirmed in the read-only probe of the QA Admin Portal on 2026-10-23
 * (all non-GET requests aborted), unless the comment says "assumed":
 *   - list:   /en-us/affiliate/booking?tab=bookings, data from GET /combookingas/v1/booking-sessions?limit=50
 *             (Search adds &searchTerm=..., Refresh re-sends the same GET without reloading the page)
 *   - rows:   every cell is a button "Expand Row"; clicking a row opens dialog "Booking Information"
 *   - detail: GET /bookings/{bookingId}, /bookings/{bookingId}/orders, /bookings/{bookingId}/cancellation
 */

export const BOOKINGS_URL = `${ADMIN_ORIGIN}${EVN426_TEXT.bookingsUrlPath}`;
/** Confirmed: page size the list view requests */
export const LIST_PAGE_SIZE = '50';

export interface BookingSession {
  bookingSessionId: string;
  bookingId: string;
  bookingNumber: string;
  bookingDate: string;
  bookingStart: string;
  bookingEnd: string;
  /** Confirmed values: booked / cancelled / pending */
  status: string;
  booking: {
    createdAt: string;
    createdByName: string;
    /** Confirmed types: internal / abo-self (reserveFor = ABO number for ABO bookings) */
    subject: { type: string; reserveFor?: string; reserveForName?: string };
  };
  /** Confirmed values: free / paid / unpaid / cancelled */
  order?: { paymentStatus?: string };
  facility: { facilityId: string; name: string };
  resource: { resourceId: string; name: string };
}

export interface SessionPage {
  bookingSessions: BookingSession[];
  total: number;
}

async function parseSessions(res: { json(): Promise<any> }): Promise<SessionPage> {
  const body = await res.json();
  return { bookingSessions: body.data?.bookingSessions ?? [], total: body.total ?? body.data?.total ?? 0 };
}

/**
 * Confirmed on QA 2026-10-30: GET /booking-sessions accepts limit <= 100 (limit=101 -> HTTP 400
 * "combookingas-out-of-range" / query.limit.maximum).
 */
export const BOOKING_PAGE_LIMIT = 100;

/**
 * Upper bound for listBookingSessions (all pages together). Above it, TC1 fails with a clear message instead of
 * silently comparing against a partial list. QA had 118 bookings on 2026-10-30.
 */
export const BOOKING_LIST_LIMIT = 500;

/**
 * Read the WHOLE booking list through the same API the page uses (cookies from storageState).
 * Paging (confirmed on QA 2026-10-30): the response has `pagination.next` (an opaque cursor string) while more rows
 * exist; it is sent back as the query parameter `next` to get the following page. Other names (cursor / pageToken /
 * after) are ignored by the backend and return page 1 again. Max page size is 100 (limit=200 returns 400).
 * Stops when `next` is missing, a page is empty, or `maxRows` rows are collected; throws if a page repeats rows
 * (cursor not honoured) or if the pages still do not add up to `total` after a few re-reads.
 * Re-read (2026-12-21): right after a booking is created / cancelled, one read returned total - 1 rows (360 of 361,
 * TC8 / TC12) while a read seconds later returned every row (363 of 363) - the list and its total are not updated
 * at the same moment. So an incomplete read is retried (up to 4 times, 2 s apart) instead of failing at once.
 */
export async function listBookingSessions(page: Page, searchTerm?: string, maxRows = BOOKING_LIST_LIMIT): Promise<SessionPage> {
  const attempts: string[] = [];
  for (let attempt = 1; attempt <= 4; attempt++) {
    const read = await readAllBookingSessions(page, searchTerm, maxRows);
    if (read.bookingSessions.length >= Math.min(read.total, maxRows)) return read;
    attempts.push(`${read.bookingSessions.length}/${read.total}`);
    await page.waitForTimeout(2000);
  }
  throw new Error(`GET /booking-sessions pages never added up to the total after ${attempts.length} reads (rows/total: ${attempts.join(', ')}): the list is incomplete`);
}

/** One full read of every page of GET /booking-sessions (see listBookingSessions) */
async function readAllBookingSessions(page: Page, searchTerm: string | undefined, maxRows: number): Promise<SessionPage> {
  const base = `limit=${BOOKING_PAGE_LIMIT}${searchTerm ? `&searchTerm=${encodeURIComponent(searchTerm)}` : ''}`;
  const all: BookingSession[] = [];
  const seen = new Set<string>();
  let total = 0;
  let next: string | undefined;
  for (let pageNo = 1; ; pageNo++) {
    const query = next ? `${base}&next=${encodeURIComponent(next)}` : base;
    const res = await page.request.get(`${API_BASE}/booking-sessions?${query}`, { headers: API_HEADERS });
    if (!res.ok()) {
      throw new Error(`GET /booking-sessions (page ${pageNo}) failed: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`);
    }
    const body = await res.json();
    const rows: BookingSession[] = body.data?.bookingSessions ?? [];
    total = body.total ?? body.data?.total ?? total;
    for (const s of rows) {
      if (seen.has(s.bookingSessionId)) {
        throw new Error(`GET /booking-sessions page ${pageNo} repeats ${s.bookingNumber}: the "next" cursor was not honoured`);
      }
      seen.add(s.bookingSessionId);
      all.push(s);
    }
    next = body.pagination?.next || undefined;
    if (!next || rows.length === 0 || all.length >= Math.min(total, maxRows)) break;
  }
  return { bookingSessions: all, total };
}

export async function findSession(page: Page, bookingNumber: string): Promise<BookingSession | undefined> {
  return (await listBookingSessions(page, bookingNumber)).bookingSessions.find((s) => s.bookingNumber === bookingNumber);
}

/**
 * Matches the list request of the page.
 * searchTerm: undefined = any, null = must have no searchTerm, string = exact searchTerm.
 */
export function isListRequest(opts: { searchTerm?: string | null } = {}) {
  return (r: Response) => {
    if (r.request().method() !== 'GET') return false;
    const url = new URL(r.url());
    if (!url.pathname.endsWith('/combookingas/v1/booking-sessions')) return false;
    if (url.searchParams.get('limit') !== LIST_PAGE_SIZE) return false;
    if (opts.searchTerm === null) return !url.searchParams.has('searchTerm');
    if (typeof opts.searchTerm === 'string') return url.searchParams.get('searchTerm') === opts.searchTerm;
    return true;
  };
}

export async function readListResponse(res: Response): Promise<SessionPage> {
  expect(res.status(), `${res.url()}: ${(await res.text()).slice(0, 300)}`).toBe(200);
  return parseSessions(res);
}

export async function attach(name: string, body: unknown): Promise<void> {
  await test.info().attach(name, {
    body: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
    contentType: 'text/plain',
  });
}

/** "2026-10-26" -> "Monday, October 26, 2026" (confirmed format of "When" in the side panel) */
export function longDate(ymd: string): string {
  return parseYmd(ymd).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

export function statusLabel(status: string): string {
  return EVN426_TEXT.statusLabel[status] ?? status;
}

/** Text compare that ignores width (ＳＡＬＯＮＩ = SALONI), case and spaces */
export function normalize(s: string | undefined): string {
  return (s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

/** Does the session contain the search term in one of the fields the search box offers (ABO #, ABO name, Booking ID)? */
export function matchesSearchTerm(s: BookingSession, term: string): boolean {
  const t = normalize(term);
  return [s.bookingNumber, s.booking.subject.reserveFor, s.booking.subject.reserveForName, s.booking.createdByName]
    .map(normalize)
    .some((v) => v.includes(t));
}

// ---------------------------------------------------------------------------
// Booking list page (confirmed)
// ---------------------------------------------------------------------------

export function searchBox(page: Page): Locator {
  return page.getByRole('textbox', { name: EVN426_TEXT.searchBox });
}

export function pagination(page: Page): Locator {
  return page.getByText(/^\d+-\d+ of \d+$/);
}

export function noResults(page: Page): Locator {
  return page.getByRole('main').getByText(EVN426_TEXT.noResults);
}

/** Data rows of the booking table (every cell is a button "Expand Row"; empty separator rows are skipped) */
export function bookingRows(page: Page): Locator {
  return page
    .getByRole('main')
    .getByRole('table')
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: 'Expand Row' }) });
}

export function bookingRow(page: Page, bookingNumber: string): Locator {
  return bookingRows(page).filter({ hasText: bookingNumber });
}

/** Open the Bookings tab and return the first list response (retries like gotoRoomList when stuck on Loading) */
export async function gotoBookings(page: Page): Promise<SessionPage> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const list = page.waitForResponse(isListRequest({ searchTerm: null }), { timeout: PAGE_READY_TIMEOUT / 2 });
    if (attempt === 1) await page.goto(BOOKINGS_URL, { waitUntil: 'domcontentloaded' });
    else await page.reload({ waitUntil: 'domcontentloaded' });
    try {
      const data = await readListResponse(await list);
      await expect(pagination(page).or(noResults(page))).toBeVisible({ timeout: PAGE_READY_TIMEOUT / 2 });
      await expect(page.getByRole('button', { name: EVN426_TEXT.drawerTitle })).toBeVisible();
      return data;
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(`Bookings list did not load: ${String(lastError)}`);
}

/** Type a term and click Search; returns the list response of exactly this term */
export async function searchBookings(page: Page, term: string): Promise<SessionPage> {
  await searchBox(page).fill(term);
  const response = page.waitForResponse(isListRequest({ searchTerm: term }), { timeout: PAGE_READY_TIMEOUT });
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  return readListResponse(await response);
}

/**
 * The table shows exactly the sessions of the response (page 1).
 * Confirmed pagination behaviour (cursor based): while more pages exist, page 1 shows "1-50 of 51"
 * (loaded rows + 1); the real total ("51-70 of 70") only appears after paging to the end. So the exact total
 * is checked on the last page by expectAllPages(), not here.
 */
export async function expectTableMatches(page: Page, data: SessionPage): Promise<void> {
  if (data.bookingSessions.length === 0) {
    await expect(noResults(page)).toBeVisible();
    await expect(bookingRows(page)).toHaveCount(0);
    return;
  }
  const n = data.bookingSessions.length;
  await expect(bookingRows(page)).toHaveCount(n);
  if (data.total > n) {
    await expect(pagination(page), 'page 1 of a multi-page list').toHaveText(new RegExp(`^1-${n} of \\d+$`));
    const shown = Number((await pagination(page).innerText()).trim().split(' of ')[1]);
    expect(shown, 'page 1 label should indicate more rows than loaded').toBeGreaterThan(n);
  } else {
    await expect(pagination(page), 'single-page list shows the API total').toHaveText(`1-${n} of ${data.total}`);
  }
  await expect(bookingRows(page).first()).toContainText(data.bookingSessions[0].bookingNumber);
}

/**
 * Starting from page 1 (already shown), click "Next Page" until the last page. Each page must show the rows of its
 * own list response; the last page label must be "<from>-<total> of <total>" with the API total.
 * Returns the booking numbers of all pages in display order.
 */
export async function expectAllPages(page: Page, first: SessionPage): Promise<string[]> {
  const numbers = first.bookingSessions.map((s) => s.bookingNumber);
  const total = first.total;
  const next = page.getByRole('button', { name: 'Next Page' });
  let from = 1;
  let shownCount = first.bookingSessions.length;
  for (let guard = 0; numbers.length < total && guard < 20; guard++) {
    await expect(next, `Next Page should be enabled after ${numbers.length} of ${total} rows`).toBeEnabled();
    const res = page.waitForResponse(isListRequest(), { timeout: PAGE_READY_TIMEOUT });
    await next.click();
    const data = await readListResponse(await res);
    expect(data.bookingSessions.length, 'next page returned rows').toBeGreaterThan(0);
    from += shownCount;
    shownCount = data.bookingSessions.length;
    await expect(bookingRows(page)).toHaveCount(shownCount);
    await expect(bookingRows(page).first()).toContainText(data.bookingSessions[0].bookingNumber);
    numbers.push(...data.bookingSessions.map((s) => s.bookingNumber));
  }
  const to = from + shownCount - 1;
  expect(numbers.length, 'rows over all pages equal the API total').toBe(total);
  await expect(pagination(page), 'last page shows the real total').toHaveText(`${from}-${to} of ${total}`);
  // Not a requirement: on QA "Next Page" stays enabled on the last page (2026-10-27). Recorded only.
  if (await next.isEnabled()) {
    test.info().annotations.push({ type: 'observation', description: 'Next Page button is still enabled on the last page' });
  }
  return numbers;
}

// ---------------------------------------------------------------------------
// Booking Information side panel (confirmed)
// ---------------------------------------------------------------------------

export function infoPanel(page: Page): Locator {
  return page.getByRole('dialog').filter({ hasText: EVN426_TEXT.infoTitle });
}

/**
 * Click the row of the session and wait until the panel has loaded its data.
 * Confirmed: the panel requests GET /bookings/{id} (+ /orders); for booked bookings also /bookings/{id}/cancellation
 * (which decides whether "Cancel Booking" is enabled). For pending bookings /cancellation is not always requested
 * (Test Case 9 timed out waiting for it on QA 2026-11-17), so it is only awaited briefly.
 */
export async function openBookingInfo(page: Page, s: BookingSession): Promise<Locator> {
  const detailPath = `/combookingas/v1/bookings/${s.bookingId}`;
  const detail = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(detailPath));
  const cancellation =
    s.status === 'cancelled'
      ? Promise.resolve(null)
      : page
          .waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`${detailPath}/cancellation`), {
            timeout: 10000,
          })
          .catch(() => null);
  await bookingRow(page, s.bookingNumber).first().getByRole('button', { name: 'Expand Row' }).first().click();
  await detail;
  await cancellation;
  const panel = infoPanel(page);
  await expect(panel).toContainText('Booking ID');
  await expect(panel).toContainText(s.bookingNumber);
  return panel;
}

export async function closeBookingInfo(page: Page): Promise<void> {
  await infoPanel(page).getByRole('button', { name: 'Close' }).click();
  await expect(infoPanel(page)).toBeHidden();
}

/** Expected panel texts for a session (confirmed labels and formats) */
export function expectedPanelTexts(s: BookingSession): string[] {
  const texts = [
    s.bookingNumber,
    statusLabel(s.status),
    s.facility.name,
    s.resource.name,
    `${longDate(s.bookingDate)} • ${s.bookingStart} - ${s.bookingEnd}`,
  ];
  if (s.booking.subject.type === 'internal') texts.push(EVN426_TEXT.internalUse);
  else if (s.booking.subject.reserveFor) texts.push('ABO Number', s.booking.subject.reserveFor);
  return texts;
}

export async function expectPanelShows(panel: Locator, s: BookingSession): Promise<void> {
  for (const text of expectedPanelTexts(s)) {
    await expect(panel, `Booking Information should show "${text}"`).toContainText(new RegExp(escapeRegExp(text).replace(/\s+/g, '\\s*')));
  }
}


// ---------------------------------------------------------------------------
// Write guard: abort every non-GET /api/ request that the test did not explicitly allow
// ---------------------------------------------------------------------------

export interface WriteGuard {
  /** Non-GET requests that were aborted (unexpected writes) */
  aborted: string[];
  /** Non-GET requests that were let through */
  allowed: string[];
}

export async function guardWrites(page: Page, allow: (method: string, path: string) => boolean = () => false): Promise<WriteGuard> {
  const guard: WriteGuard = { aborted: [], allowed: [] };
  await page.route('**/api/**', async (route: Route) => {
    const r = route.request();
    const path = new URL(r.url()).pathname;
    if (r.method() === 'GET' || r.method() === 'OPTIONS' || /\/session-token$/.test(path)) return route.continue();
    if (allow(r.method(), path)) {
      guard.allowed.push(`${r.method()} ${path}`);
      return route.continue();
    }
    guard.aborted.push(`${r.method()} ${path}`);
    return route.abort();
  });
  return guard;
}

// ---------------------------------------------------------------------------
// Add Booking drawer (confirmed fields; the date picker buttons are named like "26 October 2026")
// ---------------------------------------------------------------------------

export function addBookingDrawer(page: Page): Locator {
  return page.getByRole('dialog').filter({ hasText: EVN426_TEXT.drawerTitle }).filter({ hasNotText: EVN426_TEXT.infoTitle });
}

export async function openAddBooking(page: Page): Promise<Locator> {
  await page.getByRole('main').getByRole('button', { name: EVN426_TEXT.drawerTitle }).click();
  const drawer = addBookingDrawer(page);
  await expect(drawer.getByRole('textbox', { name: 'Facility', exact: true })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  return drawer;
}

/**
 * The listbox that belongs to one dropdown of the drawer. Confirmed structure: label, button "Dropdown" wrapping the
 * textbox, then a sibling listbox "Dropdown". All listboxes of the drawer stay in the DOM (with options), so options
 * must be scoped to their own dropdown. Room options have no accessible name (text is in a <p>), so options are
 * matched by text, not by name.
 */
export function listboxOf(textbox: Locator): Locator {
  // nearest wrapper of the textbox that also contains a listbox = this dropdown's own wrapper
  return textbox.locator('xpath=ancestor::*[.//*[@role="listbox"]][1]').getByRole('listbox').first();
}

function optionByText(textbox: Locator, option: string): Locator {
  return listboxOf(textbox).getByRole('option').filter({ hasText: new RegExp(`^\\s*${escapeRegExp(option)}\\s*$`) });
}

/** Open the dropdown and return its non-empty option texts */
export async function openOptions(_drawer: Locator, textbox: Locator): Promise<string[]> {
  await textbox.click();
  const options = listboxOf(textbox).getByRole('option');
  await expect(options.filter({ hasText: /\S/ }).first()).toBeVisible();
  return (await options.allInnerTexts()).map((t) => t.trim()).filter(Boolean);
}

/**
 * Choose an option of a drawer dropdown. The options are read first, so an option that is not offered fails at once
 * with the list that IS offered (before: a silent 15 s click timeout, e.g. TC8 / TC12 on 2026-12-18 waited for the
 * room "Meeting Room Test 1" that no longer exists on QA). Options are role=option (listitem in older builds).
 */
export async function chooseOption(_drawer: Locator, textbox: Locator, option: string): Promise<void> {
  if ((await textbox.inputValue().catch(() => '')) === option) return;
  await textbox.click();
  const options = listboxOf(textbox).getByRole('option').or(listboxOf(textbox).getByRole('listitem'));
  await expect(options.filter({ hasText: /\S/ }).first(), 'the dropdown shows no option').toBeVisible();
  const target = options.filter({ hasText: new RegExp(`^\\s*${escapeRegExp(option)}\\s*$`) }).first();
  if ((await target.count()) === 0) {
    const offered = (await options.allInnerTexts()).map((t) => t.trim()).filter(Boolean);
    throw new Error(`Option "${option}" is not offered. Offered: ${offered.join(' | ') || '(none)'}`);
  }
  await target.click();
  await expect(textbox).toHaveValue(option);
}

export function facilityBox(drawer: Locator): Locator {
  return drawer.getByRole('textbox', { name: 'Facility', exact: true });
}

export function roomBox(drawer: Locator): Locator {
  return drawer.getByTestId(EVN426_TEXT.drawerRoomTestId);
}

export function bookingForBox(drawer: Locator): Locator {
  return drawer.getByRole('textbox', { name: 'Booking For', exact: true });
}

export function submitButton(drawer: Locator): Locator {
  return drawer.getByRole('button', { name: EVN426_TEXT.drawerTitle, exact: true });
}

/**
 * Select Facility, then return the Room options offered for it.
 * The list is closed again by choosing its first option (Escape could close the whole drawer). Nothing is saved.
 */
export async function roomOptionsFor(drawer: Locator, facility: string): Promise<string[]> {
  await chooseOption(drawer, facilityBox(drawer), facility);
  await expect(roomBox(drawer)).toBeEnabled();
  const options = await openOptions(drawer, roomBox(drawer));
  // the list is already open: click the option directly (clicking the textbox again would close it)
  await optionByText(roomBox(drawer), options[0]).click();
  await expect(roomBox(drawer)).toHaveValue(options[0]);
  return options;
}

export interface Selection {
  facility: string;
  room: string;
  date: string;
  start: string;
  end: string;
}

function monthName(d: Date): string {
  return d.toLocaleDateString('en-US', { month: 'long' });
}

/**
 * Pick the first enabled day in [today + daysAhead, today + daysAhead + windowDays] that has free start times
 * (the picker is moved forward with the confirmed navigation-right control), then the first free start time and the
 * first end time. The time options are read from the page (no hard-coded slot).
 * Confirmed 2026-11-17: an enabled day can still have no slot; the Start Time box then shows the placeholder
 * "No available times" (and loses its "Start Time" name) - the next enabled day is tried.
 */
export async function pickDateAndTime(
  drawer: Locator,
  daysAhead: number,
  windowDays = 30
): Promise<Omit<Selection, 'facility' | 'room'>> {
  const whenButton = drawer.getByRole('button', { name: 'When' });
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() + daysAhead);
  const until = new Date(from);
  until.setDate(until.getDate() + windowDays);
  const dayButton = (d: Date) => drawer.getByRole('button', { name: `${d.getDate()} ${monthName(d)} ${d.getFullYear()}`, exact: true });
  const apply = drawer.getByRole('button', { name: 'Apply', exact: true });
  const startBox = drawer.getByTestId('booking-side-drawer-start-time-test-id');
  const freeStart = listboxOf(startBox).getByRole('option', { disabled: false }).filter({ hasText: /\d{2}:\d{2}/ });

  await whenButton.click();
  // move the picker to the month of the first candidate day
  for (let i = 0; i < 24 && (await dayButton(from).count()) === 0; i++) await drawer.getByTestId('navigation-right').first().click();
  let picked: Date | undefined;
  const tried: string[] = [];
  for (let d = new Date(from); d <= until; d.setDate(d.getDate() + 1)) {
    if (d.getDate() === 1 && (await dayButton(d).count()) === 0) await drawer.getByTestId('navigation-right').first().click();
    const day = dayButton(d);
    if ((await day.count()) !== 1 || !(await day.isEnabled())) continue;
    // the picker closes after a day was applied: re-open it before clicking the next candidate day
    if (!(await day.isVisible())) {
      await whenButton.click();
      await expect(day).toBeVisible();
    }
    await day.click();
    if (await apply.isVisible()) await apply.click();
    await expect(whenButton).toContainText(String(d.getFullYear()));
    await startBox.click();
    if (await freeStart.first().waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)) {
      picked = new Date(d);
      break;
    }
    tried.push(d.toDateString());
    await startBox.click().catch(() => {}); // close the empty list
  }
  if (!picked) {
    throw new Error(`No bookable day with free times from ${from.toDateString()} to ${until.toDateString()} (tried: ${tried.join(', ') || 'none'})`);
  }

  await freeStart.first().click();
  const start = await startBox.inputValue();
  const endBox = drawer.getByTestId('booking-side-drawer-end-time-test-id');
  await expect(endBox).toBeEnabled();
  await endBox.click();
  await listboxOf(endBox).getByRole('option', { disabled: false }).filter({ hasText: /\d{2}:\d{2}/ }).first().click();
  const end = await endBox.inputValue();
  expect(start, 'start time').toMatch(/^\d{2}:\d{2}$/);
  expect(end, 'end time').toMatch(/^\d{2}:\d{2}$/);
  const mm = String(picked.getMonth() + 1).padStart(2, '0');
  const dd = String(picked.getDate()).padStart(2, '0');
  return { date: `${picked.getFullYear()}-${mm}-${dd}`, start, end };
}


// ---------------------------------------------------------------------------
// Create / cancel (TC8 / TC10; the created booking is cancelled by the afterEach of EVN-426.spec.ts)
// ---------------------------------------------------------------------------

/**
 * Only write allowed while creating: POST .../combookingas/v1/bookings (the endpoint the ABO Portal uses,
 * EVN-337). Assumed for the Admin Portal: if it uses another endpoint the request is aborted and listed in the report.
 */
export function isCreateBooking(method: string, path: string): boolean {
  return method === 'POST' && /\/combookingas\/v1\/bookings$/.test(path);
}

/** Only writes allowed while cancelling: non-GET on .../bookings/{bookingId}[/...] of THIS booking */
export function isCancelOf(bookingId: string) {
  return (method: string, path: string) => method !== 'GET' && path.includes(`/combookingas/v1/bookings/${bookingId}`);
}

/**
 * Fill the drawer for an Internal Use booking and submit it. Returns the new session, found through the API by
 * facility + room + date + time + internal type, created after the click (the response body is not relied on).
 */
export async function createInternalBooking(
  page: Page,
  facility: string,
  room: string,
  daysAhead: number,
  purpose: string,
  windowDays = 30
): Promise<{ session: BookingSession; selection: Selection }> {
  const drawer = await openAddBooking(page);
  await chooseOption(drawer, facilityBox(drawer), facility);
  await chooseOption(drawer, roomBox(drawer), room);
  // Room Layout * (required): pre-filled from the room on older builds; since 2026-12-21 it stays empty (e.g. for
  // Virence-Room-A-1) and Add Booking stays disabled. The testid is gone on the current build, so the field is found by
  // the testid OR its textbox name, and the first layout the room offers is chosen when it is empty.
  const layout = drawer.getByTestId(EVN426_TEXT.drawerRoomLayoutTestId).or(drawer.getByRole('textbox', { name: 'Room Layout', exact: true })).first();
  if ((await layout.count()) > 0 && (await layout.isEnabled()) && (await layout.inputValue()) === '') {
    await layout.click();
    await listboxOf(layout).getByRole('option').filter({ hasText: /\S/ }).first().click();
    await expect(layout, 'Room Layout should be filled').not.toHaveValue('');
  }
  const when = await pickDateAndTime(drawer, daysAhead, windowDays);
  await chooseOption(drawer, bookingForBox(drawer), EVN426_TEXT.internalUse);
  // fill the purpose last and check it stuck (choosing options can re-render the form)
  const purposeBox = drawer.getByRole('textbox', { name: EVN426_TEXT.bookingPurpose });
  await expect(async () => {
    await purposeBox.fill(purpose);
    await expect(purposeBox).toHaveValue(purpose, { timeout: 2000 });
  }).toPass({ timeout: 15000 });
  await expect(drawer).toContainText(EVN426_TEXT.internalSummary);
  await expect(submitButton(drawer)).toBeEnabled();

  const clickedAt = Date.now() - 60 * 1000;
  // booking numbers that exist before the click: the new booking is the one that is NOT in this list
  // (a cancelled booking on the same slot, e.g. from TC8 a few seconds earlier, must not be matched)
  const before = new Set((await listBookingSessions(page)).bookingSessions.map((s) => s.bookingNumber));
  const created = page.waitForResponse((r) => isCreateBooking(r.request().method(), new URL(r.url()).pathname), {
    timeout: PAGE_READY_TIMEOUT,
  });
  await submitButton(drawer).click();
  const res = await created;
  console.log(`[EVN-426] POST ${new URL(res.url()).pathname} -> HTTP ${res.status()}`);
  expect(res.status(), `POST /bookings: ${(await res.text()).slice(0, 500)}`).toBeLessThan(300);
  await attach('create-booking-response', `HTTP ${res.status()}\n${(await res.text()).slice(0, 2000)}`);

  const selection: Selection = { facility, room, ...when };
  let session: BookingSession | undefined;
  await expect
    .poll(
      async () => {
        session = (await listBookingSessions(page)).bookingSessions.find(
          (s) =>
            s.facility.name === facility &&
            s.resource.name === room &&
            s.bookingDate === selection.date &&
            s.bookingStart === selection.start &&
            s.booking.subject.type === 'internal' &&
            !before.has(s.bookingNumber) &&
            Date.parse(s.booking.createdAt) >= clickedAt
        );
        return session?.bookingNumber ?? '';
      },
      { message: `new Internal Use booking ${JSON.stringify(selection)} not found in GET /booking-sessions`, timeout: PAGE_READY_TIMEOUT }
    )
    .not.toBe('');
  return { session: session!, selection };
}

/**
 * Click "Cancel Booking" in the open side panel and confirm the confirmation dialog if one appears
 * (the confirm button text is assumed: EVN426_TEXT.cancelConfirmButton). Returns the texts of the dialogs seen.
 */
export async function cancelFromPanel(page: Page, panel: Locator): Promise<string[]> {
  const seen: string[] = [];
  // log every write the cancel flow sends, with its HTTP status
  const onResponse = (r: Response) => {
    if (r.request().method() !== 'GET' && /\/combookingas\/v1\/bookings\//.test(r.url())) {
      const line = `${r.request().method()} ${new URL(r.url()).pathname} -> HTTP ${r.status()}`;
      seen.push(line);
      console.log(`[EVN-426] ${line}`);
    }
  };
  page.on('response', onResponse);
  await expect(panel.getByRole('button', { name: EVN426_TEXT.cancelBooking })).toBeEnabled();
  await panel.getByRole('button', { name: EVN426_TEXT.cancelBooking }).click();
  const confirmDialog = page
    .getByRole('dialog')
    .filter({ hasNotText: EVN426_TEXT.infoTitle })
    .filter({ has: page.getByRole('button', { name: EVN426_TEXT.cancelConfirmButton }) });
  if (await confirmDialog.first().waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)) {
    seen.push((await confirmDialog.first().innerText()).trim());
    await confirmDialog.first().getByRole('button', { name: EVN426_TEXT.cancelConfirmButton }).last().click();
  }
  // give the cancel request time to be answered before the listener is removed
  await expect.poll(() => seen.some((s) => /-> HTTP \d+/.test(s)), { timeout: 20000 }).toBe(true).catch(() => {});
  page.off('response', onResponse);
  return seen;
}

/** Poll the API until the session has the expected status */
export async function expectSessionStatus(page: Page, bookingNumber: string, status: string): Promise<BookingSession> {
  let s: BookingSession | undefined;
  await expect
    .poll(async () => (s = await findSession(page, bookingNumber))?.status, {
      message: `${bookingNumber} should become "${status}" in GET /booking-sessions`,
      timeout: PAGE_READY_TIMEOUT,
    })
    .toBe(status);
  return s!;
}

