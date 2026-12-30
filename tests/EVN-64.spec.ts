import { test, expect, Page, Locator, Browser } from '@playwright/test';
import * as fs from 'fs';
import { ngcomLoginAndNavigate, switchToTab, NGCOM_AUTH_FILE } from '../utils/ngcomLogin';
import { EVN64_DATA, UPLOAD_LIMITS } from './data/evn64.data';
import { cleanupResources, cleanupLeftoverRooms, reportCleanupNeeded } from './helpers/cleanup';
import { AboBasePage } from './pages/AboBasePage';
import { facilityField, facilityPhoneInput } from './helpers/facilityForm';

/**
 * Goal: Admin Portal - Create and Manage Facilities/Buildings (Story: EVN-64)
 *
 * Login: reuses the storageState of the chromium-admin project (tests/admin.setup.ts); ABO Portal (NGCOM)
 *        checks reuse the session saved by ngcom-setup (utils/ngcomLogin.ts). This file contains no credentials.
 * Selectors: all taken from probing the real QA pages on 2026-10-01 (English UI, /en-us/).
 * Test data:
 *   - The QA backend has no API to delete a Facility (DELETE /facilities/{id} returns 404), so most cases
 *     reuse one fixed Facility (EVN64_DATA.fixtureFacilityName, created through the UI if missing)
 *     and restore it to Active after each case.
 *   - Only Test Cases 2 / 4 create a new Facility with the AUTO-EVN64- prefix each run (the case requires it);
 *     afterEach tries DELETE first and, since the backend cannot delete Facilities, deactivates it and checks
 *     the status (the record stays in QA). beforeAll deactivates AUTO-EVN64- Facilities left Active by an interrupted run.
 *   - No case creates a Room any more (the former Test Case 13 "Prevent Facility Deactivation When Active
 *     Bookings Or Rooms Exist" was removed on request). beforeAll / ensureFixtureFacility still delete
 *     AUTO-EVN64-ROOM- Rooms left by older runs, because an Active Room on the fixture blocks Deactivate (HTTP 409).
 *   - Test Cases keep their original numbers (1-12, 14, 15); there is no Test Case 13.
 *   - Cleanup failures are reported as "CLEANUP NEEDED" annotations.
 * Configurable values (upload limits, feature flags, ...) live in tests/data/evn64.data.ts.
 */

const ADMIN_ORIGIN = new URL(
  process.env.FACILITY_BOOKING_URL ||
    'https://admin-qa.jp-preprod.ngcom.amway.net/en-us/affiliate/booking?tab=facilities'
).origin;
const FACILITY_LIST_URL = `${ADMIN_ORIGIN}/en-us/affiliate/booking?tab=facilities`;
const EDIT_FACILITY_URL = (id: string) => `${ADMIN_ORIGIN}/en-us/affiliate/booking/facilities/edit/${id}`;
const API_BASE = `${ADMIN_ORIGIN}/api/combookingas/v1`;

const NGCOM_BOOKING_URL =
  process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;
/** ABO login entry page (site top /business/events/); NGCOM_BOOKING_URL stays the base for sub-page URLs */
const NGCOM_ENTRY_URL = process.env.NGCOM_ENTRY_URL || `${NGCOM_ORIGIN}/business/events/`;
const ABO_FACILITY_URL = (id: string) => `${NGCOM_ORIGIN}/business/events/booking/facilities/${id}`;

// Fixed business headers the Admin Portal frontend sends to the combookingas API
// (not credentials; authentication comes from the storageState cookies)
const API_HEADERS = {
  'x-amway-channel': 'WEB',
  'x-amway-tenant': '070',
  'x-amway-country': 'jp',
  'x-amway-vertical': 'DEFAULT',
  'accept-language': 'en-us',
};

const PAGE_READY_TIMEOUT = 60 * 1000;
/** ABO Portal data sync can be delayed: max polling time (the page is reloaded on every poll) */
const ABO_SYNC_TIMEOUT = 3 * 60 * 1000;

const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
type WeekDay = (typeof WEEK_DAYS)[number];

interface Hours {
  start: string;
  end: string;
  days: readonly WeekDay[];
}

interface FacilityRef {
  id: string;
  name: string;
}

interface FacilityData {
  facilityId: string;
  name: string;
  description: string;
  status: 'active' | 'inactive';
  address: { line1: string; line2?: string; city: string; state: string; postalCode: string };
  operationHours: { days: string[]; startTime: string; endTime: string }[];
  images: { uploadId: string; imageUrl: string }[];
}

interface CreatedData {
  facilities: FacilityRef[];
}

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test.describe('EVN-64 Admin Create and Manage Facilities', () => {
  test.describe.configure({ timeout: 10 * 60 * 1000 });

  let created: CreatedData;

  test.beforeAll(async ({ browser }, testInfo) => {
    // Leftovers of an interrupted run: Rooms named AUTO-EVN64-ROOM-* (deleted, verified) and Facilities named
    // AUTO-EVN64-* other than the fixture that are still Active (deactivated through the UI, verified).
    const context = await browser.newContext(testInfo.project.use);
    const page = await context.newPage();
    try {
      await cleanupLeftoverRooms('EVN-64', page.request, API_BASE, API_HEADERS, `${EVN64_DATA.prefix}-ROOM-`);
      const leftovers = (await listFacilities(page, EVN64_DATA.prefix).catch(() => [] as FacilityData[])).filter(
        (f) => f.name.startsWith(`${EVN64_DATA.prefix}-`) && f.name !== EVN64_DATA.fixtureFacilityName && f.status === 'active'
      );
      for (const f of leftovers) await retireFacility(page, { id: f.facilityId, name: f.name });
    } finally {
      await context.close();
    }
  });

  test.beforeEach(async () => {
    created = { facilities: [] };
  });

  test.afterEach(async ({ page }) => {
    // Facilities created by this case: deleted if the backend allows it, otherwise deactivated (verified)
    for (const f of created.facilities) await retireFacility(page, f);
    // Restore the fixed Facility to Active for the following cases (verified)
    const fixture = await findFacilityByName(page, EVN64_DATA.fixtureFacilityName).catch(() => undefined);
    if (fixture) {
      try {
        if ((await getFacility(page, fixture.id)).status !== 'active') await setStatusViaUi(page, fixture, 'Activate');
        const status = (await getFacility(page, fixture.id)).status;
        if (status !== 'active') reportCleanupNeeded('EVN-64', `fixture ${fixture.name} is "${status}", expected "active"`);
      } catch (e) {
        reportCleanupNeeded('EVN-64', `restoring fixture ${fixture.name} to Active failed: ${String(e).slice(0, 300)}`);
      }
    }
  });

  test('1. Search And Reset Facility Listing', async ({ page }) => {
    const fixture = await ensureFixtureFacility(page, created);
    await gotoFacilityList(page);
    const total = await dataRows(page).count();

    await searchFacility(page, fixture.name);
    await expect(dataRows(page)).toHaveCount(1);
    await expect(dataRows(page).first()).toContainText(fixture.name);

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(searchBox(page)).toHaveValue('');
    await expect(dataRows(page)).toHaveCount(total);
    expect(total).toBeGreaterThan(1);
  });

  test('2. Create New Facility With Valid Required And Optional Details', async ({ page }) => {
    const name = uniqueName('ADD');
    await openAddFacility(page);
    const save = page.getByRole('main').getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();

    await addHoursViaUi(page, EVN64_DATA.defaultHours);
    await fillFacilityForm(page, name);
    await expect(save).toBeEnabled();

    const response = page.waitForResponse(isApi('POST', '/facilities'), { timeout: PAGE_READY_TIMEOUT });
    await save.click();
    const res = await response;
    expect(res.status(), await res.text()).toBe(201);
    const id: string = (await res.json()).data.facilityId;
    created.facilities.push({ id, name });

    // The success toast is short-lived and its text is not defined in the requirements: record it only,
    // never fail on it. Success is decided by the backend 201 + listing + data checks.
    const toast = page.getByTestId('toast-result-testid').or(page.getByText(/Facility Added Successfully/i)).first();
    const toastText = await toast
      .waitFor({ state: 'visible', timeout: 5000 })
      .then(() => toast.innerText())
      .catch(() => '(success toast not captured)');
    await test.info().attach('create-success-toast', { body: toastText, contentType: 'text/plain' });

    await gotoFacilityList(page);
    await searchFacility(page, name);
    const row = facilityRow(page, name);
    await expect(row).toContainText('Active');
    await expect(row).toContainText(EVN64_DATA.facility.state);
    await expect(row).toContainText(EVN64_DATA.facility.address2);

    const data = await getFacility(page, id);
    expect(data.description).toBe(EVN64_DATA.facility.description);
    expect(data.address.line2).toBe(EVN64_DATA.facility.address2);
    expect(data.operationHours).toEqual([toApiHours(EVN64_DATA.defaultHours)]);
  });

  test('3. Prevent Creating Facility With Duplicate Name', async ({ page }) => {
    const fixture = await ensureFixtureFacility(page, created);
    await openAddFacility(page);
    await addHoursViaUi(page, EVN64_DATA.defaultHours);
    await fillFacilityForm(page, fixture.name);

    const post = page.waitForResponse(isApi('POST', '/facilities'), { timeout: 15000 }).catch(() => null);
    await page.getByRole('main').getByRole('button', { name: 'Save' }).click();
    const res = await post;
    if (res?.status() === 201) {
      created.facilities.push({ id: (await res.json()).data.facilityId, name: fixture.name }); // deactivate it even if the system wrongly accepted it
    }
    if (res) expect(res.status(), 'A duplicate name should be rejected by the backend').toBeGreaterThanOrEqual(400);

    await expect(page.getByText('A facility with this name already exists').first()).toBeVisible();
    await expect(page).toHaveURL(/facilities\/add|booking/);
    const sameName = (await listFacilities(page, fixture.name)).filter((f) => f.name === fixture.name);
    expect(sameName).toHaveLength(1);
  });

  // ---------------------------------------------------------------------------
  // Test Case 4 / 5: Facility photo upload (feature is available on QA).
  // Photos are uploaded one file at a time, waiting for the counter after each, because a single
  // multi-file setInputFiles call is not processed reliably by the uploader.
  // ---------------------------------------------------------------------------
  test.describe('Facility Photo Upload', () => {
    test('4. Upload Facility Photos Within Size Format And Count Limits', async ({ page }) => {
      const name = uniqueName('PHOTO');
      const files = Array.from({ length: UPLOAD_LIMITS.maxPhotos }, (_, i) =>
        validImage(`evn64-photo-${i + 1}`, UPLOAD_LIMITS.acceptedMimeTypes[i % UPLOAD_LIMITS.acceptedMimeTypes.length])
      );

      await openAddFacility(page);
      await expect(uploadCounter(page)).toHaveText(uploadCounterText(0));
      await uploadPhotosOneByOne(page, files, 0);
      await expect(uploadedThumbnails(page)).toHaveCount(files.length);

      await addHoursViaUi(page, EVN64_DATA.defaultHours);
      await fillFacilityForm(page, name);
      const response = page.waitForResponse(isApi('POST', '/facilities'), { timeout: PAGE_READY_TIMEOUT });
      await page.getByRole('main').getByRole('button', { name: 'Save' }).click();
      const res = await response;
      expect(res.status(), await res.text()).toBe(201);
      const id: string = (await res.json()).data.facilityId;
      created.facilities.push({ id, name });

      // The backend stored every photo, in upload order
      const data = await getFacility(page, id);
      expect(data.images).toHaveLength(files.length);

      // The first photo is the listing thumbnail: the row's img must point to images[0].
      // The thumbnail <img> has no accessible name equal to the Facility name, so locate it by tag inside the row.
      await searchFacility(page, name);
      const thumb = facilityRow(page, name).locator('img').first();
      await expect(thumb).toBeAttached();
      const first = data.images[0];
      const srcPattern = [first.uploadId, first.imageUrl].filter(Boolean).map((s) => escapeRegExp(s)).join('|');
      await expect(thumb).toHaveAttribute('src', new RegExp(srcPattern));
    });

    test('5. Reject Facility Photos Exceeding Size Format Or Count Limits', async ({ page }) => {
      await openAddFacility(page);
      await expect(uploadCounter(page)).toHaveText(uploadCounterText(0));

      await test.step('Unsupported file format', async () => {
        const { name, mimeType } = UPLOAD_LIMITS.unsupportedFile;
        expect(UPLOAD_LIMITS.acceptedMimeTypes, 'unsupportedFile must not be an accepted format').not.toContain(mimeType);
        await uploadPhotos(page, [{ name, mimeType, buffer: tinyGif() }]);
        await expectUploadRejected(page, 0);
      });

      await test.step('File larger than the allowed size', async () => {
        const oversize = validImage('evn64-oversize', 'image/jpeg', UPLOAD_LIMITS.maxFileSizeMB * 1024 * 1024 + 1024);
        await uploadPhotos(page, [oversize]);
        await expectUploadRejected(page, 0);
      });

      await test.step('More photos than the maximum count', async () => {
        const allowed = Array.from({ length: UPLOAD_LIMITS.maxPhotos }, (_, i) =>
          validImage(`evn64-max-${i + 1}`, UPLOAD_LIMITS.acceptedMimeTypes[i % UPLOAD_LIMITS.acceptedMimeTypes.length])
        );
        await uploadPhotosOneByOne(page, allowed, 0);
        await uploadPhotos(page, [validImage('evn64-extra', 'image/png')]);
        await expectUploadRejected(page, UPLOAD_LIMITS.maxPhotos);
      });
    });
  });

  test('6. Add Operating Hours To Facility', async ({ page }) => {
    const fixture = await ensureFixtureFacility(page, created);
    await resetFixtureHours(page, fixture);
    await gotoEditFacility(page, fixture.id);

    await addHoursViaUi(page, EVN64_DATA.extraHours);
    await expect(hoursRow(page, EVN64_DATA.extraHours)).toBeVisible();
    await expect(hoursRow(page, EVN64_DATA.defaultHours)).toBeVisible();

    await saveFacilityEdit(page, fixture.id);
    await expect
      .poll(async () => (await getFacility(page, fixture.id)).operationHours)
      .toEqual(expect.arrayContaining([toApiHours(EVN64_DATA.extraHours), toApiHours(EVN64_DATA.defaultHours)]));
  });

  test('7. Prevent Operating Hours With End Time Earlier Than Start Time', async ({ page }) => {
    await openAddFacility(page);
    const drawer = await openHoursDrawer(page);
    const start = EVN64_DATA.invalidRangeStart;
    await pickTime(drawer, 'start', start);

    // The system prevents it by limiting the dropdown: only end times later than the start time are offered
    await drawer.getByRole('textbox', { name: 'End Time' }).click();
    const endOptions = (await drawer.getByTestId('drawer-end-time-results-test-id').getByRole('option').allInnerTexts()).map((t) => t.trim());
    expect(endOptions.length).toBeGreaterThan(0);
    expect(endOptions.filter((t) => t <= start), `End time must not allow values <= ${start}`).toEqual([]);
    await expect(drawer.getByRole('button', { name: 'Save' })).toBeDisabled();

    // Pick a valid start/end first, then move the start after the end -> expect a validation error or no save
    await drawer.getByText('Add Operating Hours').click(); // close the dropdown (not Escape, which would close the drawer)
    await pickTime(drawer, 'start', '09:00');
    await pickTime(drawer, 'end', '10:00');
    await pickDays(drawer, ['Monday']);
    await pickTime(drawer, 'start', '11:00');
    const endValue = await drawer.getByRole('textbox', { name: 'End Time' }).inputValue();
    if (endValue && endValue <= '11:00') {
      await expect(drawer.getByRole('button', { name: 'Save' })).toBeDisabled();
      await expect(drawer.getByRole('note')).toContainText(/end time|start time|after|earlier|later/i);
    }
    await drawer.getByRole('button', { name: 'Cancel' }).click();
    await expect(hoursTable(page).getByText('11:00')).toHaveCount(0);
  });

  test('8. Prevent Overlapping Operating Hours', async ({ page }) => {
    await openAddFacility(page);
    await addHoursViaUi(page, EVN64_DATA.defaultHours);

    const drawer = await openHoursDrawer(page);
    await fillHoursDrawer(drawer, EVN64_DATA.overlapHours);
    // conflict message: English, or Japanese since 2026-12-17 even on the English UI
    // (「時間の競合：この範囲はMon（09:00 - 17:00）と重複しています。」)
    await expect(drawer.getByText(/Time conflict: This range overlaps with|時間の競合/)).toBeVisible();
    await expect(drawer.getByText(`${EVN64_DATA.defaultHours.start} - ${EVN64_DATA.defaultHours.end}`, { exact: false })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Save' })).toBeDisabled();

    await drawer.getByRole('button', { name: 'Cancel' }).click();
    await expect(hoursDataRows(page)).toHaveCount(1);
  });

  test('9. Edit Existing Operating Hours', async ({ page }) => {
    const fixture = await ensureFixtureFacility(page, created);
    await resetFixtureHours(page, fixture);
    await gotoEditFacility(page, fixture.id);

    const [a, b] = EVN64_DATA.editEndTimes;
    const original = EVN64_DATA.defaultHours;
    const newEnd = original.end === a ? b : a;
    await hoursRow(page, original).getByTestId('first-icon-id').click();
    const drawer = page.getByRole('dialog').filter({ hasText: 'Edit Operating Hours' });
    await expect(drawer.getByRole('textbox', { name: 'Start Time' })).toHaveValue(original.start);
    await expect(drawer.getByRole('textbox', { name: 'End Time' })).toHaveValue(original.end);
    await pickTime(drawer, 'end', newEnd);
    await drawer.getByRole('button', { name: 'Save' }).click();
    await expect(drawer).toBeHidden();

    const edited = { ...original, end: newEnd };
    await expect(hoursRow(page, edited)).toBeVisible();
    await saveFacilityEdit(page, fixture.id);
    await expect.poll(async () => (await getFacility(page, fixture.id)).operationHours).toEqual([toApiHours(edited)]);
  });

  test('10. Delete Existing Operating Hours', async ({ page }) => {
    const fixture = await ensureFixtureFacility(page, created);
    await resetFixtureHours(page, fixture, [EVN64_DATA.defaultHours, EVN64_DATA.extraHours]);
    await gotoEditFacility(page, fixture.id);
    await expect(hoursDataRows(page)).toHaveCount(2);

    await hoursRow(page, EVN64_DATA.extraHours).getByTestId('second-icon-id').click();
    const confirm = page.getByRole('dialog').filter({ hasText: 'Are you sure you want to delete this operating hours?' });
    await expect(confirm).toContainText('This action cannot be undone.');
    await confirm.getByRole('button', { name: 'Confirm' }).click();

    await expect(hoursRow(page, EVN64_DATA.extraHours)).toHaveCount(0);
    await expect(hoursDataRows(page)).toHaveCount(1);
    await saveFacilityEdit(page, fixture.id);
    await expect
      .poll(async () => (await getFacility(page, fixture.id)).operationHours)
      .toEqual([toApiHours(EVN64_DATA.defaultHours)]);
  });

  test('11. Edit Existing Facility And Sync To ABO Portal', async ({ page, browser }) => {
    const fixture = await ensureFixtureFacility(page, created);
    await gotoEditFacility(page, fixture.id);
    const main = page.getByRole('main');
    // Facility Name is read-only (disabled) on the edit page; change Description and Address 2
    await expect(main.getByRole('textbox', { name: 'Facility Name *' })).toBeDisabled();
    const stamp = Date.now();
    const description = `Edited by Playwright EVN-64 ${stamp}`;
    const address2 = `EVN64 Bldg ${stamp % 100}F`;
    await main.getByRole('textbox', { name: 'Facility Description' }).fill(description);
    await facilityField(main, 'address2').fill(address2);
    await saveFacilityEdit(page, fixture.id);

    await searchFacility(page, fixture.name);
    await expect(facilityRow(page, fixture.name)).toContainText(address2);
    const data = await getFacility(page, fixture.id);
    expect(data.description).toBe(description);
    expect(data.address.line2).toBe(address2);

    await withAboPortal(browser, async (abo) => {
      await expect
        .poll(async () => (await openAboFacilityDetail(abo, fixture.id)).innerText(), { timeout: ABO_SYNC_TIMEOUT })
        .toContain(description);
      const detail = abo.getByRole('main');
      await expect(abo.getByTestId('facility-detail-page-overview-name')).toHaveText(fixture.name);
      await expect(detail).toContainText(address2);
      // ABO address format: "Chiyoda-ku, Tokyo" (until 2026-12) or the Japanese order
      // "〒100-0001 東京都 Chiyoda-ku 1-1 Marunouchi ..." (since 2026-12-17, prefecture shown in Japanese)
      const f = EVN64_DATA.facility;
      await expect(detail).toContainText(
        new RegExp(`${escapeRe(f.city)}, ${escapeRe(f.state)}|〒${escapeRe(f.zipCode)} ${escapeRe(f.stateJa)} ${escapeRe(f.city)} ${escapeRe(f.address1)}`)
      );
    });
  });

  test('12. Deactivate Facility Without Active Bookings Or Rooms', async ({ page }) => {
    const fixture = await ensureFixtureFacility(page, created);
    await gotoFacilityList(page);
    await searchFacility(page, fixture.name);
    await openRowMenuItem(page, fixture.name, 'Deactivate');

    const confirm = page.getByRole('dialog').filter({ hasText: 'Deactivate Facility' });
    await expect(confirm).toContainText('Are you sure you want to deactivate this facility?');
    const response = page.waitForResponse(isApi('PATCH', `/facilities/${fixture.id}`));
    await confirm.getByRole('button', { name: 'Confirm' }).click();
    expect((await response).ok()).toBeTruthy();

    await expect(facilityRow(page, fixture.name)).toContainText('Inactive');
    expect((await getFacility(page, fixture.id)).status).toBe('inactive');
  });

  test('14. Activate Previously Inactive Facility', async ({ page }) => {
    const fixture = await ensureFixtureFacility(page, created);
    await setStatusViaUi(page, fixture, 'Deactivate');
    expect((await getFacility(page, fixture.id)).status).toBe('inactive');

    await gotoFacilityList(page);
    await searchFacility(page, fixture.name);
    await expect(facilityRow(page, fixture.name)).toContainText('Inactive');
    await openRowMenuItem(page, fixture.name, 'Activate');
    const confirm = page.getByRole('dialog').filter({ hasText: 'Activate Facility' });
    await expect(confirm).toContainText('Are you sure you want to activate this facility?');
    const response = page.waitForResponse(isApi('PATCH', `/facilities/${fixture.id}`));
    await confirm.getByRole('button', { name: 'Confirm' }).click();
    expect((await response).ok()).toBeTruthy();

    await expect(facilityRow(page, fixture.name)).not.toContainText('Inactive');
    await expect(facilityRow(page, fixture.name)).toContainText('Active');
    expect((await getFacility(page, fixture.id)).status).toBe('active');
  });

  test('15. Facility Status Change Reflects In ABO Portal', async ({ page, browser }) => {
    const fixture = await ensureFixtureFacility(page, created);
    await withAboPortal(browser, async (abo) => {
      await expect
        .poll(() => aboFacilityCardVisible(abo, fixture.id), { timeout: ABO_SYNC_TIMEOUT })
        .toBe(true);

      await setStatusViaUi(page, fixture, 'Deactivate');
      await expect
        .poll(() => aboFacilityCardVisible(abo, fixture.id), {
          message: 'An Inactive Facility should not appear in the ABO Portal Facilities tab list',
          timeout: ABO_SYNC_TIMEOUT,
        })
        .toBe(false);

      await setStatusViaUi(page, fixture, 'Activate');
      await expect
        .poll(() => aboFacilityCardVisible(abo, fixture.id), {
          message: 'After reactivation the Facility should reappear in the ABO Portal Facilities tab list',
          timeout: ABO_SYNC_TIMEOUT,
        })
        .toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// Helpers: data / API
// ---------------------------------------------------------------------------

let nameSeq = 0;

/** Build a unique automation test name with a shared prefix so it is easy to recognise */
function uniqueName(label: string): string {
  nameSeq += 1;
  return `${EVN64_DATA.prefix}-${label}-${Date.now()}-${nameSeq}`;
}

/** Match a combookingas API response (by method + path suffix) */
function isApi(method: string, path: string) {
  return (r: { url(): string; request(): { method(): string } }) =>
    r.request().method() === method && new URL(r.url()).pathname.endsWith(`/combookingas/v1${path}`);
}

async function getFacility(page: Page, id: string): Promise<FacilityData> {
  const res = await page.request.get(`${API_BASE}/facilities/${id}`, { headers: API_HEADERS });
  if (res.status() !== 200) throw new Error(`Failed to get Facility ${id}: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  return (await res.json()).data;
}

async function listFacilities(page: Page, name: string): Promise<FacilityData[]> {
  const res = await page.request.get(`${API_BASE}/facilities?name=${encodeURIComponent(name)}&limit=100`, { headers: API_HEADERS });
  if (!res.ok()) throw new Error(`Failed to list Facilities: HTTP ${res.status()}`);
  return (await res.json()).data?.facilities ?? [];
}

async function findFacilityByName(page: Page, name: string): Promise<FacilityRef | undefined> {
  const f = (await listFacilities(page, name)).find((x) => x.name === name);
  return f ? { id: f.facilityId, name: f.name } : undefined;
}

/**
 * Cleanup of a Facility created by automation. The QA backend has not supported deleting Facilities
 * (DELETE /facilities/{id} returned 404, see the file header), so:
 *   1. DELETE is tried anyway; if GET afterwards returns 404 the Facility is gone.
 *   2. Otherwise it is deactivated through the UI (keeps it out of the ABO Portal) and the status is re-read.
 * A deactivated Facility still stays in QA: that is logged (not reported as a failure). Anything else
 * (still active, or an error) is reported as "CLEANUP NEEDED". Never throws.
 */
async function retireFacility(page: Page, f: FacilityRef): Promise<void> {
  try {
    const del = await page.request.delete(`${API_BASE}/facilities/${f.id}`, { headers: API_HEADERS });
    const after = await page.request.get(`${API_BASE}/facilities/${f.id}`, { headers: API_HEADERS });
    if (after.status() === 404) {
      console.log(`[EVN-64] cleanup: deleted Facility ${f.name} (DELETE -> HTTP ${del.status()})`);
      return;
    }
    if ((await getFacility(page, f.id)).status === 'active') await setStatusViaUi(page, f, 'Deactivate');
    const status = (await getFacility(page, f.id)).status;
    if (status === 'inactive') {
      console.log(`[EVN-64] cleanup: Facility ${f.name} deactivated (backend cannot delete it: DELETE -> HTTP ${del.status()})`);
      await test.info().attach(`cleanup Facility (${f.name})`, {
        body: `DELETE -> HTTP ${del.status()}; GET -> ${after.status()}; deactivated, record stays in QA`,
        contentType: 'text/plain',
      }).catch(() => {});
    } else {
      reportCleanupNeeded('EVN-64', `Facility ${f.name} (${f.id}) is "${status}" after cleanup, expected deleted or "inactive"`);
    }
  } catch (e) {
    reportCleanupNeeded('EVN-64', `Facility ${f.name} (${f.id}) cleanup failed: ${String(e).slice(0, 300)}`);
  }
}

/**
 * Get the fixed test Facility (created once through the UI if missing) and make sure it is Active.
 * The backend cannot delete Facilities, so reusing fixed data avoids piling up new ones on every run.
 */
async function ensureFixtureFacility(page: Page, _created: CreatedData): Promise<FacilityRef> {
  const name = EVN64_DATA.fixtureFacilityName;
  let ref = await findFacilityByName(page, name);
  if (!ref) {
    await openAddFacility(page);
    await addHoursViaUi(page, EVN64_DATA.defaultHours);
    await fillFacilityForm(page, name);
    const response = page.waitForResponse(isApi('POST', '/facilities'), { timeout: PAGE_READY_TIMEOUT });
    await page.getByRole('main').getByRole('button', { name: 'Save' }).click();
    const res = await response;
    if (res.status() !== 201) throw new Error(`Failed to create the fixed Facility: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
    ref = { id: (await res.json()).data.facilityId, name };
  }
  // Remove automation Rooms left on the fixture by an interrupted run (otherwise Deactivate returns HTTP 409)
  await cleanupFixtureRooms(page, ref);
  if ((await getFacility(page, ref.id)).status !== 'active') {
    await setStatusViaUi(page, ref, 'Activate');
  }
  return ref;
}

/**
 * Delete leftover automation Rooms (AUTO-EVN64-ROOM-*) under the fixed Facility.
 * An older run interrupted after the former Test Case 13 created its Room left an Active Room on the fixture, and the backend then
 * rejects Deactivate with 409 combookingas-facility-has-active-rooms (seen on 2026-10-19).
 * Only Rooms that belong to this Facility AND carry the automation prefix are deleted; any other Room is left alone.
 * The name is checked in both `name` and `venueNames` (the new domain returns `name`, the old one returned `venueNames`).
 */
async function cleanupFixtureRooms(page: Page, fixture: FacilityRef): Promise<void> {
  const prefix = `${EVN64_DATA.prefix}-ROOM-`;
  const res = await page.request.get(`${API_BASE}/resources?limit=100`, { headers: API_HEADERS });
  if (!res.ok()) {
    await test.info().attach('fixture-room-cleanup', { body: `List Rooms failed: HTTP ${res.status()}`, contentType: 'text/plain' });
    return;
  }
  const underFixture = ((await res.json()).data?.resources ?? []).filter(
    (r: ResourceSummary) => r.facilityId === fixture.id
  ) as ResourceSummary[];
  const leftovers: ResourceSummary[] = [];
  for (const r of underFixture) {
    // The list may omit the name: fall back to the detail endpoint (which returns `name`)
    const named = roomNames(r).length > 0 ? r : await getResourceSummary(page, r.resourceId);
    if (named && roomNames(named).some((n) => n.startsWith(prefix))) leftovers.push(named);
  }
  if (leftovers.length === 0) return;

  // Deleted and verified (GET -> 404); anything still there is reported as CLEANUP NEEDED
  await cleanupResources(
    'EVN-64 fixture rooms',
    page.request,
    API_BASE,
    API_HEADERS,
    leftovers.map((r) => ({ path: `/resources/${r.resourceId}`, label: `Room ${roomNames(r).join(', ')} (${r.status})` }))
  );
}

interface ResourceSummary {
  resourceId: string;
  facilityId?: string;
  status?: string;
  name?: string;
  venueNames?: string[];
}

function roomNames(r: ResourceSummary): string[] {
  return [r.name, ...(r.venueNames ?? [])].filter((n): n is string => !!n);
}

async function getResourceSummary(page: Page, id: string): Promise<ResourceSummary | undefined> {
  const res = await page.request.get(`${API_BASE}/resources/${id}`, { headers: API_HEADERS });
  return res.ok() ? (await res.json()).data : undefined;
}

/** Restore the fixed Facility's operating hours to the given values (through the UI edit page) */
async function resetFixtureHours(page: Page, fixture: FacilityRef, hours: readonly Hours[] = [EVN64_DATA.defaultHours]): Promise<void> {
  const current = (await getFacility(page, fixture.id)).operationHours;
  const wanted = hours.map(toApiHours);
  if (JSON.stringify(sortHours(current)) === JSON.stringify(sortHours(wanted))) return;

  await gotoEditFacility(page, fixture.id);
  // Add the wanted entries first (Save is disabled once the list is empty), then remove the extra ones
  for (const h of hours) {
    if (!current.some((c) => JSON.stringify(c) === JSON.stringify(toApiHours(h)))) {
      // A new entry that overlaps an existing one is rejected, so delete overlapping old entries first
      for (const c of current) {
        if (overlaps(c, toApiHours(h))) await deleteHoursRow(page, c.startTime, c.endTime);
      }
      await addHoursViaUi(page, h);
    }
  }
  for (const c of current) {
    if (!wanted.some((w) => JSON.stringify(w) === JSON.stringify(c))) {
      await deleteHoursRow(page, c.startTime, c.endTime).catch(() => {}); // may already be deleted above
    }
  }
  await saveFacilityEdit(page, fixture.id);
  await expect.poll(async () => sortHours((await getFacility(page, fixture.id)).operationHours)).toEqual(sortHours(wanted));
}

function toApiHours(h: Hours): { days: string[]; startTime: string; endTime: string } {
  return { days: h.days.map((d) => d.slice(0, 3)), startTime: h.start, endTime: h.end };
}

function sortHours<T extends { startTime: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => a.startTime.localeCompare(b.startTime));
}

function overlaps(a: { days: string[]; startTime: string; endTime: string }, b: { days: string[]; startTime: string; endTime: string }): boolean {
  return a.days.some((d) => b.days.includes(d)) && a.startTime < b.endTime && b.startTime < a.endTime;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}


// ---------------------------------------------------------------------------
// Helpers: Admin Portal listing / form
// ---------------------------------------------------------------------------

async function gotoFacilityList(page: Page): Promise<void> {
  const addButton = page.getByRole('button', { name: 'Add New Facility' });
  const pagination = page.getByText(/^\d+-\d+ of \d+$/);
  // On first load the page sometimes hangs on "Loading..."; reload up to 2 times
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt === 1) {
      await page.goto(FACILITY_LIST_URL, { waitUntil: 'domcontentloaded' });
    } else {
      await page.reload({ waitUntil: 'domcontentloaded' });
    }
    const ready = await expect(pagination)
      .toBeVisible({ timeout: PAGE_READY_TIMEOUT / 2 })
      .then(() => true)
      .catch(() => false);
    if (ready) break;
  }
  await expect(addButton).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  await expect(pagination).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

function searchBox(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Search by facility name' });
}

async function searchFacility(page: Page, keyword: string): Promise<void> {
  if (!(await searchBox(page).isVisible().catch(() => false))) await gotoFacilityList(page);
  await searchBox(page).fill(keyword);
  const response = page.waitForResponse(
    (r) => isApi('GET', '/facilities')(r) && new URL(r.url()).searchParams.get('name') === keyword
  );
  await page.getByRole('button', { name: 'Search' }).click();
  await response;
  await expect(facilityRow(page, keyword).first()).toBeVisible();
}

/** Data rows in the listing (each ends with a "..." action button; the table also has empty separator rows) */
function dataRows(page: Page): Locator {
  return page.getByRole('row').filter({ has: page.getByRole('button', { name: '...' }) });
}

function facilityRow(page: Page, name: string): Locator {
  return dataRows(page).filter({ hasText: name });
}

async function openRowMenuItem(page: Page, name: string, item: 'Edit' | 'Deactivate' | 'Activate'): Promise<void> {
  await facilityRow(page, name).getByRole('button', { name: '...' }).click();
  // Since 2026-10-19 (new domain) the "..." menu renders as menu > menuitem; listitem kept for the old structure
  await page
    .getByRole('menuitem', { name: item, exact: true })
    .or(page.getByRole('listitem').filter({ hasText: new RegExp(`^\\s*${item}\\s*$`) }))
    .first()
    .click();
}

/** Change the Facility status through the listing "..." menu + confirm dialog */
async function setStatusViaUi(page: Page, facility: FacilityRef, action: 'Deactivate' | 'Activate'): Promise<void> {
  await gotoFacilityList(page);
  await searchFacility(page, facility.name);
  await openRowMenuItem(page, facility.name, action);
  const confirm = page.getByRole('dialog').filter({ hasText: `${action} Facility` });
  const response = page.waitForResponse(isApi('PATCH', `/facilities/${facility.id}`));
  await confirm.getByRole('button', { name: 'Confirm' }).click();
  const res = await response;
  if (!res.ok()) throw new Error(`Failed to ${action} Facility ${facility.name}: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  await expect(confirm).toBeHidden();
}

async function openAddFacility(page: Page): Promise<void> {
  await gotoFacilityList(page);
  await page.getByRole('button', { name: 'Add New Facility' }).click();
  await expect(page.getByRole('main').getByRole('textbox', { name: 'Facility Name *' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

async function gotoEditFacility(page: Page, id: string): Promise<void> {
  await page.goto(EDIT_FACILITY_URL(id), { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('main').getByRole('textbox', { name: 'Facility Name *' })).toHaveValue(/.+/, { timeout: PAGE_READY_TIMEOUT });
  await expect(hoursDataRows(page).first()).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  // Required field "Facility Map Latitude/Longitude *" was added on 2026-10-09. Older data (e.g. the fixed
  // AUTO-EVN64-FIXTURE) has it empty, which keeps Save disabled. Fill it only when empty; other checked fields are untouched.
  const latLng = page.getByRole('main').getByRole('textbox', { name: /^Facility Map Latitude\/Longitude \*/ });
  if ((await latLng.count()) > 0 && !(await latLng.inputValue())) {
    await latLng.fill(EVN64_DATA.facility.mapLatLng);
  }
}

/** Click the main Save on the edit page and wait for the PATCH to succeed */
async function saveFacilityEdit(page: Page, id: string): Promise<void> {
  const save = page.getByRole('main').getByRole('button', { name: 'Save' });
  await expect(save).toBeEnabled();
  const response = page.waitForResponse(isApi('PATCH', `/facilities/${id}`), { timeout: PAGE_READY_TIMEOUT });
  await save.click();
  const res = await response;
  if (!res.ok()) throw new Error(`Failed to save Facility ${id}: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
}

/** Custom dropdown: click the textbox to open -> pick the option -> check the shown value */
async function selectOption(root: Page | Locator, textboxName: string, option: string): Promise<void> {
  const textbox = root.getByRole('textbox', { name: textboxName, exact: true });
  await textbox.click();
  await root.getByRole('option', { name: option, exact: true }).click();
  await expect(textbox).toHaveValue(option);
}

/**
 * Fill the Add Facility form (Operating Hours are added separately).
 * Facility Name is filled last and then blurred, so other fields cannot reset it (see the EVN-T205 finding).
 */
async function fillFacilityForm(page: Page, name: string): Promise<void> {
  const main = page.getByRole('main');
  const f = EVN64_DATA.facility;
  await facilityField(main, 'description').fill(f.description);
  await selectOption(main, 'Facility Status', f.status);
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
}


// ---------------------------------------------------------------------------
// Helpers: Operating Hours (side drawer + table)
// ---------------------------------------------------------------------------

function hoursDrawer(page: Page): Locator {
  return page.getByRole('dialog').filter({ hasText: /(Add|Edit) Operating Hours/ });
}

async function openHoursDrawer(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: '+ Add Operation Hours' }).click();
  const drawer = hoursDrawer(page).filter({ hasText: 'Add Operating Hours' });
  await expect(drawer).toBeVisible();
  return drawer;
}

async function pickTime(drawer: Locator, which: 'start' | 'end', time: string): Promise<void> {
  const label = which === 'start' ? 'Start Time' : 'End Time';
  const textbox = drawer.getByRole('textbox', { name: label });
  await textbox.click();
  await drawer.getByTestId(`drawer-${which}-time-results-test-id`).getByRole('option', { name: time, exact: true }).click();
  await expect(textbox).toHaveValue(time);
}

/** Day(s) multi-select: the checkbox is covered by its label, so click label[for="checkbox-{index}-{Day}"] */
async function pickDays(drawer: Locator, days: readonly WeekDay[]): Promise<void> {
  await drawer.getByRole('textbox', { name: 'Day(s)' }).click();
  for (const day of days) {
    await drawer.locator(`label[for="checkbox-${WEEK_DAYS.indexOf(day)}-${day}"]`).click();
  }
  await expect(drawer.getByRole('textbox', { name: 'Day(s)' })).toHaveValue(days.map((d) => d.slice(0, 3)).join(', '));
  await drawer.getByText(/(Add|Edit) Operating Hours/).click(); // close the dropdown
}

async function fillHoursDrawer(drawer: Locator, hours: Hours): Promise<void> {
  await pickTime(drawer, 'start', hours.start);
  await pickTime(drawer, 'end', hours.end);
  await pickDays(drawer, hours.days);
}

async function addHoursViaUi(page: Page, hours: Hours): Promise<void> {
  const drawer = await openHoursDrawer(page);
  await fillHoursDrawer(drawer, hours);
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer).toBeHidden();
  await expect(hoursRow(page, hours)).toBeVisible();
}

function hoursTable(page: Page): Locator {
  return page.getByRole('main').getByRole('table').filter({ has: page.getByRole('columnheader', { name: /Start Time/ }) });
}

function hoursDataRows(page: Page): Locator {
  return hoursTable(page).getByRole('row').filter({ has: page.getByTestId('first-icon-id') });
}

/** Operating hours row in the table (the Day(s) column looks like "Mon,Tue") */
function hoursRow(page: Page, hours: Hours | { start: string; end: string }): Locator {
  let rows = hoursDataRows(page).filter({ hasText: hours.start }).filter({ hasText: hours.end });
  if ('days' in hours) rows = rows.filter({ hasText: hours.days.map((d) => d.slice(0, 3)).join(',') });
  return rows;
}

async function deleteHoursRow(page: Page, start: string, end: string): Promise<void> {
  const row = hoursRow(page, { start, end }).first();
  await row.getByTestId('second-icon-id').click({ timeout: 5000 });
  const confirm = page.getByRole('dialog').filter({ hasText: 'Are you sure you want to delete this operating hours?' });
  await confirm.getByRole('button', { name: 'Confirm' }).click();
  await expect(confirm).toBeHidden();
}


// ---------------------------------------------------------------------------
// Helpers: Facility Thumbnail(s) upload (Test Case 4 / 5)
// Selectors: <input type="file" data-testid="image-thumbnail-editor-input">,
//            counter data-testid="image-thumbnail-editor-count" ("Uploaded 0/4 photos"),
//            uploaded thumbnails live in data-testid="image-thumbnail-container".
// ---------------------------------------------------------------------------

interface UploadFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

function uploadCounter(page: Page): Locator {
  return page.getByTestId('image-thumbnail-editor-count');
}

function uploadCounterText(count: number): RegExp {
  return new RegExp(`Uploaded\\s*${count}\\s*/\\s*${UPLOAD_LIMITS.maxPhotos}\\s*photos`, 'i');
}

function uploadedThumbnails(page: Page): Locator {
  return page.getByTestId('image-thumbnail-container').getByRole('img');
}

async function uploadPhotos(page: Page, files: UploadFile[]): Promise<void> {
  await page.getByTestId('image-thumbnail-editor-input').setInputFiles(files);
}

/**
 * Upload photos one at a time and wait for the counter after each one.
 * Setting several files in one setInputFiles call is flaky on QA (e.g. 4 files -> counter stops at "3/4"),
 * so each file is uploaded and confirmed before the next.
 */
async function uploadPhotosOneByOne(page: Page, files: UploadFile[], startCount: number): Promise<void> {
  for (const [i, file] of files.entries()) {
    await uploadPhotos(page, [file]);
    await expect(uploadCounter(page)).toHaveText(uploadCounterText(startCount + i + 1), { timeout: 30000 });
  }
}

/** Check the upload was rejected: counter and thumbnail count unchanged; also check the message if one is configured */
async function expectUploadRejected(page: Page, expectedCount: number): Promise<void> {
  await expect(uploadCounter(page)).toHaveText(uploadCounterText(expectedCount));
  await expect(uploadedThumbnails(page)).toHaveCount(expectedCount);
  if (UPLOAD_LIMITS.rejectMessagePattern) {
    await expect(page.getByText(new RegExp(UPLOAD_LIMITS.rejectMessagePattern, 'i')).first()).toBeVisible();
  }
}

/** Valid 1x1 pixel PNG / JPEG; padToBytes makes an oversize file (padding bytes appended at the end) */
function validImage(baseName: string, mimeType: string, padToBytes = 0): UploadFile {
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

function tinyGif(): Buffer {
  return Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
}

// ---------------------------------------------------------------------------
// Helpers: ABO Portal (NGCOM, ngcom.qa.amway.co.jp)
// Facilities (施設) tab card: data-testid="facilities-panel-list-grid-card-{facilityId}"
// Detail page: /business/events/booking/facilities/{facilityId} (name heading / description / address / hours / contact)
// ---------------------------------------------------------------------------

/**
 * Open the ABO Portal with the ABO account in a separate browser context.
 * Reuses the session saved by ngcom-setup; if the file is missing, ngcomLoginAndNavigate logs in
 * with NGCOM_USERNAME / NGCOM_PASSWORD from .env.
 */
async function withAboPortal(browser: Browser, fn: (abo: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext(fs.existsSync(NGCOM_AUTH_FILE) ? { storageState: NGCOM_AUTH_FILE } : {});
  const abo = await context.newPage();
  try {
    await AboBasePage.dismissConsentOverlay(abo);
    await ngcomLoginAndNavigate(abo, NGCOM_ENTRY_URL);
    await fn(abo);
  } finally {
    await context.close();
  }
}

/**
 * Open an ABO Portal URL. QA sometimes drops the NGCOM session on navigation and shows the
 * 「アクセスの権限がありません」 page (button 「ログイン」); in that case log in again through the entry page,
 * refresh the saved session file and reopen the target URL.
 */
async function gotoAbo(abo: Page, url: string): Promise<void> {
  await abo.goto(url, { waitUntil: 'domcontentloaded' });
  const unauthorized = abo.getByText('アクセスの権限がありません');
  const content = abo.getByRole('main').or(unauthorized).first();
  await content.waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
  if (await unauthorized.isVisible()) {
    await ngcomLoginAndNavigate(abo, NGCOM_ENTRY_URL, { maxAttempts: 3 });
    await abo.context().storageState({ path: NGCOM_AUTH_FILE }).catch(() => {});
    await abo.goto(url, { waitUntil: 'domcontentloaded' });
  }
}

async function openAboFacilityDetail(abo: Page, facilityId: string): Promise<Locator> {
  await gotoAbo(abo, ABO_FACILITY_URL(facilityId));
  const main = abo.getByRole('main');
  await expect(abo.getByTestId('facility-detail-page-overview-name')).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  return main;
}

/**
 * Whether the ABO Portal Facilities (施設) list shows this Facility's card (reloaded every time to avoid caching).
 * Cards render progressively: wait until the card count matches the "N 件" subtitle, otherwise it may look missing.
 */
async function aboFacilityCardVisible(abo: Page, facilityId: string): Promise<boolean | 'not-loaded'> {
  try {
    await gotoAbo(abo, NGCOM_BOOKING_URL);
    await switchToTab(abo, '施設');
    const subtitle = abo.getByTestId('facilities-panel-list-subtitle');
    await expect(subtitle).toHaveText(/\d+\s*件/, { timeout: 30000 });
    const total = Number(/(\d+)\s*件/.exec(await subtitle.innerText())?.[1] ?? NaN);
    const cards = abo.locator('[data-testid^="facilities-panel-list-grid-card-"][data-testid$="-name"]');
    await expect(cards).toHaveCount(total, { timeout: 30000 });
    return (await abo.getByTestId(`facilities-panel-list-grid-card-${facilityId}`).count()) > 0;
  } catch {
    return 'not-loaded'; // page not fully loaded: neither true nor false, expect.poll keeps retrying
  }
}

