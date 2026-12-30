/**
 * EVN-295 [ABO] Room Details Page - test data / settings
 *
 * Change values here (or set the matching environment variable) instead of editing tests/NGCOM-EVN-295.spec.ts.
 * Values marked "confirmed" come from read-only probes of the QA ABO Portal (2026-12-16) with the EVN-295 test account.
 * No room / facility ID is hard-coded: the rooms are discovered at runtime (tests/helpers/evn295Rooms.ts).
 */

export const EVN295_DATA = {
  /**
   * ABO test account of EVN-295 (stored in .env, never in the code). Empty = the default NGCOM_USERNAME / NGCOM_PASSWORD.
   */
  username: process.env.EVN295_ABO_USERNAME || process.env.NGCOM_USERNAME || '',
  password: process.env.EVN295_ABO_PASSWORD || process.env.NGCOM_PASSWORD || '',
  /** Optional overrides: force one Base Room / Combined Room (the run fails if it is not usable) */
  baseRoomId: process.env.EVN295_BASE_ROOM_ID || '',
  combinedRoomId: process.env.EVN295_COMBINED_ROOM_ID || '',
  /** TC4: number of amenities shown before 「もっと見る」 (confirmed: 5 of 6 shown for a room with 6 features) */
  amenityDisplayLimit: Number(process.env.EVN295_AMENITY_LIMIT || 5),
  /** Admin changes reach ABO with a delay: max wait until ABO returns a room created by the fallback */
  aboSyncTimeoutMs: Number(process.env.EVN295_ABO_SYNC_MS || 3 * 60 * 1000),
  /** Name tag of rooms created by the Admin fallback (final name AUTO-ROOM-EVN295-{timestamp}-{n}) */
  roomLabel: 'EVN295',
  /** Permanent equipment (shown as an amenity) given to a room created by the fallback */
  fallbackAmenity: 'AUTO EVN295 Whiteboard',
  /** Message when a fallback is needed but the Admin session (Azure AD MFA) has expired */
  mfaExpiredMessage:
    'QA has no usable room for EVN-295 and the Admin login has expired: run npx playwright test --project=admin-setup --headed first and complete the phone MFA',
} as const;

/** Fixed page text (Japanese UI, confirmed on QA) */
export const EVN295_TEXT = {
  breadcrumbParent: 'ルーム予約',
  breadcrumbCurrent: '部屋の詳細',
  amenitiesTitle: '含まれる設備',
  upgradesTitle: 'アップグレード・オプション',
  remarksTitle: '特記事項',
  showMore: 'もっと見る',
  termsLink: '利用規約',
  shareLabel: 'この部屋を共有',
  bookRoom: '部屋を予約',
  bookingStep1: '(1/2)',
  relatedRoomsTitle: '関連する部屋',
  viewAll: 'すべて表示',
  searchResultsTitle: '検索結果',
  /** Floor area suffix, e.g. "10000 平方フィート" (confirmed) */
  floorAreaUnit: '平方フィート',
} as const;

/**
 * Scenarios that are Not Ready on QA. They are NOT skipped: the tests try the real feature and fail with this reason
 * while it is missing (same rule as the other suites: Not Ready = Fail). Once the feature is released they pass.
 */
export const EVN295_NOT_READY = {
  tc3: 'Not Ready: the Terms and Conditions content of the Room Details page is not available on QA yet (EVN-295 Scenario 3)',
  tc5: 'Not Ready: sharing the Room Details on social media is not available on QA yet (EVN-295 Scenario 5)',
} as const;
