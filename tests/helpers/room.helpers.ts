import { test, expect, Page, Locator, Browser, Response, APIRequestContext } from '@playwright/test';
import * as fs from 'fs';
import { ngcomLoginAndNavigate, switchToTab, NGCOM_AUTH_FILE } from '../../utils/ngcomLogin';
import { ROOM_DATA, RATE_DAYS, ROOM_UPLOAD_LIMITS, ACTIVE_BOOKING } from '../data/room.data';
import { BookingDetailApi } from './bookingDetailApi';
import { cancelOwnBooking, createPaidBooking } from './aboBooking';
import { AboBasePage } from '../pages/AboBasePage';
import { reportCleanupNeeded, cleanupResources } from './cleanup';
import { FacilityApi, AdminFacilityApi } from './facilityApi';

/**
 * Helpers shared by Admin Room / Combine Room (extracted from tests/Admin-Room-Management.spec.ts, logic unchanged).
 * Used by: tests/Admin-Room-Management.spec.ts, tests/Admin-Combine-Room-Management.spec.ts
 * All selectors come from read-only probes of the QA environment pages; see the comment of each function.
 */

export const ADMIN_ORIGIN = new URL(
  process.env.FACILITY_BOOKING_URL ||
    'https://admin-qa.jp-preprod.ngcom.amway.net/en-us/affiliate/booking?tab=facilities'
).origin;
export const ROOM_LIST_URL = `${ADMIN_ORIGIN}/en-us/affiliate/booking?tab=rooms`;
export const ADD_ROOM_URL = `${ADMIN_ORIGIN}/en-us/affiliate/booking/rooms/add`;
export const ROOM_DETAIL_URL = (id: string) => `${ADMIN_ORIGIN}/en-us/affiliate/booking/rooms/${id}`;
export const EDIT_ROOM_URL = (id: string) => `${ADMIN_ORIGIN}/en-us/affiliate/booking/rooms/edit/${id}`;
export const API_BASE = `${ADMIN_ORIGIN}/api/combookingas/v1`;

export const NGCOM_BOOKING_URL =
  process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';

// Fixed business headers sent by the Admin Portal frontend to the combookingas API (not credentials; authentication comes from the storageState cookies)
export const API_HEADERS = {
  'x-amway-channel': 'WEB',
  'x-amway-tenant': '070',
  'x-amway-country': 'jp',
  'x-amway-vertical': 'DEFAULT',
  'accept-language': 'en-us',
};

export const PAGE_READY_TIMEOUT = 60 * 1000;
export const FEATURE_NOT_DEPLOYED = 'Feature not deployed yet - unable to test';

export type RateDay = (typeof RATE_DAYS)[number];

export interface RoomRef {
  id: string;
  name: string;
}

export interface RoomData {
  resourceId: string;
  type: 'single-room' | 'combined-room';
  status: 'active' | 'inactive';
  /** Confirmed: GET /resources returns facilityId and facility.name */
  facilityId: string;
  facility?: { name: string };
  /**
   * Component room names returned by the old domain (admin-qa.jp-preprod.amway.net).
   * Since 2026-10-19 the new domain (admin-qa.jp-preprod.ngcom.amway.net) no longer returns this field and returns
   * `name` (this Room's name) + `venueIds` (IDs of the component venues) instead. Read the names with roomNames(), not directly.
   */
  venueNames?: string[];
  /** New domain: Room name (the combined name for a Combined Room) */
  name?: string;
  /** New domain: IDs of the component venues; 1 for a single Room, the venue IDs of each component Room for a Combined Room */
  venueIds?: string[];
  maximumCapacity: number;
  floorArea: number;
  images: { uploadId: string; imageUrl: string }[];
}

/** Name(s) of a Room (old and new API): name on the new API, venueNames on the old one */
export function roomNames(r: Pick<RoomData, 'name' | 'venueNames'>): string[] {
  return [r.name, ...(r.venueNames ?? [])].filter((n): n is string => !!n);
}

/**
 * Component Room names of a Combined Room (old and new API).
 * Old API: venueNames are the component Room names.
 * New API: only venueIds; they are matched with the venueIds of single Rooms and mapped to those Room names.
 */
export function componentRoomNames(combined: RoomData, all: RoomData[]): string[] {
  if (combined.venueNames?.length) return combined.venueNames;
  const ids = combined.venueIds ?? [];
  return all
    .filter((r) => r.type === 'single-room' && (r.venueIds ?? []).some((v) => ids.includes(v)))
    .flatMap((r) => roomNames(r));
}

export interface CreatedData {
  /** Single Rooms; deleted last in afterEach */
  roomIds: string[];
  /** Combined Rooms; deleted first in afterEach (releases the single Rooms) */
  combinedIds: string[];
  /** Test Case 15 / 18: bookings created for these test Rooms on the ABO Portal; afterEach cancels them before deleting the Rooms */
  aboBookingRoomIds?: string[];
  /** Temporary Facilities created by resolveAboFacility; retired (DELETE, else deactivated) by cleanupCreatedFacilities */
  facilities?: { id: string; name: string }[];
  /** Temporary Add-On Equipment created by ensureAddOnFacility; deleted (after the Rooms) by cleanupCreatedEquipment */
  equipmentIds?: string[];
}

export interface RoomOptions {
  status?: 'Active' | 'Inactive';
  facilityName?: string;
  /** Defaults ROOM_DATA.room.capacity / squareFootage; the Combine Room tests need different values per Room to check the totals */
  capacity?: number;
  squareFootage?: number;
  /** Name tag, default 'RM' (final name AUTO-ROOM-{label}-{timestamp}-{index}) */
  nameLabel?: string;
  photos?: UploadFile[];
  permanentEquipment?: string;
  /** When true, add one Add-On Equipment (first item of the dropdown), price ROOM_DATA.addOnPrice */
  addOn?: boolean;
  /** Add these Add-On Equipment by name (they must belong to facilityName), each with price ROOM_DATA.addOnPrice */
  addOnNames?: string[];
  rateDays?: readonly RateDay[];
  /** Room Rate start / end time, default ROOM_DATA.roomRate (10:00 - 21:00) */
  rateWindow?: { start: string; end: string };
  /**
   * Room Type option, default ROOM_DATA.room.roomType.
   * '' takes the first option of the dropdown (the options change after QA data rebuilds, e.g. no "Meeting room" since 2026-11-18).
   */
  roomType?: string;
}

export interface CreatedRoom extends RoomRef {
  addOnName?: string;
  /** Facility / Room Type / Room Layout chosen in the Add Room dropdowns (dynamic, see fillRoomInformation) */
  facilityName: string;
  roomType: string;
  layout: string;
}


// ---------------------------------------------------------------------------
// Helpers: general (same style as the private helpers of the same name in EVN-64 / EVN-141)
// ---------------------------------------------------------------------------

/** Name counter of this file (specs sharing it does not break uniqueness, the name also contains a timestamp) */
let nameSeq = 0;

/** Unique automation test name with a common prefix, to find and clean up */
export function uniqueName(label: string): string {
  nameSeq += 1;
  return `${ROOM_DATA.prefix}-${label}-${Date.now()}-${nameSeq}`;
}

/** Match a combookingas API response (method + path suffix) */
export function isApi(method: string, path: string) {
  return (r: Response) =>
    r.request().method() === method && new URL(r.url()).pathname.endsWith(`/combookingas/v1${path}`);
}

/** Any write request to the given Room (the HTTP method of status change / edit save is not in the requirement, so PATCH / PUT are not assumed) */
export function isRoomMutation(id: string) {
  return (r: Response) =>
    r.request().method() !== 'GET' && new URL(r.url()).pathname.endsWith(`/combookingas/v1/resources/${id}`);
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function getRoom(page: Page, id: string): Promise<RoomData> {
  const res = await page.request.get(`${API_BASE}/resources/${id}`, { headers: API_HEADERS });
  if (res.status() !== 200) throw new Error(`get Room ${id} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  return (await res.json()).data;
}

/**
 * Read EVERY page of a combookingas list endpoint (cursor paging, confirmed on QA for /resources, /closures,
 * /facilities, /equipment and /booking-sessions: the response has `pagination.next` while more rows exist and it is
 * sent back as the query parameter `next`; max page size 100). Stops when `next` is missing, a page is empty, or after
 * maxPages. Throws on an HTTP error unless `lenient`, which returns the rows read so far (old listRooms behaviour).
 */
export async function getAllPages<T>(
  request: APIRequestContext,
  path: string,
  dataKey: string,
  opts: { headers?: Record<string, string>; lenient?: boolean; maxPages?: number; base?: string } = {}
): Promise<T[]> {
  const all: T[] = [];
  const sep = path.includes('?') ? '&' : '?';
  let next: string | undefined;
  for (let pageNo = 1; pageNo <= (opts.maxPages ?? 50); pageNo++) {
    const url = `${opts.base ?? API_BASE}${path}${sep}limit=100${next ? `&next=${encodeURIComponent(next)}` : ''}`;
    const res = await request.get(url, { headers: opts.headers ?? API_HEADERS });
    if (!res.ok()) {
      if (opts.lenient) return all;
      throw new Error(`GET ${path} (page ${pageNo}) failed: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`);
    }
    const body = await res.json();
    const rows: T[] = body.data?.[dataKey] ?? [];
    all.push(...rows);
    next = body.pagination?.next || undefined;
    if (!next || rows.length === 0) break;
  }
  return all;
}

/** Every Room / Combined Room (all pages of GET /resources; before 2026-12-22 only the first 100 were read) */
export async function listRooms(page: Page): Promise<RoomData[]> {
  return getAllPages<RoomData>(page.request, '/resources', 'resources', { lenient: true });
}

/** Find the resourceId by Room name (the Room save API sometimes returns 504 although the backend created it) */
export async function findRoomIdByName(page: Page, roomName: string, type: RoomData['type'] = 'single-room'): Promise<string | undefined> {
  return (await listRooms(page)).find((r) => r.type === type && roomNames(r).includes(roomName))?.resourceId;
}

/**
 * Options of the open custom dropdown named `textboxName`.
 * Options are role=option in the current build and role=listitem in older builds; both are accepted.
 * Search order:
 *   1. the dropdown-wrapper-test-id container of this textbox (closed dropdowns keep their options in the DOM, so a wider
 *      search could hit another dropdown). Note: the filter({ has }) locator is relative to each candidate container,
 *      so it must not start with main (same rule as addAddOnEquipment), otherwise nothing matches;
 *   2. page level, for a listbox rendered in a portal outside main: only options inside a visible listbox
 *      (a bare page-wide listitem would match the breadcrumb, e.g. "Home").
 */
function dropdownOptionsOf(page: Page, textboxName: string): { scoped: Locator; pageWide: Locator } {
  const wrapper = page
    .getByTestId('dropdown-wrapper-test-id')
    .filter({ has: page.getByRole('textbox', { name: textboxName, exact: true }) })
    .first();
  const listbox = page.locator('[role="listbox"]:visible');
  return {
    scoped: wrapper.getByRole('option').or(wrapper.getByRole('listitem')),
    pageWide: listbox.getByRole('option').or(listbox.getByRole('listitem')),
  };
}

/** Wait until the dropdown shows its options; returns the locator that has them (scoped first, page-wide as fallback) */
async function visibleOptions(page: Page, textboxName: string): Promise<Locator> {
  const { scoped, pageWide } = dropdownOptionsOf(page, textboxName);
  const scopedShown = await scoped.first().waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false);
  if (scopedShown) return scoped;
  await expect(pageWide.first(), `dropdown "${textboxName}" shows no option`).toBeVisible();
  return pageWide;
}

function exactText(text: string): RegExp {
  return new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`);
}

/**
 * A price inside a longer text, with or without thousands separators: "1000" matches "1000" and "1,000"
 * (the Room Rate table shows "1,000" since 2026-12-18). Digits right before / after do not count, so 1000 does not match 11000.
 */
export function priceText(price: string | number): RegExp {
  const grouped = Number(price).toLocaleString('en-US').replace(/,/g, ',?');
  return new RegExp(`(?<![\\d,])${grouped}(?![\\d,]*\\d)`);
}

/** Custom dropdown: click the textbox to open -> choose the option -> check the shown value */
export async function selectOption(root: Page | Locator, textboxName: string, option: string): Promise<void> {
  const textbox = root.getByRole('textbox', { name: textboxName, exact: true });
  await textbox.click();
  const page = 'page' in root ? root.page() : root;
  const options = await visibleOptions(page, textboxName);
  await options.filter({ hasText: exactText(option) }).first().click();
  await expect(textbox).toHaveValue(option);
}

/**
 * Custom dropdown: choose the first option and return its text.
 * The options of every dropdown are inside main (closed ones stay in the DOM), so the
 * dropdown-wrapper-test-id container of this dropdown is searched first (same structure as addAddOnEquipment, confirmed).
 */
export async function selectFirstOption(page: Page, textboxName: string): Promise<string> {
  const textbox = page.getByRole('main').getByRole('textbox', { name: textboxName, exact: true });
  await textbox.click();
  const option = (await visibleOptions(page, textboxName)).first();
  const text = (await option.innerText()).trim();
  await option.click();
  await expect(textbox).toHaveValue(text);
  return text;
}

/**
 * Custom dropdown: choose `preferred` when the dropdown offers it, otherwise the first option. Returns the chosen text.
 * Used for values that change with the QA data (Facility, Room Type).
 */
export async function selectOptionOrFirst(page: Page, textboxName: string, preferred: string | undefined): Promise<string> {
  if (!preferred) return selectFirstOption(page, textboxName);
  const textbox = page.getByRole('main').getByRole('textbox', { name: textboxName, exact: true });
  await textbox.click();
  const options = await visibleOptions(page, textboxName);
  const wanted = options.filter({ hasText: exactText(preferred) }).first();
  const option = (await wanted.count()) ? wanted : options.first();
  const text = (await option.innerText()).trim();
  if (text !== preferred) {
    test.info().annotations.push({ type: 'data', description: `"${textboxName}" has no option "${preferred}", used "${text}"` });
  }
  await option.click();
  await expect(textbox).toHaveValue(text);
  return text;
}

// ---------------------------------------------------------------------------
// Helpers: Room Listing
// ---------------------------------------------------------------------------

export async function gotoRoomList(page: Page): Promise<void> {
  const pagination = page.getByText(/^\d+-\d+ of \d+$/);
  // on the first visit the page sometimes stays on "Loading..." for a long time: reload up to 2 times (same as EVN-64 gotoFacilityList)
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt === 1) await page.goto(ROOM_LIST_URL, { waitUntil: 'domcontentloaded' });
    else await page.reload({ waitUntil: 'domcontentloaded' });
    if (await expect(pagination).toBeVisible({ timeout: PAGE_READY_TIMEOUT / 2 }).then(() => true).catch(() => false)) break;
  }
  await expect(page.getByRole('button', { name: 'Add New Room' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  await expect(pagination).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

export function searchBox(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Search by room name' });
}

export async function submitSearch(page: Page, keyword: string): Promise<void> {
  await searchBox(page).fill(keyword);
  const response = page.waitForResponse(isApi('GET', '/resources'), { timeout: PAGE_READY_TIMEOUT }).catch(() => null);
  await page.getByRole('button', { name: 'Search' }).click();
  await response;
}

export async function searchRoom(page: Page, keyword: string): Promise<void> {
  // a Room just created sometimes does not appear in the results at once ("No Results Available", seen 2026-10-07): click Search again to retry
  await expect(async () => {
    await submitSearch(page, keyword);
    await expect(roomRow(page, keyword).first()).toBeVisible({ timeout: 10000 });
  }).toPass({ timeout: PAGE_READY_TIMEOUT });
}

export async function searchRoomExpectNone(page: Page, keyword: string): Promise<void> {
  await submitSearch(page, keyword);
  await expect(page.getByText('No Results Available').or(dataRows(page).first())).toBeVisible();
  await expect(roomRow(page, keyword)).toHaveCount(0);
}

/** Data rows of the Listing (each row ends with a "..." action button; the table also has empty separator rows) */
export function dataRows(page: Page): Locator {
  return page.getByRole('row').filter({ has: page.getByRole('button', { name: '...' }) });
}

/** Row of a single Room; Combined Room rows read "+ A + B" and are excluded by "+" (AUTO-ROOM names contain no "+") */
export function roomRow(page: Page, name: string): Locator {
  return dataRows(page).filter({ hasText: name }).filter({ hasNotText: /\+\s*\S/ });
}

export type RowMenuItem = 'Edit' | 'Deactivate' | 'Activate' | 'Combine Room' | 'Delete';

export async function openRowMenuItem(page: Page, name: string, item: RowMenuItem): Promise<void> {
  await roomRow(page, name).first().getByRole('button', { name: '...' }).click();
  await clickRowMenuItem(page, item);
}

/**
 * Click an item of the open "..." menu.
 * Since 2026-10-19 (new domain) the menu is rendered as menu > menuitem; listitem is kept for the old structure.
 */
export async function clickRowMenuItem(page: Page, item: RowMenuItem): Promise<void> {
  await page
    .getByRole('menuitem', { name: item, exact: true })
    .or(page.getByRole('listitem').filter({ hasText: new RegExp(`^\\s*${item}\\s*$`) }))
    .first()
    .click();
}

/**
 * Confirm the "Deactivate Room" / "Activate Room" dialog and wait until it is saved.
 * Confirmed: the Deactivate dialog text is "Are you sure you want to deactivate this room?" (Cancel / Confirm);
 * the Activate dialog is assumed to follow the same rule: "Activate Room" / "...activate this room?".
 */
export async function confirmStatusDialog(page: Page, room: RoomRef, action: 'Activate' | 'Deactivate'): Promise<void> {
  // dialog title "Activate Room" / "Deactivate Room", Confirm is clicked directly (case-sensitive: "Activate Room" does not match "Deactivate Room")
  const confirm = page.getByRole('dialog').filter({ hasText: `${action} Room` });
  await expect(confirm.getByRole('button', { name: 'Confirm' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  const response = page.waitForResponse(isRoomMutation(room.id), { timeout: PAGE_READY_TIMEOUT });
  await confirm.getByRole('button', { name: 'Confirm' }).click();
  const res = await response;
  if (res.status() === 504) {
    // occasional QA gateway 504 (combookingas-gateway-timeout), usually processed by the backend: poll the API for the status instead (same as saveRoomEdit)
    test.info().annotations.push({ type: 'warning', description: `${action} Room ${room.name} returned HTTP 504, the status is confirmed through the API` });
    const expected = action === 'Activate' ? 'active' : 'inactive';
    await expect
      .poll(async () => (await getRoom(page, room.id)).status, {
        message: `${action} Room ${room.name} returned HTTP 504 and the status did not become ${expected}`,
        timeout: PAGE_READY_TIMEOUT,
      })
      .toBe(expected);
    // the dialog may stay open after the 504; reload the list to show the latest status
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    return;
  }
  if (!res.ok()) throw new Error(`${action} Room ${room.name} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  await expect(confirm).toBeHidden();
}

/** Click Confirm when a normal confirmation dialog (Cancel / Confirm) appears; when blocked the system may show an "Unable to ..." dialog directly */
export async function confirmIfAsked(page: Page, title: string): Promise<void> {
  const confirm = page
    .getByRole('dialog')
    .filter({ hasText: title })
    .filter({ hasNotText: /Unable to/ })
    .filter({ has: page.getByRole('button', { name: 'Confirm' }) });
  if (await confirm.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)) {
    await confirm.getByRole('button', { name: 'Confirm' }).click();
  }
}

// ---------------------------------------------------------------------------
// Helpers: Add / Edit Room form (field names as in EVN-141 createActiveRoomUsingEquipment)
// ---------------------------------------------------------------------------

export async function openAddRoom(page: Page): Promise<void> {
  const roomName = page.getByRole('main').getByRole('textbox', { name: 'Room Name *' });
  // The Add Room page sometimes stays on "Loading... Thank you for your patience." (QA 2026-11-13, Combine Test 10);
  // reload up to 2 times, same as gotoRoomList.
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt === 1) await page.goto(ADD_ROOM_URL, { waitUntil: 'domcontentloaded' });
    else await page.reload({ waitUntil: 'domcontentloaded' });
    if (await expect(roomName).toBeVisible({ timeout: PAGE_READY_TIMEOUT / 2 }).then(() => true).catch(() => false)) return;
  }
  await expect(roomName).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

export async function gotoEditRoom(page: Page, id: string): Promise<void> {
  await page.goto(EDIT_ROOM_URL(id), { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('main').getByRole('textbox', { name: 'Room Name *' })).toHaveValue(/.+/, { timeout: PAGE_READY_TIMEOUT });
}

export async function gotoRoomDetail(page: Page, id: string): Promise<void> {
  await page.goto(ROOM_DETAIL_URL(id), { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('main').getByText('Room Information')).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  await expect(page.getByRole('main').getByRole('button', { name: 'Edit' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

/** Facility / Room Type / Room Layout actually chosen in Room Information (they depend on the current QA data) */
export interface ChosenRoomInfo {
  facilityName: string;
  roomType: string;
  layout: string;
}

/**
 * Fill Room Information (required fields + description); Facility can only be chosen on Add (disabled on Edit).
 * Facility: opts.facilityName, otherwise ROOM_DATA.facilityName (env ROOM_FACILITY_NAME), otherwise the first option
 * of the dropdown (no fixed Facility: e.g. PJ8 Tower is inactive since 2026-11-17). Room Type: opts.roomType, otherwise
 * ROOM_DATA.room.roomType when offered, otherwise the first option. Returns what was chosen.
 */
export async function fillRoomInformation(page: Page, name: string, opts: RoomOptions = {}): Promise<ChosenRoomInfo> {
  const main = page.getByRole('main');
  const r = ROOM_DATA.room;
  await main.getByRole('textbox', { name: 'Room Name *' }).fill(name);
  await main.getByRole('textbox', { name: 'Room Description' }).fill(r.description);
  const facilityName = await selectOptionOrFirst(page, 'Facility', opts.facilityName || ROOM_DATA.facilityName || undefined);
  await selectOption(main, 'Room Status', opts.status ?? 'Active');
  const roomType = await selectOptionOrFirst(page, 'Room Type', opts.roomType === '' ? undefined : opts.roomType ?? r.roomType);
  await main.getByRole('textbox', { name: 'Maximum Capacity *' }).fill(String(opts.capacity ?? r.capacity));
  // "Square Footage *" became optional ("Square Footage", default "0") on 2026-12-18: match the label start
  await main.getByRole('textbox', { name: /^Square Footage/ }).fill(String(opts.squareFootage ?? r.squareFootage));
  const layout = await selectRoomLayout(page, r.layout);
  await main.getByRole('textbox', { name: 'Room Name *' }).click(); // close the dropdown
  return { facilityName, roomType, layout };
}

/**
 * Click a styled checkbox the way a user does. The real <input> is hidden behind its icon, and a forced click goes to its
 * screen position, which hit the next option (Room Layout: Theater -> Classroom) or failed ("outside of the viewport").
 * So the checkbox is found by role + name, and its visible <label for={id}> is clicked; without a label the click event
 * is dispatched on the input itself (toggles it without depending on the position).
 */
async function clickStyledCheckbox(checkbox: Locator): Promise<void> {
  const id = await checkbox.getAttribute('id');
  const label = id ? checkbox.page().locator(`label[for="${id.replace(/"/g, '\\"')}"]`) : undefined;
  if (label && (await label.count())) await label.first().click();
  else await checkbox.dispatchEvent('click');
}

/** Visible text of a styled checkbox option: its label, otherwise the text of the option row */
async function styledCheckboxText(checkbox: Locator): Promise<string> {
  const id = await checkbox.getAttribute('id');
  const label = id ? checkbox.page().locator(`label[for="${id.replace(/"/g, '\\"')}"]`) : undefined;
  const text = label && (await label.count()) ? await label.first().innerText() : await checkbox.locator('xpath=..').innerText();
  return text.replace(/[^\p{L}\p{N} &/()-]/gu, '').trim();
}

/**
 * Room Layout multi-select: tick `preferred` when offered, otherwise the first layout; returns the layout ticked.
 * The options changed with the QA data (Conference / Classroom / Theater until 2026-12, Theater / Classroom since
 * 2026-12-18). Each option is a styled checkbox ("checkbox ' Theater'", the first character is an icon glyph).
 */
async function selectRoomLayout(page: Page, preferred: string): Promise<string> {
  const main = page.getByRole('main');
  const textbox = main.getByRole('textbox', { name: 'Room Layout', exact: true });
  await textbox.click();
  const wrapper = page.getByTestId('dropdown-wrapper-test-id').filter({ has: page.getByRole('textbox', { name: 'Room Layout', exact: true }) }).first();
  const scope = (await wrapper.count()) ? wrapper : main;
  const checkboxes = scope.getByRole('checkbox');
  await expect(checkboxes.first(), 'Room Layout dropdown shows no layout').toBeAttached();
  // no preference (ROOM_DATA.room.layout = ''): the first layout the room offers
  const wanted = preferred
    ? scope.getByRole('checkbox', { name: new RegExp(`^[^\\p{L}]*${escapeRegExp(preferred)}[^\\p{L}]*$`, 'u') })
    : checkboxes.first();
  const checkbox = (await wanted.count()) ? wanted.first() : checkboxes.first();
  const layout = await styledCheckboxText(checkbox);
  if (preferred && layout !== preferred) {
    test.info().annotations.push({ type: 'data', description: `"Room Layout" has no option "${preferred}", used "${layout}"` });
  }
  await clickStyledCheckbox(checkbox);
  await expect(textbox).toHaveValue(layout);
  return layout;
}

export async function addPermanentEquipment(page: Page, equipmentName: string): Promise<void> {
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '+ Add Permanent Equipment' }).click();
  await main.getByRole('textbox', { name: 'Equipment Name *' }).last().fill(equipmentName);
}

/**
 * Add one Add-On Equipment (`name`, or the first item of the current Facility dropdown), fill its price and return the equipment name.
 * Options are only searched in the listbox of the new row: the Combine Room page also has several Summary dropdowns (Room Layout / Status /
 * Cleaning) whose options stay :visible for a moment during the close animation; a global [role=option]:visible would click them
 * ("element is not stable / not visible").
 * Confirmed structure: the Equipment Name textbox sits in a button "Dropdown"; the sibling listbox "Dropdown" right after it holds the row options.
 */
export async function addAddOnEquipment(page: Page, price: string, name?: string): Promise<string> {
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '+ Add Equipment' }).click();
  const nameBox = main.getByRole('textbox', { name: 'Equipment Name', exact: true }).last();
  // the dropdown container of the row (data-testid=dropdown-wrapper-test-id) holds both the textbox and its listbox.
  // Note: the locator of filter({ has }) is relative to each candidate container; it must not start with main, otherwise nothing matches.
  const dropdown = main
    .getByTestId('dropdown-wrapper-test-id')
    .filter({ has: page.getByRole('textbox', { name: 'Equipment Name', exact: true }) })
    .last();
  await nameBox.click();
  const options = dropdown.getByRole('option');
  const option = (name ? options.filter({ hasText: exactText(name) }) : options).first();
  await expect(option, name ? `Add-On Equipment "${name}" is not offered` : `the chosen Facility has no Add-On Equipment to choose`).toBeVisible();
  const equipmentName = (await option.innerText()).trim();
  await option.click();
  await expect(nameBox).toHaveValue(equipmentName);
  // Price label: "Price (JPY) *", shown in Japanese 「価格 (JPY) *」 on the English UI since 2026-12-18
  await main.getByRole('textbox', { name: /^(Price|価格)\s*[(（]JPY[)）]/ }).last().fill(price);
  return equipmentName;
}

// ---------------------------------------------------------------------------
// Helpers: Room Rate drawer
// Available Days: located by checkbox role + day name (see DAY_NAMES), not by the old ids "checkbox-{index}-{Day}";
//         start / end time testids drawer-start-time-results-test-id / drawer-end-time-results-test-id;
//         Min Duration option testid drawer-min-duration-li-element
// ---------------------------------------------------------------------------

export async function openRoomRateDrawer(page: Page): Promise<Locator> {
  await page.getByRole('main').getByRole('button', { name: '+ Add Room Rate' }).click();
  const drawer = page.getByRole('dialog').filter({ hasText: 'Add Room Rate' });
  await expect(drawer.getByRole('textbox', { name: 'Room Rate Name *' })).toBeVisible();
  return drawer;
}

/**
 * Accessible names of the Available Days checkboxes, English or Japanese UI.
 * Confirmed 2026-12-18: the names look like " Monday" ... " Sunday" and " Holiday": the leading character is an
 * icon-font glyph, not a space (the last one was "Public Holiday" with id checkbox-7-Public Holiday before).
 * Any non-letter prefix / suffix is allowed (\p{L} = any letter), so 「祝日」 cannot match the 「日」 of Sunday.
 * No id / index is used any more.
 */
const dayName = (names: string) => new RegExp(`^[^\\p{L}]*(${names})[^\\p{L}]*$`, 'u');
const DAY_NAMES: Record<RateDay, RegExp> = {
  Monday: dayName('Monday|Mon|月曜日|月'),
  Tuesday: dayName('Tuesday|Tue|火曜日|火'),
  Wednesday: dayName('Wednesday|Wed|水曜日|水'),
  Thursday: dayName('Thursday|Thu|木曜日|木'),
  Friday: dayName('Friday|Fri|金曜日|金'),
  Saturday: dayName('Saturday|Sat|土曜日|土'),
  Sunday: dayName('Sunday|Sun|日曜日|日'),
  'Public Holiday': dayName('Public Holidays?|Holidays?|祝日|祝祭日|祝日・休日'),
};

/** Checkbox of one day in the Available Days dropdown, located by role + name (English / Japanese) */
export function dayCheckbox(drawer: Locator, day: RateDay): Locator {
  return drawer.getByRole('checkbox', { name: DAY_NAMES[day] });
}

/**
 * Tick / untick one day (checkbox found by role + name, then its visible label is clicked, see clickStyledCheckbox);
 * the caller asserts the checked / disabled state afterwards.
 */
export async function toggleDay(drawer: Locator, day: RateDay): Promise<void> {
  const checkbox = dayCheckbox(drawer, day);
  await expect(checkbox, `Available Days has no "${day}" option`).toHaveCount(1);
  await clickStyledCheckbox(checkbox);
}

/**
 * Add one Room Rate in the drawer (name / days / times / minimum duration / price) and return the chosen minimum duration text (e.g. "30 mins").
 * window: optional start / end time, default 10:00 - 21:00 of ROOM_DATA.roomRate (EVN-292 TC5 uses 10:00 - 10:30).
 */
export async function addRoomRate(
  page: Page,
  days: readonly RateDay[],
  window: { start: string; end: string } = ROOM_DATA.roomRate
): Promise<string> {
  const r = ROOM_DATA.roomRate;
  const drawer = await openRoomRateDrawer(page);
  await drawer.getByRole('textbox', { name: 'Room Rate Name *' }).fill(r.name);
  await drawer.getByRole('textbox', { name: 'Select Available Days' }).click();
  for (const d of days) await toggleDay(drawer, d);
  await drawer.getByRole('textbox', { name: 'Room Rate Name *' }).click(); // close the dropdown
  await drawer.getByRole('textbox', { name: 'Select a Start Time' }).click();
  await drawer.getByTestId('drawer-start-time-results-test-id').getByRole('option', { name: window.start, exact: true }).click();
  await drawer.getByRole('textbox', { name: 'Select a End Time' }).click();
  await drawer.getByTestId('drawer-end-time-results-test-id').getByRole('option', { name: window.end, exact: true }).click();
  // Since 2026-11-13 (QA) Min Duration is pre-filled ("30 mins") and disabled; older builds required picking it.
  const minDurationBox = drawer.getByRole('textbox', { name: 'Select a Min Duration' });
  let minDuration: string;
  if (await minDurationBox.isDisabled()) {
    minDuration = (await minDurationBox.inputValue()).trim();
    expect(minDuration, 'disabled Min Duration should already have a value').not.toBe('');
  } else {
    await minDurationBox.click();
    const minDurationOption = drawer.getByTestId('drawer-min-duration-li-element').first();
    minDuration = (await minDurationOption.innerText()).trim();
    await minDurationOption.click();
  }
  // Price label: "Price/Slot (JPY) *", shown in Japanese 「料金／枠（JPY） *」 on the English UI since 2026-12-18
  await drawer.getByRole('textbox', { name: /^(Price\/Slot \(JPY\)|料金／枠（JPY）)/ }).fill(r.price);
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer).toBeHidden();
  return minDuration;
}

/** Data rows of the Room Rate table (same on Add / Edit / details; the header contains "Room Rate Name") */
export function rateRows(page: Page): Locator {
  return page
    .getByRole('main')
    .getByRole('table')
    .filter({ has: page.getByRole('columnheader', { name: /Room Rate Name/ }) })
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: 'Expand Row' }) });
}

/**
 * Container of a details page section (Permanent Equipment / Add-On Equipment).
 * Confirmed (details page /rooms/{id}, no testid):
 *   - Permanent Equipment: title "Permanent Equipment" + label "Equipment Name", followed by the equipment name text
 *   - Add-On Equipment: a table with the headers "Add-On Equipment Name" / "Price (JPY)"; no table when there is no data
 */
export function detailSection(page: Page, title: 'Add-On Equipment'): Locator {
  return page
    .getByRole('main')
    .getByRole('table')
    .filter({ has: page.getByRole('columnheader', { name: new RegExp(`${title} Name`) }) });
}

/**
 * Text of the Permanent Equipment section of the details page: the content between the titles "Permanent Equipment" and "Add-On Equipment".
 * Both sections are siblings in the same container with no element around Permanent Equipment alone, so the text is cut out.
 */
export async function permanentEquipmentText(page: Page): Promise<string> {
  const text = await page.getByRole('main').innerText();
  const start = text.indexOf('Permanent Equipment');
  const end = text.indexOf('Add-On Equipment', start);
  if (start < 0 || end < 0) return '';
  return text.slice(start + 'Permanent Equipment'.length, end);
}

// ---------------------------------------------------------------------------
// Helpers: save / create test data
// ---------------------------------------------------------------------------

/** Click Save on the Add Room page and return the new Room (on an occasional gateway 504 it is confirmed by name, same as EVN-141) */
export async function saveNewRoom(page: Page, created: CreatedData, roomName: string): Promise<RoomRef> {
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: 'Save' })).toBeEnabled();
  const response = page.waitForResponse(isApi('POST', '/resources'), { timeout: PAGE_READY_TIMEOUT });
  await main.getByRole('button', { name: 'Save' }).click();
  const res = await response;
  const body = await res.text().catch(() => '');
  let roomId: string | undefined = /"resourceId":"([^"]+)"/.exec(body)?.[1];
  if (!roomId && res.status() >= 400 && res.status() < 500) {
    // a 4xx is an explicit backend rejection (not a gateway timeout): do not poll by name for 60 s, report the backend reason directly
    throw new Error(
      `saving Room ${roomName} was rejected: HTTP ${res.status()} ${body.slice(0, 500)}\nrequest body: ${(res.request().postData() ?? '(no body)').slice(0, 2000)}`
    );
  }
  if (!roomId) {
    await expect
      .poll(async () => (roomId = await findRoomIdByName(page, roomName)), {
        message: `saving the Room returned HTTP ${res.status()} and ${roomName} was not found in the list`,
        timeout: PAGE_READY_TIMEOUT,
      })
      .toBeTruthy();
  }
  created.roomIds.push(roomId!);
  return { id: roomId!, name: roomName };
}

/** Create a test Room through the UI (Add Room page); Room Rate is required for saving, ROOM_DATA.roomRate is added by default */
export async function createRoomViaUi(page: Page, created: CreatedData, opts: RoomOptions = {}): Promise<CreatedRoom> {
  const name = uniqueName(opts.nameLabel ?? 'RM');
  // an Add-On needs a facility that has Active Add-On Equipment: found (or prepared) first when no facility is forced
  const facilityName = opts.addOn && !opts.facilityName ? await ensureAddOnFacility(page, created) : opts.facilityName;
  await openAddRoom(page);
  const chosen = await fillRoomInformation(page, name, { ...opts, facilityName });
  if (opts.photos?.length) await uploadPhotosAndWait(page, opts.photos);
  if (opts.permanentEquipment) await addPermanentEquipment(page, opts.permanentEquipment);
  const addOnName = opts.addOn ? await addAddOnEquipment(page, ROOM_DATA.addOnPrice) : undefined;
  for (const n of opts.addOnNames ?? []) await addAddOnEquipment(page, ROOM_DATA.addOnPrice, n);
  await addRoomRate(page, opts.rateDays ?? ROOM_DATA.roomRate.days, opts.rateWindow);
  const room = await saveNewRoom(page, created, name);
  return { ...room, ...chosen, addOnName };
}

/**
 * Click Save on the Edit Room page and wait until it is saved.
 * An occasional QA gateway 504 (combookingas-gateway-timeout) happens although the backend saved; a 504 does not fail directly,
 * the caller then asserts on the details page whether the data was really saved (same as saveNewRoom).
 */
export async function saveRoomEdit(page: Page, id: string): Promise<void> {
  const save = page.getByRole('main').getByRole('button', { name: 'Save' });
  await expect(save).toBeEnabled();
  const response = page.waitForResponse(isRoomMutation(id), { timeout: PAGE_READY_TIMEOUT });
  await save.click();
  const res = await response;
  if (res.status() === 504) {
    test.info().annotations.push({ type: 'warning', description: `saving Room ${id} returned HTTP 504, the result is confirmed on the details page` });
    await page.waitForTimeout(2000);
    return;
  }
  if (!res.ok()) throw new Error(`saving Room ${id} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  await expect(page).not.toHaveURL(/\/rooms\/edit\//, { timeout: PAGE_READY_TIMEOUT });
}

// ---------------------------------------------------------------------------
// Helpers: Combine Room page (/rooms/combine/add/{baseId})
// Confirmed (read-only QA probe 2026-10-05):
//   - title "Combine Room"; buttons Cancel / Save (Save is disabled until the required fields are done)
//   - Adjacent Rooms: "+ Add Adjacent Room" adds one row each time; each row data-testid="adjacent-room-card-{key}",
//     dropdown textbox "Adjacent Room Name", delete button "Delete adjacent room",
//     row text "Maximum Capacity: {n} Room Layout: {layout}"
//   - dropdown candidates: Active single Rooms of the same Facility; not the Base Room; Rooms selected in other rows are not listed again
//   - after selecting, "Rooms Combined With" (data-testid=rooms-combined-with-test-id) and
//     "Summary of Combined Rooms"(data-testid=summary-of-combined-rooms-test-id):
//       Room Name = "Base + A + B", Square Footage = total "{n} sqft",
//       Maximum Capacity = total (input#input-maximum-capacity, editable)
// ---------------------------------------------------------------------------

export const COMBINE_ROOM_URL = (baseId: string) => `${ADMIN_ORIGIN}/en-us/affiliate/booking/rooms/combine/add/${baseId}`;

/** Open the Combine Room page from the row menu of Room Listing (same entry as confirmed by the user) */
export async function openCombineRoomFromList(page: Page, base: RoomRef): Promise<void> {
  await gotoRoomList(page);
  await searchRoom(page, base.name);
  await openRowMenuItem(page, base.name, 'Combine Room');
  await expect(page).toHaveURL(new RegExp(`/rooms/combine/add/${base.id}`), { timeout: PAGE_READY_TIMEOUT });
  await expect(page.getByRole('main').getByRole('button', { name: '+ Add Adjacent Room' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

/** All Adjacent Room rows (in page order) */
export function adjacentRoomCards(page: Page): Locator {
  return page.getByRole('main').locator('[data-testid^="adjacent-room-card-"]');
}

/** Add one Adjacent Room row and return it */
export async function addAdjacentRoomRow(page: Page): Promise<Locator> {
  const before = await adjacentRoomCards(page).count();
  await page.getByRole('main').getByRole('button', { name: '+ Add Adjacent Room' }).click();
  await expect(adjacentRoomCards(page)).toHaveCount(before + 1);
  return adjacentRoomCards(page).nth(before);
}

/**
 * Open the Adjacent Room dropdown of a row and return its candidate names (the dropdown is closed after reading).
 * Only the options inside the card of this row are read (each row has its own listbox; those of other rows are hidden in the DOM).
 */
export async function adjacentRoomOptions(page: Page, card: Locator): Promise<string[]> {
  const box = card.getByRole('textbox', { name: 'Adjacent Room Name' });
  await box.click();
  const options = card.getByRole('option');
  await expect(options.first()).toBeVisible();
  const names = (await options.allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  await box.click(); // click again to close the dropdown
  await expect(options.first()).toBeHidden();
  return names;
}

/**
 * Select an Adjacent Room in the given row and check the shown value.
 * Note: every row has its own dropdown listbox (the dropdowns of other rows stay hidden in the DOM),
 * so options are only searched inside the card of this row, not with a global [role=option]:visible
 * (that would match options of other rows during the close animation and fail with "element is not visible").
 */
export async function selectAdjacentRoom(page: Page, card: Locator, roomName: string): Promise<void> {
  const box = card.getByRole('textbox', { name: 'Adjacent Room Name' });
  await box.click();
  await card.getByRole('option', { name: roomName, exact: true }).click();
  await expect(box).toHaveValue(roomName);
}

/** Add one row, select an Adjacent Room and return the row */
export async function addAdjacentRoom(page: Page, roomName: string): Promise<Locator> {
  const card = await addAdjacentRoomRow(page);
  await selectAdjacentRoom(page, card, roomName);
  return card;
}

export function roomsCombinedWithSection(page: Page): Locator {
  return page.getByRole('main').getByTestId('rooms-combined-with-test-id');
}

export function combinedSummarySection(page: Page): Locator {
  return page.getByRole('main').getByTestId('summary-of-combined-rooms-test-id');
}

/** Maximum Capacity input of the Summary (confirmed id=input-maximum-capacity) */
export function combinedCapacityInput(page: Page): Locator {
  return page.getByRole('main').locator('input#input-maximum-capacity');
}

export interface CombinedSummary {
  roomName: string;
  squareFootage: number;
  maximumCapacity: number;
}

/**
 * Textbox of a Summary field: the innermost [label + textbox] container is located by the label text.
 * Confirmed by the page snapshot of the new domain 2026-10-19: the Summary fields changed from plain text to inputs, the labels end with " *"
 * (e.g. "Room Name *", "Total Square Footage *"), and the Total Square Footage textbox has no accessible name.
 */
function summaryFieldInput(section: Locator, label: RegExp): Locator {
  const page = section.page();
  return section
    .locator('div')
    .filter({ has: page.getByText(label) })
    .filter({ has: page.getByRole('textbox') })
    .last()
    .getByRole('textbox')
    .first();
}

/** Read the value when the input exists; when it does not (old page with plain text) return undefined so the caller falls back to innerText */
async function inputValueIfPresent(input: Locator): Promise<string | undefined> {
  const present = await input
    .waitFor({ state: 'attached', timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  return present ? (await input.inputValue()).trim() : undefined;
}

/** Read the generated name / area / capacity of Summary of Combined Rooms (inputs on the new page, text on the old page) */
export async function readCombinedSummary(page: Page): Promise<CombinedSummary> {
  const section = combinedSummarySection(page);
  await expect(section).toBeVisible();

  // Room Name: on the new page label "Room Name *" + textbox (accessible name "Room Name & Floor")
  const nameInput = section
    .getByRole('textbox', { name: 'Room Name & Floor' })
    .or(summaryFieldInput(section, /^\s*Room Name\s*\*?\s*$/))
    .first();
  // Total Square Footage: on the new page label "Total Square Footage *" + disabled textbox, value like "750 sqft"
  const footageInput = summaryFieldInput(section, /^\s*(Total\s+)?Square Footage\s*\*?\s*$/);

  const nameValue = await inputValueIfPresent(nameInput);
  const footageValue = await inputValueIfPresent(footageInput);

  // old page (plain text): parsed from innerText when the inputs do not exist
  const legacyText = nameValue === undefined || footageValue === undefined
    ? (await section.innerText()).replace(/\s+/g, ' ')
    : '';
  const roomName = nameValue ?? /Room Name\s*(.+?)\s*Room Layout/.exec(legacyText)?.[1]?.trim() ?? '';
  const footageRaw = footageValue ?? /Square Footage\s*([\d,]+)\s*sqft/.exec(legacyText)?.[1];
  const squareFootage = Number(/[\d,]+/.exec(footageRaw ?? '')?.[0]?.replace(/,/g, '') ?? NaN);

  const maximumCapacity = Number(await combinedCapacityInput(page).inputValue());
  return { roomName, squareFootage, maximumCapacity };
}

/**
 * Create a Combined Room through the UI (flow given by the user + design):
 * Listing "..." -> Combine Room -> /rooms/combine/add/{baseId} -> + Add Adjacent Room ->
 * select Adjacent Rooms -> + Add Room Rate -> Save. A Combined Room is Active by default.
 * Note: other required fields before Save on the Combine page are not confirmed; Room Rate is added with the Add Room rule.
 */
export async function createCombinedRoomViaUi(page: Page, created: CreatedData, base: RoomRef, adjacent: RoomRef): Promise<RoomRef> {
  await openCombineRoomFromList(page, base);
  await addAdjacentRoom(page, adjacent.name);
  await addRoomRate(page, ROOM_DATA.roomRate.days);
  return saveCombinedRoom(page, created, [base.name, adjacent.name]);
}

/** Click Save on the Combine Room page, find the new Combined Room by name and record it (also confirmed on an occasional gateway 504) */
export async function saveCombinedRoom(page: Page, created: CreatedData, expectedNames: string[]): Promise<RoomRef> {
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: 'Save' })).toBeEnabled();
  const response = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.includes('/combookingas/v1/resources'),
    { timeout: PAGE_READY_TIMEOUT }
  );
  await main.getByRole('button', { name: 'Save' }).click();
  const res = await response;
  // attach the create request body to check whether the values chosen on the page (e.g. Room Status of the Summary) were submitted
  await test.info().attach('combined-room-create-request', {
    body: `HTTP ${res.status()}\n${res.request().postData() ?? '(no body)'}`,
    contentType: 'text/plain',
  });
  const statusInBody = (res.request().postData() ?? '').match(/"status"\s*:\s*"[^"]*"/g);
  console.log(`[saveCombinedRoom] POST HTTP ${res.status()} status field: ${statusInBody?.join(', ') ?? '(no status in the request body)'}`);
  // only accept an ID with type=combined-room, exactly the same component Rooms and not one of the component (single) Rooms of this test.
  // The new API has no venueNames; component Rooms are mapped through venueIds (see componentRoomNames), so the full Room list is needed.
  const isTargetCombined = (r: RoomData | undefined, all: RoomData[]) => {
    if (!r || r.type !== 'combined-room' || created.roomIds.includes(r.resourceId)) return false;
    const parts = componentRoomNames(r, all);
    return parts.length === expectedNames.length && expectedNames.every((n) => parts.includes(n));
  };

  // 1) prefer the resourceId returned by the create API and check with GET that it is this Combined Room
  let combinedId: string | undefined;
  if (res.ok()) {
    const fromResponse: string | undefined = await res
      .json()
      .then((b) => b?.data?.resourceId)
      .catch(() => undefined);
    if (fromResponse && isTargetCombined(await getRoom(page, fromResponse).catch(() => undefined), await listRooms(page))) {
      combinedId = fromResponse;
    }
  }
  // 2) on 504 and similar: search the list by component Rooms (component Room IDs excluded as well)
  if (!combinedId) {
    const findCombined = async () => {
      const all = await listRooms(page);
      return all.find((r) => isTargetCombined(r, all))?.resourceId;
    };
    await expect
      .poll(async () => (combinedId = await findCombined()), {
        message: `saving the Combined Room returned HTTP ${res.status()} and no Combined Room of ${expectedNames.join(' + ')} was found`,
        timeout: PAGE_READY_TIMEOUT,
      })
      .toBeTruthy();
  }
  created.combinedIds.push(combinedId!);
  return { id: combinedId!, name: expectedNames.join(' + ') };
}

// ---------------------------------------------------------------------------
// Helpers: Room Thumbnail(s) upload (Test Case 3 / 4; same selectors as the EVN-64 Facility upload component, confirmed)
// ---------------------------------------------------------------------------

export interface UploadFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export function uploadCounter(page: Page): Locator {
  return page.getByTestId('image-thumbnail-editor-count');
}

export function uploadCounterText(count: number): RegExp {
  return new RegExp(`Uploaded\\s*${count}\\s*/\\s*${ROOM_UPLOAD_LIMITS.maxPhotos}\\s*photos`, 'i');
}

export function uploadedThumbnails(page: Page): Locator {
  return page.getByTestId('image-thumbnail-container').getByRole('img');
}

export async function uploadPhotos(page: Page, files: UploadFile[]): Promise<void> {
  await page.getByTestId('image-thumbnail-editor-input').setInputFiles(files);
}

/**
 * Same as the manual steps: upload one by one and wait until each photo really reaches S3 (PUT succeeded) before the next one.
 * Selecting several files at once makes the frontend abort the previous S3 upload (net::ERR_ABORTED), so images is empty after saving.
 * startCount: photos already there before the upload (the Edit page may already have photos).
 */
export async function uploadPhotosAndWait(page: Page, files: UploadFile[], startCount = 0): Promise<void> {
  for (const [i, photo] of files.entries()) {
    const s3Put = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().includes('.amazonaws.com'),
      { timeout: PAGE_READY_TIMEOUT }
    );
    await uploadPhotos(page, [photo]);
    const res = await s3Put;
    expect(res.ok(), `uploading photo ${i + 1} to S3 failed: HTTP ${res.status()}`).toBeTruthy();
    await expect(uploadCounter(page)).toHaveText(uploadCounterText(startCount + i + 1));
  }
  await expect(uploadedThumbnails(page)).toHaveCount(startCount + files.length);
}

/** Check that an upload is rejected: the counter and the thumbnail count stay the same; with a configured error text the message is checked too */
export async function expectUploadRejected(page: Page, expectedCount: number): Promise<void> {
  await expect(uploadCounter(page)).toHaveText(uploadCounterText(expectedCount));
  await expect(uploadedThumbnails(page)).toHaveCount(expectedCount);
  if (ROOM_UPLOAD_LIMITS.rejectMessagePattern) {
    await expect(page.getByText(new RegExp(ROOM_UPLOAD_LIMITS.rejectMessagePattern, 'i')).first()).toBeVisible();
  }
}

/**
 * Generate real PNG / JPEG images with the size suggested by the page (1002 x 400) with a browser canvas, no extra library.
 * Each image has a different colour, so the upload order can be seen in screenshots.
 */
export async function realImage(page: Page, baseName: string, mimeType: string, width = 1002, height = 400): Promise<UploadFile> {
  const dataUrl = await page.evaluate(
    ({ w, h, mime, seed }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, `hsl(${(seed * 67) % 360}, 70%, 55%)`);
      grad.addColorStop(1, `hsl(${(seed * 67 + 120) % 360}, 70%, 35%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 48px sans-serif';
      ctx.fillText(`Playwright Room Photo ${seed}`, 40, h / 2);
      return canvas.toDataURL(mime, 0.9);
    },
    { w: width, h: height, mime: mimeType, seed: Number(/(\d+)$/.exec(baseName)?.[1] ?? 1) }
  );
  const buffer = Buffer.from(dataUrl.split(',')[1], 'base64');
  return { name: `${baseName}.${mimeType === 'image/png' ? 'png' : 'jpg'}`, mimeType, buffer };
}

/** Valid 1x1 pixel PNG / JPEG; padToBytes creates files larger than the size limit (padding bytes appended at the end) */
export function validImage(baseName: string, mimeType: string, padToBytes = 0): UploadFile {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  const jpg = Buffer.from(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
    'base64'
  );
  const isPng = mimeType === 'image/png';
  const base = isPng ? png : jpg;
  const buffer = padToBytes > base.length ? Buffer.concat([base, Buffer.alloc(padToBytes - base.length)]) : base;
  return { name: `${baseName}.${isPng ? 'png' : 'jpg'}`, mimeType, buffer };
}

export function tinyGif(): Buffer {
  return Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
}

// ---------------------------------------------------------------------------
// Helpers: Active Booking (Test Case 15 / 18)
//
// The code has no existing "create / find Active Booking" helper (NGCOM-MyBookings / NGCOM-BookARoom only read
// what the pages show and create no bookings), so it is implemented here. The feature is not deployed; the flow follows the design from the user:
//   ABO Portal Room details -> "Book Room" (actually "予約する") -> Choose Date & Time (1/2) -> Next
//   -> Add Booking Details (2/2) -> Checkout
// The dialog selectors / texts are assumed (see ACTIVE_BOOKING in tests/data/room.data.ts) and must be checked after deployment.
// ---------------------------------------------------------------------------

/**
 * Find / prepare a Room with an Active Booking:
 *   1) with ROOM_WITH_ACTIVE_BOOKING set, use that existing Room (no data is created);
 *   2) otherwise create an Active test Room in an ABO-bookable Facility (resolveAboFacility, no fixed name) and then a
 *      Booking for it on the ABO Portal.
 */
export async function ensureRoomWithActiveBooking(page: Page, browser: Browser, created: CreatedData): Promise<RoomRef> {
  if (ACTIVE_BOOKING.existingRoomName) {
    const id = await findRoomIdByName(page, ACTIVE_BOOKING.existingRoomName);
    if (!id) throw new Error(`the Room set in ROOM_WITH_ACTIVE_BOOKING was not found: ${ACTIVE_BOOKING.existingRoomName}`);
    return { id, name: ACTIVE_BOOKING.existingRoomName };
  }
  const facilityName = await resolveAboFacility(page, browser, created);
  const room = await createRoomViaUi(page, created, {
    facilityName,
    rateDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  });
  expect(room.facilityName, `the Active Booking test Room must be created in ${facilityName}`).toBe(facilityName);
  await bookRoomOnAbo(page, browser, created, room);
  return room;
}

/** Active facilities of the Admin API (all pages), name -> id */
async function adminActiveFacilities(page: Page): Promise<Map<string, string>> {
  const rows = await getAllPages<{ facilityId: string; name: string; status: string }>(page.request, '/facilities?status=active', 'facilities');
  return new Map(rows.filter((f) => f.status === 'active').map((f) => [f.name, f.facilityId]));
}

/** Names offered by the Facility dropdown of the Add Room page (opened and closed, nothing is saved) */
export async function addRoomFacilityOptions(page: Page): Promise<string[]> {
  await openAddRoom(page);
  return dropdownNames(page, 'Facility');
}

/** Names offered by the Room Type dropdown of the Add Room page for the facility (nothing is saved) */
export async function addRoomTypeOptions(page: Page, facilityName: string): Promise<string[]> {
  await openAddRoom(page);
  await selectOptionOrFirst(page, 'Facility', facilityName);
  return dropdownNames(page, 'Room Type');
}

/** Option texts of a dropdown of the Add Room page (opened and closed again) */
async function dropdownNames(page: Page, textboxName: string): Promise<string[]> {
  const main = page.getByRole('main');
  const textbox = main.getByRole('textbox', { name: textboxName, exact: true });
  await textbox.click();
  const wrapper = page.getByTestId('dropdown-wrapper-test-id').filter({ has: page.getByRole('textbox', { name: textboxName, exact: true }) }).first();
  const options = wrapper.getByRole('option').or(wrapper.getByRole('listitem'));
  await expect(options.first(), `the Add Room ${textboxName} dropdown shows no option`).toBeVisible();
  const names = (await options.allInnerTexts()).map((s) => s.trim()).filter(Boolean);
  await textbox.click(); // close
  return names;
}

/**
 * Facility for the "Active Booking" tests (Room TC15 / TC18, Combine TC18 / TC20), resolved at runtime instead of the
 * former fixed ACTIVE_BOOKING.aboLocation ("Amway Plaza Tokyo"):
 *   1. facilities that are active for the ABO Portal (GET /facilities?status=active with the ABO session, the list
 *      the ABO search / booking pages use) AND offered by the Admin Add Room dropdown (so a test Room can be created);
 *      ROOM_BOOKING_ABO_LOCATION is tried first when it is in that set;
 *   2. none: a temporary Facility "${ACTIVE_BOOKING.tempFacilityPrefix}-<timestamp>" is created through the Admin API
 *      (pushed to created.facilities right away, retired by cleanupCreatedFacilities in afterEach) and the test waits
 *      until the ABO Portal returns it (Admin changes reach ABO with a delay).
 * The booking itself (bookRoomOnAbo) still needs a working ABO payment on QA.
 */
export async function resolveAboFacility(page: Page, browser: Browser, created: CreatedData): Promise<string> {
  const aboOrigin = new URL(NGCOM_BOOKING_URL).origin;
  const aboActive = async (): Promise<string[]> => {
    let names: string[] = [];
    await withAboPortal(browser, async (abo) => {
      names = (await new FacilityApi(abo.request, aboOrigin).activeFacilities()).map((f) => f.name);
    });
    return names;
  };
  const [onAbo, offered] = [await aboActive(), await addRoomFacilityOptions(page)];
  const usable = onAbo.filter((n) => offered.includes(n));
  const preferred = ACTIVE_BOOKING.aboLocation;
  const chosen = preferred && usable.includes(preferred) ? preferred : usable[0];
  await test.info().attach('abo-facility', {
    body: JSON.stringify({ preferred: preferred || '(none)', activeOnAbo: onAbo, offeredByAddRoom: offered, chosen: chosen ?? '(create)' }, null, 2),
    contentType: 'text/plain',
  });
  if (chosen) return chosen;

  // no ABO-bookable facility that Admin can add rooms to: temporary facility
  const t = ACTIVE_BOOKING.tempFacility;
  const name = `${ACTIVE_BOOKING.tempFacilityPrefix}-${Date.now()}`;
  const res = await new AdminFacilityApi(page.request, ADMIN_ORIGIN).create({
    name,
    description: t.description,
    contactNo: t.contactNo,
    address: { ...t.address },
    operationHours: t.operationHours.map((h) => ({ ...h, days: [...h.days] })),
    facilityMap: t.facilityMap,
  });
  if (!res.ok) throw new Error(`no ABO-bookable facility on QA and creating ${name} failed: ${res.detail}`);
  (created.facilities ??= []).push({ id: res.facilityId, name });
  await expect.poll(async () => (await adminActiveFacilities(page)).has(name), { message: `${name} should be active in Admin`, timeout: PAGE_READY_TIMEOUT }).toBe(true);
  await expect
    .poll(async () => (await aboActive()).includes(name), { message: `${name} should be visible on the ABO Portal`, timeout: 3 * 60 * 1000, intervals: [5000, 10000] })
    .toBe(true);
  return name;
}

/** afterEach: retire the temporary facilities of `created` (DELETE, else deactivate; QA cannot delete). Never throws. */
export async function cleanupCreatedFacilities(page: Page, tag: string, created: CreatedData): Promise<void> {
  const api = new AdminFacilityApi(page.request, ADMIN_ORIGIN);
  for (const f of created.facilities ?? []) {
    const r = await api.retire(f.id);
    if (!r.ok) reportCleanupNeeded(tag, `temporary Facility ${f.name} (${f.id}): ${r.detail}`);
    else console.log(`[${tag}] temporary Facility ${f.name}: ${r.detail}`);
  }
}

// ---------------------------------------------------------------------------
// Add-On Equipment precondition (TC6 / TC7 of Room Management, TC11 / TC12 of Combine Room)
// ---------------------------------------------------------------------------

const EQUIPMENT_URL = `${ADMIN_ORIGIN}/en-us/affiliate/booking?tab=equipment`;

interface ApiEquipment {
  equipmentId: string;
  name: string;
  status: string;
  facility?: { facilityId: string; name: string };
}

/**
 * Facility whose Add Room "+ Add Equipment" dropdown has at least one Active Add-On Equipment (no fixed facility, no
 * assumption that the first facility has equipment):
 *   1. GET /equipment (all pages): active equipment grouped by facility, limited to facilities the Add Room dropdown
 *      offers; ROOM_FACILITY_NAME (ROOM_DATA.facilityName) is preferred when it qualifies;
 *   2. none: ONE temporary Active equipment "AUTO-ROOM-EQ-<timestamp>" is created through the Add New Equipment dialog
 *      (the UI flow of EVN-141; a direct POST /equipment is rejected with 400 by the backend) in the first offered
 *      facility, pushed to created.equipmentIds and deleted by cleanupCreatedEquipment in afterEach (after the rooms).
 */
export async function ensureAddOnFacility(page: Page, created: CreatedData): Promise<string> {
  const offered = await addRoomFacilityOptions(page);
  const equipment = await getAllPages<ApiEquipment>(page.request, '/equipment', 'equipment', { lenient: true });
  const withAddOn = [...new Set(
    equipment.filter((e) => e.status === 'active' && e.facility?.name && offered.includes(e.facility.name)).map((e) => e.facility!.name)
  )];
  const preferred = ROOM_DATA.facilityName;
  const chosen = preferred && withAddOn.includes(preferred) ? preferred : withAddOn[0];
  await test.info().attach('add-on-facility', {
    body: JSON.stringify({ offeredByAddRoom: offered, withActiveAddOn: withAddOn, chosen: chosen ?? '(create equipment)' }, null, 2),
    contentType: 'text/plain',
  });
  if (chosen) return chosen;

  const facilityName = preferred && offered.includes(preferred) ? preferred : offered[0];
  if (!facilityName) throw new Error('the Add Room Facility dropdown offers no facility');
  await createTemporaryEquipment(page, created, facilityName);
  return facilityName;
}

/**
 * Names of `count` Active Add-On Equipment of the facility: existing ones first, the missing ones are created
 * (AUTO-ROOM-EQ-{label}-..., registered in created.equipmentIds). Throws when the equipment list cannot be read.
 */
export async function ensureFacilityEquipment(page: Page, created: CreatedData, facilityName: string, count: number, label: string): Promise<string[]> {
  const all = await getAllPages<ApiEquipment>(page.request, '/equipment', 'equipment');
  const active = all.filter((e) => e.status === 'active' && e.facility?.name === facilityName).map((e) => e.name);
  const names = [...new Set(active)].slice(0, count);
  while (names.length < count) names.push(await createTemporaryEquipment(page, created, facilityName, `EQ-${label}`));
  return names;
}

/** One Active Add-On Equipment in the facility, through the Add New Equipment dialog (EVN-141 flow); registered for cleanup */
async function createTemporaryEquipment(page: Page, created: CreatedData, facilityName: string, label = 'EQ'): Promise<string> {
  const name = uniqueName(label);
  await page.goto(EQUIPMENT_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Add New Equipment' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  await page.getByRole('button', { name: 'Add New Equipment' }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Add Equipment' });
  await selectOption(dialog, 'Select Facility', facilityName);
  await dialog.getByRole('textbox', { name: 'Qty *' }).fill('5');
  await dialog.getByRole('textbox', { name: 'Name *' }).fill(name);
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled();
  const response = page.waitForResponse(isApi('POST', '/equipment'), { timeout: PAGE_READY_TIMEOUT });
  await dialog.getByRole('button', { name: 'Save' }).click();
  const res = await response;
  const body = await res.text().catch(() => '');
  const id = /"equipmentId":"([^"]+)"/.exec(body)?.[1];
  if (res.status() !== 201 || !id) throw new Error(`creating temporary Add-On Equipment ${name} in ${facilityName} failed: HTTP ${res.status()} ${body.slice(0, 300)}`);
  (created.equipmentIds ??= []).push(id);
  await expect(dialog).toBeHidden();
  console.log(`[Room] temporary Add-On Equipment ${name} (${id}) created in ${facilityName}`);
  return name;
}

/** afterEach (after the rooms that use it are deleted): delete the temporary Add-On Equipment (verified). Never throws. */
export async function cleanupCreatedEquipment(page: Page, tag: string, created: CreatedData): Promise<void> {
  if (!created.equipmentIds?.length) return;
  await cleanupResources(tag, page.request, API_BASE, API_HEADERS,
    created.equipmentIds.map((id) => ({ path: `/equipment/${id}`, label: `temporary Add-On Equipment ${id}` })));
}

/**
 * Create one paid ABO booking on the given automation-created Room (single or combined) and wait until the
 * backend knows it (see waitUntilAdminSeesBooking). The Room id is registered for cleanup BEFORE booking,
 * so afterEach (cancelAboBookingsForRoom) cancels the booking even if a later step fails.
 */
export async function bookRoomOnAbo(page: Page, browser: Browser, created: CreatedData, room: RoomRef): Promise<string> {
  (created.aboBookingRoomIds ??= []).push(room.id);
  let bookingNumber = '';
  await withAboPortal(browser, async (abo) => {
    bookingNumber = await createAboBooking(abo, room);
  });
  await waitUntilAdminSeesBooking(page, bookingNumber, room);
  return bookingNumber;
}

/**
 * The backend only blocks Deactivate / Delete (HTTP 409 combookingas-resource-has-existing-bookings, confirmed on QA
 * 2026-11-13) once it knows the booking. Right after paying, that check lags: a booking ~30 s old did NOT block
 * (PATCH -> 200), while older bookings on the same kind of test Room did (DELETE -> 409).
 * So first wait until the Admin booking list shows the booking as booked + paid, then wait a settle time.
 */
async function waitUntilAdminSeesBooking(page: Page, bookingNumber: string, room: RoomRef): Promise<void> {
  await expect
    .poll(
      async () => {
        const res = await page.request.get(
          `${API_BASE}/booking-sessions?limit=100&searchTerm=${encodeURIComponent(bookingNumber)}`,
          { headers: API_HEADERS }
        );
        if (!res.ok()) return `HTTP ${res.status()}`;
        const s = ((await res.json()).data?.bookingSessions ?? []).find(
          (x: { bookingNumber: string }) => x.bookingNumber === bookingNumber
        );
        return s ? `${s.status}/${s.order?.paymentStatus}/${s.resource?.resourceId === room.id}` : 'not listed';
      },
      { message: `Admin booking list should show ${bookingNumber} as booked + paid on ${room.name}`, timeout: 120000, intervals: [5000] }
    )
    .toBe('booked/paid/true');
  await page.waitForTimeout(ACTIVE_BOOKING.settleMs);
}

/**
 * Cleanup for Test Case 15 / 18: cancel every own ABO booking on the given (automation-created) Room, as the ABO,
 * through cancelOwnBooking (Booking Details page, confirmed for EVN-311) and verify the status through the API.
 * The Room is new and only used by this test, so every booking on it was made by the test.
 * Never throws; anything not cancelled is reported as "CLEANUP NEEDED".
 */
export async function cancelAboBookingsForRoom(browser: Browser, roomId: string): Promise<void> {
  const origin = new URL(NGCOM_BOOKING_URL).origin;
  const context = await browser.newContext(fs.existsSync(NGCOM_AUTH_FILE) ? { storageState: NGCOM_AUTH_FILE } : {});
  try {
    const abo = await context.newPage();
    await ngcomLoginAndNavigate(abo, NGCOM_BOOKING_URL);
    const api = new BookingDetailApi(abo.request, origin);
    const mine: string[] = [];
    for (const item of await api.list('upcoming')) {
      if (item.status !== 'booked') continue;
      const onRoom =
        item.resource?.resourceId === roomId ||
        (!item.resource && (await api.booking(item.bookingId).catch(() => undefined))?.session?.resource?.id === roomId);
      if (onRoom) mine.push(item.bookingNumber);
    }
    if (mine.length === 0) {
      console.log(`[Room Management] cleanup: no ABO booking found on test Room ${roomId}`);
      return;
    }
    for (const bookingNumber of mine) {
      const r = await cancelOwnBooking(abo, origin, bookingNumber);
      await test.info().attach(`cleanup ABO booking (${bookingNumber})`, { body: JSON.stringify(r, null, 2), contentType: 'text/plain' });
      if (r.cancelled) console.log(`[Room Management] cleanup: ABO booking ${bookingNumber} ${r.detail}`);
      else reportCleanupNeeded('Room Management', `ABO booking ${bookingNumber} on test Room ${roomId} not cancelled: ${r.detail}`);
    }
  } catch (e) {
    reportCleanupNeeded('Room Management', `ABO booking cleanup for test Room ${roomId} failed: ${String(e).slice(0, 300)}`);
  } finally {
    await context.close().catch(() => {});
  }
}

/** Open the ABO Portal with the ABO account in a separate browser context (same as EVN-64 withAboPortal) */
export async function withAboPortal(browser: Browser, fn: (abo: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext(fs.existsSync(NGCOM_AUTH_FILE) ? { storageState: NGCOM_AUTH_FILE } : {});
  const abo = await context.newPage();
  try {
    await ngcomLoginAndNavigate(abo, NGCOM_BOOKING_URL);
    await fn(abo);
  } finally {
    await context.close();
  }
}

/**
 * ABO Portal: create a paid (booked) booking for the test Room.
 * The card is no longer searched in the 「部屋を予約」 carousel (it only shows the first 10 rooms of the default location, the new Room is not there);
 * the room detail page is opened by Room ID and the createPaidBooking flow confirmed by EVN-337 / MyBookings is reused.
 */
export async function createAboBooking(abo: Page, room: RoomRef): Promise<string> {
  await AboBasePage.dismissConsentOverlay(abo);
  const created = await createPaidBooking(abo, {
    origin: new URL(NGCOM_BOOKING_URL).origin,
    bookingUrl: NGCOM_BOOKING_URL,
    roomId: room.id,
    offsetDays: ACTIVE_BOOKING.dateOffsetDays,
    purpose: `${ACTIVE_BOOKING.bookingPurposePrefix} ${Date.now()}`,
    cvv: ACTIVE_BOOKING.cvv,
    slotCount: 1,
    acceptPaidWithoutThankYou: true,
  });
  console.log(`[Room Management] ABO booking ${created.bookingNumber} (${created.slot}) created on test Room ${room.name}`);
  await test.info().attach(`active booking on ${room.name}`, { body: JSON.stringify(created, null, 2), contentType: 'text/plain' });
  return created.bookingNumber;
}

/**
 * Check that the action is blocked because of an Active Booking:
 *   - when the API was called, the response must be a failure (>= 400);
 *   - the page shows an "Unable to ..." dialog (title assumed from the Combined Room design) whose text mentions the booking.
 * For diagnosis the API response and the page message are attached to the report first.
 */
export async function expectBlockedByActiveBooking(page: Page, response: Response | null, title: string): Promise<void> {
  const body = response ? await response.text().catch(() => '') : '(API not called)';
  const feedback = page.getByRole('dialog').or(page.getByRole('alert'));
  const shown = (await feedback.allInnerTexts().catch(() => [])).map((t) => t.trim()).filter(Boolean).join(' | ');
  await test.info().attach('active-booking-blocked', {
    body: `HTTP ${response?.status() ?? '-'} ${body}\nUI: ${shown}`,
    contentType: 'text/plain',
  });

  if (response) {
    expect(response.status(), `with an Active Booking the action should be rejected by the backend, actual response: ${body}`).toBeGreaterThanOrEqual(400);
  }
  const blocked = page.getByRole('dialog').filter({ hasText: title });
  await expect(blocked, `the "${title}" message should be shown, actual page message: "${shown}"`).toBeVisible();
  await expect(blocked).toContainText(new RegExp(ACTIVE_BOOKING.blockedMessagePattern, 'i'));
}
