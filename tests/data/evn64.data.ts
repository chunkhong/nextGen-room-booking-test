/**
 * EVN-64 Admin Facility Management test data / configurable values
 *
 * Change values here to adjust test behaviour without touching the flow code in tests/EVN-64.spec.ts.
 */

export const EVN64_DATA = {
  /** Name prefix of every Facility created by automation, for easy recognition and cleanup */
  prefix: 'AUTO-EVN64',
  /**
   * Fixed test Facility shared by several cases (looked up by name, created once through the UI if missing).
   * Reason: the QA backend cannot delete Facilities (DELETE /facilities/{id} returns 404);
   *         creating a new one every run would keep piling up data, so this one is reused.
   */
  fixtureFacilityName: 'AUTO-EVN64-FIXTURE',
  facility: {
    description: 'Created by Playwright EVN-64',
    status: 'Active',
    /** Contact Phone Number in the local format of the new textbox (placeholder "03-1234-5678", since 2026-12-17) */
    phoneNumber: '03-1234-5678',
    address1: '1-1 Marunouchi',
    address2: 'EVN64 Bldg 3F',
    city: 'Chiyoda-ku',
    state: 'Tokyo',
    /** How ABO shows the prefecture of `state` in the Japanese address format (since 2026-12-17) */
    stateJa: '東京都',
    zipCode: '100-0001',
    /**
     * Since 2026-10-09 the Add / Edit Facility page uses "Facility Map Latitude/Longitude *" instead of "Facility Map Link *",
     * format "latitude, longitude" (placeholder: "E.g. 3.102509655018197, 101.633803999364"). Coordinates of Marunouchi, Tokyo.
     */
    mapLatLng: '35.681236, 139.767125',
  },
  /** Operating hours added by default to a new Facility (Save requires at least one entry) */
  defaultHours: { start: '09:00', end: '17:00', days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'] },
  /** Test Case 7: after picking this start time, the end time dropdown must not offer any time <= it */
  invalidRangeStart: '17:00',
  /** Test Case 8: a time range overlapping defaultHours */
  overlapHours: { start: '10:00', end: '12:00', days: ['Monday'] },
  /** Test Case 10: operating hours added then deleted (no overlap with defaultHours) */
  extraHours: { start: '19:00', end: '20:00', days: ['Sunday'] },
  /** Test Case 9: alternate between these two end times so every run makes a real change */
  editEndTimes: ['17:00', '18:00'],
} as const;

/**
 * Facility photo upload limits (Test Case 4 / 5).
 *
 * Source of the current values (read from the QA Add Facility page on 2026-10-01, not guessed):
 *   - Hint text:    "Upload clear JPG or PNG images under 5MB."
 *   - Counter text: "Uploaded 0/4 photos"
 *   - <input type="file" accept="image/jpeg,image/png" multiple>
 * No formal definition found in the requirements / Confluence yet. If the confirmed limits differ, change them here or set the env vars.
 */
export const UPLOAD_LIMITS = {
  acceptedMimeTypes: (process.env.EVN64_UPLOAD_MIME_TYPES || 'image/jpeg,image/png').split(','),
  maxFileSizeMB: Number(process.env.EVN64_UPLOAD_MAX_MB || 5),
  maxPhotos: Number(process.env.EVN64_UPLOAD_MAX_PHOTOS || 4),
  /** File type for the "unsupported format" scenario (must not be in acceptedMimeTypes) */
  unsupportedFile: { name: 'evn64-unsupported.gif', mimeType: 'image/gif' },
  /**
   * Expected error message on rejection (regex string). The wording is not confirmed yet; empty by default = message not checked,
   * only "not added to the upload list" is checked. Fill it in once confirmed, e.g. 'only JPG or PNG|under 5MB|maximum'.
   */
  rejectMessagePattern: process.env.EVN64_UPLOAD_ERROR_PATTERN || '',
};

/**
 * Image Upload is not available in QA yet. Test Cases 4 / 5 have no switch any more: they always run and are
 * expected to FAIL until the feature is deployed. Test Case 4 creates a Facility (the backend cannot delete it;
 * afterEach deactivates it).
 */
