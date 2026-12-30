import { Locator } from '@playwright/test';

/**
 * Field locators of the Admin Add / Edit Facility form, shared by every spec that fills it
 * (EVN-64, EVN-292 fixture, the inactive-facility seed, EVN-T205).
 *
 * The labels changed on QA on 2026-12-17 (confirmed by the page snapshot):
 *   Contact Phone Number: number input (role spinbutton, +81 country code in front) -> textbox "Contact Phone Number *"
 *                         with placeholder "03-1234-5678" (no separate country code)
 *   Address 1 *  -> "Address 1 / Street Address *"
 *   Address 2    -> "Address 2 / Building Name / Floor"
 *   City *       -> "City / Ward *"
 * Unchanged: "Facility Name *", "Facility Description", "Facility Status", "State/Province/Region" (dropdown),
 *   "ZIP/Postal Code *", "Facility Map Latitude/Longitude * " (name ends with a space).
 * The regexes match the label start, so both the old and the new wording work.
 */
export function facilityField(root: Locator, field: FacilityFormField): Locator {
  return root.getByRole('textbox', { name: FIELD_NAMES[field] });
}

export type FacilityFormField = 'name' | 'description' | 'address1' | 'address2' | 'city' | 'zipCode' | 'mapLatLng';

const FIELD_NAMES: Record<FacilityFormField, RegExp> = {
  name: /^Facility Name \*/,
  description: /^Facility Description/,
  address1: /^Address 1\b/,
  address2: /^Address 2\b/,
  city: /^City\b/,
  zipCode: /^ZIP\/Postal Code/,
  mapLatLng: /^Facility Map Latitude\/Longitude \*/,
};

/** Contact Phone Number: the new textbox, or the old number input (spinbutton) on an older build */
export function facilityPhoneInput(root: Locator): Locator {
  return root.getByRole('textbox', { name: /^Contact Phone Number/ }).or(root.getByRole('spinbutton')).first();
}
