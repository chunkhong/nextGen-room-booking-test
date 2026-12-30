import { test, expect, request, APIRequestContext, Browser, Page, Locator } from '@playwright/test';
import * as fs from 'fs';
import { ADMIN_AUTH_FILE } from '../../utils/adminAuth';
import { EVN292_FIXTURE } from '../data/evn292.data';
import { ROOM_DATA } from '../data/room.data';
import { openAdmin } from './fixtureFacility';
import { createBookableRoom } from './fixtureRoom';
import { cleanupResources, cleanupLeftoverRooms, reportCleanupNeeded } from './cleanup';
import {
  ADMIN_ORIGIN,
  API_BASE,
  API_HEADERS,
  PAGE_READY_TIMEOUT,
  RoomRef,
  getAllPages,
  isApi,
  selectOption,
} from './room.helpers';
import type { Closure } from './closures';
import { facilityField, facilityPhoneInput } from './facilityForm';

/**
 * EVN-292 Test Case 5 fallback data (option B, agreed 2026-11-18): a dedicated test room that makes the
 * no-results page reproducible without depending on the rooms QA happens to have. See EVN292_FIXTURE.
 *
 * Admin steps reuse selectors already confirmed on QA:
 *   - Facility list / Add Facility form / Operating Hours drawer / Activate-Deactivate dialog: tests/EVN-64.spec.ts
 *   - Add Room + Room Rate with a bookable Room Type: tests/helpers/fixtureRoom.ts
 *   - Room cleanup (DELETE + GET 404 check): tests/helpers/cleanup.ts
 */

const FACILITY_LIST_URL = `${ADMIN_ORIGIN}/en-us/affiliate/booking?tab=facilities`;
const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export interface NoResultsFixture {
  facility: { id: string; name: string };
  room: RoomRef;
}

/**
 * Create the fixture through the Admin Portal, run `fn`, then always clean up
 * (room deleted + verified, facility set back to Inactive). Cleanup never throws; leftovers are reported as CLEANUP NEEDED.
 */
export async function withNoResultsFixture(
  browser: Browser,
  abo: APIRequestContext,
  origin: string,
  fn: (fixture: NoResultsFixture) => Promise<void>
): Promise<void> {
  const { context, page: admin } = await openAdmin(browser, 'EVN-292 TC5');
  const roomIds: string[] = [];
  let facility: { id: string; name: string } | undefined;
  try {
    // leftovers of an interrupted run (only rooms with this prefix are touched)
    await cleanupLeftoverRooms('EVN-292', admin.request, API_BASE, API_HEADERS, `${ROOM_DATA.prefix}-${EVN292_FIXTURE.roomLabel}-`);
    facility = await ensureActiveFacility(admin);
    const room = await createBookableRoom(admin, abo, origin, {
      tag: 'EVN-292 TC5',
      facilityName: facility.name,
      label: EVN292_FIXTURE.roomLabel,
      rateWindow: EVN292_FIXTURE.rateWindow,
      range: { fromDays: 7, toDays: 21, minWindowMinutes: 30 },
      aboSyncTimeoutMs: EVN292_FIXTURE.aboSyncTimeoutMs,
      // not hard-coded: the Room Type options change with the QA data (env EVN292_FIXTURE_ROOM_TYPE overrides)
      roomType: EVN292_FIXTURE.roomType,
    });
    roomIds.push(room.id);
    await test.info().attach('TC5 fixture (created)', {
      body: JSON.stringify({ facility, room, rateWindow: EVN292_FIXTURE.rateWindow }, null, 2),
      contentType: 'text/plain',
    });
    await fn({ facility, room });
  } finally {
    await cleanupResources(
      'EVN-292',
      admin.request,
      API_BASE,
      API_HEADERS,
      roomIds.map((id) => ({ path: `/resources/${id}`, label: `TC5 test room ${id}` }))
    );
    if (facility) await deactivateFacility(admin, facility);
    await context.close().catch(() => {});
  }
}

/**
 * Closures that cover `ymd` in the facility (read-only). GET /closures is Admin only: the ABO session gets
 * HTTP 403 combookingas-forbidden (QA 2026-12-22), so the saved Admin session is used in its own request context.
 */
export async function closuresOn(facilityId: string, ymd: string): Promise<Closure[]> {
  const hint = 'run: npx playwright test --project=admin-setup --headed (approve MFA), then re-run';
  if (!fs.existsSync(ADMIN_AUTH_FILE)) throw new Error(`Reading closures needs an Admin session (${ADMIN_AUTH_FILE}); ${hint}`);
  const context = await request.newContext({ storageState: ADMIN_AUTH_FILE, ignoreHTTPSErrors: true });
  try {
    const all = await getAllPages<Closure>(context, '/closures', 'closures').catch((e) => {
      throw new Error(`Reading closures with the Admin session failed (${String(e).slice(0, 200)}); if it has expired, ${hint}`);
    });
    return all.filter((c) => c.facility.facilityId === facilityId && c.startDate <= ymd && c.endDate >= ymd);
  } finally {
    await context.dispose();
  }
}

interface FacilityData {
  facilityId: string;
  name: string;
  status: 'active' | 'inactive';
}

async function findFacility(admin: Page, name: string): Promise<FacilityData | undefined> {
  const res = await admin.request.get(`${API_BASE}/facilities?name=${encodeURIComponent(name)}&limit=100`, { headers: API_HEADERS });
  if (!res.ok()) throw new Error(`List Facilities failed: HTTP ${res.status()}`);
  return ((await res.json()).data?.facilities ?? []).find((f: FacilityData) => f.name === name);
}

/** Reuse the fixed facility (the QA backend cannot delete Facilities); create it once if missing, then make it Active */
async function ensureActiveFacility(admin: Page): Promise<{ id: string; name: string }> {
  const name = EVN292_FIXTURE.facilityName;
  let f = await findFacility(admin, name);
  if (!f) {
    const id = await createFacility(admin, name);
    return { id, name };
  }
  const ref = { id: f.facilityId, name };
  if (f.status !== 'active') await setFacilityStatus(admin, ref, 'Activate');
  f = await findFacility(admin, name);
  expect(f?.status, `fixture facility ${name} should be active`).toBe('active');
  return ref;
}


async function gotoFacilityList(admin: Page): Promise<void> {
  const pagination = admin.getByText(/^\d+-\d+ of \d+$/);
  // On first load the page sometimes hangs on "Loading..."; reload up to 2 times (same as EVN-64)
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt === 1) await admin.goto(FACILITY_LIST_URL, { waitUntil: 'domcontentloaded' });
    else await admin.reload({ waitUntil: 'domcontentloaded' });
    if (await expect(pagination).toBeVisible({ timeout: PAGE_READY_TIMEOUT / 2 }).then(() => true).catch(() => false)) break;
  }
  await expect(admin.getByRole('button', { name: 'Add New Facility' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

async function createFacility(admin: Page, name: string): Promise<string> {
  await gotoFacilityList(admin);
  await admin.getByRole('button', { name: 'Add New Facility' }).click();
  const main = admin.getByRole('main');
  await expect(main.getByRole('textbox', { name: 'Facility Name *' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });

  // Operating Hours (Save needs at least one entry)
  const h = EVN292_FIXTURE.hours;
  await admin.getByRole('button', { name: '+ Add Operation Hours' }).click();
  const drawer = admin.getByRole('dialog').filter({ hasText: 'Add Operating Hours' });
  await expect(drawer).toBeVisible();
  await pickTime(drawer, 'start', h.start);
  await pickTime(drawer, 'end', h.end);
  await drawer.getByRole('textbox', { name: 'Day(s)' }).click();
  for (const day of h.days) await drawer.locator(`label[for="checkbox-${WEEK_DAYS.indexOf(day)}-${day}"]`).click();
  await drawer.getByText('Add Operating Hours').click(); // close the dropdown
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer).toBeHidden();

  // Form fields; the name is filled last and blurred (other fields can reset it, see EVN-T205 / EVN-64)
  const f = EVN292_FIXTURE.facility;
  await facilityField(main, 'description').fill(f.description);
  await selectOption(main, 'Facility Status', 'Active');
  await facilityPhoneInput(main).fill(f.phoneNumber);
  await facilityField(main, 'address1').fill(f.address1);
  await facilityField(main, 'address2').fill(f.address2);
  await facilityField(main, 'city').fill(f.city);
  await selectOption(main, 'State/Province/Region', f.state);
  await facilityField(main, 'zipCode').fill(f.zipCode);
  await facilityField(main, 'mapLatLng').fill(f.mapLatLng);
  await facilityField(main, 'name').fill(name);
  await facilityField(main, 'description').click();
  await expect(facilityField(main, 'name')).toHaveValue(name);

  const response = admin.waitForResponse(isApi('POST', '/facilities'), { timeout: PAGE_READY_TIMEOUT });
  await main.getByRole('button', { name: 'Save' }).click();
  const res = await response;
  if (res.status() !== 201) throw new Error(`Create facility ${name} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  return (await res.json()).data.facilityId;
}

async function pickTime(drawer: Locator, which: 'start' | 'end', time: string): Promise<void> {
  const textbox = drawer.getByRole('textbox', { name: which === 'start' ? 'Start Time' : 'End Time' });
  await textbox.click();
  await drawer.getByTestId(`drawer-${which}-time-results-test-id`).getByRole('option', { name: time, exact: true }).click();
  await expect(textbox).toHaveValue(time);
}

/** Listing "..." menu -> Activate / Deactivate -> Confirm (same flow as EVN-64 setStatusViaUi) */
async function setFacilityStatus(admin: Page, facility: { id: string; name: string }, action: 'Activate' | 'Deactivate'): Promise<void> {
  await gotoFacilityList(admin);
  await admin.getByRole('textbox', { name: 'Search by facility name' }).fill(facility.name);
  const listed = admin.waitForResponse((r) => isApi('GET', '/facilities')(r) && new URL(r.url()).searchParams.get('name') === facility.name);
  await admin.getByRole('button', { name: 'Search' }).click();
  await listed;
  const row = admin.getByRole('row').filter({ has: admin.getByRole('button', { name: '...' }) }).filter({ hasText: facility.name }).first();
  await row.getByRole('button', { name: '...' }).click();
  await admin
    .getByRole('menuitem', { name: action, exact: true })
    .or(admin.getByRole('listitem').filter({ hasText: new RegExp(`^\\s*${action}\\s*$`) }))
    .first()
    .click();
  const confirm = admin.getByRole('dialog').filter({ hasText: `${action} Facility` });
  const response = admin.waitForResponse(isApi('PATCH', `/facilities/${facility.id}`));
  await confirm.getByRole('button', { name: 'Confirm' }).click();
  const res = await response;
  if (!res.ok()) throw new Error(`${action} facility ${facility.name} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  await expect(confirm).toBeHidden();
}

/** Cleanup: set the fixture facility back to Inactive so it is hidden from ABO again. Never throws. */
async function deactivateFacility(admin: Page, facility: { id: string; name: string }): Promise<void> {
  try {
    if ((await findFacility(admin, facility.name))?.status === 'active') await setFacilityStatus(admin, facility, 'Deactivate');
    const status = (await findFacility(admin, facility.name))?.status;
    if (status !== 'inactive') reportCleanupNeeded('EVN-292', `fixture facility ${facility.name} is "${status}", expected "inactive"`);
  } catch (e) {
    reportCleanupNeeded('EVN-292', `deactivating fixture facility ${facility.name} failed: ${String(e).slice(0, 300)}`);
  }
}

