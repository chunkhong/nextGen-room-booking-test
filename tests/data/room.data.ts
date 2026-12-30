/**
 * Admin Room Management test data / settings
 *
 * Change the values here to adjust the tests; the flow code of tests/Admin-Room-Management.spec.ts does not need to change.
 * Values marked "confirmed" come from a read-only probe of the QA environment pages on 2026-10-01;
 * values marked "assumed" cannot be confirmed from the code or the pages yet (the feature is not deployed); check them once it is ready.
 */

export const ROOM_DATA = {
  /** Name prefix of every Room created by the automation, to find and clean them up */
  prefix: 'AUTO-ROOM',
  /**
   * Facility of the test Rooms. Empty by default: the first Facility of the Add Room dropdown is used, so no fixed Facility
   * is needed (the former default "PJ8 Tower" is inactive on QA since 2026-11-17). Set ROOM_FACILITY_NAME to force one;
   * when the dropdown does not offer it the first option is used and the test gets a "data" annotation.
   */
  facilityName: process.env.ROOM_FACILITY_NAME || '',
  room: {
    description: 'Created by Playwright Room Management',
    editedDescription: 'Edited by Playwright Room Management',
    /** One of the confirmed Room Type options */
    roomType: 'Meeting room',
    capacity: 10,
    editedCapacity: 25,
    squareFootage: 100,
    /**
     * Preferred Room Layout. Empty (2026-12-22): the first layout the dropdown offers is used and the test asserts the
     * layout it really chose (CreatedRoom.layout). The former default "Conference" is no longer offered on QA
     * (Theater / Classroom since 2026-12-18), which only added a "data" annotation to every test.
     */
    layout: '',
  },
  /** Permanent Equipment is a free-text name (confirmed: textbox "Equipment Name *") */
  permanentEquipment: 'AUTO Whiteboard',
  /** Add-On Equipment price (JPY); the equipment is the first option of the Facility dropdown */
  addOnPrice: '500',
  /** Room Rate of Test Case 8 (confirmed: start times 06:00-23:00, every 30 minutes) */
  roomRate: {
    name: 'Weekday',
    days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    /** Abbreviations shown by the dropdown (confirmed: e.g. "Mon, Tue, Wed, Thu, Fri") */
    daysLabel: 'Mon, Tue, Wed, Thu, Fri',
    start: '10:00',
    end: '21:00',
    price: '1000',
  },
} as const;

/** Confirmed: the checkbox ids of the Available Days dropdown are "checkbox-{index}-{Day}" */
export const RATE_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Public Holiday'] as const;

/**
 * Room photo upload limits (Test Case 3 / 4).
 * Confirmed (Add Room page): "Upload clear JPG or PNG images under 5MB. Images display in upload order;
 * the first is the default for Room cards.", counter "Uploaded 0/4 photos",
 * <input type="file" accept="image/jpeg,image/png" multiple data-testid="image-thumbnail-editor-input">
 */
export const ROOM_UPLOAD_LIMITS = {
  acceptedMimeTypes: ['image/jpeg', 'image/png'],
  maxFileSizeMB: Number(process.env.ROOM_UPLOAD_MAX_MB || 5),
  maxPhotos: Number(process.env.ROOM_UPLOAD_MAX_PHOTOS || 4),
  unsupportedFile: { name: 'room-unsupported.gif', mimeType: 'image/gif' },
  /** Error message when a file is rejected (regex string). The text is not confirmed; empty by default = only checks "not added to the upload list" */
  rejectMessagePattern: process.env.ROOM_UPLOAD_ERROR_PATTERN || '',
};

/**
 * Test Case 15 / 18: settings for "has an Active Booking".
 *
 * The feature is not deployed yet; all values below are "assumed" and must be checked after deployment:
 *   - the Booking is created on the ABO Portal (NGCOM): room card "予約する" -> Choose Date & Time (1/2)
 *     -> Next -> Add Booking Details (2/2) -> Checkout (from the design).
 *   - when QA already has a Room with an Active Booking, set ROOM_WITH_ACTIVE_BOOKING=<Room name>;
 *     the test then uses it and creates no Booking.
 */
export const ACTIVE_BOOKING = {
  /** Name of a Room that already has an Active Booking (optional) */
  existingRoomName: process.env.ROOM_WITH_ACTIVE_BOOKING || '',
  /**
   * Preferred Facility of the Active Booking test Room. Empty by default (2026-12-22): the Facility is resolved at
   * runtime by resolveAboFacility in tests/helpers/room.helpers.ts - active on the ABO Portal and offered by the Admin
   * Add Room dropdown; a temporary Facility (tempFacilityPrefix) is created when none qualifies and retired in afterEach.
   * The former default "Amway Plaza Tokyo" is no longer assumed. Set ROOM_BOOKING_ABO_LOCATION to prefer one.
   */
  aboLocation: process.env.ROOM_BOOKING_ABO_LOCATION || '',
  /** Temporary Facility for the Active Booking tests (only when no ABO-bookable facility qualifies) */
  tempFacilityPrefix: 'AUTO-ROOM-ABO-FAC',
  tempFacility: {
    description: 'Temporary Facility created by Playwright Room Management (Active Booking tests)',
    contactNo: '+81 312345678',
    address: { line1: '1-1 Marunouchi', city: 'Chiyoda-ku', state: 'Tokyo', postalCode: '100-0001', country: 'JPN' },
    operationHours: [{ days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], startTime: '09:00', endTime: '22:00' }],
    facilityMap: '35.681236, 139.767125',
  },
  /**
   * ABO booking: open the room detail page by Room ID -> 部屋を予約 -> slot -> mandatory fields -> チェックアウト -> payment
   * (tests/helpers/aboBooking.ts createPaidBooking, confirmed on QA by EVN-337 / MyBookings); the booking status is booked.
   * The test Room is new, so no other test competes for the same slot.
   */
  bookingPurposePrefix: 'AUTO-ROOM-RM-ACTIVE',
  /** First bookable day from today + offset (EVN-337 uses 60-72 days, MyBookings 80 days; confirmed inside the booking window) */
  dateOffsetDays: Number(process.env.ROOM_BOOKING_OFFSET || 30),
  /** CVV of the Veritrans saved card (same variable and default as EVN-337) */
  cvv: process.env.NGCOM_TEST_CARD_CVV || '123',
  /**
   * Wait (ms) after paying and before clicking Deactivate / Delete. The backend "has bookings" check lags right after payment:
   * a booking about 30 s old was not blocked (HTTP 200), older bookings were blocked (HTTP 409). Measured on QA 2026-11-13.
   */
  settleMs: Number(process.env.ROOM_BOOKING_SETTLE_MS || 90000),
  /** Assumed: title and text of the dialog that blocks Deactivate / Delete (regex) */
  deactivateBlockedTitle: process.env.ROOM_BOOKING_DEACTIVATE_TITLE || 'Unable to Deactivate Room',
  deleteBlockedTitle: process.env.ROOM_BOOKING_DELETE_TITLE || 'Unable to Delete Room',
  blockedMessagePattern: process.env.ROOM_BOOKING_BLOCKED_PATTERN || 'booking',
};

/**
 * Test Case 15 / 18 depend on a feature that is not deployed yet. There is no switch any more: both always run and are expected to fail until release.
 * Note: ensureRoomWithActiveBooking creates a booking for the test Room on the ABO Portal; afterEach only deletes the Room, no code cancels that booking.
 */
