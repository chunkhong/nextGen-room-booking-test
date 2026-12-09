import type { EnvironmentStatus } from '../src/types/api';

/**
 * Environment status for the Dashboard.
 *
 * Facts from the project (code inspection, no secrets read):
 *  - The project root has a single .env. Test code reads BASE_URL / FACILITY_BOOKING_URL / NGCOM_BOOKING_URL
 *    and credentials from it; it does not distinguish QA from Preprod.
 *  - Only one set of login state files exists (playwright/.auth/admin.json, ngcom.json).
 *
 * The Dashboard therefore has no verified QA configuration of its own. It does not read .env,
 * does not invent a URL, and reports QA as "not configured". Preprod is not supported at all.
 */
export function environmentStatus(): EnvironmentStatus[] {
  return [
    {
      name: 'QA',
      supported: true,
      configured: false,
      reason:
        'QA Not Configured: no Dashboard-specific QA configuration exists. The project .env does not separate QA from Preprod and is not read by the Dashboard.',
    },
    {
      name: 'Preprod',
      supported: false,
      configured: false,
      reason: 'Not supported: the Dashboard only supports QA.',
    },
  ];
}

