import { test, expect, Page, Locator } from '@playwright/test';
import { loginAndNavigate } from '../utils/login';
import { facilityPhoneInput } from './helpers/facilityForm';

/**
 * Test case: EVN-T205
 * Requirement: ADM-FACILITYMGMT-610
 * Scenario: Preserve Data On Server Error During Save
 *           (when the server returns 500 on save, every value already entered in the form must be kept, not cleared)
 *
 * Note: the form uses a custom component library. Confirmed by a real page snapshot (accessibility snapshot):
 *   - the accessible name of a plain input is exactly its label text
 *     (e.g. textbox "Facility Name *", textbox "Facility Description")
 *   - custom dropdowns (Facility Status / State/Province/Region / Start Time /
 *     End Time / Day(s)) are a button[name="Dropdown"] wrapping a read-only display
 *     textbox (whose accessible name is the field label); clicking the button opens a
 *     listitem list to choose from
 *   - Contact Phone Number is a textbox "Contact Phone Number *" since 2026-12-17 (it was a number input / spinbutton)
 *
 * Finding 1: after Facility Name is filled, filling other fields (blur / focus change)
 * clears it (probably the system checks the name uniqueness with a real API call on blur;
 * the 500 interception is not set yet at that point and the result resets the field). Therefore:
 *   1. the 500 interception is registered before filling the form, so the check also returns 500 and the field is kept;
 *   2. Facility Name is filled last, right before clicking Save, as a second safeguard.
 *
 * Finding 2: the form also has a required "Operating Hours" section; the main Save button is disabled by default.
 * "+ Add Operation Hours" must open the side panel, Start Time / End Time / Day(s) must be filled
 * and Save inside the side panel must add one operating hours record before the main Save button is enabled.
 * The side panel Save button has the same accessible name as the main Save button ("Save");
 * .last() tells them apart (the side panel is rendered later in the DOM).
 */

const FACILITY_BOOKING_URL =
  process.env.FACILITY_BOOKING_URL ||
  'https://admin-qa.jp-preprod.ngcom.amway.net/en-us/affiliate/booking?tab=facilities';

// Test data kept in one place for maintenance and reuse
const facilityData = {
  name: 'Auto Test Facility',
  description: 'Test description content',
  status: 'Active',
  // Contact Phone Number textbox, local format (placeholder "03-1234-5678")
  phoneNumber: '03-1234-5678',
  address1: '123 Test Street',
  city: 'Nagoya City',
  stateProvince: 'Aichi',
  zipCode: '460-0008',
  // required "Facility Map Latitude/Longitude *" (replaced "Facility Map Link" on 2026-10-09); Nagoya
  mapLatLng: '35.170915, 136.881537',
};

test.describe('EVN-T205 - ADM-FACILITYMGMT-610', () => {
  test('Preserve Data On Server Error During Save', async ({ page }) => {
    // ============================================================
    // Step 1: log in and open the Facility Booking page
    // ============================================================
    await test.step('Log in and open the Facility Booking page', async () => {
      await loginAndNavigate(page, FACILITY_BOOKING_URL);
      await expect(page).toHaveURL(/booking\?tab=facilities/);
    });

    // ============================================================
    // Step 2: click "Add New Facility" to open the form
    // ============================================================
    await test.step('Click Add New Facility to open the form', async () => {
      const addNewFacilityBtn = page.getByRole('button', { name: 'Add New Facility' });
      await addNewFacilityBtn.waitFor({ state: 'visible', timeout: 15000 });
      await addNewFacilityBtn.click();
    });

    // ============================================================
    // Step 3: intercept the save / validation requests and return a simulated 500 server error
    // Note: registered before filling the form, so real validation requests sent on blur
    //     (e.g. the Facility Name uniqueness check) do not change the form state.
    // ============================================================
    await test.step('Intercept the save API and simulate a 500 server error', async () => {
      await page.route('**/api/**', (route) => {
        route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Internal Server Error' }),
        });
      });
    });

    // ============================================================
    // Step 4: add Operating Hours (required section; without it the main Save button stays disabled)
    // ============================================================
    await test.step('Add an Operating Hours record', async () => {
      const addHoursBtn = page.getByRole('button', { name: '+ Add Operation Hours' });
      await addHoursBtn.waitFor({ state: 'visible', timeout: 15000 });
      await addHoursBtn.click();

      await selectFirstDropdownOption(page, 'Start Time');
      await selectFirstDropdownOption(page, 'End Time');
      // Day(s) is a list of checkboxes, not listitems, so it is handled separately
      await selectFirstDropdownCheckbox(page, 'Day(s)');

      // the Save button of the side panel (same name as the main Save; the last one = the side panel one)
      const panelSaveButton = page.getByRole('button', { name: 'Save' }).last();
      await expect(panelSaveButton).toBeEnabled({ timeout: 10000 });
      await panelSaveButton.click();
    });

    // ============================================================
    // Step 5: fill the form fields (Facility Name last, right before Save,
    //         so later focus changes do not reset it)
    // ============================================================
    await test.step('Fill in the Facility form', async () => {
      await fillTextField(page, 'Facility Description', facilityData.description);
      await selectCustomDropdown(page, 'Facility Status', facilityData.status);

      // Contact Phone Number: a textbox since 2026-12-17 (was a number input / spinbutton with a +81 code before)
      const phoneInput = facilityPhoneInput(page.getByRole('main'));
      await phoneInput.waitFor({ state: 'visible', timeout: 15000 });
      await phoneInput.fill(facilityData.phoneNumber);

      // label prefixes match both the old and the new labels ("Address 1 / Street Address *", "City / Ward *")
      await fillTextField(page, 'Address 1', facilityData.address1);
      await fillTextField(page, 'City', facilityData.city);
      await selectCustomDropdown(page, 'State/Province/Region', facilityData.stateProvince);
      await fillTextField(page, 'ZIP/Postal Code', facilityData.zipCode);
      // required field, must be filled to enable Save
      await fillTextField(page, 'Facility Map Latitude/Longitude', facilityData.mapLatLng);

      // Facility Name filled last, right before Save, so later field interactions do not clear it
      await fillTextField(page, 'Facility Name', facilityData.name);
    });

    // ============================================================
    // Step 6: click Save to trigger the save
    // ============================================================
    await test.step('Click Save to trigger the save', async () => {
      const saveButton = page.getByRole('button', { name: 'Save' });
      // once the required fields (including Operating Hours) are filled, Save changes from disabled to clickable
      await expect(saveButton).toBeEnabled({ timeout: 15000 });
      await saveButton.click();
    });

    // ============================================================
    // Step 7: assert - the page shows the 500 error message
    // ============================================================
    await test.step('The page shows the 500 error message (Toast / Error Notice)', async () => {
      const errorMessage = page.getByText(
        /internal server error|500|something went wrong|error occurred|failed to save|save failed|server error|保存失败|服务器错误/i
      );
      await expect(errorMessage.first()).toBeVisible({ timeout: 15000 });
    });

    // ============================================================
    // Step 8: assert - the form data is kept, not cleared
    // ============================================================
    await test.step('The form data is fully kept after the error', async () => {
      await expect(textboxByName(page, 'Facility Name')).toHaveValue(facilityData.name);
      await expect(textboxByName(page, 'Facility Description')).toHaveValue(
        facilityData.description
      );
      await expect(textboxByName(page, 'Address 1')).toHaveValue(facilityData.address1);
      await expect(textboxByName(page, 'City')).toHaveValue(facilityData.city);
      await expect(textboxByName(page, 'ZIP/Postal Code')).toHaveValue(facilityData.zipCode);
    });
  });
});

// ==================================================================
// Helper Functions
// ==================================================================

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Locate a plain input by accessible name (substring, case-insensitive).
 * The accessible name of an input of this component library is exactly its visible label.
 */
function textboxByName(page: Page, labelText: string): Locator {
  return page.getByRole('textbox', { name: labelText }).first();
}

/** Fill a plain text input / textarea */
async function fillTextField(page: Page, labelText: string, value: string): Promise<void> {
  const control = textboxByName(page, labelText);
  await control.waitFor({ state: 'visible', timeout: 15000 });
  await control.fill(value);
}

/**
 * Locate the open button of a custom dropdown: find the outer button[name="Dropdown"]
 * through the accessible name of its inner display textbox.
 */
function dropdownButtonByLabel(page: Page, labelText: string): Locator {
  return page
    .getByRole('button', { name: 'Dropdown' })
    .filter({ has: page.getByRole('textbox', { name: labelText, exact: true }) })
    .first();
}

/**
 * Use a custom dropdown: click the open button -> click the option with the exact text.
 * An anchored regex matches the option text exactly, so a substring does not match by mistake (e.g. "Active" in "Inactive").
 * Options are role=option in the current build (role=listitem in older builds); both are accepted.
 */
async function selectCustomDropdown(
  page: Page,
  labelText: string,
  optionText: string
): Promise<void> {
  const dropdownButton = dropdownButtonByLabel(page, labelText);
  await dropdownButton.waitFor({ state: 'visible', timeout: 15000 });
  await dropdownButton.click();

  const wrapper = dropdownButton.locator('xpath=..');
  const exactOptionPattern = new RegExp(`^${escapeRegExp(optionText)}$`, 'i');
  const option = dropdownOptions(wrapper).filter({ hasText: exactOptionPattern }).first();
  await option.waitFor({ state: 'visible', timeout: 5000 });
  await option.click();
}

/** Options of an open custom dropdown: role=option (current build) or role=listitem (older builds) */
function dropdownOptions(wrapper: Locator): Locator {
  return wrapper.getByRole('option').or(wrapper.getByRole('listitem'));
}

/**
 * Use a custom dropdown without caring about the option text: choose the first item of the list.
 * For fields such as Start Time / End Time whose value is not asserted.
 */
async function selectFirstDropdownOption(page: Page, labelText: string): Promise<void> {
  const dropdownButton = dropdownButtonByLabel(page, labelText);
  await dropdownButton.waitFor({ state: 'visible', timeout: 15000 });
  await dropdownButton.click();

  const wrapper = dropdownButton.locator('xpath=..');
  const firstOption = dropdownOptions(wrapper).first();
  await firstOption.waitFor({ state: 'visible', timeout: 5000 });
  await firstOption.click();
}

/**
 * Use a multi-select checkbox dropdown (e.g. Day(s)); its options are rendered as checkboxes, not
 * listitems. Checks the first checkbox of the open list (e.g. Monday).
 */
async function selectFirstDropdownCheckbox(page: Page, labelText: string): Promise<void> {
  const dropdownButton = dropdownButtonByLabel(page, labelText);
  await dropdownButton.waitFor({ state: 'visible', timeout: 15000 });
  await dropdownButton.click();

  const wrapper = dropdownButton.locator('xpath=..');
  const firstCheckbox = wrapper.getByRole('checkbox').first();
  await firstCheckbox.waitFor({ state: 'visible', timeout: 5000 });
  // styled checkbox: the real <input type="checkbox"> is often covered by a decorative icon span,
  // so the normal click actionability check fails; force skips the check and clicks directly.
  await firstCheckbox.click({ force: true });

  // close the dropdown after checking (click the Dropdown button again) so it does not cover later actions
  await dropdownButton.click();
}
