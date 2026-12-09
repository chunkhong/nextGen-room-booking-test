/**
 * EVN-392 [ABO] Facility Detail Page - test data / settings
 *
 * Change values here (or set the matching environment variable) instead of editing tests/NGCOM-EVN-392.spec.ts.
 * Values marked "confirmed" come from read-only probes of the QA ABO Portal (2026-10-20).
 */

export const EVN392_DATA = {
  /**
   * Main facility (TC1 / TC2 / TC3 / TC5): this default facility is tried first. Its detail page is opened and the
   * GET /facilities/{id} response is checked; it is used when it has at least one active room. Otherwise (missing,
   * or no rooms) the tests switch to the fallback facility EVN392_SEED.facilityName (see openMainFacility).
   * The number of images is NOT a precondition (agreed 2026-11-19): TC1 checks the gallery for whatever it has.
   */
  defaultFacilityName: process.env.EVN392_DEFAULT_FACILITY || 'Amway Plaza Tokyo',
  /**
   * Facilities for TC4 / TC6, resolved at runtime in beforeAll (QA data is rebuilt from time to time):
   *   - manyRoomsFacilityId: the active facility with the most active rooms (TC4 / TC6)
   *   - emptyFacilityId: an active facility with no active rooms (TC4 empty state)
   * If the active list is empty, the fallback facility is used for both. The env vars override the automatic choice.
   * facilityId (env EVN392_FACILITY_ID) forces the main facility and skips the default / fallback check.
   */
  facilityId: process.env.EVN392_FACILITY_ID || '',
  manyRoomsFacilityId: process.env.EVN392_MANY_ROOMS_FACILITY_ID || '',
  emptyFacilityId: process.env.EVN392_EMPTY_FACILITY_ID || '',
  /** TC6: room whose 予約する button is clicked; '' = the first active room of manyRoomsFacilityId */
  bookRoomName: process.env.EVN392_BOOK_ROOM || '',
  /** TC3: room type chosen in the search form; '' = the first valid option of the dropdown (not hard-coded) */
  roomType: process.env.EVN392_ROOM_TYPE || '',
  /** TC3: date chosen in the search form = today + N days */
  searchDateOffsetDays: Number(process.env.EVN392_SEARCH_DATE_OFFSET || 8),
  /** TC3: default date in the search form = today + N days (confirmed: Tue, Oct 27 on 2026-10-20) */
  defaultDateOffsetDays: Number(process.env.EVN392_DEFAULT_DATE_OFFSET || 7),
  /**
   * TC3: minimum lead time in days. Dates before today + N must be disabled.
   * Confirmed on QA: past dates are disabled and today is enabled, so the default is 0.
   * The requirement value is not available to the test author; change it if the ticket gives another number.
   */
  minLeadDays: Number(process.env.EVN392_MIN_LEAD_DAYS || 0),
} as const;

/**
 * Test facility used only when the active facility list is empty.
 * Field shapes are the ones the Admin Add Facility page sends (captured 2026-11-19).
 * The QA backend cannot delete facilities, and Playwright re-runs beforeAll in a new worker after every failed test,
 * so one fixed facility is reused: created the first time, re-activated by later runs, deactivated in afterAll.
 */
export const EVN392_SEED = {
  facilityName: process.env.EVN392_SEED_FACILITY || 'AUTO-EVN392-FIXTURE',
  description: 'Created by Playwright EVN-392 (QA had no facility)',
  contactNo: '+81 312345678',
  address: { line1: '1-1 Marunouchi', city: 'Chiyoda-ku', state: 'Tokyo', postalCode: '100-0001', country: 'JPN' },
  operationHours: [{ days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], startTime: '09:00', endTime: '17:00' }],
  facilityMap: '35.681236, 139.767125',
  /** Admin changes reach ABO with a delay: max wait until ABO returns the new facility */
  aboSyncTimeoutMs: Number(process.env.EVN392_ABO_SYNC_MS || 3 * 60 * 1000),
  /** test.skip message when there is no facility and no permission to create one */
  noDataMessage: 'QA 环境无 Facility 数据且无造数权限',
} as const;

/** Fixed page text (Japanese UI, confirmed on QA) */
export const EVN392_TEXT = {
  facilitiesTab: '施設',
  share: '施設を共有',
  prevImage: '前の画像',
  nextImage: '次の画像',
  addressLabel: '住所',
  hoursLabel: '営業時間',
  contactLabel: '連絡先',
  dateLabel: '日時',
  allRoomTypes: 'すべてのルームタイプ',
  findRoom: 'ルームを探す',
  roomsTitle: '部屋',
  viewAll: 'すべて表示',
  noRooms: '利用可能な部屋がありません。',
  bookNow: '予約する',
  /** Shown inside the map box when Google Maps fails to load (confirmed on QA) */
  mapError: /didn't load Google Maps correctly|Oops! Something went wrong/,
} as const;
