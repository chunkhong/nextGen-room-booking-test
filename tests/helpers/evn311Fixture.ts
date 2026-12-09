import { test, expect, Browser, BrowserContextOptions } from '@playwright/test';
import * as fs from 'fs';
import { ADMIN_AUTH_FILE } from '../../utils/adminAuth';
import { ngcomLoginAndNavigate } from '../../utils/ngcomLogin';
import { AboBasePage } from '../pages/AboBasePage';
import { BookingDetailApi, BookingDetail, Order } from './bookingDetailApi';
import { createPaidBooking, cancelOwnBooking } from './aboBooking';
import { pickBookableRoom } from './roomPicker';
import { waitUntilCancellable } from './paymentFlow';
import { listBookingSessions } from './bookingList';
import { reportCleanupNeeded } from './cleanup';
import { EVN311_DATA } from '../data/evn311.data';

/**
 * EVN-311 test data, resolved once per worker (nothing hard-coded):
 *
 * Own booking (TC1-TC5, TC7, TC9-TC11, TC13): the ABO's own UPCOMING booking that is booked + paid, preferably with
 *   an add-on (TC3 compares add-on lines). Found with GET /booking-sessions + /bookings/{id} + /orders.
 *   None: a paid test booking is created through the ABO Portal (room picked by tests/helpers/roomPicker.ts, every
 *   add-on selected, Booking Purpose EVN311_DATA.purposePrefix ...). It is KEPT for reuse by later runs
 *   (Playwright re-runs beforeAll after every failed test); EVN311_CLEANUP=1 cancels it again in afterAll (refund).
 *
 * Another ABO's booking (TC6): EVN311_OTHER_ABO_BOOKING_ID if set, otherwise picked from the Admin booking list
 *   (GET /booking-sessions with the Admin session): an "abo-self" booking whose ABO number differs from the own one.
 *
 * Nothing is skipped: when data can neither be found nor created, the error says why.
 */

const TAG = 'EVN-311';

export interface OwnBooking {
  booking: BookingDetail;
  order: Order;
  /** 予約ID created by this run (kept unless EVN311_CLEANUP=1) */
  createdBookingNumber?: string;
  log: Record<string, unknown>;
}

function hasAddOn(b: BookingDetail): boolean {
  return (b.session.addOns?.length ?? 0) > 0;
}

/** Own upcoming booked + paid booking (add-on preferred), or a newly created paid one */
export async function resolveOwnBooking(browser: Browser, aboUse: BrowserContextOptions, bookingUrl: string): Promise<OwnBooking> {
  const origin = new URL(bookingUrl).origin;
  const log: Record<string, unknown> = {};
  const context = await browser.newContext(aboUse);
  try {
    const page = await context.newPage();
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, bookingUrl);
    const api = new BookingDetailApi(page.request, origin);

    const paid = (o: Order | undefined) => o?.payStatus === 'paid';
    const withAddOn = await api.find((b, o) => paid(o) && hasAddOn(b), ['upcoming']);
    const anyPaid = withAddOn ?? (await api.find((_b, o) => paid(o), ['upcoming']));
    if (withAddOn || (anyPaid && !EVN311_DATA.requireAddOn)) {
      const f = (withAddOn ?? anyPaid)!;
      log.source = `existing booking ${f.booking.bookNumber}${hasAddOn(f.booking) ? ' (with add-on)' : ''}`;
      return { booking: f.booking, order: f.order!, log };
    }
    log.existingWithoutAddOn = anyPaid?.booking.bookNumber ?? null;

    // none usable: create a paid booking on a room picked at runtime (room with the most add-ons)
    const room = await pickBookableRoom(page.request, origin, {
      preferredRoomId: EVN311_DATA.roomId,
      fromDays: EVN311_DATA.offsetDays,
      toDays: EVN311_DATA.offsetDays + EVN311_DATA.searchDays,
      minWindowMinutes: 30,
    });
    log.room = `${room.facilityName} / ${room.roomName} (${room.roomId}), ${room.addOns} add-on(s)`;
    const created = await createPaidBooking(page, {
      origin,
      bookingUrl,
      roomId: room.roomId,
      offsetDays: EVN311_DATA.offsetDays,
      searchDays: EVN311_DATA.searchDays,
      purpose: `${EVN311_DATA.purposePrefix} ${Date.now()}`,
      cvv: EVN311_DATA.cvv,
      selectAddOns: true,
      acceptPaidWithoutThankYou: true,
      onCheckout: (ids) => {
        log.createdBookingNumber = ids.bookingNumber;
        console.log(`[${TAG}] creating paid test booking 予約ID ${ids.bookingNumber} / 注文ID ${ids.orderNumber}`);
      },
    });
    log.source = `created paid booking ${created.bookingNumber} (${created.slot})`;

    // the new booking is listed (and becomes paid) a little after the payment
    let result: { booking: BookingDetail; order: Order | undefined } | undefined;
    await expect
      .poll(
        async () => {
          const item = (await api.list('upcoming')).find((b) => b.bookingNumber === created.bookingNumber);
          if (!item) return 'not listed';
          const order = await api.order(item.bookingId);
          result = { booking: await api.booking(item.bookingId), order };
          return order?.payStatus ?? 'no order';
        },
        { message: `created booking ${created.bookingNumber} should be listed and paid`, timeout: 3 * 60 * 1000, intervals: [5000, 10000] }
      )
      .toBe('paid');
    return { booking: result!.booking, order: result!.order!, createdBookingNumber: created.bookingNumber, log };
  } finally {
    await test.info().attach('EVN-311 own booking', { body: JSON.stringify(log, null, 2), contentType: 'text/plain' }).catch(() => {});
    console.log(`[${TAG}] own booking: ${JSON.stringify(log)}`);
    await context.close().catch(() => {});
  }
}


/** afterAll: cancel the booking this run created, only with EVN311_CLEANUP=1. Never throws. */
export async function cleanupOwnBooking(browser: Browser, aboUse: BrowserContextOptions, bookingUrl: string, data: OwnBooking | undefined): Promise<void> {
  if (!data?.createdBookingNumber) return;
  if (!EVN311_DATA.cleanup) {
    console.log(`[${TAG}] paid test booking ${data.createdBookingNumber} kept for the next run (EVN311_CLEANUP=1 cancels it)`);
    return;
  }
  const context = await browser.newContext(aboUse);
  try {
    const page = await context.newPage();
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, bookingUrl);
    const origin = new URL(bookingUrl).origin;
    await waitUntilCancellable(page, origin, data.createdBookingNumber);
    const r = await cancelOwnBooking(page, origin, data.createdBookingNumber);
    if (r.cancelled) console.log(`[${TAG}] cleanup: cancelled ${data.createdBookingNumber} (${r.detail})`);
    else reportCleanupNeeded(TAG, `paid test booking ${data.createdBookingNumber} not cancelled: ${r.detail}`);
  } catch (e) {
    reportCleanupNeeded(TAG, `cleanup of ${data.createdBookingNumber} threw: ${String(e).slice(0, 300)}`);
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * TC6: bookingId of a booking that belongs to ANOTHER ABO. EVN311_OTHER_ABO_BOOKING_ID wins; otherwise the Admin
 * booking list is searched for an "abo-self" booking whose ABO number (subject.reserveFor) is not the own one.
 * Throws with the reason when none can be found (no Admin session, or no other ABO has a booking).
 */
export async function resolveOtherAboBooking(browser: Browser, ownBookingNumber: string): Promise<{ bookingId: string; detail: string }> {
  if (EVN311_DATA.otherAboBookingId) return { bookingId: EVN311_DATA.otherAboBookingId, detail: 'env EVN311_OTHER_ABO_BOOKING_ID' };
  if (!fs.existsSync(ADMIN_AUTH_FILE)) {
    throw new Error(`TC6 needs a booking of another ABO: no Admin session (${ADMIN_AUTH_FILE}); run admin-setup or set EVN311_OTHER_ABO_BOOKING_ID`);
  }
  const context = await browser.newContext({ storageState: ADMIN_AUTH_FILE, ignoreHTTPSErrors: true });
  try {
    const admin = await context.newPage();
    const { bookingSessions } = await listBookingSessions(admin).catch((e) => {
      throw new Error(`TC6: Admin booking list failed (${String(e).split('\n')[0]}); run admin-setup (MFA) or set EVN311_OTHER_ABO_BOOKING_ID`);
    });
    const own = bookingSessions.find((s) => s.bookingNumber === ownBookingNumber)?.booking.subject.reserveFor;
    if (!own) throw new Error(`TC6: own booking ${ownBookingNumber} not found in the Admin list, so the own ABO number is unknown`);
    const other = bookingSessions.find(
      (s) => s.booking.subject.type === 'abo-self' && !!s.booking.subject.reserveFor && s.booking.subject.reserveFor !== own
    );
    if (!other) throw new Error(`TC6: QA has no booking of an ABO other than ${own}; set EVN311_OTHER_ABO_BOOKING_ID`);
    return { bookingId: other.bookingId, detail: `Admin list: ${other.bookingNumber} of ABO ${other.booking.subject.reserveFor} (own ABO ${own})` };
  } finally {
    await context.close().catch(() => {});
  }
}

