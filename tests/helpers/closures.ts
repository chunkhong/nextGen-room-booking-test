import { test, expect, Page, Locator, Response, Route } from '@playwright/test';
import {
  ADMIN_ORIGIN, API_BASE, API_HEADERS, PAGE_READY_TIMEOUT, escapeRegExp, listRooms, roomNames, RoomData, CreatedData, createRoomViaUi,
  getAllPages,
} from './room.helpers';
import { formatYmd, parseYmd } from './date';
import { listBookingSessions, listboxOf } from './bookingList';
import { AdminFacilityApi } from './facilityApi';
import { cleanupResources, reportCleanupNeeded } from './cleanup';
import { EVN479_DATA, EVN479_TEXT } from '../data/evn479.data';

/**
 * EVN-479 Admin Closures helpers (used by tests/EVN-479.spec.ts).
 *
 * Confirmed in the read-only probe of QA on 2026-10-27 (non-GET requests aborted):
 *   - list:   /en-us/affiliate/booking?tab=closures, data from GET /combookingas/v1/closures (all pages, `next` cursor)
 *             (Search filters on the client: no extra request; Refresh re-sends the GET without navigation)
 *   - rows:   cells are buttons "Expand Row"; row click opens dialog "Closure Information" (Delete / Edit);
 *             "..." menu: Edit / View Bookings / Delete; delete dialog "Delete Closure" (Cancel / Confirm)
 *   - drawer: testid closure-side-drawer; Facility / Room dropdowns; When date-range picker (Apply);
 *             checkbox "All day" (checked by default) -> unchecked shows Start Time / End Time; Reason; Save
 *   - while filling, the drawer sends POST /closures/validates {facilityId, resourceId?, startDate, endDate, allDay}
 *   - slots:  GET /resources/{id}/slots?date=YYYY-MM-DD -> timeline[{startTime, status, bookable}]
 */

export const CLOSURES_URL = `${ADMIN_ORIGIN}${EVN479_TEXT.urlPath}`;

export interface Closure {
  closureId: string;
  facility: { facilityId: string; name: string };
  room: { resourceId: string; name: string } | null;
  startDate: string;
  endDate: string;
  reason?: string;
  creator?: { id: string; name: string };
  createdAt: string;
  hasActiveBookings: boolean;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
}

export interface Slot {
  startTime: string;
  status: string;
  bookable: boolean;
}

export async function attach(name: string, body: unknown): Promise<void> {
  await test.info().attach(name, {
    body: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
    contentType: 'text/plain',
  });
}

/** Every closure (all pages of GET /closures; before 2026-12-22 only the first 100 were read) */
export async function listClosures(page: Page): Promise<Closure[]> {
  return getAllPages<Closure>(page.request, '/closures', 'closures');
}

export async function findClosureByReason(page: Page, reason: string): Promise<Closure | undefined> {
  return (await listClosures(page)).find((c) => c.reason === reason);
}

/** GET /resources/{id}/slots for one day (confirmed). An empty timeline = room not bookable that day. */
export async function getSlots(page: Page, resourceId: string, date: string): Promise<Slot[]> {
  const res = await page.request.get(`${API_BASE}/resources/${resourceId}/slots?date=${date}`, { headers: API_HEADERS });
  if (!res.ok()) throw new Error(`GET slots ${resourceId} ${date}: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`);
  return (await res.json()).data?.timeline ?? [];
}

/** Slots between start (incl.) and end (excl.); all slots when no range */
export function slotsIn(slots: Slot[], start?: string, end?: string): Slot[] {
  return slots.filter((s) => (!start || s.startTime >= start) && (!end || s.startTime < end));
}

/**
 * "Blocked" = not bookable. The status value used for closed slots is not confirmed, so the check is
 * bookable === false and the statuses are attached to the report.
 */
export async function expectBlocked(page: Page, resourceId: string, date: string, start?: string, end?: string): Promise<Slot[]> {
  let slots: Slot[] = [];
  await expect
    .poll(
      async () => {
        slots = slotsIn(await getSlots(page, resourceId, date), start, end);
        return slots.length > 0 && slots.every((s) => !s.bookable);
      },
      { message: `slots of ${resourceId} on ${date} ${start ?? ''}-${end ?? ''} should all be blocked`, timeout: PAGE_READY_TIMEOUT }
    )
    .toBe(true);
  return slots;
}

export async function activeRoomsOf(page: Page, facilityName: string): Promise<RoomData[]> {
  return (await listRooms(page)).filter((r) => r.status === 'active' && r.facility?.name === facilityName);
}

export async function roomId(page: Page, facilityName: string, roomName: string): Promise<string> {
  const room = (await activeRoomsOf(page, facilityName)).find((r) => roomNames(r).includes(roomName));
  if (!room) throw new Error(`Active room "${roomName}" not found in facility "${facilityName}"`);
  return room.resourceId;
}

// ---------------------------------------------------------------------------
// Test data resolved at runtime (no hard-coded facility / room names)
// ---------------------------------------------------------------------------

export interface ClosureRoom {
  id: string;
  name: string;
}

export interface ClosureTarget {
  facility: string;
  facilityId: string;
  /** active single rooms with bookable slots ahead (rooms[0] = the room of the single-room tests) */
  rooms: ClosureRoom[];
  /** how the target was found: existing data or created by this run */
  source: 'existing' | 'created';
  /** first day of `freeDays` consecutive free days of rooms[0] (only when freeDays was requested) */
  freeStart?: string;
}

/** Temporary data created by resolveClosureTarget, removed by cleanupClosureData */
export interface CreatedClosureData {
  rooms: CreatedData;
  facilities: { id: string; name: string }[];
}

export function emptyClosureData(): CreatedClosureData {
  return { rooms: { roomIds: [], combinedIds: [] }, facilities: [] };
}

/** Active facilities of the Admin API (all pages), name -> id */
async function activeFacilities(page: Page): Promise<Map<string, string>> {
  const byName = new Map<string, string>();
  let next: string | undefined;
  for (let i = 0; i < 20; i++) {
    const res = await page.request.get(`${API_BASE}/facilities?status=active&limit=100${next ? `&next=${encodeURIComponent(next)}` : ''}`, { headers: API_HEADERS });
    if (!res.ok()) throw new Error(`GET /facilities failed: HTTP ${res.status()} ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    const rows: { facilityId: string; name: string; status: string }[] = body.data?.facilities ?? [];
    for (const f of rows) if (f.status === 'active') byName.set(f.name, f.facilityId);
    next = body.pagination?.next || undefined;
    if (!next || rows.length === 0) break;
  }
  return byName;
}

/** true when the room has at least one bookable slot on one of a few sample days in the closure search window */
async function hasBookableDays(page: Page, roomId: string): Promise<boolean> {
  for (const offset of [0, 1, 2, 3, 4, 7, 14]) {
    const slots = await getSlots(page, roomId, todayPlus(EVN479_DATA.daysAhead + offset)).catch(() => [] as Slot[]);
    if (slots.some((s) => s.bookable)) return true;
  }
  return false;
}

/**
 * Options of resolveClosureTarget.
 *   minRooms:  rooms the facility needs (TC4 closes the whole facility: 2)
 *   freeDays:  > 0 = the first room must have that many CONSECUTIVE free days (no booking, no closure, bookable
 *              slots) in the search window - TC5 needs EVN479_DATA.rangeDays. The free range is returned as freeStart.
 */
export interface TargetOptions {
  minRooms?: number;
  freeDays?: number;
}

/**
 * Facility + rooms for the closure tests, resolved at runtime ("use existing first, create only what is missing"):
 *   1. active facilities, each with its active single rooms that have bookable slots in the search window
 *      (a room without a Room Rate has no slots, so a closure on it cannot be checked);
 *   2. the first facility with >= minRooms such rooms is used (EVN479_FACILITY is only a preference, tried first);
 *      with freeDays, a room only counts as the main room (rooms[0]) when findFreeRange finds `freeDays` consecutive
 *      free days for it - a room that is bookable but full / closed on every candidate range is skipped;
 *   3. none: a temporary Facility "${EVN479_DATA.tempPrefix}-Facility-<timestamp>" is created through the Admin API,
 *      with minRooms rooms (Add Room page, Room Rate on every day, so every future day is free). Everything created is
 *      pushed to `created` right away, so cleanupClosureData removes it even if the test fails later.
 */
export async function resolveClosureTarget(page: Page, opts: TargetOptions, created: CreatedClosureData): Promise<ClosureTarget> {
  const minRooms = opts.minRooms ?? 1;
  const freeDays = opts.freeDays ?? 0;
  const facilities = await activeFacilities(page);
  const singles = (await listRooms(page)).filter(
    (r) => r.status === 'active' && r.type === 'single-room' && !!r.facility?.name && facilities.has(r.facility.name)
  );
  const byFacility = new Map<string, RoomData[]>();
  for (const r of singles) byFacility.set(r.facility!.name, [...(byFacility.get(r.facility!.name) ?? []), r]);
  const preferred = EVN479_DATA.facilityName;
  const order = [...byFacility.keys()].sort((a, b) => Number(b === preferred) - Number(a === preferred));
  const checked: Record<string, string> = {};
  for (const name of order) {
    const usable: ClosureRoom[] = [];
    let freeStart: string | undefined;
    for (const r of byFacility.get(name)!) {
      if (usable.length >= Math.max(minRooms, 2)) break;
      if (!(await hasBookableDays(page, r.resourceId))) continue;
      const room = { id: r.resourceId, name: roomNames(r)[0] };
      // the main room must have the consecutive free days the test needs (checked once per facility)
      if (freeDays > 0 && !freeStart) {
        freeStart = await findFreeRange(page, name, [room.id], EVN479_DATA.daysAhead, EVN479_DATA.searchWindowDays, freeDays);
        if (!freeStart) {
          checked[`${name} / ${room.name}`] = `no ${freeDays} consecutive free days`;
          continue;
        }
        usable.unshift(room);
      } else usable.push(room);
    }
    checked[name] = `${usable.length} bookable of ${byFacility.get(name)!.length} active${freeDays ? `, free range ${freeStart ?? 'none'}` : ''}`;
    if (usable.length >= minRooms && (freeDays === 0 || freeStart)) {
      const target: ClosureTarget = { facility: name, facilityId: facilities.get(name)!, rooms: usable, source: 'existing', freeStart };
      await attach('closure-target', { minRooms, freeDays, target, checked });
      return target;
    }
  }

  // no existing facility qualifies: temporary facility + rooms
  const api = new AdminFacilityApi(page.request, ADMIN_ORIGIN);
  const t = EVN479_DATA.tempFacility;
  const stamp = Date.now();
  const facilityName = `${EVN479_DATA.tempPrefix}-Facility-${stamp}`;
  const res = await api.create({
    name: facilityName,
    description: t.description,
    contactNo: t.contactNo,
    address: { ...t.address },
    operationHours: t.operationHours.map((h) => ({ ...h, days: [...h.days] })),
    facilityMap: t.facilityMap,
  });
  if (!res.ok) throw new Error(`no facility with ${minRooms} bookable active room(s)${freeDays ? ` and ${freeDays} consecutive free days` : ''} (${JSON.stringify(checked)}) and creating ${facilityName} failed: ${res.detail}`);
  created.facilities.push({ id: res.facilityId, name: facilityName });
  await expect
    .poll(async () => (await activeFacilities(page)).has(facilityName), { message: `${facilityName} should be active`, timeout: PAGE_READY_TIMEOUT })
    .toBe(true);
  const everyDay = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
  const rooms: ClosureRoom[] = [];
  for (let n = 1; n <= minRooms; n++) {
    const room = await createRoomViaUi(page, created.rooms, { facilityName, nameLabel: `${EVN479_DATA.tempRoomLabel}-${stamp}`, rateDays: everyDay });
    expect(room.facilityName, `temporary room must be created in ${facilityName}`).toBe(facilityName);
    rooms.push({ id: room.id, name: room.name });
  }
  // a brand-new room has no booking and no closure: every day with slots is free; the range is still checked
  const freeStart = freeDays > 0
    ? await findFreeRange(page, facilityName, [rooms[0].id], EVN479_DATA.daysAhead, EVN479_DATA.searchWindowDays, freeDays)
    : undefined;
  const target: ClosureTarget = { facility: facilityName, facilityId: res.facilityId, rooms, source: 'created', freeStart };
  await attach('closure-target', { minRooms, freeDays, target, checked });
  return target;
}

/** Delete the temporary rooms (verified) and retire the temporary facilities. Never throws. */
export async function cleanupClosureData(page: Page, created: CreatedClosureData): Promise<void> {
  if (created.rooms.roomIds.length) {
    await cleanupResources('EVN-479', page.request, API_BASE, API_HEADERS,
      created.rooms.roomIds.map((id) => ({ path: `/resources/${id}`, label: `temporary Room ${id}` })));
  }
  const api = new AdminFacilityApi(page.request, ADMIN_ORIGIN);
  for (const f of created.facilities) {
    const r = await api.retire(f.id);
    if (!r.ok) reportCleanupNeeded('EVN-479', `temporary Facility ${f.name} (${f.id}): ${r.detail}`);
    else console.log(`[EVN-479] temporary Facility ${f.name}: ${r.detail}`);
  }
}

export function addDays(ymd: string, days: number): string {
  const d = parseYmd(ymd);
  d.setDate(d.getDate() + days);
  return formatYmd(d);
}

export function todayPlus(days: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return formatYmd(d);
}

function overlaps(c: Closure, from: string, to: string): boolean {
  return c.startDate <= to && c.endDate >= from;
}

/**
 * First date range [start, start + length - 1] from today + daysAhead on which every given room has bookable slots,
 * no booking session and no overlapping closure (facility-wide or for the room). undefined if none in the window.
 */
export async function findFreeRange(
  page: Page,
  facilityName: string,
  resourceIds: string[],
  daysAhead: number,
  windowDays: number,
  length = 1,
  /** true: rooms with no slots at all that day (e.g. no room rate) are ignored instead of disqualifying the day */
  ignoreUnbookableRooms = false,
  /** minimum number of rooms that must be bookable on every day of the range (TC4 needs 2) */
  minBookableRooms = 1
): Promise<string | undefined> {
  const closures = (await listClosures(page)).filter((c) => c.facility.name === facilityName);
  const sessions = (await listBookingSessions(page)).bookingSessions.filter((s) => s.status !== 'cancelled');
  for (let offset = 0; offset < windowDays; offset++) {
    const start = todayPlus(daysAhead + offset);
    const end = addDays(start, length - 1);
    if (closures.some((c) => overlaps(c, start, end) && (!c.room || resourceIds.includes(c.room.resourceId)))) continue;
    if (sessions.some((s) => resourceIds.includes(s.resource.resourceId) && s.bookingDate >= start && s.bookingDate <= end)) continue;
    let ok = true;
    for (let i = 0; ok && i < length; i++) {
      let bookableRooms = 0;
      for (const id of resourceIds) {
        const slots = await getSlots(page, id, addDays(start, i));
        if (slots.some((s) => s.bookable)) bookableRooms++;
        else if (!(ignoreUnbookableRooms && slots.length === 0)) ok = false;
      }
      if (bookableRooms < minBookableRooms) ok = false;
    }
    if (ok) return start;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Write guard (same idea as EVN-426 guardWrites): abort every non-GET /api/ request not explicitly allowed
// ---------------------------------------------------------------------------

export interface WriteGuard {
  aborted: string[];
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

/** Confirmed: the drawer validates the selection with POST /closures/validates (a check, nothing is saved) */
export function isValidate(method: string, path: string): boolean {
  return method === 'POST' && path.endsWith('/combookingas/v1/closures/validates');
}

/** Assumed: Save sends POST /closures. Any other write is aborted and listed in the report. */
export function isCreateClosure(method: string, path: string): boolean {
  return method === 'POST' && path.endsWith('/combookingas/v1/closures');
}

export function isDeleteOf(closureId: string) {
  return (method: string, path: string) => method === 'DELETE' && path.endsWith(`/combookingas/v1/closures/${closureId}`);
}


// ---------------------------------------------------------------------------
// Closure list page (confirmed)
// ---------------------------------------------------------------------------

export function isClosureList(r: Response): boolean {
  return r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/combookingas/v1/closures');
}

export function searchBox(page: Page): Locator {
  return page.getByRole('textbox', { name: EVN479_TEXT.searchBox });
}

export function pagination(page: Page): Locator {
  return page.getByText(/^\d+-\d+ of \d+$/);
}

export function closureRows(page: Page): Locator {
  return page.getByRole('main').getByRole('table').getByRole('row').filter({ has: page.getByRole('button', { name: '...' }) });
}

export function closureRow(page: Page, reason: string): Locator {
  return closureRows(page).filter({ hasText: reason });
}

export async function gotoClosures(page: Page): Promise<Closure[]> {
  const res = page.waitForResponse(isClosureList, { timeout: PAGE_READY_TIMEOUT });
  await page.goto(CLOSURES_URL, { waitUntil: 'domcontentloaded' });
  const r = await res;
  // read the body right away: when the same page was already open, the old response body can be gone after the
  // next navigation ("No resource with given identifier found", QA 2026-11-18)
  const text = await r.text().catch(() => '');
  expect(r.status(), `GET /closures: ${text.slice(0, 300)}`).toBe(200);
  await expect(pagination(page).or(page.getByText('No Results Available'))).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  await expect(page.getByRole('main').getByRole('button', { name: EVN479_TEXT.addClosure })).toBeVisible();
  if (text) return JSON.parse(text).data?.closures ?? [];
  return listClosures(page);
}

/** Confirmed: Search filters the loaded list on the client (no request is sent) */
export async function searchClosures(page: Page, term: string): Promise<void> {
  await searchBox(page).fill(term);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
}

/**
 * Separator of the Closure Date / Closure Time columns. Confirmed 2026-12-22: the list shows the full-width wave dash
 * "〜" (U+301C) with no spaces, e.g. "09:30〜22:00" and "2026-12-24〜2026-12-31" (it was " - " before).
 */
export const RANGE_SEPARATOR = '\u301C';

/** "Closure Date" column (confirmed formats: "2026-12-25" / "2026-12-24〜2026-12-31") */
export function dateLabel(c: Pick<Closure, 'startDate' | 'endDate'>): string {
  return c.startDate === c.endDate ? c.startDate : `${c.startDate}${RANGE_SEPARATOR}${c.endDate}`;
}

/** "Closure Time" column (confirmed: "Full Day" / "09:30〜22:00") */
export function timeLabel(c: Pick<Closure, 'allDay' | 'startTime' | 'endTime'>): string {
  return c.allDay ? EVN479_TEXT.fullDay : `${c.startTime}${RANGE_SEPARATOR}${c.endTime}`;
}

/** The row of a closure (found by its unique reason) shows facility, room ("-" = whole facility), date and time */
export async function expectRowShows(page: Page, c: Closure): Promise<void> {
  const row = closureRow(page, c.reason ?? '');
  await expect(row).toHaveCount(1);
  const cells = (await row.getByRole('cell').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  await attach(`row-${c.reason}`, cells);
  expect(cells[0], 'Facility').toBe(c.facility.name);
  expect(cells[1], 'Room').toBe(c.room?.name ?? '-');
  expect(cells[2], 'Closure Date').toBe(dateLabel(c));
  expect(cells[3], 'Closure Time').toBe(timeLabel(c));
}


// ---------------------------------------------------------------------------
// Add Closure drawer (confirmed)
// ---------------------------------------------------------------------------

export function closureDrawer(page: Page): Locator {
  return page.getByRole('dialog').filter({ has: page.getByTestId(EVN479_TEXT.drawerTestId) });
}

export function facilityBox(drawer: Locator): Locator {
  return drawer.getByTestId(EVN479_TEXT.facilityTestId);
}

export function roomBox(drawer: Locator): Locator {
  return drawer.getByTestId(EVN479_TEXT.roomTestId);
}

export function allDayBox(drawer: Locator): Locator {
  return drawer.getByRole('checkbox', { name: EVN479_TEXT.allDay });
}

export async function openAddClosure(page: Page): Promise<Locator> {
  await page.getByRole('main').getByRole('button', { name: EVN479_TEXT.addClosure }).click();
  const drawer = closureDrawer(page);
  await expect(facilityBox(drawer)).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  return drawer;
}

/**
 * Choose an option of a drawer dropdown (options scoped to the dropdown's own listbox, matched by text). Fails at once
 * with the offered options when the option is missing (instead of a silent 15 s click timeout).
 */
export async function chooseOption(textbox: Locator, option: string): Promise<void> {
  await textbox.click();
  const options = listboxOf(textbox).getByRole('option');
  await expect(options.filter({ hasText: /\S/ }).first(), 'the dropdown shows no option').toBeVisible();
  const target = options.filter({ hasText: new RegExp(`^\\s*${escapeRegExp(option)}\\s*$`) }).first();
  if ((await target.count()) === 0) {
    const offered = (await options.allInnerTexts()).map((t) => t.trim()).filter(Boolean);
    throw new Error(`Option "${option}" is not offered. Offered: ${offered.join(' | ') || '(none)'}`);
  }
  await target.click();
  await expect(textbox).toHaveValue(option);
}

function dayButtonName(ymd: string): string {
  const d = parseYmd(ymd);
  return `${d.getDate()} ${d.toLocaleDateString('en-US', { month: 'long' })} ${d.getFullYear()}`;
}

/** "2026-10-29" -> "Thursday, October 29, 2026" (confirmed format of the When button) */
export function longDate(ymd: string): string {
  return parseYmd(ymd).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Month / year the When calendar currently shows, read from its header selectors */
async function shownMonth(drawer: Locator): Promise<{ year: number; month: number }> {
  const month = (await drawer.getByTestId('calendar-month-selector').innerText()).trim();
  const year = Number((await drawer.getByTestId('calendar-year-selector').innerText()).trim());
  const m = MONTHS.findIndex((n) => month.startsWith(n));
  if (m < 0 || !year) throw new Error(`cannot read the calendar header (month "${month}", year "${year}")`);
  return { year, month: m };
}

/**
 * Move the When calendar to the month of `ymd`. Calendar (redesigned 2026-12, confirmed by a read-only DOM probe):
 * header "< December ▾ >  < 2026 ▾ >" = calendar-month-selector between month-navigation-left / -right, and
 * calendar-year-selector between year-navigation-left / -right (the old single navigation-right testid is gone).
 * Years are moved with the year arrows first, then months with the month arrows; the header is re-read after each
 * click so the loop never overshoots.
 */
async function showMonthOf(drawer: Locator, ymd: string): Promise<void> {
  const target = parseYmd(ymd);
  for (let i = 0; i < 40; i++) {
    const shown = await shownMonth(drawer);
    const yearDiff = target.getFullYear() - shown.year;
    const diff = yearDiff * 12 + (target.getMonth() - shown.month);
    if (diff === 0) return;
    const before = `${shown.year}-${shown.month}`;
    if (Math.abs(diff) >= 12) await drawer.getByTestId(yearDiff > 0 ? 'year-navigation-right' : 'year-navigation-left').click();
    else await drawer.getByTestId(diff > 0 ? 'month-navigation-right' : 'month-navigation-left').click();
    await expect.poll(async () => { const s = await shownMonth(drawer); return `${s.year}-${s.month}`; }, { timeout: 5000 }).not.toBe(before);
  }
  throw new Error(`the When calendar did not reach ${ymd}`);
}

/**
 * Pick start (and end) in the When range picker, then confirm with Apply. The month / year are moved with the new
 * header arrows (showMonthOf). Day buttons are still named "1 December 2026"; Apply = testid schedule-btn (button
 * "Apply"). Apply is clicked only when the picker shows it (older builds applied on the day click). Confirmed text of
 * the When button (2026-12-22): "Monday, February 22, 2027〜Wednesday, February 24, 2027" (RANGE_SEPARATOR).
 */
export async function pickDates(drawer: Locator, start: string, end = start): Promise<void> {
  const when = drawer.getByRole('button', { name: 'When' });
  await when.click();
  await expect(drawer.getByTestId('calendar-month-selector'), 'the When calendar opens').toBeVisible();
  for (const ymd of start === end ? [start] : [start, end]) {
    await showMonthOf(drawer, ymd);
    const day = drawer.getByRole('button', { name: dayButtonName(ymd), exact: true });
    await expect(day, `day ${ymd} in the picker`).toBeEnabled();
    await day.click();
  }
  const apply = drawer.getByTestId('schedule-btn').or(drawer.getByRole('button', { name: 'Apply', exact: true })).first();
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(when).toContainText(start === end ? longDate(start) : `${longDate(start)}${RANGE_SEPARATOR}${longDate(end)}`);
}

/** Untick "All day" and choose start / end time (confirmed: Start Time / End Time dropdowns appear) */
export async function setPartialDay(drawer: Locator, start: string, end: string): Promise<void> {
  if (await allDayBox(drawer).isChecked()) await allDayBox(drawer).dispatchEvent('click');
  await expect(allDayBox(drawer)).not.toBeChecked();
  await chooseOption(drawer.getByRole('textbox', { name: 'Start Time', exact: true }), start);
  const endBox = drawer.getByRole('textbox', { name: 'End Time', exact: true });
  await expect(endBox).toBeEnabled();
  await chooseOption(endBox, end);
}


export interface ClosureInput {
  facility: string;
  /** undefined = whole facility (Room left empty) */
  room?: string;
  startDate: string;
  endDate?: string;
  /** undefined = All day (default) */
  time?: { start: string; end: string };
  reason: string;
}

/** Fill the drawer (nothing is saved). Waits for the drawer's own POST /closures/validates after the dates. */
export async function fillClosure(page: Page, drawer: Locator, input: ClosureInput): Promise<void> {
  await chooseOption(facilityBox(drawer), input.facility);
  if (input.room) {
    await expect(roomBox(drawer)).toBeEnabled();
    await chooseOption(roomBox(drawer), input.room);
  }
  const validated = page.waitForResponse((r) => isValidate(r.request().method(), new URL(r.url()).pathname), {
    timeout: PAGE_READY_TIMEOUT,
  });
  await pickDates(drawer, input.startDate, input.endDate ?? input.startDate);
  await validated.catch(() => test.info().annotations.push({ type: 'warning', description: 'POST /closures/validates not seen' }));
  if (input.time) await setPartialDay(drawer, input.time.start, input.time.end);
  else await expect(allDayBox(drawer), 'All day is checked by default').toBeChecked();
  await drawer.getByRole('textbox', { name: EVN479_TEXT.reason, exact: true }).fill(input.reason);
}

/**
 * Create a closure through the drawer and return the saved record (found by its unique reason through the API).
 * Confluence: Save closes the drawer, shows a success toast and refreshes the grid.
 */
export async function createClosure(page: Page, input: ClosureInput): Promise<Closure> {
  const drawer = await openAddClosure(page);
  await fillClosure(page, drawer, input);
  const save = drawer.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled();
  const created = page.waitForResponse((r) => isCreateClosure(r.request().method(), new URL(r.url()).pathname), {
    timeout: PAGE_READY_TIMEOUT,
  });
  const refreshed = page.waitForResponse(isClosureList, { timeout: PAGE_READY_TIMEOUT });
  await save.click();
  const res = await created;
  expect(res.status(), `POST /closures: ${(await res.text()).slice(0, 500)}`).toBeLessThan(300);
  await attach('create-closure-request', res.request().postData() ?? '');
  await expect(closureDrawer(page), 'drawer closes after Save').toBeHidden();
  await refreshed;
  let saved: Closure | undefined;
  await expect
    .poll(async () => (saved = await findClosureByReason(page, input.reason))?.closureId ?? '', {
      message: `closure "${input.reason}" not found in GET /closures`,
      timeout: PAGE_READY_TIMEOUT,
    })
    .not.toBe('');
  return saved!;
}

/** Cleanup through the API (DELETE /closures/{id} is assumed; failures are reported, not thrown) */
export async function deleteClosureApi(page: Page, c: Closure): Promise<boolean> {
  const res = await page.request.delete(`${API_BASE}/closures/${c.closureId}`, { headers: API_HEADERS });
  return res.ok() || res.status() === 404;
}

// ---------------------------------------------------------------------------
// Closure Information side panel (confirmed: row click; buttons Delete / Edit)
// ---------------------------------------------------------------------------

export function infoPanel(page: Page): Locator {
  return page.getByRole('dialog').filter({ hasText: EVN479_TEXT.infoTitle });
}

export async function openClosureInfo(page: Page, c: Closure): Promise<Locator> {
  await closureRow(page, c.reason ?? '').first().getByRole('button', { name: 'Expand Row' }).first().click();
  const panel = infoPanel(page);
  await expect(panel).toContainText(c.facility.name);
  await expect(panel).toContainText(c.reason ?? '');
  return panel;
}

/** Delete from the panel and confirm "Delete Closure" (confirmed dialog: Cancel / Confirm) */
export async function deleteFromPanel(page: Page, panel: Locator): Promise<void> {
  await panel.getByRole('button', { name: 'Delete', exact: true }).click();
  const confirm = page.getByRole('dialog').filter({ hasText: EVN479_TEXT.deleteTitle });
  await expect(confirm).toContainText('Are you sure you want to delete this closure?');
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(confirm).toBeHidden();
}

