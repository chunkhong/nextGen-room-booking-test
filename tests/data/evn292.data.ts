/**
 * EVN-292 [ABO] Search Results Page - test data / settings
 *
 * Change the values here (or set the matching environment variables) to adjust the tests; tests/NGCOM-EVN-292.spec.ts does not need to change.
 * Values marked "confirmed" come from a read-only probe of the QA ABO Portal pages in 2026-10.
 */

/** Default test date: the first Tuesday at least 14 days ahead (avoids weekends; Japanese public holidays are not checked, see EVN292_DATA.testDate) */
function defaultTestDate(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 14);
  while (d.getDay() !== 2) d.setDate(d.getDate() + 1);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export const EVN292_DATA = {
  /**
   * Facilities are NOT hard-coded: every test reads the 施設 filter of the results page and the active rooms of each
   * facility (GET /facilities/{id}/resources) at runtime, then picks (see discoverFacilities in NGCOM-EVN-292.spec.ts):
   *   - gridFacility:  the facility with the most active rooms (grid / card / filter tests)
   *   - otherFacility: a second facility with rooms (Test Case 6)
   *   - emptyFacility: an offered facility without active rooms (Test Case 5), if there is one
   * The env vars below only override that choice (leave them unset to follow the QA data automatically).
   */
  searchFacility: process.env.EVN292_SEARCH_FACILITY || '',
  gridFacility: process.env.EVN292_GRID_FACILITY || '',
  otherFacility: process.env.EVN292_OTHER_FACILITY || '',
  emptyFacility: process.env.EVN292_EMPTY_FACILITY || '',
  /** Test Case 8 / 11: 所要時間 filter (minutes, confirmed options: 30 / 60 / 90 / 120 / 240) */
  durationMinutes: Number(process.env.EVN292_DURATION_MINUTES || 60),
  /**
   * Test Case 7 / 11: date of the 日付と時刻 filter (YYYY-MM-DD).
   * Note: the date picker on the page has only a date, no time (confirmed).
   * The assertions use the "Available Days" of the Room Rate; Public Holiday rates are ignored,
   * so choose a date that is not a Japanese public holiday (the default is a Tuesday 14 days ahead).
   */
  testDate: process.env.EVN292_TEST_DATE || defaultTestDate(),
  /** Test Case 4: maximum cards per grid row */
  maxCardsPerRow: 3,
} as const;

/**
 * Test Case 5 fallback (agreed 2026-11-18, option B): only used when no filter combination on the existing QA data
 * returns the no-results page (or when EVN292_FORCE_FIXTURE=1). Then, through the Admin Portal:
 *   - a fixed facility (reused, the QA backend cannot delete Facilities) is activated, or created once if missing;
 *   - one test room is created in it whose Room Rate is only 10:00 - 10:30 every day (Min Duration is 30 mins);
 *   - on ABO: the room is shown with 所要時間 指定なし, and 60分 must return the no-results page;
 *   - afterwards the room is deleted and the facility is set back to Inactive (hidden from ABO again).
 * Needs a valid Admin session (playwright/.auth/admin.json; run the admin-setup project, MFA, if it has expired).
 */
export const EVN292_FIXTURE = {
  force: process.env.EVN292_FORCE_FIXTURE === '1',
  facilityName: process.env.EVN292_FIXTURE_FACILITY || 'AUTO-EVN292-FIXTURE',
  /** Room name = AUTO-ROOM-EVN292-{timestamp}-{n}; leftovers with this prefix are deleted before creating */
  roomLabel: 'EVN292',
  rateWindow: { start: '10:00', end: '10:30' },
  /** Room Type of the test room; '' = a type that has a booking rule (found at runtime) */
  roomType: process.env.EVN292_FIXTURE_ROOM_TYPE || '',
  /** 所要時間 longer than rateWindow: no room of the fixture facility can match it */
  noResultMinutes: 60,
  facility: {
    description: 'Created by Playwright EVN-292 Test Case 5 (no-results fallback)',
    phoneNumber: '03-1234-5678',
    address1: '1-1 Marunouchi',
    address2: 'EVN292 Bldg 3F',
    city: 'Chiyoda-ku',
    state: 'Tokyo',
    zipCode: '100-0001',
    mapLatLng: '35.681236, 139.767125',
  },
  /** Operating hours of the facility (Save needs at least one entry); covers rateWindow on every day */
  hours: { start: '09:00', end: '17:00', days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] },
  /** Admin changes can take a while to reach ABO: max polling time */
  aboSyncTimeoutMs: Number(process.env.EVN292_ABO_SYNC_MS || 3 * 60 * 1000),
} as const;

/**
 * Shared preparation (tests/helpers/evn292Base.ts): only used when no active facility has a room with a Room Type.
 * Own facility and room label, so it never mixes with the Test Case 5 fixture above. The rooms are deleted and the
 * facility is set back to Inactive in afterAll.
 */
export const EVN292_BASE_FIXTURE = {
  /** EVN292_FORCE_BASE=1 prepares the facility although QA has data (to verify the creation path) */
  force: process.env.EVN292_FORCE_BASE === '1',
  facility: {
    name: process.env.EVN292_BASE_FACILITY || 'AUTO-EVN292-BASE',
    description: 'Created by Playwright EVN-292 (QA had no facility with rooms)',
    contactNo: '+81 312345678',
    address: { line1: '1-1 Marunouchi', city: 'Chiyoda-ku', state: 'Tokyo', postalCode: '100-0001', country: 'JPN' },
    operationHours: [{ days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], startTime: '09:00', endTime: '22:00' }],
    facilityMap: '35.681236, 139.767125',
  },
  /** Room name = AUTO-ROOM-EVN292BASE-{timestamp}-{n} */
  roomLabel: 'EVN292BASE',
  /** 2 rooms of different Room Types: Test Case 9 can filter one out */
  rooms: 2,
  rateWindow: { start: '10:00', end: '21:00' },
  /** Bookable day needed in this range (default page date = today + 7, testDate = 14-20 days ahead) */
  range: { fromDays: 7, toDays: 21, minWindowMinutes: 60 },
  aboSyncTimeoutMs: Number(process.env.EVN292_ABO_SYNC_MS || 3 * 60 * 1000),
} as const;

/** Fixed Japanese page texts (confirmed) */
export const EVN292_TEXT = {
  pageTitle: '検索結果',
  availableRooms: '利用可能な部屋',
  emptyTitle: '検索結果がありません。',
  datePlaceholder: '日時を選択',
  durationAny: '指定なし',
  allRoomTypes: 'すべて',
  apply: '適用',
  bookNow: '予約する',
  bookRoomTab: '部屋を予約',
} as const;

/** Room type tab text -> value of the URL parameter tab (confirmed) */
export const ROOM_TYPE_TAB_PARAM: Readonly<Record<string, string>> = {
  すべて: 'all',
  Meeting: 'meeting-room',
  Conference: 'conference-room',
  Kitchen: 'kitchen',
  Auditorium: 'auditorium',
  Beauty: 'beauty-room',
  Counseling: 'counseling-room',
  Artistry: 'artistry-private-session',
  Classroom: 'classroom',
};
