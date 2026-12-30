/**
 * EVN-337 [ABO] Checkout Page - test data / settings
 *
 * Change values here (or set the matching environment variable) instead of editing tests/NGCOM-EVN-337.spec.ts.
 * Values marked "confirmed" come from the approved Step 2 probe on QA (2026-10-20).
 */

export const EVN337_DATA = {
  /**
   * Room under test: NOT hard-coded. The file-level beforeAll picks a bookable room at runtime
   * (tests/helpers/roomPicker.ts: active facility -> active room with GET /resources/{id} 200, a long enough Room Rate
   * and a bookable day in the test date range; most add-ons preferred). The old fixed room (Jaya Meeting Room) was
   * removed by the QA data rebuild (GET /resources/{id} -> 404).
   * Set EVN337_ROOM_ID to force one room (the run fails if that room is not usable).
   */
  roomId: process.env.EVN337_ROOM_ID || '',
  /**
   * Data created only when QA has no usable room: facility (only when none is active), equipment, room
   * AUTO-ROOM-EVN337-... Deleted / deactivated in afterAll; EVN337_CLEANUP=0 keeps the room and equipment.
   */
  fixture: {
    label: 'EVN337',
    facilityName: process.env.EVN337_FIXTURE_FACILITY || 'AUTO-EVN337-FIXTURE',
    minAddOns: 1,
    cleanup: process.env.EVN337_CLEANUP !== '0',
  },
  /**
   * Each test books its own date so the tests never share a slot (TC1-TC4 run independently).
   * The first bookable day on or after today + offset is used. Payment uses a later date.
   * When the booking window of the room ends before that, the latest free day before the offset is used instead.
   */
  dateOffsetDays: {
    tc1: Number(process.env.EVN337_TC1_OFFSET || 60),
    tc2: Number(process.env.EVN337_TC2_OFFSET || 62),
    tc3: Number(process.env.EVN337_TC3_OFFSET || 64),
    tc4: Number(process.env.EVN337_TC4_OFFSET || 66),
    payment: Number(process.env.EVN337_PAYMENT_OFFSET || 70),
    tc10: Number(process.env.EVN337_TC10_OFFSET || 72),
    tc11: Number(process.env.EVN337_TC11_OFFSET || 74),
  },
  /** Days searched after the offset for a bookable day with enough free slots */
  searchDays: 14,
  /** Number of consecutive 30-minute slots booked: 1 = any single free slot is enough */
  slotCount: 1,
  /** Dates are never earlier than today + N (used when no day after a test's own offset is free) */
  minOffsetDays: 7,
  /** Free slots the room needs: 7 tests book one each, x3 because the room's maintenance time can block the neighbours */
  minFreeSlots: 21,
  /**
   * Preferred earliest start time (minutes from midnight); keeps tests away from popular morning slots.
   * Only a preference: when the room has no free run from this time, earlier slots are used.
   */
  earliestStartMinutes: 14 * 60,
  /** Room Layout chosen on Step 2. '' = first option of the dropdown (the options depend on the room) */
  layout: process.env.EVN337_LAYOUT || '',
  notes: 'EVN-337 automated test - please ignore',
  attendees: 3,
  advanceTicketPrice: 500,
  dayOfTicketPrice: 800,
  /** Saved card CVV for the Veritrans payment (same variable and default as NGCOM-BookAndPay.spec.ts) */
  cvv: process.env.NGCOM_TEST_CARD_CVV || '123',
  /**
   * bookStatus of GET /bookings/{bookingId} after the paid booking is cancelled in afterAll.
   * Assumed: same value as the booking-sessions status confirmed in EVN-426 ("cancelled"). Not yet seen on the ABO API.
   */
  cancelledStatus: process.env.EVN337_CANCELLED_STATUS || 'cancelled',
  /**
   * TC11: room hold period (requirement: 30 minutes) and the extra wait after it before trying to pay.
   * TC11 really waits this long (about 32 minutes by default).
   */
  holdMinutes: Number(process.env.EVN337_HOLD_MINUTES || 30),
  holdBufferMinutes: Number(process.env.EVN337_HOLD_BUFFER_MINUTES || 2),
} as const;

/** Booking purpose with a timestamp, so each booking can be found in the report */
export function evn337Purpose(tc: string): string {
  return `EVN-337 ${tc} ${Date.now()}`;
}

/** Fixed page text (Japanese UI, confirmed on QA) */
export const EVN337_TEXT = {
  pageTitle: 'チェックアウト',
  checkout: 'チェックアウト',
  newCard: '新しいクレジットカード',
  newCardSummary: '新しいカードで支払う',
  savePayment: '設定する',
  /** Link in the payment section (confirmed 2026-10-29): opens the card choice when a method is already shown as a summary */
  changePayment: 'お支払方法の変更',
  placeOrder: '確認して支払う',
  thankYouHeading: /ありがとうございます/,
  confirmationMail: 'ご予約の確認メール',
  bookingIdPattern: /予約ID[:：]\s*([A-Z]\d+)/,
  orderIdPattern: /注文ID[:：]\s*(\d+)/,
  /**
   * Thank You page button (requirement: "View Booking"). Matched broadly on purpose: confirmed on QA (2026-10-20)
   * that the Thank You page has NO button or link at all in <main> (BUG-5), so any label would be accepted.
   */
  viewBooking: /予約を確認|予約を見る|予約の詳細|予約詳細|View Booking/i,
  bookingDetailTitle: '予約・注文詳細',
  /** TC10 error page (requirement: \"Something Went Wrong\" with an error code) or the card failure dialog */
  errorPage: /Something Went Wrong|問題が発生しました|エラーが発生しました|カード認証に失敗しました/i,
  /** TC10: an error code shown to the ABO (requirement: the error page states an error code) */
  errorCode: /エラーコード|error\s*code|コード[:：]\s*\S+/i,
  /** TC8 Thank You page share button (requirement: \"Share\"); matched broadly, the label is not specified */
  share: /共有|シェア|Share/i,
  /** TC11: message shown when the order expired (requirement: \"order expires\"); matched broadly */
  orderExpired: /期限切れ|有効期限|期限が切れ|タイムアウト|expired|time\s*out|利用できなくなりました/i,
} as const;

/**
 * Reasons recorded in the HTML report (annotations). Results follow the EVN-337 test table (2026-11-20):
 *   TC1 Pass | TC2 Pass | TC3 Pass | TC4 Fail (Not Ready) | TC5 Pass | TC6 Pass | TC7 Fail (Not Ready) |
 *   TC8 Fail (Not Ready) | TC9 Fail (Not Ready) | TC10 (no result yet) | TC11 Pass
 * "Not Ready" tests are NOT skipped: they run their real assertions and fail until the feature is delivered.
 */
export const EVN337_BLOCKED = {
  freeAddOn: 'QA has no free (price 0) add-on on the chosen room; the free add-on lines are checked only when the room has one.',
  /** TC2 / TC3: the hold is checked right after entering / leaving checkout (the 30-minute expiry itself is TC11) */
  holdChecked:
    'The hold is asserted right after entering (TC2) / leaving (TC3) checkout: GET /resources/{id}/slots "booked" + ' +
    'bookable false, and the slots are not selectable in the booking modal. The 30-minute expiry is covered by TC11.',
  /** TC9: the script cannot read the mailbox */
  emailNotReady:
    'Not Ready: the booking confirmation e-mail is not received (the payment request sends the account e-mail as an ' +
    '"...@example.com" address, EVN-337 BUG-6). The script cannot read the mailbox, so this test fails on purpose ' +
    'until an e-mail check is available. Verify by hand.',
  /** TC10: payment failure is produced with the Medium Risk 1 card (declined after the dummy 3-D Secure page) */
  paymentFailureCard:
    'Payment failure is produced with the Medium Risk 1 card from .env (NGCOM_CARD_MEDIUM_RISK_1), the same card ' +
    'NGCOM-EVN-PAYMENT uses for declined payments. No charge is made.',
} as const;
