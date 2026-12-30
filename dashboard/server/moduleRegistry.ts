import type { ModuleSafety } from '../src/types/index';

/**
 * Dashboard module allowlist.
 *
 * Rules:
 *  - only files listed here can appear in the Dashboard; new files in tests/ are not added automatically.
 *  - only id, file path and safety class are kept here; module name / Ticket ID / test cases / project
 *    are all read at runtime from the real files and playwright.config.ts (see server/modules.ts), never written here by hand.
 *  - entries whose file does not exist or has no test() declaration are not shown as modules.
 *  - each file has its own top-level test.describe, so one file is one module.
 *  - entries are only added / removed when the user explicitly asks.
 *
 * Every line number in safety.evidence was checked against the file.
 */
export interface RegisteredModule {
  /** Stable ID (kept from the original Dashboard), also the only key of the run allowlist */
  id: string;
  /** Path relative to the project root; must be inside tests/ */
  file: string;
  safety: ModuleSafety;
}

export const MODULE_REGISTRY: readonly RegisteredModule[] = [
  {
    id: 'evn-141',
    file: 'tests/EVN-141.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: [
        'Lines 9-10 (comment): each test creates an AUTO-EVN141- Equipment / Room through the UI',
        'Line 56 test.afterEach: deletes the created Room and Equipment through the API',
      ],
    },
  },
  {
    id: 'evn-64',
    file: 'tests/EVN-64.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: [
        'Lines 13-17 (comment): the QA backend cannot delete Facilities; Test Cases 2 / 4 create a new AUTO-EVN64- Facility on every run and deactivate it',
        'Line 90 test.afterEach: deletes created Rooms and deactivates created Facilities',
      ],
    },
  },
  {
    id: 'admin-room-management',
    file: 'tests/Admin-Room-Management.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: [
        'Lines 21-22 (comment): each test creates an AUTO-ROOM- Room through the UI and deletes it through the API in afterEach',
        'Line 106 test.afterEach: deletes the created Combined Rooms and Rooms',
      ],
    },
  },
  {
    id: 'admin-combine-room-management',
    file: 'tests/Admin-Combine-Room-Management.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: ['Line 91 test.afterEach: deletes the created Combined Rooms and Rooms'],
    },
  },
  {
    id: 'evn-t205',
    file: 'tests/EVN-T205.spec.ts',
    safety: {
      level: 'read-only',
      evidence: [
        'Lines 76-82: page.route("**/api/**") replaces every API request with a 500 response, so the save request never reaches the server',
        'Line 57: logs in automatically with utils/login.ts (that helper does not handle MFA)',
      ],
    },
  },
  {
    id: 'ngcom-book-and-pay',
    file: 'tests/NGCOM-BookAndPay.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: ['Line 12 (comment): this test creates a real booking and a (test card) payment in QA'],
    },
  },
  {
    id: 'ngcom-book-a-room',
    file: 'tests/NGCOM-BookARoom.spec.ts',
    safety: {
      level: 'unknown',
      evidence: ['The file does not state whether it is read-only and does not block write requests; manual review is required before any real execution'],
    },
  },
  {
    id: 'ngcom-booking-flow',
    file: 'tests/NGCOM-booking-flow.spec.ts',
    safety: {
      level: 'read-only',
      evidence: [
        'Lines 14-15 (comment): "Safety: read-only"; beforeEach aborts every non-GET combookingas request',
        'Lines 128-130: non-GET requests are aborted with route.abort()',
      ],
    },
  },
  {
    id: 'ngcom-evn-292',
    file: 'tests/NGCOM-EVN-292.spec.ts',
    safety: {
      level: 'read-only',
      evidence: ['Line 15 (comment): "Data: read-only. No bookings are created; only search / filter / navigation."'],
    },
  },
  {
    id: 'ngcom-my-bookings',
    file: 'tests/NGCOM-MyBookings.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: [
        'Last test (cancel booking): creates and pays for its OWN AUTO-MYBOOKINGS-CANCEL test booking, then cancels it; no switch',
        'test.afterEach: cancels the test booking if the test did not; failures are reported as "CLEANUP NEEDED"',
        'Line 266: the cancel-booking dialog test calls test.skip when the Upcoming Bookings section has no data',
      ],
    },
  },
];
