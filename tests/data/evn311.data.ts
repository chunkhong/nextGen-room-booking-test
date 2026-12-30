/**
 * EVN-311 Desktop - [ABO] Booking Details Page: test data / texts / original Confluence results
 *
 * "Confirmed" = seen on QA (ngcom.qa.amway.co.jp, ABO account 103361) in the read-only probe on 2026-10-28
 * (every non-GET request was aborted; the cancel dialog was opened but never confirmed).
 * Test bookings are NOT hard-coded: they are picked at runtime from the ABO's own booking list (GET API).
 */

export const EVN311_DATA = {
  /**
   * TC6: a booking that belongs to ANOTHER ABO. NOT hard-coded: '' (default) = picked at runtime from the Admin booking
   * list (tests/helpers/evn311Fixture.ts resolveOtherAboBooking). Set EVN311_OTHER_ABO_BOOKING_ID to force one.
   */
  otherAboBookingId: process.env.EVN311_OTHER_ABO_BOOKING_ID || '',
  /** TC12: a booking whose room or facility has been deleted / deactivated. None known on QA -> the test fails with the reason. */
  unavailableTargetBookingId: process.env.EVN311_UNAVAILABLE_TARGET_BOOKING_ID || '',
  /**
   * Own test booking: an existing upcoming booked + paid booking of the ABO is used (with an add-on when one exists);
   * otherwise one is created and paid (Booking Purpose below + timestamp) and kept for later runs.
   * EVN311_CLEANUP=1 cancels the created booking again in afterAll (full refund).
   */
  purposePrefix: 'AUTO-EVN311',
  /** true: an existing booking without add-on is not enough, a new one (with add-ons) is created */
  requireAddOn: process.env.EVN311_REQUIRE_ADD_ON === '1',
  cleanup: process.env.EVN311_CLEANUP === '1',
  /** room for a created booking: '' = picked at runtime (roomPicker); EVN311_ROOM_ID forces one */
  roomId: process.env.EVN311_ROOM_ID || '',
  /** created booking: first bookable day on or after today + offsetDays (searchDays searched) */
  offsetDays: Number(process.env.EVN311_OFFSET_DAYS || 80),
  searchDays: 14,
  cvv: process.env.NGCOM_TEST_CARD_CVV || process.env.NGCOM_CARD_CVV || '123',
} as const;

/** Original Test Result from Confluence: reference only, never used to decide pass / fail */
export const EVN311_ORIGINAL = {
  tc1: 'Pass',
  tc2: 'Fail - The payment method section is hidden until further notice (noted in Figma)',
  tc3: 'Pass',
  tc4: 'Fail - Not Ready',
  tc5: 'Fail - Not Ready',
  tc6: 'Fail - Not Ready',
  tc7: 'Fail - Not Ready',
  tc8: 'Fail - Not Ready',
  tc9: 'Pass',
  tc10: 'Pass',
  tc11: 'Fail - Not Ready',
  tc12: 'Not tested / to be filled in',
  tc13: 'Not tested / to be filled in',
} as const;

/** Confirmed page texts (Japanese UI) */
export const EVN311_TEXT = {
  pageTitle: '予約・注文詳細',
  bookingIdPattern: /予約ID[:：]\s*(\S+)/,
  orderIdPattern: /注文ID[:：]\s*(\S+)/,
  /** Confirmed: not-logged-in visitors see this page */
  unauthorized: 'Unauthorized access',
  /** Confirmed cancel dialog */
  cancelDialogTitle: 'この予約をキャンセルしてもよろしいですか？',
  cancelBack: '戻る',
  cancelConfirm: '予約をキャンセル',
  /** Confirmed .ics file name of 「カレンダーに追加」 */
  icsFileName: 'room-booking.ics',
  /** Room Layout code -> label shown on the page (confirmed: classroom -> 教室) */
  layoutLabel: { classroom: '教室', theater: 'シアター', conference: '会議', boardroom: 'ボードルーム' } as Record<string, string>,
} as const;

export const EVN311_BLOCKED = {
  paymentMethod:
    'Expected Fail: "Payment method section will be hidden until further notice. Commented in Figma" (EVN-311 table). ' +
    'Requirement: the most recent payment method is shown with the card details masked. On QA the section ' +
    '(booking-detail-payment-method) is not rendered once the booking has loaded.',
  share:
    'NOT READY: the Booking Details page on QA has no share entry (no 共有 / シェア / Share control, 2026-10-28). ' +
    'The share channels and the shared-link format are needed before this can be automated.',
  sharedLink:
    'NOT READY: depends on TC4 (no share feature, so no shared booking link exists). Only the direct detail URL could be ' +
    'checked, which is not the "shared link" of the scenario.',
  mobileCalendar:
    'Not Ready (EVN-311 table): adding a booking to a phone\'s native calendar is not ready. Playwright (browser only) ' +
    'also cannot verify that the native calendar receives the event; re-check on a real device once the feature is delivered.',
  desktopCalendar:
    'Not Ready (EVN-311 table): Add to Calendar from a desktop browser is marked Not Ready. Today the button only downloads ' +
    'room-booking.ics; its content is checked and attached as evidence, but the test fails on purpose until the feature ' +
    'is signed off as ready.',
  viewMap:
    'NOT READY / PENDING CONFIRMATION: 「地図を見る」 opens the room search results of the facility ' +
    '(/booking/rooms?facilityId=..., heading 検索結果), not a map (2026-10-28). The expected map behaviour must be confirmed.',
  unavailableTarget:
    'BLOCKED (NEEDS SAFE TEST DATA): needs an own booking whose room or facility has been deleted / deactivated. ' +
    'None exists for ABO 103361 on QA (all rooms / facilities of the bookings return HTTP 200). ' +
    'Set EVN311_UNAVAILABLE_TARGET_BOOKING_ID and confirm the expected message.',
  noCancellable: 'the own test booking cannot be cancelled (GET /bookings/{id}/cancellation cancellable:false after waiting 5 minutes).',
  noAddOn: 'the own test booking has no add-on (the picked room has no Add-On Equipment); TC3 cannot compare add-on lines.',
  noInvoice: 'the own paid test booking has no invoice document (GET /bookings/{id}/orders documents[type=invoice]).',
} as const;
