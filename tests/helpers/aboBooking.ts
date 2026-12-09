import { expect, Page, Response } from '@playwright/test';
import { RoomDetailPage } from '../pages/RoomDetailPage';
import { BookingPage, SlotInfo } from '../pages/BookingPage';
import { CheckoutPage } from '../pages/CheckoutPage';
import { BookingDetailPage } from '../pages/BookingDetailPage';
import { RoomRateApi } from './roomRate';
import { BookingDetailApi } from './bookingDetailApi';
import { confirmAndPay, successUrlPattern } from './checkoutPayment';
import { formatYmd } from './date';
import { EVN311_TEXT } from '../data/evn311.data';
import { EVN337_DATA } from '../data/evn337.data';
import { reportCleanupNeeded } from './cleanup';

/**
 * ABO Portal: create an own paid test booking and cancel it again (shared by NGCOM-EVN-337 and NGCOM-MyBookings).
 *
 * Create: room detail -> 部屋を予約 -> Step 1 slot -> Step 2 mandatory fields -> チェックアウト
 *   (POST /combookingas/v1/bookings) -> 確認して支払う + Veritrans (tests/helpers/checkoutPayment.ts) -> Thank You page.
 *   Same flow and selectors as NGCOM-EVN-337 TC5 (confirmed on QA 2026-10-20).
 * Cancel: Booking Details page -> キャンセル (booking-detail-menu-item-cancel-reservation) -> cancel-booking-modal
 *   -> 「予約をキャンセル」. Selectors / texts confirmed on QA for EVN-311 (2026-10-28).
 * Assumed (not yet seen on QA): bookStatus after cancelling = EVN337_DATA.cancelledStatus (default "cancelled").
 */

export interface CreatedPaidBooking {
  bookingNumber: string;
  orderNumber: string;
  /** "2027-01-27 14:00-14:30" */
  slot: string;
}

/** Result of the automatic cancellation of a booking (printed and attached to the report) */
export interface CancelResult {
  bookingNumber: string;
  bookingId?: string;
  cancelled: boolean;
  detail: string;
  writes: string[];
}

function hhmm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d;
}

/**
 * Create ONE paid booking of `slotCount` x 30 minutes on the first bookable day on or after today + offsetDays.
 * `onCheckout` is called as soon as the 予約ID is known (before paying), so the caller can register it for cleanup
 * even if the payment step fails afterwards.
 */
export async function createPaidBooking(
  page: Page,
  opts: {
    origin: string;
    bookingUrl: string;
    roomId: string;
    offsetDays: number;
    purpose: string;
    cvv: string;
    slotCount?: number;
    earliestStartMinutes?: number;
    searchDays?: number;
    /**
     * QA sometimes keeps the checkout page on 「確認して支払う」 (greyed out) after a successful payment and never
     * navigates to the Thank You page (seen 2026-11-12/13; the booking was booked + paid). When true, a missing
     * Thank You page is accepted IF the ABO API lists the booking as "booked". Default false (other specs unchanged).
     */
    acceptPaidWithoutThankYou?: boolean;
    /** Select every add-on of the room on Step 2 (EVN-311 TC3 compares add-on lines). Default false. */
    selectAddOns?: boolean;
    onCheckout?: (ids: { bookingNumber: string; orderNumber: string }) => void;
  }
): Promise<CreatedPaidBooking> {
  const { slotCount = 1, earliestStartMinutes = 14 * 60, searchDays = 14 } = opts;
  const api = new RoomRateApi(page.request, opts.origin);
  const room = await api.room(opts.roomId);

  await page.goto(`${opts.bookingUrl}/rooms/${opts.roomId}`, { waitUntil: 'domcontentloaded' });
  const detail = new RoomDetailPage(page);
  await detail.expectLoaded(room.name, room.facility?.name ?? '');
  await detail.bookButton.click();
  const booking = new BookingPage(page);
  await booking.expectStep1();

  // Step 1: first bookable day with `slotCount` back-to-back free slots from earliestStartMinutes
  const from = addDays(new Date(), opts.offsetDays);
  const days = await api.calendar(opts.roomId, formatYmd(from), formatYmd(addDays(from, searchDays)));
  let chosen: { date: Date; slots: SlotInfo[] } | undefined;
  for (const day of days.filter((d) => d.bookable)) {
    const [y, m, dd] = day.date.split('-').map(Number);
    const date = new Date(y, m - 1, dd);
    await booking.selectDate(date);
    const free = await booking.enabledSlots();
    const late = free.filter((s) => s.startMinutes >= earliestStartMinutes);
    // preferred start time first; rooms that close earlier fall back to any free run of the day
    const run = BookingPage.consecutive(late, slotCount) ?? BookingPage.consecutive(free, slotCount);
    if (run) {
      chosen = { date, slots: run };
      break;
    }
  }
  if (!chosen) throw new Error(`No ${slotCount} consecutive free slots from ${formatYmd(from)} (${searchDays} days)`);
  for (const s of chosen.slots) await booking.clickSlot(s);
  await booking.goToStep2();

  // Step 2: mandatory fields only (purpose + attendees >= 1, confirmed)
  await booking.fillMandatory(opts.purpose, 1);
  if (opts.selectAddOns) {
    for (const a of await booking.addOns()) await booking.toggleAddOn(a.index, true);
  }
  const created = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/combookingas\/v1\/bookings$/.test(r.url()),
    { timeout: 60000 }
  );
  await booking.nextButton.click();
  const res = await created;
  expect(res.status(), `POST /bookings: ${(await res.text()).slice(0, 300)}`).toBe(201);

  const checkout = new CheckoutPage(page);
  await checkout.waitForLoaded();
  const ids = await checkout.readIds();
  opts.onCheckout?.(ids);

  await confirmAndPay(page, checkout, { cvv: opts.cvv, marketing: false });
  const thankYou = await page
    .waitForURL(successUrlPattern(), { timeout: 90000 })
    .then(() => true)
    .catch((e) => {
      if (!opts.acceptPaidWithoutThankYou) throw e;
      return false;
    });
  if (!thankYou) {
    const api = new BookingDetailApi(page.request, opts.origin);
    await expect
      .poll(async () => (await api.list('upcoming')).find((b) => b.bookingNumber === ids.bookingNumber)?.status ?? 'not listed', {
        message: `No Thank You page after paying ${ids.bookingNumber}, and the booking is not "booked" in GET /booking-sessions`,
        timeout: 60000,
        intervals: [5000],
      })
      .toBe('booked');
    console.log(`[aboBooking] ${ids.bookingNumber}: Thank You page not shown (QA), booking confirmed as booked through the API`);
  }

  const start = chosen.slots[0].startMinutes;
  return { ...ids, slot: `${formatYmd(chosen.date)} ${hhmm(start)}-${hhmm(start + 30 * chosen.slots.length)}` };
}

/** bookingId (UUID) of an own upcoming booking, by 予約ID; polls because the list can lag behind the payment */
export async function findOwnBookingId(page: Page, origin: string, bookingNumber: string, timeout = 30000): Promise<string> {
  const api = new BookingDetailApi(page.request, origin);
  let bookingId = '';
  await expect
    .poll(
      async () => (bookingId = (await api.list('upcoming')).find((b) => b.bookingNumber === bookingNumber)?.bookingId ?? ''),
      { message: `${bookingNumber} should appear in GET /booking-sessions?view=upcoming`, timeout }
    )
    .not.toBe('');
  return bookingId;
}

/**
 * Let only writes on THIS booking (and the session-token refresh) through; every other non-GET /api/ request is
 * aborted and listed in the returned array. Same idea as isCancelOf() + guardWrites() of EVN-426.
 */
export async function allowOnlyWritesOn(page: Page, bookingId: string): Promise<string[]> {
  const aborted: string[] = [];
  await page.route('**/api/**', (route) => {
    const r = route.request();
    const path = new URL(r.url()).pathname;
    if (r.method() === 'GET' || r.method() === 'OPTIONS' || /session-token/.test(path)) return route.continue();
    if (path.includes(`/combookingas/v1/bookings/${bookingId}`)) return route.continue();
    aborted.push(`${r.method()} ${path}`);
    return route.abort();
  });
  return aborted;
}

/**
 * Leftovers of an interrupted run on the ABO Portal: cancel own upcoming bookings whose Booking Purpose starts with
 * one of `purposePrefixes` (only automation purposes, e.g. "AUTO-MYBOOKINGS-CANCEL", "EVN-337 TC", "E2E 自動テスト").
 * The list has no purpose, so it is read from GET /bookings/{id}. Each one goes through cancelOwnBooking (verified).
 * Never throws; anything not cancelled is reported as "CLEANUP NEEDED".
 */
export async function cancelLeftoverOwnBookings(page: Page, origin: string, tag: string, purposePrefixes: string[]): Promise<void> {
  try {
    const api = new BookingDetailApi(page.request, origin);
    for (const item of await api.list('upcoming')) {
      if (item.status !== 'booked') continue;
      const b = await api.booking(item.bookingId).catch(() => undefined);
      const purpose = b?.session?.activity?.bookingPurpose ?? '';
      if (!purposePrefixes.some((p) => purpose.startsWith(p))) continue;
      const r = await cancelOwnBooking(page, origin, item.bookingNumber);
      if (r.cancelled) console.log(`[${tag}] leftover ${item.bookingNumber} (${purpose}): ${r.detail}`);
      else reportCleanupNeeded(tag, `leftover booking ${item.bookingNumber} (${purpose}) not cancelled: ${r.detail}`);
    }
  } catch (e) {
    reportCleanupNeeded(tag, `leftover booking check failed: ${String(e).slice(0, 300)}`);
  }
}

/** Status of an own booking (GET /bookings/{id}); '' when the booking cannot be read */
export async function bookingStatus(page: Page, origin: string, bookingId: string): Promise<string> {
  return (await new BookingDetailApi(page.request, origin).booking(bookingId).catch(() => undefined))?.bookStatus ?? '';
}

/**
 * Cleanup: cancel an own booking the way a user does and check the result through the API.
 * Admin cannot cancel paid ABO bookings (EVN426_BLOCKED.refund), so this runs on the ABO Portal.
 * Never throws: failures are returned so the caller can report "CLEANUP NEEDED".
 */
export async function cancelOwnBooking(page: Page, origin: string, bookingNumber: string): Promise<CancelResult> {
  const result: CancelResult = { bookingNumber, cancelled: false, detail: '', writes: [] };
  const api = new BookingDetailApi(page.request, origin);
  const onResponse = (r: Response) => {
    if (r.request().method() !== 'GET' && /\/combookingas\/v1\/bookings\//.test(r.url())) {
      result.writes.push(`${r.request().method()} ${new URL(r.url()).pathname} -> HTTP ${r.status()}`);
    }
  };
  try {
    const item = (await api.list('upcoming')).find((b) => b.bookingNumber === bookingNumber);
    if (!item) {
      // a cancelled booking may no longer be listed in "upcoming"; check the other view before reporting
      const past = (await api.list('past')).find((b) => b.bookingNumber === bookingNumber);
      if (past && past.status === EVN337_DATA.cancelledStatus) {
        result.bookingId = past.bookingId;
        result.cancelled = true;
        result.detail = 'already cancelled';
        return result;
      }
      throw new Error(
        `${bookingNumber} not found in GET /booking-sessions?view=upcoming. If the payment did not complete, the booking ` +
          'is "pending": not listed for the ABO, cancellable:false, and not released by the system (QA 2026-10-30)'
      );
    }
    const bookingId = item.bookingId;
    result.bookingId = bookingId;
    if ((await api.booking(bookingId)).bookStatus === EVN337_DATA.cancelledStatus) {
      result.cancelled = true;
      result.detail = 'already cancelled';
      return result;
    }
    const cancellation = await api.cancellation(bookingId);
    if (!cancellation.cancellable) throw new Error(`GET /bookings/${bookingId}/cancellation: not cancellable ${JSON.stringify(cancellation)}`);

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    const aborted = await allowOnlyWritesOn(page, bookingId);
    page.on('response', onResponse);

    const detail = new BookingDetailPage(page);
    await detail.goto(origin, bookingId);
    const cancel = detail.menuItem('cancel-reservation');
    await expect(cancel).toHaveAttribute('aria-disabled', 'false', { timeout: 30000 });
    await cancel.click();
    const dialog = detail.cancelDialog;
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await expect(dialog.getByTestId('modal-headline-test-id')).toHaveText(EVN311_TEXT.cancelDialogTitle);
    await dialog.getByRole('button', { name: EVN311_TEXT.cancelConfirm, exact: true }).click();

    await expect
      .poll(async () => (await api.booking(bookingId)).bookStatus, {
        message: `${bookingNumber} should become "${EVN337_DATA.cancelledStatus}" in GET /bookings/${bookingId}`,
        timeout: 60000,
      })
      .toBe(EVN337_DATA.cancelledStatus);
    result.cancelled = true;
    result.detail = `cancelled (cancellation before: ${JSON.stringify(cancellation)})`;
    if (aborted.length) result.detail += `; aborted unexpected writes: ${aborted.join(', ')}`;
  } catch (e) {
    result.detail = String(e).slice(0, 500);
  } finally {
    page.off('response', onResponse);
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
  }
  return result;
}

