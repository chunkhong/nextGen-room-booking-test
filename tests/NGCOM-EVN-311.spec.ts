import { test, expect, Page, Route } from '@playwright/test';
import * as fs from 'fs';
import { ngcomLoginAndNavigate, switchToTab } from '../utils/ngcomLogin';
import { AboBasePage } from './pages/AboBasePage';
import { BookingDetailPage, yen } from './pages/BookingDetailPage';
import { BookingDetailApi, BookingDetail, Order, yenPattern, icsUtc } from './helpers/bookingDetailApi';
import { EVN311_DATA, EVN311_TEXT, EVN311_ORIGINAL, EVN311_BLOCKED } from './data/evn311.data';
import { OwnBooking, resolveOwnBooking, cleanupOwnBooking, resolveOtherAboBooking } from './helpers/evn311Fixture';
import { waitUntilCancellable } from './helpers/paymentFlow';

/**
 * EVN-311: Desktop - [ABO] Booking Details Page (13 test cases from Confluence, original order and wording kept)
 *
 * Project: chromium-ngcom (ABO session from tests/ngcom.setup.ts). No credentials in this file.
 * Selectors / APIs: confirmed in a read-only probe of QA on 2026-10-28 (see tests/pages/BookingDetailPage.ts and
 *   tests/helpers/bookingDetailApi.ts).
 * Test data (beforeAll, tests/helpers/evn311Fixture.ts) - nothing hard-coded:
 *   - own booking: an existing upcoming booked + paid booking of the ABO (with an add-on when there is one);
 *     none -> a paid test booking is created through the ABO Portal and kept for later runs
 *     (EVN311_CLEANUP=1 cancels it again in afterAll, full refund);
 *   - TC6: a booking of another ABO, picked from the Admin booking list (EVN311_OTHER_ABO_BOOKING_ID overrides).
 * The tests themselves are read-only: a route guard aborts every non-GET /api/ request and each test asserts that
 *   nothing was aborted. TC13 opens the cancel dialog and closes it with 「戻る」; it never clicks the final
 *   「予約をキャンセル」 and checks the booking is still booked.
 * No test is skipped: tests whose feature is not ready / not defined fail with the reason
 *   (see EVN311_BLOCKED and the "Original result (Confluence)" annotation).
 */

const NGCOM_BOOKING_URL = process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;

/** Own test booking, resolved once per worker in beforeAll */
let own: OwnBooking | undefined;

async function attach(name: string, body: unknown): Promise<void> {
  await test.info().attach(name, { body: typeof body === 'string' ? body : JSON.stringify(body, null, 2), contentType: 'text/plain' });
}

function original(tc: keyof typeof EVN311_ORIGINAL): void {
  test.info().annotations.push({ type: 'Original result (Confluence)', description: EVN311_ORIGINAL[tc] });
}

/** Abort every non-GET /api/ request (session-token refresh excepted); returns the list of aborted requests */
async function blockWrites(page: Page): Promise<string[]> {
  const aborted: string[] = [];
  await page.route('**/api/**', (route: Route) => {
    const r = route.request();
    if (r.method() === 'GET' || r.method() === 'OPTIONS' || /session-token/.test(r.url())) return route.continue();
    aborted.push(`${r.method()} ${new URL(r.url()).pathname}`);
    return route.abort();
  });
  return aborted;
}

async function expectNoWrites(aborted: string[]): Promise<void> {
  await attach('aborted-write-requests', aborted);
  expect(aborted, 'read-only test: the page must not send any write request').toEqual([]);
}

/** "2026-11-22" -> "Sunday, November 22, 2026" (confirmed 日時 format) */
function longDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

test.describe('EVN-311 [ABO] Booking Details Page', () => {
  test.describe.configure({ timeout: 4 * 60 * 1000 });

  let aborted: string[];
  let api: BookingDetailApi;
  let detail: BookingDetailPage;

  test.beforeAll(async ({ browser }, testInfo) => {
    // finding is quick; creating a paid booking (checkout + Veritrans + list sync) takes a few minutes
    test.setTimeout(8 * 60 * 1000);
    own = await resolveOwnBooking(browser, testInfo.project.use, NGCOM_BOOKING_URL);
  });

  test.afterAll(async ({ browser }, testInfo) => {
    test.setTimeout(8 * 60 * 1000);
    await cleanupOwnBooking(browser, testInfo.project.use, NGCOM_BOOKING_URL, own);
  });

  test.beforeEach(async ({ page }) => {
    aborted = await blockWrites(page);
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
    api = new BookingDetailApi(page.request, NGCOM_ORIGIN);
    detail = new BookingDetailPage(page);
  });

  /** The own test booking (found or created in beforeAll), re-read so the values are current */
  async function ownBooking(withAddOn = false): Promise<{ booking: BookingDetail; order: Order }> {
    if (!own) throw new Error('EVN-311: no own test booking was resolved in beforeAll (see the beforeAll error)');
    const booking = await api.booking(own.booking.bookingId);
    const order = (await api.order(own.booking.bookingId)) ?? own.order;
    if (withAddOn && !(booking.session.addOns?.length ?? 0)) throw new Error(EVN311_BLOCKED.noAddOn);
    await attach('test-booking', { source: own.log.source, booking, order });
    return { booking, order };
  }

  // ---------------------------------------------------------------------------
  // Booking Summary / Payment Method / Order Summary
  // ---------------------------------------------------------------------------

  test('Test Case 1: 查看已有预订的预订与订单详情 (View Booking and Order Details of an Existing Booking)', async ({ page }) => {
    original('tc1');
    const { booking: target } = await ownBooking();
    // ABO opens the test booking from 予約一覧 (My Bookings)
    await switchToTab(page, '予約一覧');
    const panel = page.getByTestId('my-bookings-panel-upcoming');
    await expect(panel.getByTestId('book-room-card').first(), 'no upcoming booking in 予約一覧').toBeVisible({ timeout: 30000 });
    const card = panel.getByTestId('book-room-card').filter({ hasText: target.bookNumber }).first();
    const cardShown = await card.isVisible().catch(() => false);
    await attach('opened-from', { bookNumber: target.bookNumber, cardWithBookingId: cardShown });
    // the card may not show the 予約ID: then the card of the same room / date is used, otherwise the first card
    const roomCard = panel.getByTestId('book-room-card').filter({ hasText: target.session.resource.name }).first();
    await (cardShown ? card : (await roomCard.isVisible().catch(() => false)) ? roomCard : panel.getByTestId('book-room-card').first()).click();
    await page.waitForURL(/\/my-bookings\/[^/?#]+$/, { timeout: 30000 });
    await detail.waitLoaded();
    const bookingId = new URL(page.url()).pathname.split('/').pop()!;

    // expected values: the backend record of the opened booking
    const booking = await api.booking(bookingId);
    const order = await api.order(bookingId);
    const s = booking.session;
    const a = s.activity;
    await attach('opened-booking', { booking, order });

    // summary, booking ID, room information
    await expect(detail.summary('title')).toHaveText('予約概要');
    await expect(detail.summary('booking-id')).toHaveText(`予約ID: ${booking.bookNumber}`);
    await expect(detail.summary('room-name')).toHaveText(s.resource.name);
    await expect(detail.summary('location')).toHaveText(s.facility.name);
    // date and time
    await expect(detail.field('date-time')).toContainText(`${longDate(s.bookDate)} ${s.timeFrom}–${s.timeTo}`);
    // purpose, room layout, notes, attendees, ticket prices, add-ons
    expect(await detail.fieldValue('booking-purpose', '予約の目的')).toBe(a.bookingPurpose);
    if (a.roomLayout) {
      // the API stores a code (e.g. "classroom"), the page shows its label (教室)
      expect(await detail.fieldValue('room-layout', '部屋のレイアウト')).toBe(EVN311_TEXT.layoutLabel[a.roomLayout] ?? a.roomLayout);
    }
    if (a.notes) expect(await detail.fieldValue('notes', '備考')).toBe(a.notes.replace(/\s+/g, ' ').trim());
    expect(await detail.fieldValue('attendees', '参加人数')).toBe(String(a.attendeeCount));
    // ticket prices: the currency label changed with the QA data rebuild ("JPY 500" -> "500 円"); both are accepted
    const price = (n: number) => `(?:JPY ${n.toLocaleString('en-US')}|${n.toLocaleString('en-US')} 円)`;
    await expect(detail.field('ticket-prices')).toHaveText(
      new RegExp(`^チケット料金前売: ${price(a.ticketPrices?.advance ?? 0)}, 当日: ${price(a.ticketPrices?.dayOf ?? 0)}$`)
    );
    for (const [i, addOn] of (s.addOns ?? []).entries()) {
      await expect(detail.summary(`add-on-${i}`)).toHaveText(addOn.name);
    }
    // order details
    expect(order, 'the booking has an order').toBeTruthy();
    await expect(detail.order('title')).toHaveText('注文概要');
    await expect(detail.order('order-id')).toHaveText(`注文ID: ${order!.ngcOrderId}`);
    test.info().annotations.push({
      type: 'note',
      description: `Checked fields: notes=${!!a.notes}, room layout=${!!a.roomLayout}, add-ons=${s.addOns?.length ?? 0} (only fields present in the booking can be compared)`,
    });
    await expectNoWrites(aborted);
  });

  test('Test Case 2: 查看预订记录的支付方式 (View the Payment Method of a Booking)', async () => {
    original('tc2');
    const { booking } = await ownBooking();
    await detail.goto(NGCOM_ORIGIN, booking.bookingId);
    // Expected Fail (EVN-311 table): the section is hidden until further notice (Figma note).
    test.info().annotations.push({ type: 'Expected: Fail', description: EVN311_BLOCKED.paymentMethod });
    const shown = await detail.paymentMethod.isVisible();
    const text = shown ? (await detail.paymentMethod.innerText()).replace(/\s+/g, ' ') : '';
    await attach('payment-method-section', { shown, text: text || '(not rendered)' });
    await expectNoWrites(aborted);
    // Requirement: the most recent payment method with the card details masked (Figma: "Credit Card 4111-11**-****-**11 VISA")
    expect(shown, EVN311_BLOCKED.paymentMethod).toBe(true);
    expect(text, 'the card number must be masked').toMatch(/[\d*]{4}[-\s]?[\d*]{2}\*{2}[-\s]?\*{4}[-\s]?\*{2}\d{2}/);
    expect(text, 'no full 16-digit card number may be shown').not.toMatch(/\b\d{16}\b|\b\d{4}[-\s]\d{4}[-\s]\d{4}[-\s]\d{4}\b/);
  });

  test('Test Case 3: 验证订单摘要总额与实际扣款金额一致 (Order Summary Total Matches the Amount Charged)', async () => {
    original('tc3');
    const { booking, order } = await ownBooking(true);
    await detail.goto(NGCOM_ORIGIN, booking.bookingId);
    expect(order.payStatus, 'booking must be paid to compare with the charged amount').toBe('paid');
    expect(order.currency).toBe('JPY');

    const roomItems = order.orderItems.filter((i) => i.orderType === 'slot');
    const addOnItems = order.orderItems.filter((i) => i.orderType === 'addon');
    const roomFee = roomItems.reduce((sum, i) => sum + i.unitPrice * i.qty, 0);
    const addOnFee = addOnItems.reduce((sum, i) => sum + i.unitPrice * i.qty, 0);
    await attach('order-items', order.orderItems);

    // amounts read from the page, compared with the paid order record of the backend
    const pageRoom = yen(await detail.order('amount-room').innerText());
    let pageAddOns = 0;
    for (let i = 0; i < addOnItems.length; i++) pageAddOns += yen(await detail.order(`amount-add-on-${i}`).innerText());
    const pageTotal = yen(await detail.order('total-amount').innerText());

    expect(pageRoom, 'room fee on the page = room order items').toBe(roomFee);
    expect(pageAddOns, 'add-on fee on the page = add-on order items').toBe(addOnFee);
    expect(pageTotal, 'total = room fee + add-ons').toBe(pageRoom + pageAddOns);
    expect(pageTotal, 'total = amount of the paid order (totalPrice of GET /bookings/{id}/orders)').toBe(order.totalPrice);
    // currency format: "￥35,555" (until 2026-12-03) or "35,555 円" (since 2026-12-03)
    await expect(detail.order('total-amount')).toHaveText(yenPattern(order.totalPrice));
    await expect(detail.order('amount-room')).toHaveText(yenPattern(roomFee));
    test.info().annotations.push({
      type: 'note',
      description:
        'Charged amount = totalPrice of the paid order (payStatus "paid"). The payment gateway capture is not exposed to the ' +
        'ABO Portal; confirm if a gateway / commerce source is required instead.',
    });
    await expectNoWrites(aborted);
  });


  // ---------------------------------------------------------------------------
  // Share and Access
  // ---------------------------------------------------------------------------

  test('Test Case 4: 通过可用渠道分享预订 (Share a Booking Through the Available Channels)', async ({ page }) => {
    original('tc4');
    const { booking } = await ownBooking();
    await detail.goto(NGCOM_ORIGIN, booking.bookingId);
    const share = detail.root.getByRole('button', { name: /共有|シェア|share/i }).or(detail.root.getByRole('link', { name: /共有|シェア|share/i }));
    const count = await share.count();
    await attach('page-buttons', await detail.root.getByRole('button').allInnerTexts());
    await expectNoWrites(aborted);
    if (count === 0) {
      test.info().annotations.push({ type: 'Final result: Not Ready', description: EVN311_BLOCKED.share });
      throw new Error(EVN311_BLOCKED.share);
    }
    // a share control now exists: the channels and link format must be confirmed before writing assertions
    throw new Error(`A share control is now on the page (${count}). Confirm the channels and the shared-link format, then implement TC4.`);
  });

  test('Test Case 5: 限制对已分享预订链接的访问权限 (Restrict Access to a Shared Booking Link)', async () => {
    original('tc5');
    // Depends on TC4: without a share feature there is no shared link to open. Not faked with the plain detail URL.
    test.info().annotations.push({ type: 'Final result: Not Ready', description: EVN311_BLOCKED.sharedLink });
    throw new Error(EVN311_BLOCKED.sharedLink);
  });

  test('Test Case 6: 限制访问属于其他 ABO 的预订 (Restrict Access to a Booking of Another ABO)', async ({ page, browser }) => {
    original('tc6');
    const { booking: mine } = await ownBooking();
    const other = await resolveOtherAboBooking(browser, mine.bookNumber);
    await attach('other-abo-booking', other);
    const id = other.bookingId;
    // the backend refuses the booking of another ABO for this ABO's session
    const status = await api.status(`/bookings/${id}`);
    expect(status, 'GET /bookings/{id} of another ABO must be refused').toBe(403);

    // the ABO opens the booking directly by URL
    const detailResponse = page.waitForResponse(
      (r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/combookingas/v1/bookings/${id}`),
      { timeout: 45000 }
    );
    await page.goto(BookingDetailPage.url(NGCOM_ORIGIN, id), { waitUntil: 'domcontentloaded' });
    expect((await detailResponse).status(), 'the page request for the other booking is refused').toBe(403);
    await expect(detail.title).toHaveText(EVN311_TEXT.pageTitle);
    // no booking or order detail of the other member is shown
    await expect(detail.summary('booking-id')).toHaveCount(0);
    await expect(detail.order('order-id')).toHaveCount(0);
    await expect(detail.order('total-amount')).toHaveCount(0);
    await expect(detail.root).not.toContainText(/予約ID[:：]|注文ID[:：]|合計/);
    test.info().annotations.push({
      type: 'note',
      description: 'Viewing is blocked (HTTP 403, no details shown). The page shows no error message; whether one is required is not defined.',
    });
    await expectNoWrites(aborted);
  });

  // ---------------------------------------------------------------------------
  // Add to Calendar
  // ---------------------------------------------------------------------------

  test('Test Case 7: 从桌面端浏览器添加预订到日历 (Add a Booking to the Calendar From a Desktop Browser)', async ({ page }) => {
    original('tc7');
    const { booking } = await ownBooking();
    const s = booking.session;
    await detail.goto(NGCOM_ORIGIN, booking.bookingId);

    const download = page.waitForEvent('download', { timeout: 30000 });
    await detail.addToCalendar.click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(EVN311_TEXT.icsFileName);
    const ics = fs.readFileSync(await file.path(), 'utf8');
    await attach('calendar-event.ics', ics);

    // a valid calendar event with the booking's information (times in UTC; booking times are JST)
    expect(ics).toMatch(/^BEGIN:VCALENDAR/);
    expect(ics).toContain('BEGIN:VEVENT');
    const prop = (name: string) => new RegExp(`^${name}:(.*)$`, 'm').exec(ics)?.[1]?.trim();
    expect(prop('DTSTART'), 'event start = booking start').toBe(icsUtc(s.bookDate, s.timeFrom));
    expect(prop('DTEND'), 'event end = booking end').toBe(icsUtc(s.bookDate, s.timeTo));
    expect(prop('SUMMARY'), 'event title = booking purpose').toBe(s.activity.bookingPurpose);
    expect(prop('LOCATION'), 'event location = room, facility').toBe(`${s.resource.name}\\, ${s.facility.name}`);
    expect(prop('STATUS')).toBe('CONFIRMED');
    await expectNoWrites(aborted);
    // Expected Fail (EVN-311 table: Not Ready). The .ics checks above are kept as evidence of the current behaviour.
    test.info().annotations.push({ type: 'Expected: Fail (Not Ready)', description: EVN311_BLOCKED.desktopCalendar });
    throw new Error(EVN311_BLOCKED.desktopCalendar);
  });

  test('Test Case 8: 从移动端设备添加预订到日历 (Add a Booking to the Calendar From a Mobile Device)', async () => {
    original('tc8');
    test.info().annotations.push({ type: 'Expected: Fail (Not Ready)', description: EVN311_BLOCKED.mobileCalendar });
    throw new Error(EVN311_BLOCKED.mobileCalendar);
  });


  // ---------------------------------------------------------------------------
  // Quick Access Links
  // ---------------------------------------------------------------------------

  test('Test Case 9: 通过快捷链接跳转至房间和设施详情 (Go to the Room and Facility Details via Quick Access Links)', async ({ page }) => {
    original('tc9');
    const { booking } = await ownBooking();
    const s = booking.session;

    await detail.goto(NGCOM_ORIGIN, booking.bookingId);
    await detail.menuItem('room-details').click();
    await page.waitForURL(new RegExp(`/booking/rooms/${s.resource.id}$`), { timeout: 30000 });
    await expect(page.locator('h1').first(), 'room details page of the booked room').toHaveText(s.resource.name, { timeout: 30000 });

    await detail.goto(NGCOM_ORIGIN, booking.bookingId);
    await detail.menuItem('facility-details').click();
    await page.waitForURL(new RegExp(`/booking/facilities/${s.facility.id}$`), { timeout: 30000 });
    await expect(page.getByTestId('facility-detail-page-overview-name'), "facility details page of the room's facility").toHaveText(
      s.facility.name,
      { timeout: 30000 }
    );
    await expectNoWrites(aborted);
  });

  test('Test Case 10: 从快捷链接打开发票 (Open the Invoice From the Quick Access Links)', async ({ page }) => {
    original('tc10');
    // the own paid test booking; its invoice document can appear a little after the payment
    const { booking } = await ownBooking();
    let order: Order | undefined;
    await expect
      .poll(async () => ((order = await api.order(booking.bookingId)) ? order.documents?.some((d) => d.type === 'invoice') ?? false : false), {
        message: EVN311_BLOCKED.noInvoice,
        timeout: 3 * 60 * 1000,
        intervals: [10000, 20000],
      })
      .toBe(true);
    await attach('test-booking', { bookNumber: booking.bookNumber, order });
    await detail.goto(NGCOM_ORIGIN, booking.bookingId);

    const invoiceDoc = order!.documents!.find((d) => d.type === 'invoice')!;
    const invoiceResponse = page.waitForResponse(
      (r) => r.request().method() === 'GET' && r.url().includes(`/orders/${order!.orderId}/documents/${invoiceDoc.id}`),
      { timeout: 30000 }
    );
    const download = page.waitForEvent('download', { timeout: 30000 });
    await detail.menuItem('invoice').click();
    const res = await invoiceResponse;
    const body = res.ok() ? '' : (await res.text().catch(() => '')).slice(0, 500);
    await attach('invoice-response', { status: res.status(), url: res.url(), contentType: res.headers()['content-type'], body });
    expect(res.status(), `invoice document request: ${body}`).toBe(200);
    expect(res.headers()['content-type']).toContain('application/pdf');

    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.pdf$/i);
    const bytes = fs.readFileSync(await file.path());
    expect(bytes.length, 'invoice is not empty').toBeGreaterThan(1000);
    expect(bytes.subarray(0, 5).toString('latin1'), 'file is a PDF').toBe('%PDF-');
    await expectNoWrites(aborted);
  });

  test('Test Case 11: 从“查看地图”链接打开设施位置 (Open the Facility Location From the "View Map" Link)', async ({ page }) => {
    original('tc11');
    const { booking } = await ownBooking();
    await detail.goto(NGCOM_ORIGIN, booking.bookingId);
    await detail.menuItem('view-map').click();
    await page.waitForURL((u) => !u.pathname.includes('/my-bookings/'), { timeout: 30000 }).catch(() => {});
    await attach('view-map-target', { url: page.url(), heading: await page.locator('h1').first().innerText().catch(() => '-') });
    await expectNoWrites(aborted);
    // Expected map behaviour is not defined; the link currently opens the facility's room search results.
    test.info().annotations.push({ type: 'Final result: Not Ready', description: EVN311_BLOCKED.viewMap });
    // Expected: a map of the facility location (Google Maps or a map view), not the room search results
    expect(page.url(), EVN311_BLOCKED.viewMap).toMatch(/google\.[^/]+\/maps|maps\.google|\/map(s)?([/?#]|$)/i);
  });

  test('Test Case 12: 处理目标记录不可用时的快捷链接 (Handle Quick Access Links When the Target Record Is Unavailable)', async () => {
    original('tc12');
    // Needs a booking whose room / facility was deleted or deactivated; none is known on QA -> fails with the reason
    if (!EVN311_DATA.unavailableTargetBookingId) throw new Error(EVN311_BLOCKED.unavailableTarget);
    // A booking was provided: the expected message is still not defined, so the behaviour is recorded, not judged.
    await detail.goto(NGCOM_ORIGIN, EVN311_DATA.unavailableTargetBookingId);
    test.info().annotations.push({ type: 'Final result: Pending Confirmation', description: EVN311_BLOCKED.unavailableTarget });
    throw new Error('Test booking provided: confirm the expected message for a deleted / deactivated room or facility, then implement TC12.');
  });


  // ---------------------------------------------------------------------------
  // Cancel Reservation (dialog only: the final 「予約をキャンセル」 is never clicked)
  // ---------------------------------------------------------------------------

  test('Test Case 13: 点击“取消预约”并点击“取消预订” (Click "Cancel Reservation" and Click "Cancel Booking")', async ({ page }) => {
    original('tc13');
    test.setTimeout(8 * 60 * 1000);
    const { booking } = await ownBooking();
    // QA returns cancellable:false for a few minutes right after a payment: wait (max 5 minutes)
    const ok = await waitUntilCancellable(page, NGCOM_ORIGIN, booking.bookNumber);
    const cancellation = await api.cancellation(booking.bookingId);
    expect(ok && cancellation.cancellable, EVN311_BLOCKED.noCancellable).toBe(true);
    await attach('test-booking', { bookNumber: booking.bookNumber, cancellation });

    await detail.goto(NGCOM_ORIGIN, booking.bookingId);
    const cancel = detail.menuItem('cancel-reservation');
    await expect(cancel).toHaveAttribute('aria-disabled', 'false');
    await cancel.click();

    // the cancel flow starts: confirmation dialog with the fee of THIS booking (GET /bookings/{id}/cancellation)
    const dialog = detail.cancelDialog;
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await expect(dialog.getByTestId('modal-headline-test-id')).toHaveText(EVN311_TEXT.cancelDialogTitle);
    await expect(dialog.getByTestId('cancel-booking-modal-message')).toContainText(`${cancellation.dayLeft}日前`);
    // fee of THIS booking: an amount when there is a charge, otherwise the full-refund wording (both seen on QA 2026-10-28)
    const charge = cancellation.charge?.price ?? 0;
    if (charge > 0) {
      await expect(dialog.getByTestId('cancel-booking-modal-message')).toContainText(
        new RegExp(`[￥¥]\\s*${charge.toLocaleString('en-US')}|${charge.toLocaleString('en-US')}\\s*円`)
      );
    } else {
      await expect(dialog.getByTestId('cancel-booking-modal-message')).toContainText('全額返金となり、手数料は発生しません');
    }
    await expect(dialog.getByTestId('cancel-booking-modal-policy')).toBeVisible();
    await expect(dialog.getByRole('button', { name: EVN311_TEXT.cancelBack })).toBeEnabled();
    await expect(dialog.getByRole('button', { name: EVN311_TEXT.cancelConfirm, exact: true })).toBeEnabled();

    // NOT confirmed (agreed 2026-10-28): close with 戻る and check nothing changed
    await dialog.getByRole('button', { name: EVN311_TEXT.cancelBack }).click();
    await expect(dialog).toBeHidden();
    expect((await api.booking(booking.bookingId)).bookStatus, 'booking is still booked').toBe('booked');
    test.info().annotations.push({
      type: 'note',
      description:
        'Cancellation flow started and the 「予約をキャンセル」 confirm button is available. The final confirmation was NOT ' +
        'clicked: it cancels a real paid booking and may refund. Run it only with a dedicated test booking.',
    });
    await expectNoWrites(aborted);
  });
});
