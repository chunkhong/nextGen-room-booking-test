import { test, expect, Page, Locator, APIResponse, APIRequestContext } from '@playwright/test';
import { cleanupResources, cleanupLeftoverRooms } from './helpers/cleanup';
import { ROOM_DATA } from './data/room.data';
import { openAddRoom, fillRoomInformation, addRoomRate } from './helpers/room.helpers';

/**
 * Target: Admin Portal - Manage Equipment (Story: EVN-141)
 *
 * Login: reuses the storageState of the chromium-admin project (see tests/admin.setup.ts / utils/adminAuth.ts);
 *       this file contains no account / password / token.
 * Selectors: all from probes of the real QA pages (English UI /en-us/).
 * Test data: each test creates its own Equipment / Room with the AUTO-EVN141- prefix through the UI,
 *          deleted through the API in afterEach (Room first, then Equipment) and confirmed with GET; anything left is marked "CLEANUP NEEDED".
 *          beforeAll first deletes AUTO-EVN141- data left by an interrupted run. No existing data is touched.
 * Facility: no fixed Facility (the former "PJ8 Tower" is inactive on QA). The first option of the Select Facility
 *          dropdown is used (env EVN141_FACILITY_NAME forces one); the chosen name is kept on the Equipment
 *          (EquipmentRef.facilityName) and reused for the duplicate check, the test Room and the assertions.
 * Room form (Scenario 7 / 8 / 9 / 11): the shared, QA-verified helpers of tests/helpers/room.helpers.ts
 *          (openAddRoom / fillRoomInformation / addRoomRate: dynamic Room Type / Layout, day checkboxes by name).
 * In-use rules (confirmed with the team in the ticket, verified by Zheng Hean Tan):
 *          - Deactivation (TC7 via Edit Status, TC9 via the row menu) does NOT check Room bindings: it succeeds even when
 *            an Active Room uses the Equipment (the Equipment is then hidden on the ABO Portal);
 *          - Deletion (TC11) is blocked while an Active Room uses the Equipment.
 */

const ADMIN_ORIGIN = new URL(
  process.env.FACILITY_BOOKING_URL ||
    'https://admin-qa.jp-preprod.ngcom.amway.net/en-us/affiliate/booking?tab=facilities'
).origin;
const EQUIPMENT_URL = `${ADMIN_ORIGIN}/en-us/affiliate/booking?tab=equipment`;
const API_BASE = `${ADMIN_ORIGIN}/api/combookingas/v1`;

// Fixed business headers sent by the Admin Portal frontend to the combookingas API (not credentials; authentication comes from the storageState cookies)
const API_HEADERS = {
  'x-amway-channel': 'WEB',
  'x-amway-tenant': '070',
  'x-amway-country': 'jp',
  'x-amway-vertical': 'DEFAULT',
  'accept-language': 'en-us',
};

const TEST_DATA = {
  prefix: 'AUTO-EVN141',
  /** '' = the first Facility of the Select Facility dropdown (dynamic); set EVN141_FACILITY_NAME to force one */
  facilityName: process.env.EVN141_FACILITY_NAME || '',
  quantity: 5,
  editedQuantity: 8,
  description: 'Created by Playwright EVN-141',
  editedDescription: 'Edited by Playwright EVN-141',
} as const;

// pages load slowly (the first render shows "Loading... Thank you for your patience.")
const PAGE_READY_TIMEOUT = 60 * 1000;

interface CreatedData {
  equipmentIds: string[];
  roomIds: string[];
}

test.describe('EVN-141 Admin Manage Equipment', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  let created: CreatedData;

  test.beforeAll(async ({ request }) => {
    // Leftovers of an interrupted run: AUTO-EVN141- Rooms (Equipment is deleted below once its Room is gone)
    await cleanupLeftoverRooms('EVN-141', request, API_BASE, API_HEADERS, `${TEST_DATA.prefix}-`);
    await cleanupLeftoverEquipment(request);
  });

  test.beforeEach(async () => {
    created = { equipmentIds: [], roomIds: [] };
  });

  test.afterEach(async ({ page }) => {
    // Rooms first (they hold the Equipment), then Equipment; each DELETE is verified with a GET (404)
    await cleanupResources('EVN-141', page.request, API_BASE, API_HEADERS, [
      ...created.roomIds.map((id) => ({ path: `/resources/${id}`, label: `Room ${id}` })),
      ...created.equipmentIds.map((id) => ({ path: `/equipment/${id}`, label: `Equipment ${id}` })),
    ]);
  });

  test('1. Search And Reset Equipment Listing Search', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    const pagination = page.getByText(/^\d+-\d+ of \d+$/);
    const initialPagination = (await pagination.innerText()).trim();

    await searchEquipment(page, eq.name);
    const rows = dataRows(page);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(eq.name);

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(searchBox(page)).toHaveValue('');
    await expect(pagination).toHaveText(initialPagination);
    expect(await dataRows(page).count()).toBeGreaterThan(1);
  });

  test('2. View Equipment Details From Listing', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created, { description: TEST_DATA.description });
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);

    await equipmentRow(page, eq.name).getByRole('button', { name: 'Expand Row' }).first().click();
    const panel = page.getByRole('dialog').filter({ hasText: 'Equipment Information' });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(eq.name);
    await expect(panel).toContainText('Active');
    await expect(panel).toContainText(String(TEST_DATA.quantity));
    await expect(panel).toContainText(eq.facilityName);
    await expect(panel).toContainText(TEST_DATA.description);
    await expect(panel.getByRole('button', { name: 'Edit' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Delete' })).toBeVisible();
  });

  test('3. Add New Equipment With Valid Details', async ({ page }) => {
    const name = uniqueName('ADD');
    await gotoEquipmentList(page);
    await page.getByRole('button', { name: 'Add New Equipment' }).click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Add Equipment' });
    const save = dialog.getByRole('button', { name: 'Save' });

    // Status defaults to Active; Save stays disabled until every required field is filled
    await expect(dialog.getByRole('textbox', { name: 'Select Status' })).toHaveValue('Active');
    await expect(save).toBeDisabled();
    await dialog.getByRole('textbox', { name: 'Name *' }).fill(name);
    await expect(save).toBeDisabled();
    await dialog.getByRole('textbox', { name: 'Qty *' }).fill(String(TEST_DATA.quantity));
    await expect(save).toBeDisabled();
    const facilityName = await selectOption(dialog, 'Select Facility', TEST_DATA.facilityName || undefined);
    await expect(save).toBeEnabled(); // Description is optional

    const response = page.waitForResponse(isApi('POST', '/equipment'));
    await save.click();
    const res = await response;
    expect(res.status()).toBe(201);
    created.equipmentIds.push((await res.json()).data.equipmentId);
    await expect(dialog).toBeHidden();

    await searchEquipment(page, name);
    const row = equipmentRow(page, name);
    await expect(row).toBeVisible();
    await expect(row).toContainText('Active');
    await expect(row).toContainText(facilityName);
  });

  test('4. Prevent Equipment With Duplicate Name Under Same Facility', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    await page.getByRole('button', { name: 'Add New Equipment' }).click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Add Equipment' });
    // same Facility as the existing Equipment (the one chosen when it was created)
    await selectOption(dialog, 'Select Facility', eq.facilityName);
    await dialog.getByRole('textbox', { name: 'Qty *' }).fill(String(TEST_DATA.quantity));
    await dialog.getByRole('textbox', { name: 'Name *' }).fill(eq.name);

    const response = page.waitForResponse(isApi('POST', '/equipment'));
    await dialog.getByRole('button', { name: 'Save' }).click();
    const res = await response;
    const body = await res.text();
    const dupId = /"equipmentId":"([^"]+)"/.exec(body)?.[1];
    if (dupId) created.equipmentIds.push(dupId); // clean it up even if the system wrongly accepts it
    expect(res.status(), `a duplicate name should be rejected, actual response: ${body}`).toBeGreaterThanOrEqual(400);
    await expect(page.getByText(/already exists|duplicate/i).first()).toBeVisible();

    // there is still only one Equipment with this name
    await page.keyboard.press('Escape');
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await expect(equipmentRow(page, eq.name)).toHaveCount(1);
  });

  test('5. Edit Existing Equipment Details', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Edit');

    const dialog = page.getByRole('dialog').filter({ hasText: 'Edit Equipment' });
    await expect(dialog.getByRole('textbox', { name: 'Name *' })).toHaveValue(eq.name);
    await dialog.getByRole('textbox', { name: 'Qty *' }).fill(String(TEST_DATA.editedQuantity));
    await dialog.getByRole('textbox', { name: 'Enter Description' }).fill(TEST_DATA.editedDescription);

    const response = page.waitForResponse(isApi('PATCH', `/equipment/${eq.id}`));
    await dialog.getByRole('button', { name: 'Save' }).click();
    expect((await response).ok()).toBeTruthy();
    await expect(dialog).toBeHidden();

    const row = equipmentRow(page, eq.name);
    await expect(row).toContainText(String(TEST_DATA.editedQuantity));
    const data = await getEquipment(page, eq.id);
    expect(data.quantity).toBe(TEST_DATA.editedQuantity);
    expect(data.description).toBe(TEST_DATA.editedDescription);
  });

  test('6. Deactivate Equipment Via Edit Status When Not Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Edit');

    const dialog = page.getByRole('dialog').filter({ hasText: 'Edit Equipment' });
    await selectOption(dialog, 'Select Status', 'Inactive');
    const response = page.waitForResponse(isApi('PATCH', `/equipment/${eq.id}`));
    await dialog.getByRole('button', { name: 'Save' }).click();
    expect((await response).ok()).toBeTruthy();
    await expect(dialog).toBeHidden();

    await expect(equipmentRow(page, eq.name)).toContainText('Inactive');
    expect((await getEquipment(page, eq.id)).status).toBe('inactive');
  });

  // Rule confirmed with the team (ticket, verified by Zheng Hean Tan): deactivation does NOT check whether the Equipment
  // is used by a Room - the admin can set it to Inactive directly (it is then hidden on the ABO Portal). Only deletion
  // checks the Room binding (Test Case 11). TC7 / TC9 therefore expect a successful deactivation.
  test('7. Deactivate Equipment Via Edit Status When Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    const room = await createActiveRoomUsingEquipment(page, created, eq);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Edit');

    const dialog = page.getByRole('dialog').filter({ hasText: 'Edit Equipment' });
    await selectOption(dialog, 'Select Status', 'Inactive');
    const response = page.waitForResponse(isApi('PATCH', `/equipment/${eq.id}`));
    await dialog.getByRole('button', { name: 'Save' }).click();

    await expectDeactivatedWhileInUse(page, eq, room, await response);
    await expect(dialog).toBeHidden();
  });

  test('8. Deactivate Equipment Not Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Deactivate');

    const confirm = page.getByRole('dialog').filter({ hasText: 'Deactivate Equipment' });
    await expect(confirm).toContainText('Are you sure you want to deactivate this equipment?');
    const response = page.waitForResponse(isApi('PATCH', `/equipment/${eq.id}`));
    await confirm.getByRole('button', { name: 'Confirm' }).click();
    expect((await response).ok()).toBeTruthy();

    await expect(equipmentRow(page, eq.name)).toContainText('Inactive');
    expect((await getEquipment(page, eq.id)).status).toBe('inactive');

    // an Inactive Equipment must not be offered in the Equipment list of Add Room for its Facility
    // (the dropdown is only opened, the Room is not saved)
    const options = await addRoomEquipmentOptions(page, eq.facilityName);
    expect(options.length).toBeGreaterThan(0);
    expect(options).not.toContain(eq.name);
  });

  test('9. Deactivate Equipment Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    const room = await createActiveRoomUsingEquipment(page, created, eq);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Deactivate');

    // deactivation is allowed even though an Active Room uses the Equipment (see the rule above Test Case 7)
    const confirm = page.getByRole('dialog').filter({ hasText: 'Deactivate Equipment' });
    await expect(confirm).toContainText('Are you sure you want to deactivate this equipment?');
    const response = page.waitForResponse(isApi('PATCH', `/equipment/${eq.id}`));
    await confirm.getByRole('button', { name: 'Confirm' }).click();

    await expectDeactivatedWhileInUse(page, eq, room, await response);
  });

  test('10. Delete Equipment Not Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Delete');

    const confirm = page.getByRole('dialog').filter({ hasText: 'Delete Equipment' });
    await expect(confirm).toContainText('This action cannot be undone.');
    const response = page.waitForResponse(isApi('DELETE', `/equipment/${eq.id}`));
    await confirm.getByRole('button', { name: 'Confirm' }).click();
    expect((await response).ok()).toBeTruthy();

    await expect(equipmentRow(page, eq.name)).toHaveCount(0);
    const res = await page.request.get(`${API_BASE}/equipment/${eq.id}`, { headers: API_HEADERS });
    expect(res.status()).toBe(404);
  });

  test('11. Delete Equipment Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    const room = await createActiveRoomUsingEquipment(page, created, eq);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Delete');

    const del = page.waitForResponse(isApi('DELETE', `/equipment/${eq.id}`)).catch(() => null);
    const confirm = page.getByRole('dialog').filter({ hasText: 'Delete Equipment' });
    await confirm.getByRole('button', { name: 'Confirm' }).click();

    await expectBlockedByActiveRoom(page, room, await del);
    await page.keyboard.press('Escape');
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await expect(equipmentRow(page, eq.name)).toHaveCount(1);
    expect((await getEquipment(page, eq.id)).status).toBe('active');
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface EquipmentRef {
  id: string;
  name: string;
  /** Facility chosen in the Add Equipment dialog (dynamic: the first option unless EVN141_FACILITY_NAME is set) */
  facilityName: string;
}

let nameSeq = 0;

/** Unique automation test name with a common prefix, to find and clean up */
function uniqueName(label: string): string {
  nameSeq += 1;
  return `${TEST_DATA.prefix}-${label}-${Date.now()}-${nameSeq}`;
}

/** Match a combookingas API response (method + path suffix) */
function isApi(method: string, path: string) {
  return (r: { url(): string; request(): { method(): string } }) =>
    r.request().method() === method && new URL(r.url()).pathname.endsWith(`/combookingas/v1${path}`);
}

/**
 * Create an Active test Equipment through the UI (Add New Equipment dialog) and register it for cleanup.
 * Note: a direct page.request POST /equipment is rejected by the backend with 400 combookingas-validation-failed
 *     (the same body sent from the browser page returns 201), so precondition data is always created through the UI; GET / DELETE use the API.
 */
async function createEquipmentViaUi(
  page: Page,
  created: CreatedData,
  opts: { description?: string; label?: string } = {}
): Promise<EquipmentRef> {
  const name = uniqueName(opts.label ?? 'EQ');
  await gotoEquipmentList(page);
  await page.getByRole('button', { name: 'Add New Equipment' }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Add Equipment' });
  const facilityName = await selectOption(dialog, 'Select Facility', TEST_DATA.facilityName || undefined);
  await dialog.getByRole('textbox', { name: 'Qty *' }).fill(String(TEST_DATA.quantity));
  if (opts.description) {
    await dialog.getByRole('textbox', { name: 'Enter Description' }).fill(opts.description);
  }
  await dialog.getByRole('textbox', { name: 'Name *' }).fill(name);
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled();

  const response = page.waitForResponse(isApi('POST', '/equipment'));
  await dialog.getByRole('button', { name: 'Save' }).click();
  const res = await response;
  if (res.status() !== 201) {
    throw new Error(`creating test Equipment ${name} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  }
  const id: string = (await res.json()).data.equipmentId;
  created.equipmentIds.push(id);
  await expect(dialog).toBeHidden();
  return { id, name, facilityName };
}

async function getEquipment(page: Page, id: string): Promise<{ status: string; quantity: number; description: string }> {
  const res = await page.request.get(`${API_BASE}/equipment/${id}`, { headers: API_HEADERS });
  await expectStatus(res, 200, `get Equipment ${id}`);
  return (await res.json()).data;
}

/**
 * Leftovers of an interrupted run: delete every Equipment named AUTO-EVN141-* (verified, reported if still there).
 * Confirmed 2026-10-30: GET /equipment?limit=100 -> data.equipment[] + pagination.next (cursor, sent back as `next`);
 * the first page can be short (9 rows) while more pages exist, so all pages are read.
 */
async function cleanupLeftoverEquipment(request: APIRequestContext): Promise<void> {
  const list: { equipmentId: string; name?: string }[] = [];
  let next: string | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await request.get(`${API_BASE}/equipment?limit=100${next ? `&next=${encodeURIComponent(next)}` : ''}`, { headers: API_HEADERS });
    if (!res.ok()) {
      console.log(`[EVN-141] leftover Equipment check stopped: GET /equipment -> HTTP ${res.status()}`);
      break;
    }
    const body = await res.json();
    const rows = body.data?.equipment ?? [];
    list.push(...rows);
    next = body.pagination?.next || undefined;
    if (!next || rows.length === 0) break;
  }
  const ours = list.filter((e) => e.name?.startsWith(`${TEST_DATA.prefix}-`));
  if (ours.length === 0) return;
  console.log(`[EVN-141] removing ${ours.length} leftover Equipment`);
  await cleanupResources(
    'EVN-141 leftovers',
    request,
    API_BASE,
    API_HEADERS,
    ours.map((e) => ({ path: `/equipment/${e.equipmentId}`, label: `Equipment ${e.name}` }))
  );
}

async function expectStatus(res: APIResponse, status: number, action: string): Promise<void> {
  if (res.status() !== status) {
    throw new Error(`${action} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  }
}

/** Find the resourceId by Room name (the Room save API sometimes returns 504 although the backend created it) */
async function findRoomIdByName(page: Page, roomName: string): Promise<string | undefined> {
  const res = await page.request.get(`${API_BASE}/resources?limit=100`, { headers: API_HEADERS });
  if (!res.ok()) return undefined;
  // the new domain (since 2026-10-19) returns name instead of venueNames; both are checked
  const resources: { resourceId: string; name?: string; venueNames?: string[] }[] = (await res.json()).data?.resources ?? [];
  return resources.find((r) => r.name === roomName || r.venueNames?.includes(roomName))?.resourceId;
}

async function gotoEquipmentList(page: Page): Promise<void> {
  await page.goto(EQUIPMENT_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Add New Equipment' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  await expect(page.getByText(/^\d+-\d+ of \d+$/)).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

function searchBox(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Search by Equipment or Facility name' });
}

/**
 * Note (confirmed backend defect): GET /equipment?name=... pages by 10 first and then filters the current page by name,
 * and the frontend reads page 1 only. With more than 10 Equipment and the target not on page 1, the search returns an empty list (No Results Available).
 * On failure the last search response is attached to the report for the defect.
 */
async function searchEquipment(page: Page, keyword: string): Promise<void> {
  await searchBox(page).fill(keyword);
  const response = page.waitForResponse(
    (r) => isApi('GET', '/equipment')(r) && new URL(r.url()).searchParams.get('name') === keyword
  );
  await page.getByRole('button', { name: 'Search' }).click();
  const res = await response;
  const lastResponse = `${res.url()}\nHTTP ${res.status()}\n${(await res.text().catch(() => '')).slice(0, 3000)}`;
  try {
    await expect(equipmentRow(page, keyword).first()).toBeVisible();
  } catch (e) {
    await test.info().attach('search-response', { body: lastResponse, contentType: 'text/plain' });
    throw e;
  }
}

/** Data rows of the Listing (each row ends with a "..." action button; the table also has empty separator rows) */
function dataRows(page: Page): Locator {
  return page.getByRole('row').filter({ has: page.getByRole('button', { name: '...' }) });
}

async function openRowMenuItem(page: Page, name: string, item: 'Edit' | 'Deactivate' | 'Delete'): Promise<void> {
  await equipmentRow(page, name).getByRole('button', { name: '...' }).click();
  // since 2026-10-19 (new domain) the "..." menu is rendered as menu > menuitem; listitem is kept for the old structure
  await page
    .getByRole('menuitem', { name: item, exact: true })
    .or(page.getByRole('listitem').filter({ hasText: new RegExp(`^\\s*${item}\\s*$`) }))
    .first()
    .click();
}

function equipmentRow(page: Page, name: string): Locator {
  return dataRows(page).filter({ hasText: name });
}

/**
 * Custom dropdown: click the textbox to open -> choose an option -> check the shown value; returns the chosen text.
 * option given: that option (exact text). option undefined: the first option the dropdown offers in this environment
 * (no fixed MY / QA data). Options are role=option (role=listitem in older builds); only the visible ones of the open
 * dropdown are taken (closed dropdowns keep their options in the DOM).
 */
async function selectOption(root: Page | Locator, textboxName: string, option?: string): Promise<string> {
  const textbox = root.getByRole('textbox', { name: textboxName, exact: true });
  await textbox.click();
  const visible = root.locator('[role="option"]:visible, [role="listbox"]:visible [role="listitem"]');
  await expect(visible.first(), `dropdown "${textboxName}" shows no option`).toBeVisible();
  const target = option
    ? visible.filter({ hasText: new RegExp(`^\\s*${escapeRegExp(option)}\\s*$`) }).first()
    : visible.first();
  const text = (await target.innerText()).trim();
  await target.click();
  await expect(textbox).toHaveValue(text);
  return text;
}

/**
 * Negative check: the action is blocked and the message lists the Active Room (name or ID) that uses the Equipment.
 * response null means the frontend blocked it before calling the API; when the API was called, the response must be a failure.
 * For diagnosis the API response and the page message (alert / dialog) are recorded first and attached to the report.
 */
async function expectBlockedByActiveRoom(
  page: Page,
  room: { id: string; name: string },
  response: ResponseLike | null
): Promise<void> {
  const body = response ? await response.text().catch(() => '') : '(API not called)';
  const feedback = page.getByRole('alert').or(page.getByRole('dialog')).or(page.getByText(/in use by one or more rooms?/i));
  await expect
    .poll(async () => (await feedback.allInnerTexts()).join(' ').trim(), { timeout: 10000 })
    .not.toBe('')
    .catch(() => {});
  const shown = (await feedback.allInnerTexts()).map((t) => t.trim()).filter(Boolean).join(' | ');
  await test.info().attach('blocked-feedback', {
    body: `HTTP ${response?.status() ?? '-'} ${body}\nUI: ${shown}`,
    contentType: 'text/plain',
  });

  if (response) {
    expect(response.status(), `the action on an Equipment in use should be rejected by the backend, actual response: ${body}`).toBeGreaterThanOrEqual(400);
  }
  // Confirmed on QA 2026-11-13 (Delete): the page shows a red toast
  // "This equipment is in use by one or more rooms and cannot be deleted." (not role=alert, no room name);
  // the room is only named in the backend 409 body: "Equipment ... is assigned to active resource(s): <roomId>".
  // So: room name shown on the page -> OK; otherwise the generic in-use message must be shown AND the backend
  // response must name this room.
  const roomOnPage = page.getByText(new RegExp(`${escapeRegExp(room.name)}|${room.id}`)).first();
  const inUseMessage = page.getByText(/in use by one or more rooms?/i).first();
  await expect(
    roomOnPage.or(inUseMessage),
    `the message should say the Equipment is used by an Active Room, actual page message: "${shown}"`
  ).toBeVisible();
  if (!(await roomOnPage.isVisible())) {
    await test.info().attach('in-use-message', { body: await inUseMessage.innerText(), contentType: 'text/plain' });
    expect(response, 'when the page message lists no Room name, the backend response must tell which Room').not.toBeNull();
    expect(body, `the backend response should name the Room ${room.id} that uses the Equipment`).toContain(room.id);
  }
}

type ResponseLike = { status(): number; text(): Promise<string> };

/**
 * Positive check for TC7 / TC9 (deactivation is not blocked by a Room binding): the PATCH succeeds (HTTP 200), the API
 * and the Listing show the Equipment as Inactive, and the Room that uses it still exists and is still Active
 * (deactivating the Equipment does not change the Room). The response is attached to the report.
 */
async function expectDeactivatedWhileInUse(
  page: Page,
  eq: EquipmentRef,
  room: { id: string; name: string },
  response: ResponseLike
): Promise<void> {
  const body = await response.text().catch(() => '');
  await test.info().attach('deactivate-response', { body: `HTTP ${response.status()} ${body.slice(0, 2000)}`, contentType: 'text/plain' });
  expect(response.status(), `deactivating an Equipment used by an Active Room should succeed, actual response: ${body.slice(0, 500)}`).toBe(200);

  expect((await getEquipment(page, eq.id)).status, 'the Equipment is saved as inactive').toBe('inactive');
  await expect(equipmentRow(page, eq.name), 'the Listing shows the Equipment as Inactive').toContainText('Inactive');

  const roomRes = await page.request.get(`${API_BASE}/resources/${room.id}`, { headers: API_HEADERS });
  await expectStatus(roomRes, 200, `get Room ${room.id}`);
  expect((await roomRes.json()).data.status, `the Room ${room.name} that uses the Equipment stays active`).toBe('active');
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Create an Active test Room through the UI (Add Room page) with the given Equipment as Add-On Equipment.
 * Precondition data of Scenario 7 / 9 / 11; the Room is registered in created.roomIds and deleted before the Equipment in afterEach.
 * The Room is created in the Facility of the Equipment (an Add-On can only be chosen in its own Facility). Room Information
 * and Room Rate use the shared helpers of tests/helpers/room.helpers.ts, which read the Room Type / Room Layout / days from
 * the page instead of fixed MY values (former "Meeting room" / "Conference" / checkbox-{i}-{Day} ids).
 */
async function createActiveRoomUsingEquipment(
  page: Page,
  created: CreatedData,
  equipment: EquipmentRef
): Promise<{ id: string; name: string }> {
  const roomName = uniqueName('ROOM');

  await openAddRoom(page);
  const main = page.getByRole('main');

  // Room Information (Facility = the Equipment's Facility; Room Type / Layout = what the dropdowns offer)
  await fillRoomInformation(page, roomName, { facilityName: equipment.facilityName, capacity: 10, squareFootage: 10 });

  // Add-On Equipment: this Equipment
  await main.getByRole('button', { name: '+ Add Equipment' }).click();
  await selectOption(main, 'Equipment Name', equipment.name);
  // Price label: "Price (JPY) *", shown in Japanese 「価格 (JPY) *」 on the English UI since 2026-12-18
  await main.getByRole('textbox', { name: /^(Price|価格)\s*[(（]JPY[)）]/ }).last().fill(ROOM_DATA.addOnPrice);

  // Room Rate (side panel): weekdays 10:00 - 21:00 (days located by checkbox name, English / Japanese)
  await addRoomRate(page, ROOM_DATA.roomRate.days);

  // save the Room
  const response = page.waitForResponse(isApi('POST', '/resources'), { timeout: PAGE_READY_TIMEOUT });
  await main.getByRole('button', { name: 'Save' }).click();
  const res = await response;
  let roomId: string | undefined = /"resourceId":"([^"]+)"/.exec(await res.text().catch(() => ''))?.[1];
  if (!roomId) {
    // on an occasional gateway 504 (upstream request timeout) the backend may have created it: confirm by name with polling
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

/**
 * Open Add Room -> choose the Facility (the Equipment's one) -> add an Add-On Equipment and return all options of the
 * dropdown (the Room is not saved)
 */
async function addRoomEquipmentOptions(page: Page, facilityName: string): Promise<string[]> {
  await openAddRoom(page);
  const main = page.getByRole('main');
  await selectOption(main, 'Facility', facilityName);
  await main.getByRole('button', { name: '+ Add Equipment' }).click();
  const equipmentName = main.getByRole('textbox', { name: 'Equipment Name', exact: true });
  await equipmentName.click();
  // the page has other (hidden) dropdown listboxes: only the options of the open, visible one are taken
  const options = main.locator('[role="option"]:visible');
  await expect(options.first()).toBeVisible();
  return (await options.allInnerTexts()).map((t) => t.trim());
}
