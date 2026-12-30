/**
 * Combine Room Management test data (EVN-281 / EVN-279)
 *
 * Reuses ROOM_DATA / ROOM_UPLOAD_LIMITS / ACTIVE_BOOKING of room.data.ts (Room form, upload and Booking rules are the same).
 * Only Combine Room specific settings are kept here.
 */

export const COMBINE_DATA = {
  /** Name tag of component Rooms created by the automation (final names look like AUTO-ROOM-CMB-{timestamp}-{index}) */
  roomLabel: 'CMB',
  /**
   * Test Case 2 needs 2 different active Facilities (base + other). They are read from the environment at runtime;
   * missing ones are created as temporary Facilities named `${tempFacility.prefix}-{timestamp}-{n}` (AUTO- prefix) and
   * retired again in afterEach (the QA backend cannot delete Facilities: DELETE is tried, then they are deactivated).
   * Field shapes are the ones the Admin Add Facility page sends (same as EVN-392 / EVN-396 fixtures).
   */
  tempFacility: {
    prefix: 'AUTO-CMB-FAC',
    description: 'Temporary Facility created by Playwright Combine Room Test Case 2',
    contactNo: '+81 312345678',
    address: { line1: '1-1 Marunouchi', city: 'Chiyoda-ku', state: 'Tokyo', postalCode: '100-0001', country: 'JPN' },
    operationHours: [{ days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], startTime: '09:00', endTime: '22:00' }],
    facilityMap: '35.681236, 139.767125',
  },
  /** Test Case 6: manually changed capacity (any value different from the calculated total) */
  customCapacity: Number(process.env.COMBINE_CUSTOM_CAPACITY || 7),
  /** Capacity / area of each component Room, so the totals are predictable and all different */
  rooms: [
    { capacity: 10, squareFootage: 100 },
    { capacity: 20, squareFootage: 250 },
    { capacity: 30, squareFootage: 400 },
  ],
} as const;
