/**
 * NGCOM-MyBookings - cancel test: test data / texts
 *
 * The cancel test creates its OWN paid test booking first (same flow as NGCOM-EVN-337 TC5) and cancels only that one;
 * existing bookings of the shared QA account are never touched. If the test fails before cancelling, afterEach
 * cancels the booking; if that also fails, the report gets a "CLEANUP NEEDED" annotation.
 */
import { EVN337_DATA } from './evn337.data';

export const MY_BOOKINGS_DATA = {
  /** Same room as EVN-337 (confirmed bookable on QA, paid add-ons not selected here) */
  roomId: process.env.MYBOOKINGS_ROOM_ID || EVN337_DATA.roomId,
  /**
   * First bookable day on or after today + offset. Far away from EVN-337 (60-72 days) so the two specs never take
   * the same slot, and far enough ahead for a full refund (QA rule seen in EVN-311: 全額返金 when far ahead).
   */
  dateOffsetDays: Number(process.env.MYBOOKINGS_CANCEL_OFFSET || 80),
  /** One 30-minute slot is enough for the cancel test */
  slotCount: 1,
  earliestStartMinutes: 14 * 60,
  searchDays: 14,
  cvv: EVN337_DATA.cvv,
} as const;

/** Booking purpose with a timestamp, so the booking can be found in the report */
export function myBookingsPurpose(): string {
  return `AUTO-MYBOOKINGS-CANCEL ${Date.now()}`;
}
