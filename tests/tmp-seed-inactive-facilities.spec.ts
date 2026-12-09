import { test, expect, Page, Locator } from '@playwright/test';
import * as fs from 'fs';
import { ADMIN_AUTH_FILE } from '../utils/adminAuth';
import { EVN64_DATA } from './data/evn64.data';
import { ADMIN_ORIGIN, API_BASE, API_HEADERS, PAGE_READY_TIMEOUT, isApi, selectOption } from './helpers/room.helpers';

/**
 * TEMPORARY data-seeding script (not a regular test case).
 *
 * Creates up to 50 Inactive Facilities named Auto_Inactive_Test_01 ~ Auto_Inactive_Test_50 in the Admin Portal,
 * and stops as soon as the Facilities listing has a 2nd page.
 *
 * - Login: reuses the Admin storageState (playwright/.auth/admin.json, written by tests/admin.setup.ts; MFA cannot be scripted).
 * - Flow / selectors: copied from tests/EVN-64.spec.ts (gotoFacilityList / addHoursViaUi / fillFacilityForm),
 *   same approach as tests/helpers/evn292Fixture.ts; only Facility Status is "Inactive" here.
 * - The QA backend cannot delete Facilities (DELETE /facilities/{id} -> 404): the created records stay in QA.
 *   They are Inactive and share the prefix below, so they are easy to find later.
 * - Names that already exist are skipped, so a re-run (or a Playwright retry) does not hit the duplicate-name error.
 * - Guarded by SEED_INACTIVE_FACILITIES=1 so a full `npx playwright test` run does not create data by accident.
 *
 * Run (PowerShell):
 *   $env:SEED_INACTIVE_FACILITIES='1'; npx playwright test tests/tmp-seed-inactive-facilities.spec.ts --project=chromium --workers=1 --retries=0
 */

const SEED = {
  prefix: 'Auto_Inactive_Test_',
  max: 50,
  status: 'Inactive',
} as const;

const FACILITY_LIST_URL = `${ADMIN_ORIGIN}/en-us/affiliate/booking?tab=facilities`;
const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
type WeekDay = (typeof WEEK_DAYS)[number];

test.use({ storageState: ADMIN_AUTH_FILE });

test('TMP: seed Inactive Facilities until the listing has a 2nd page', async ({ page }) => {
  test.setTimeout(300_000);
  test.skip(process.env.SEED_INACTIVE_FACILITIES !== '1', 'Temporary seeding script: set SEED_INACTIVE_FACILITIES=1 to run it');

  // ---- Step 1: Admin session + Facilities listing ----
  await test.step('Login (saved Admin session) and open the Facilities listing', async () => {
    if (!fs.existsSync(ADMIN_AUTH_FILE)) {
      throw new Error(`Admin session file not found (${ADMIN_AUTH_FILE}); run: npx playwright test --project=admin-setup`);
    }
    const probe = await page.request.get(`${API_BASE}/facilities?limit=1`, { headers: API_HEADERS });
    if (!probe.ok()) {
      throw new Error(`Admin session is not valid (GET /facilities -> HTTP ${probe.status()}); run: npx playwright test --project=admin-setup`);
    }
    await gotoFacilityList(page);
  });

  const existing = await existingSeedNames(page);
  const created: string[] = [];
  const skipped: string[] = [];
  let stopReason = `reached the maximum of ${SEED.max}`;

  if (await hasSecondPage(page)) {
    // Already more than one page before creating anything: nothing to do
    stopReason = 'the listing already had a 2nd page before the loop';
  } else {
    // ---- Step 2: create Facilities one by one ----
    for (let i = 1; i <= SEED.max; i++) {
      const name = `${SEED.prefix}${String(i).padStart(2, '0')}`;
      if (existing.has(name)) {
        skipped.push(name);
        continue;
      }

      await test.step(`Create ${name} (Inactive)`, async () => {
        await createInactiveFacility(page, name);
      });
      created.push(name);

      // ---- Step 3: back to the listing, stop as soon as page 2 exists ----
      await gotoFacilityList(page);
      const label = (await paginationLabel(page).innerText()).trim();
      console.log(`[seed] ${name} saved; pagination: "${label}"`);
      if (await hasSecondPage(page)) {
        stopReason = `2nd page appeared after creating ${name} (pagination "${label}")`;
        break;
      }
    }
  }

  const summary = {
    stopReason,
    created,
    skippedAlreadyExisting: skipped,
    finalPagination: (await paginationLabel(page).innerText()).trim(),
  };
  console.log(`[seed] ${JSON.stringify(summary)}`);
  await test.info().attach('seed-summary', { body: JSON.stringify(summary, null, 2), contentType: 'text/plain' });
});

// ---------------------------------------------------------------------------
// Helpers (copied from tests/EVN-64.spec.ts; Facility Status forced to Inactive)
// ---------------------------------------------------------------------------

function paginationLabel(page: Page): Locator {
  return page.getByText(/^\d+-\d+ of \d+$/);
}

async function gotoFacilityList(page: Page): Promise<void> {
  const pagination = paginationLabel(page);
  // On first load the page sometimes hangs on "Loading..."; reload up to 2 times (same as EVN-64)
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt === 1) await page.goto(FACILITY_LIST_URL, { waitUntil: 'domcontentloaded' });
    else await page.reload({ waitUntil: 'domcontentloaded' });
    if (await expect(pagination).toBeVisible({ timeout: PAGE_READY_TIMEOUT / 2 }).then(() => true).catch(() => false)) break;
  }
  await expect(page.getByRole('button', { name: 'Add New Facility' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  await expect(pagination).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

/**
 * The listing has a 2nd page when the bottom-right pagination label "<from>-<to> of <total>" shows total > to
 * (e.g. "1-50 of 51"). The label is used rather than "Next Page", because on QA "Next Page" can stay enabled
 * on the last page. A page-number button "2" is also accepted in case the UI shows numbered pages.
 */
async function hasSecondPage(page: Page): Promise<boolean> {
  const text = (await paginationLabel(page).innerText()).trim();
  const m = text.match(/^(\d+)-(\d+) of (\d+)$/);
  if (m && Number(m[3]) > Number(m[2])) return true;
  return page.getByRole('button', { name: '2', exact: true }).isVisible().catch(() => false);
}

/** Names with the seed prefix that already exist (any status), so a re-run skips them */
async function existingSeedNames(page: Page): Promise<Set<string>> {
  const res = await page.request.get(`${API_BASE}/facilities?name=${encodeURIComponent(SEED.prefix)}&limit=100`, { headers: API_HEADERS });
  if (!res.ok()) throw new Error(`List Facilities failed: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`);
  const list: { name: string }[] = (await res.json()).data?.facilities ?? [];
  return new Set(list.map((f) => f.name).filter((n) => n.startsWith(SEED.prefix)));
}

async function createInactiveFacility(page: Page, name: string): Promise<string> {
  // The loop always starts on the listing page
  await page.getByRole('button', { name: 'Add New Facility' }).click();
  const main = page.getByRole('main');
  await expect(main.getByRole('textbox', { name: 'Facility Name *' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });

  // Operating Hours (Save stays disabled until there is at least one entry)
  await addHours(page, EVN64_DATA.defaultHours);

  // Form fields; the name is filled last and blurred (other fields can reset it, see EVN-T205 / EVN-64)
  const f = EVN64_DATA.facility;
  await main.getByRole('textbox', { name: 'Facility Description' }).fill(`Temporary seed data (${SEED.prefix}*)`);
  await selectOption(main, 'Facility Status', SEED.status);
  await main.getByRole('spinbutton').fill(f.phoneNumber);
  await main.getByRole('textbox', { name: 'Address 1 *' }).fill(f.address1);
  await main.getByRole('textbox', { name: 'Address 2' }).fill(f.address2);
  await main.getByRole('textbox', { name: 'City *' }).fill(f.city);
  await selectOption(main, 'State/Province/Region', f.state);
  await main.getByRole('textbox', { name: 'ZIP/Postal Code *' }).fill(f.zipCode);
  await main.getByRole('textbox', { name: /^Facility Map Latitude\/Longitude \*/ }).fill(f.mapLatLng);
  await main.getByRole('textbox', { name: 'Facility Name *' }).fill(name);
  await main.getByRole('textbox', { name: 'Facility Description' }).click();
  await expect(main.getByRole('textbox', { name: 'Facility Name *' })).toHaveValue(name);
  await expect(main.getByRole('textbox', { name: 'Facility Status', exact: true })).toHaveValue(SEED.status);

  const save = main.getByRole('button', { name: 'Save' });
  await expect(save).toBeEnabled();
  const response = page.waitForResponse(isApi('POST', '/facilities'), { timeout: PAGE_READY_TIMEOUT });
  await save.click();
  const res = await response;
  if (res.status() !== 201) throw new Error(`Create facility ${name} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  const id: string = (await res.json()).data.facilityId;

  // Soft check (does not stop the loop): the backend really stored the Inactive status
  const detail = await page.request.get(`${API_BASE}/facilities/${id}`, { headers: API_HEADERS });
  const status = detail.ok() ? (await detail.json()).data?.status : `HTTP ${detail.status()}`;
  expect.soft(status, `${name} should be saved as inactive`).toBe('inactive');
  return id;
}

async function addHours(page: Page, hours: { start: string; end: string; days: readonly WeekDay[] }): Promise<void> {
  await page.getByRole('button', { name: '+ Add Operation Hours' }).click();
  const drawer = page.getByRole('dialog').filter({ hasText: 'Add Operating Hours' });
  await expect(drawer).toBeVisible();
  await pickTime(drawer, 'start', hours.start);
  await pickTime(drawer, 'end', hours.end);
  await drawer.getByRole('textbox', { name: 'Day(s)' }).click();
  for (const day of hours.days) await drawer.locator(`label[for="checkbox-${WEEK_DAYS.indexOf(day)}-${day}"]`).click();
  await expect(drawer.getByRole('textbox', { name: 'Day(s)' })).toHaveValue(hours.days.map((d) => d.slice(0, 3)).join(', '));
  await drawer.getByText('Add Operating Hours').click(); // close the dropdown
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer).toBeHidden();
}

async function pickTime(drawer: Locator, which: 'start' | 'end', time: string): Promise<void> {
  const textbox = drawer.getByRole('textbox', { name: which === 'start' ? 'Start Time' : 'End Time' });
  await textbox.click();
  await drawer.getByTestId(`drawer-${which}-time-results-test-id`).getByRole('option', { name: time, exact: true }).click();
  await expect(textbox).toHaveValue(time);
}

