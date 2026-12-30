/**
 * EVN-479 [Admin] Closures Backlog: test data / texts / safety switches
 *
 * "Confirmed" = seen on the QA Admin Portal (admin-qa.jp-preprod.ngcom.amway.net) in a read-only probe
 *               (every non-GET request was aborted; Save / Delete were never confirmed).
 * "Assumed"   = only in Confluence / Figma, not seen on QA. Each one can be overridden with an env var.
 */

export const EVN479_DATA = {
  /** Reason prefix of every closure created by automation (unique per test, used to find and clean it up) */
  reasonPrefix: 'AUTO-EVN479',
  /**
   * Facility / rooms of the write tests: NOT hard-coded (the former "Amway Plaza Tokyo" / "Training Room Test 2" /
   * "Meeting Room Test 1" changed with the QA data). They are resolved at runtime by resolveClosureTarget in
   * tests/helpers/closures.ts: an existing active facility with enough active, bookable rooms (TC4 needs >= 2), or a
   * temporary facility + rooms created for the run and removed in afterEach. EVN479_FACILITY is only a preference.
   */
  facilityName: process.env.EVN479_FACILITY || '',
  /** Name prefix of temporary test data: facility "Auto-Closure-Facility-<ts>", rooms "AUTO-ROOM-Auto-Closure-Room-<ts>-<n>" */
  tempPrefix: 'Auto-Closure',
  tempRoomLabel: 'Auto-Closure-Room',
  tempFacility: {
    description: 'Temporary Facility created by Playwright EVN-479 (closures)',
    contactNo: '+81 312345678',
    address: { line1: '1-1 Marunouchi', city: 'Chiyoda-ku', state: 'Tokyo', postalCode: '100-0001', country: 'JPN' },
    operationHours: [{ days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], startTime: '09:00', endTime: '22:00' }],
    facilityMap: '35.681236, 139.767125',
  },
  /** Closures are created far in the future, on days with no booking and no existing closure */
  daysAhead: Number(process.env.EVN479_DAYS_AHEAD || 60),
  /** How many days after daysAhead are searched for a free date */
  searchWindowDays: Number(process.env.EVN479_SEARCH_WINDOW_DAYS || 45),
  /** TC5: length of the date range */
  rangeDays: Number(process.env.EVN479_RANGE_DAYS || 3),
} as const;

export const EVN479_TEXT = {
  urlPath: '/en-us/affiliate/booking?tab=closures',
  /** Confirmed toolbar / list */
  searchBox: 'Search by Facility or Room name',
  addClosure: 'Add Closure',
  fullDay: 'Full Day',
  /** Confirmed Add Closure drawer (data-testid) */
  drawerTestId: 'closure-side-drawer',
  facilityTestId: 'closure-side-drawer-facility-test-id',
  roomTestId: 'closure-side-drawer-room-test-id',
  /** Confirmed: checkbox " All day" (icon + text), checked by default; unchecked shows Start Time / End Time */
  allDay: /All day/,
  reason: 'Reason',
  /** Confirmed Closure Information side panel (row click): fields + buttons Delete / Edit */
  infoTitle: 'Closure Information',
  allDayInPanel: 'All day',
  /** Confirmed delete dialog: "Delete Closure" / "Are you sure ...?" / Cancel / Confirm */
  deleteTitle: 'Delete Closure',
  /**
   * Confirmed 2026-10-27: the drawer shows a warning after validation when the period has bookings.
   * Room closure: "This room has bookings for the selected closure period."
   * Facility closure (Figma): "This facility has existing bookings for the selected closure period."
   */
  conflictWarning: new RegExp(
    process.env.EVN479_CONFLICT_PATTERN || 'This (room|facility) has (existing )?bookings for the selected closure period',
    'i'
  ),
  /** Assumed: a "Reopen" action in the Closure Information panel (not on QA: only Delete / Edit) */
  reopenButton: new RegExp(process.env.EVN479_REOPEN_PATTERN || '^Reopen', 'i'),
};

/**
 * No safety switch: TC3-TC6 / TC8 always run. Each creates ONE closure "AUTO-EVN479-..." and the afterEach of
 * tests/EVN-479.spec.ts deletes it again and checks it is gone (failures are reported as "CLEANUP NEEDED").
 * TC4 closes the WHOLE facility for one day until that cleanup has run.
 * TC7 is read-only: only POST /closures/validates (the drawer's own validation call) is let through, Save is never clicked.
 * TC8 requires a real "Reopen" action; Delete is not used as a substitute.
 */

export const EVN479_BLOCKED = {
  noFreeDate: 'NEEDS SAFE TEST DATA: no future day without bookings / closures found for the test room in the search window.',
  noBookedSession: 'NEEDS SAFE TEST DATA: no future "booked" session on an active room, and creating an Internal Use booking for TC7 did not give one.',
  reopen:
    'FAIL: the Closure Information panel has no "Reopen" action (QA shows only Delete / Edit, confirmed 2026-10-27). ' +
    'Delete is not accepted as reopen: deleting the closure record is a different action from reopening the slot.',
  calendar:
    'The booking calendar view is not rendered on QA (EVN-426 TC4); range coverage is checked through GET /resources/{id}/slots instead.',
};
