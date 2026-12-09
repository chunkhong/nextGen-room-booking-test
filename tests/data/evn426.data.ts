/**
 * EVN-426 Desktop - [Admin] Room Booking List View: test data / texts
 *
 * "Confirmed" = seen on the QA Admin Portal (admin-qa.jp-preprod.ngcom.amway.net) in a read-only probe
 *               (every non-GET request was aborted during the probe).
 * "Assumed"   = not confirmed on QA yet (only in the Confluence / Figma screenshots). Overridable with env vars.
 */

export const EVN426_DATA = {
  /** Prefix of the Booking Purpose of every booking created by automation (for recognition / cleanup) */
  purposePrefix: 'AUTO-EVN426',
  /**
   * Facility / Room for the write tests (TC1 / TC8 / TC10 / TC12) and TC5.
   * QA 2026-11-17 (read-only probe): "PJ8 Tower" is inactive (no longer in the Add Booking Facility dropdown); the
   * dropdown only offers "Amway Plaza Tokyo" and "TechPark Tower". Active rooms of Amway Plaza Tokyo: Virence Room A,
   * Training Room Test 1 / 2, Meeting Room Test 1 (+ one combined room). A test room is used for the Internal Use bookings.
   */
  facilityName: process.env.EVN426_FACILITY || 'Amway Plaza Tokyo',
  roomName: process.env.EVN426_ROOM || 'Meeting Room Test 1',
  /** TC5: second facility to compare against (confirmed 2026-11-17: active room "Tech Park Room 1") */
  otherFacilityName: process.env.EVN426_OTHER_FACILITY || 'TechPark Tower',
  /**
   * TC7 / TC8 / TC10: the booking date is the first bookable day in [today + daysAhead, today + daysAhead + windowDays]
   * (30-60 days ahead by default, like EVN-479, so near-term QA slots are not taken)
   */
  daysAhead: Number(process.env.EVN426_DAYS_AHEAD || 30),
  windowDays: Number(process.env.EVN426_WINDOW_DAYS || 30),
  /** TC6: ABO number to book for (must be an agreed QA test ABO). No default on purpose. */
  anotherAboNumber: process.env.EVN426_ABO_NUMBER || '',
  /**
   * TC11 (real payment + refund, approved 2026-11-17): room booked and paid by the ABO test account
   * (NGCOM_USERNAME) on the ABO Portal, then cancelled from the Admin panel. Not the TC8/TC10 Internal Use room,
   * so the paid test booking never blocks those slots.
   */
  paidRoomName: process.env.EVN426_PAID_ROOM || 'Training Room Test 1',
  /** First bookable day on or after today + offset (far enough ahead for a full / partial refund) */
  paidOffsetDays: Number(process.env.EVN426_PAID_OFFSET || 35),
  cvv: process.env.NGCOM_TEST_CARD_CVV || '123',
} as const;

export const EVN426_TEXT = {
  bookingsUrlPath: '/en-us/affiliate/booking?tab=bookings',
  /** Confirmed toolbar */
  searchBox: 'Search by ABO #, ABO Name or Booking ID',
  noResults: 'No Results Available',
  /**
   * Confirmed options of the "+ Filters" dialog (Confluence / earlier QA), in this order.
   * QA 2026-11-17: "Booking Time" is missing from the dialog. Known bug (reported): when it is offered, its dropdown
   * has no data. TC1 checks both, so the test fails until the bug is fixed.
   */
  filterOptions: [
    'Booking Creator',
    'Facility',
    'Room',
    'Booking For',
    'Booking Date',
    'Booking Time',
    'Payment Status',
    'Date Created',
    'Booking Status',
  ],
  /** Confirmed data-testid of the filter checkboxes (pattern booking-filter-option-{key}) and of Apply */
  filterOptionTestId: {
    facility: 'booking-filter-option-facilityIds',
    bookingFor: 'booking-filter-option-bookingFor',
    /** Assumed (same pattern; not on QA 2026-11-17, the option is missing) */
    bookingTime: process.env.EVN426_FILTER_BOOKING_TIME_TESTID || 'booking-filter-option-bookingTime',
  },
  filterApplyTestId: 'booking-filter-apply',
  /**
   * Filter controls shown in the toolbar after Apply.
   * Confirmed 2026-10-23: Facility -> multi-select textbox "Facilities" (checkbox list).
   * Assumed: Booking For -> textbox "Booking For" with the same structure.
   */
  filterControl: {
    facility: process.env.EVN426_FILTER_FACILITY_LABEL || 'Facilities',
    bookingFor: process.env.EVN426_FILTER_BOOKING_FOR_LABEL || 'Booking For',
    /** From the bug screenshot: dropdown "Booking Time" next to "Booking Date" in the toolbar */
    bookingTime: process.env.EVN426_FILTER_BOOKING_TIME_LABEL || 'Booking Time',
  },
  /** Confirmed Booking Information side panel */
  infoTitle: 'Booking Information',
  cancelBooking: 'Cancel Booking',
  internalUse: 'Internal Use',
  /** Confirmed: API status -> label in the list and the side panel */
  statusLabel: { booked: 'Booked', cancelled: 'Canceled', pending: 'Pending' } as Record<string, string>,
  /**
   * TC11 - assumed (not seen on QA yet): payment status of a paid booking after the Admin cancel, and the refund
   * text in the Booking Information panel. Confirmed for the ABO cancel (2026-11-03): payStatus "cancelled".
   */
  refundedPaymentStatus: new RegExp(process.env.EVN426_REFUNDED_PAYMENT_STATUS || '^(refunded|cancelled|partially-refunded)$'),
  refundLabel: new RegExp(process.env.EVN426_REFUND_LABEL || 'Refund', 'i'),
  /** Confirmed Add Booking drawer */
  drawerTitle: 'Add Booking',
  drawerRoomTestId: 'booking-side-drawer-room-test-id',
  /** Confirmed 2026-11-17: new required field "Room Layout *", pre-filled from the room after choosing it */
  drawerRoomLayoutTestId: 'booking-side-drawer-room-layout',
  /**
   * Confirmed 2026-11-17: List / Calendar toggle left of the search box (data-testid booking-view-toggle-list, two
   * <li> icons fa-list / fa-calendar-day; the active one has class "active-tab"). On QA it has aria-disabled="true".
   */
  viewToggleTestId: 'booking-view-toggle-list',
  bookingPurpose: 'Booking Purpose *',
  /**
   * Summary of an Internal Use booking (confirmed 2026-10-27: "0.5 hours x ¥24,000 + add-ons = FREE ¥12,000";
   * the text is split over several elements, so spacing is matched loosely)
   */
  internalSummary: /hours\s*x\s*.*\+\s*add-ons\s*=\s*FREE/,
  /** Figma only (not on QA): Booking For option, ABO field and checkout button for another ABO */
  anotherAbo: process.env.EVN426_ANOTHER_ABO_LABEL || 'Another ABO',
  aboNumberField: process.env.EVN426_ABO_NUMBER_LABEL || 'ABO Number *',
  continueToCheckout: process.env.EVN426_CHECKOUT_BUTTON || 'Continue to Checkout',
  /**
   * Assumed: confirm button of the cancel confirmation dialog (the probe did not open it).
   * If no extra dialog appears, cancellation is treated as immediate and checked through the API.
   */
  cancelConfirmButton: new RegExp(
    process.env.EVN426_CANCEL_CONFIRM_PATTERN || '^(Confirm|Yes|Yes, Cancel|Cancel Booking)$',
    'i'
  ),
};


/**
 * No safety switch: TC8 / TC10 always create a FREE Internal Use booking on QA and the afterEach of
 * tests/EVN-426.spec.ts cancels it again (failures are reported as "CLEANUP NEEDED").
 * TC6 additionally needs the "Another ABO" option on QA and EVN426_ABO_NUMBER.
 * Nothing enables payment or refund: TC7 never confirms Place Order, TC11 is always blocked.
 */

export const EVN426_BLOCKED = {
  calendarToggle:
    'BLOCKED: the List / Calendar view toggle from the Confluence screenshot is not rendered on QA ' +
    '(the toolbar tablist is empty, confirmed 2026-10-23).',
  anotherAbo:
    'BLOCKED: the Add Booking "Booking For" dropdown on QA has no "Another ABO" option ' +
    '(only "Internal Use", confirmed 2026-10-23); the Figma flow cannot be run.',
  aboNumber: 'NEEDS SAFE TEST DATA: set EVN426_ABO_NUMBER to an agreed QA test ABO.',
  placeOrder:
    'BLOCKED: confirming Place Order creates a real commerce order / payment. Not automated by design.',
  refund:
    'NEEDS SAFE TEST DATA + BLOCKED: needs a PAID booking created for this test; cancelling it triggers a real refund; ' +
    'on QA "Cancel Booking" is disabled for paid ABO bookings (V1792734440550, 2026-10-23); no confirmed API field ' +
    'shows the refund status (candidates GET /bookings/{id}/orders and /cancellation need backend confirmation).',
};
