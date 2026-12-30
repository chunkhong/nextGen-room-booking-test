/**
 * EVN-392 [ABO] Facility Detail Page - test data / settings
 *
 * Change values here (or set the matching environment variable) instead of editing tests/NGCOM-EVN-392.spec.ts.
 * Values marked "confirmed" come from read-only probes of the QA ABO Portal (2026-10-20).
 */

export const EVN392_DATA = {
  /**
   * Facilities are NOT hard-coded: they are chosen at runtime from the active facilities, and created through Admin when
   * QA has none that fits (tests/helpers/evn392Fixture.ts). Optional overrides:
   *   - EVN392_DEFAULT_FACILITY: name of the main facility to try first (TC1 / TC2 / TC3 / TC5);
   *   - EVN392_FACILITY_ID / EVN392_MANY_ROOMS_FACILITY_ID / EVN392_EMPTY_FACILITY_ID: force a facility.
   * The number of images is NOT a precondition (agreed 2026-11-19): TC1 checks the gallery for whatever it has.
   */
  preferredFacilityName: process.env.EVN392_DEFAULT_FACILITY || '',
  facilityId: process.env.EVN392_FACILITY_ID || '',
  manyRoomsFacilityId: process.env.EVN392_MANY_ROOMS_FACILITY_ID || '',
  emptyFacilityId: process.env.EVN392_EMPTY_FACILITY_ID || '',
  /** TC6: room whose 予約する button is clicked; '' = the first active room of manyRoomsFacilityId */
  bookRoomName: process.env.EVN392_BOOK_ROOM || '',
  /** TC3: room type chosen in the search form; '' = the type of the first active room that has one (not hard-coded) */
  roomType: process.env.EVN392_ROOM_TYPE || '',
  /** TC3: date chosen in the search form = today + N days */
  searchDateOffsetDays: Number(process.env.EVN392_SEARCH_DATE_OFFSET || 8),
  /** TC3: default date in the search form = today + N days (confirmed: Tue, Oct 27 on 2026-10-20) */
  defaultDateOffsetDays: Number(process.env.EVN392_DEFAULT_DATE_OFFSET || 7),
  /**
   * TC3: minimum lead time in days. Dates before today + N must be disabled.
   * Requirement: 1-week booking window (manual QA result 2026-12-23: Fail, QA only disables past dates).
   */
  minLeadDays: Number(process.env.EVN392_MIN_LEAD_DAYS || 7),
} as const;

/**
 * Test data created only when it is missing on QA. Field shapes are the ones the Admin Add Facility page sends
 * (captured 2026-11-19). The QA backend cannot delete facilities, so fixed ones are reused: created the first time,
 * re-activated by later runs, deactivated in afterAll. The rooms are deleted in afterAll.
 */
export const EVN392_SEED = {
  /** EVN392_FORCE_SEED=1 ignores the existing facilities (to verify the creation path) */
  force: process.env.EVN392_FORCE_SEED === '1',
  facility: {
    name: process.env.EVN392_SEED_FACILITY || 'AUTO-EVN392-FIXTURE',
    description: 'Created by Playwright EVN-392 (QA had no facility)',
    contactNo: '+81 312345678',
    address: { line1: '1-1 Marunouchi', city: 'Chiyoda-ku', state: 'Tokyo', postalCode: '100-0001', country: 'JPN' },
    operationHours: [{ days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], startTime: '09:00', endTime: '17:00' }],
    facilityMap: '35.681236, 139.767125',
  },
  /** TC4 empty state: a second test facility that never gets rooms */
  emptyFacilityName: process.env.EVN392_SEED_EMPTY_FACILITY || 'AUTO-EVN392-EMPTY',
  /** Room name = AUTO-ROOM-EVN392-{timestamp}-{n} */
  roomLabel: 'EVN392',
  /** TC4 needs more rooms than fit on one screen (more than 4) */
  rooms: 5,
  rateWindow: { start: '10:00', end: '17:00' },
  /** The created rooms must have a bookable day in this range (TC3 searches today + 8) */
  range: { fromDays: 7, toDays: 21, minWindowMinutes: 30 },
  /** Admin changes reach ABO with a delay: max wait until ABO returns the new data */
  aboSyncTimeoutMs: Number(process.env.EVN392_ABO_SYNC_MS || 3 * 60 * 1000),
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
