import { test, expect, Page } from '@playwright/test';
import {
  Closure,
  WriteGuard,
  attach,
  guardWrites,
  isValidate,
  isCreateClosure,
  isClosureList,
  listClosures,
  findClosureByReason,
  getSlots,
  slotsIn,
  expectBlocked,
  activeRoomsOf,
  roomId,
  addDays,
  todayPlus,
  findFreeRange,
  gotoClosures,
  searchBox,
  searchClosures,
  pagination,
  closureRows,
  expectRowShows,
  openAddClosure,
  fillClosure,
  createClosure,
  deleteClosureApi,
  openClosureInfo,
  ClosureTarget,
  TargetOptions,
  CreatedClosureData,
  emptyClosureData,
  resolveClosureTarget,
  cleanupClosureData,
} from './helpers/closures';
import {
  listBookingSessions,
  BookingSession,
  createInternalBooking,
  isCreateBooking,
  isCancelOf,
  gotoBookings,
  searchBookings,
  openBookingInfo,
  cancelFromPanel,
  expectSessionStatus,
  findSession,
  guardWrites as guardBookingWrites,
} from './helpers/bookingList';
import { listRooms, API_BASE, API_HEADERS, getAllPages } from './helpers/room.helpers';
import { reportCleanupNeeded } from './helpers/cleanup';
import { EVN479_DATA, EVN479_TEXT, EVN479_BLOCKED } from './data/evn479.data';

/**
 * EVN-479: [Admin] Closures Backlog (8 test scenarios)
 *
 * Project: chromium-admin (reuses the Admin session from tests/admin.setup.ts). No credentials in this file.
 * Selectors / APIs: confirmed in a read-only probe of QA on 2026-10-27, see tests/helpers/closures.ts.
 *
 * QA data:
 *   - TC1 / TC2 are read-only. TC7 is read-only on closures: every non-GET /api/ request is aborted (it only lets the
 *     drawer's own POST /closures/validates through; Save is never clicked) and the test asserts no write was attempted.
 *     TC7 uses an existing future "booked" session; only when QA has none it creates ONE free Internal Use booking
 *     (createInternalBooking, purpose "AUTO-EVN479-TC7-BOOKING-...") on a runtime-resolved room, cancelled in afterEach.
 *   - TC3-TC6 / TC8 (always run, no switch) create ONE closure each on a facility / room resolved at runtime
 *     (resolveClosureTarget: an existing active facility with enough active, bookable rooms - TC4 needs >= 2 - or a
 *     temporary "Auto-Closure-..." facility + rooms created for the test and removed in afterEach), on a future
 *     day with no booking and no closure, with a unique reason "AUTO-EVN479-...". Only validate / POST /closures /
 *     DELETE /closures/{id} are let through. afterEach deletes it; failures are reported as "CLEANUP NEEDED".
 *   - TC4 closes the WHOLE facility for one day: ABO users cannot book any room of it that day until cleanup.
 *   - TC8: requires a "Reopen" action in the Closure Information panel; QA has none (only Delete / Edit) -> FAIL. Delete is not used instead.
 */

test.describe('EVN-479 [Admin] Closures Backlog', () => {
  test.describe.configure({ timeout: 5 * 60 * 1000 });

  /** Closures created by the current test that still have to be deleted */
  let toCleanUp: Closure[] = [];
  /** Temporary facility / rooms created by resolveClosureTarget in the current test */
  let tempData: CreatedClosureData = emptyClosureData();
  /** TC7: Internal Use booking created because QA had no future booked session (cancelled in afterEach) */
  let bookingsToCancel: BookingSession[] = [];

  test.beforeAll(async ({ request }) => {
    // Leftovers of an interrupted run: closures whose reason starts with AUTO-EVN479- (TC4 closes a whole facility,
    // so a leftover would block bookings for other QA users). Deleted through the API and re-checked; reported if still there.
    // All pages of GET /closures are read (getAllPages), not only the first 100.
    try {
      const all = await getAllPages<Closure>(request, '/closures', 'closures');
      const leftovers = all.filter((c) => (c.reason ?? '').startsWith(`${EVN479_DATA.reasonPrefix}-`));
      if (leftovers.length === 0) return;
      console.log(`[EVN-479] removing ${leftovers.length} leftover closure(s)`);
      // Verified the same way as afterEach (GET /closures/{id} is not confirmed): DELETE, then look the reason up in the list
      for (const c of leftovers) {
        const del = await request.delete(`${API_BASE}/closures/${c.closureId}`, { headers: API_HEADERS });
        const after = await getAllPages<Closure>(request, '/closures', 'closures').catch(() => undefined);
        const still = !!after && after.some((x) => x.closureId === c.closureId);
        const label = `closure "${c.reason}" (${c.facility.name} / ${c.room?.name ?? 'whole facility'} ${c.startDate}~${c.endDate})`;
        if (after && !still) console.log(`[EVN-479] leftover deleted: ${label} (DELETE -> HTTP ${del.status()})`);
        else reportCleanupNeeded('EVN-479', `leftover ${label} not deleted: DELETE -> HTTP ${del.status()}, list ${after ? 'still has it' : 'could not be read'}`);
      }
    } catch (e) {
      console.log(`[EVN-479] leftover check failed: ${String(e).slice(0, 200)}`);
    }
  });

  test.beforeEach(() => {
    toCleanUp = [];
    tempData = emptyClosureData();
    bookingsToCancel = [];
  });

  test.afterEach(async ({ page }) => {
    // the write guard of the test must not block the cleanup requests
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    // TC7: cancel the Internal Use booking it created (Booking Information panel, only writes on THIS booking), verified
    for (const s of bookingsToCancel) {
      try {
        const current = await findSession(page, s.bookingNumber);
        if (current && current.status !== 'cancelled') {
          await guardBookingWrites(page, isCancelOf(s.bookingId));
          await gotoBookings(page);
          await searchBookings(page, s.bookingNumber);
          await cancelFromPanel(page, await openBookingInfo(page, current));
          await expectSessionStatus(page, s.bookingNumber, 'cancelled');
        }
        console.log(`[EVN-479] cleanup: booking ${s.bookingNumber} cancelled`);
      } catch (e) {
        reportCleanupNeeded('EVN-479', `TC7 booking ${s.bookingNumber} (${s.facility.name} / ${s.resource.name} ${s.bookingDate} ${s.bookingStart}) not cancelled: ${String(e).slice(0, 300)}`);
      } finally {
        await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
      }
    }
    for (const c of toCleanUp) {
      const ok = await deleteClosureApi(page, c).catch(() => false);
      const gone = ok && !(await findClosureByReason(page, c.reason ?? '').catch(() => undefined));
      if (gone) {
        console.log(`[EVN-479] cleanup: deleted closure ${c.closureId} (${c.reason})`);
        continue;
      }
      const msg = `closure ${c.closureId} "${c.reason}" (${c.facility.name} / ${c.room?.name ?? 'whole facility'} ${c.startDate}~${c.endDate}) not deleted`;
      test.info().annotations.push({ type: 'CLEANUP NEEDED', description: msg });
      console.log(`[EVN-479] CLEANUP NEEDED: ${msg}`);
    }
    // temporary facility / rooms last (closures on them are gone now)
    await cleanupClosureData(page, tempData);
  });

  function reason(tc: string): string {
    return `${EVN479_DATA.reasonPrefix}-${tc}-${Date.now()}`;
  }

  /** Facility + rooms of the test (no hard-coded names): see resolveClosureTarget */
  function target(page: Page, opts: TargetOptions = {}): Promise<ClosureTarget> {
    return resolveClosureTarget(page, opts, tempData);
  }

  async function expectNoWrites(guard: WriteGuard): Promise<void> {
    await attach('aborted-write-requests', guard.aborted);
    expect(guard.aborted, 'read-only test: the page must not send any write request').toEqual([]);
  }

  /** Write tests: only validate, create and delete of closures are let through */
  async function writeGuard(page: Page): Promise<WriteGuard> {
    return guardWrites(page, (m, p) => isValidate(m, p) || isCreateClosure(m, p) || (m === 'DELETE' && /\/closures\/[^/]+$/.test(p)));
  }

  async function freeDayFor(page: Page, facility: string, resourceIds: string[], length = 1): Promise<string> {
    const day = await findFreeRange(
      page, facility, resourceIds, EVN479_DATA.daysAhead, EVN479_DATA.searchWindowDays, length
    );
    expect(day, EVN479_BLOCKED.noFreeDate).toBeTruthy();
    return day!;
  }

  /** Register for cleanup, check no unexpected writes, and check the new row in the refreshed grid */
  async function afterCreate(page: Page, guard: WriteGuard, c: Closure): Promise<void> {
    toCleanUp.push(c);
    console.log(`[EVN-479] created closure ${c.closureId} (${c.reason})`);
    await attach('created-closure', c);
    expect(guard.aborted, 'unexpected writes').toEqual([]);
    await searchClosures(page, c.facility.name);
    await expectRowShows(page, c);
  }

  // -------------------------------------------------------------------------
  // TC1 - TC2: list (read-only)
  // -------------------------------------------------------------------------

  test('Test Case 1: Search and Reset the Closure List by Facility or Room', async ({ page }) => {
    // QA 2026-11-18: the closure list is empty. Then ONE room closure is created as test data (afterEach deletes it).
    let all = await listClosures(page);
    if (all.length === 0) {
      const t = await target(page);
      const room = t.rooms[0];
      const createGuard = await writeGuard(page);
      const day = await freeDayFor(page, t.facility, [room.id]);
      await gotoClosures(page);
      const c = await createClosure(page, { facility: t.facility, room: room.name, startDate: day, reason: reason('TC1') });
      await afterCreate(page, createGuard, c);
      await page.unrouteAll({ behavior: 'wait' });
    }
    const guard = await guardWrites(page);
    all = await gotoClosures(page);
    expect(all.length, 'the closure list should not be empty').toBeGreaterThan(0);
    await expect(closureRows(page)).toHaveCount(Math.min(all.length, 50));
    const initial = (await pagination(page).innerText()).trim();

    const withRoom = all.find((c) => c.room);
    const terms = [
      { field: 'Facility', term: all[0].facility.name },
      ...(withRoom ? [{ field: 'Room', term: withRoom.room!.name }] : []),
    ];
    for (const { field, term } of terms) {
      await test.step(`search by ${field}: ${term}`, async () => {
        // expected rows come from the API list, not from the page
        const t = term.toLowerCase();
        const expected = all.filter((c) => c.facility.name.toLowerCase().includes(t) || (c.room?.name ?? '').toLowerCase().includes(t));
        await searchClosures(page, term);
        await expect(closureRows(page)).toHaveCount(expected.length);
        await expect(pagination(page)).toHaveText(`1-${expected.length} of ${expected.length}`);
        for (const row of await closureRows(page).allInnerTexts()) {
          expect(row.toLowerCase(), `row should match "${term}"`).toContain(t);
        }
      });
    }

    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(searchBox(page)).toHaveValue('');
    await expect(pagination(page)).toHaveText(initial);
    await expect(closureRows(page)).toHaveCount(Math.min(all.length, 50));
    await expectNoWrites(guard);
  });

  test('Test Case 2: Refresh the Closure List Without a Full Page Reload', async ({ page }) => {
    const guard = await guardWrites(page);
    await gotoClosures(page);
    await page.evaluate(() => ((window as unknown as Record<string, number>).__evn479Marker = 479));
    let navigations = 0;
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) navigations++;
    });

    const res = page.waitForResponse(isClosureList);
    await page.getByRole('main').getByRole('button', { name: /Refresh/ }).click();
    const r = await res;
    expect(r.status()).toBe(200);
    const fresh: Closure[] = (await r.json()).data?.closures ?? [];

    expect(navigations, 'Refresh must not navigate the page').toBe(0);
    expect(
      await page.evaluate(() => (window as unknown as Record<string, number>).__evn479Marker),
      'window state lost: the page was fully reloaded'
    ).toBe(479);
    await expect(closureRows(page)).toHaveCount(Math.min(fresh.length, 50));
    // confirmed 2026-11-18: an empty list shows "No Results Available" instead of a pagination text
    if (fresh.length === 0) await expect(page.getByRole('main').getByText('No Results Available')).toBeVisible();
    else if (fresh.length <= 50) await expect(pagination(page)).toHaveText(`1-${fresh.length} of ${fresh.length}`);
    expect(fresh.length, 'refreshed list equals the backend list').toBe((await listClosures(page)).length);
    await expectNoWrites(guard);
  });

  // -------------------------------------------------------------------------
  // TC3 - TC6: create closures (always run; afterEach deletes them)
  // -------------------------------------------------------------------------

  test('Test Case 3: Create a Full Day Closure for a Single Room', async ({ page }) => {
    const t = await target(page);
    const { id, name } = t.rooms[0];
    const guard = await writeGuard(page);
    const day = await freeDayFor(page, t.facility, [id]);
    await gotoClosures(page);

    const c = await createClosure(page, { facility: t.facility, room: name, startDate: day, reason: reason('TC3') });
    await afterCreate(page, guard, c);
    expect(c.room?.resourceId, 'closure is bound to the chosen room').toBe(id);
    expect([c.startDate, c.endDate, c.allDay]).toEqual([day, day, true]);
    await attach('blocked-slots', await expectBlocked(page, id, day));
  });

  test('Test Case 4: Create a Closure for an Entire Facility', async ({ page }) => {
    // a facility with >= 2 active, bookable rooms (existing one preferred, otherwise a temporary one is created)
    const t = await target(page, { minRooms: 2 });
    const guard = await writeGuard(page);
    const rooms = await activeRoomsOf(page, t.facility);
    const ids = rooms.map((r) => r.resourceId);
    expect(ids.length, 'the test facility needs at least 2 active rooms').toBeGreaterThanOrEqual(2);
    // rooms without any slot that day (no room rate) cannot be booked anyway: they are ignored for the date choice
    const day = await findFreeRange(page, t.facility, ids, EVN479_DATA.daysAhead, EVN479_DATA.searchWindowDays, 1, true, 2);
    expect(day, EVN479_BLOCKED.noFreeDate).toBeTruthy();
    // the rooms that ARE bookable that day before the closure are the ones that must become blocked
    const bookableBefore: typeof rooms = [];
    const notBookable: string[] = [];
    for (const r of rooms) {
      if ((await getSlots(page, r.resourceId, day!)).some((s) => s.bookable)) bookableBefore.push(r);
      else notBookable.push(r.name ?? r.resourceId);
    }
    await attach('rooms-checked', { day, bookableBefore: bookableBefore.map((r) => r.name), notBookableBefore: notBookable });
    expect(bookableBefore.length, 'at least 2 rooms are bookable before the closure').toBeGreaterThanOrEqual(2);
    await gotoClosures(page);

    const c = await createClosure(page, { facility: t.facility, startDate: day!, reason: reason('TC4') });
    await afterCreate(page, guard, c);
    expect(c.room, 'Room left empty = whole facility').toBeNull();
    // every room of the facility that was bookable that day is now blocked
    const blocked: Record<string, unknown> = {};
    for (const r of bookableBefore) blocked[r.name ?? r.resourceId] = await expectBlocked(page, r.resourceId, day!);
    await attach('blocked-slots-per-room', blocked);
  });


  test('Test Case 5: Create a Closure Over a Date Range', async ({ page }) => {
    const length = EVN479_DATA.rangeDays;
    // a room that really has `length` consecutive free days (otherwise a temporary room is created for it)
    const t = await target(page, { freeDays: length });
    const { id, name } = t.rooms[0];
    const guard = await writeGuard(page);
    expect(t.freeStart, EVN479_BLOCKED.noFreeDate).toBeTruthy();
    const start = t.freeStart!;
    const end = addDays(start, length - 1);
    await gotoClosures(page);

    const c = await createClosure(page, {
      facility: t.facility, room: name, startDate: start, endDate: end, reason: reason('TC5'),
    });
    await afterCreate(page, guard, c);
    expect([c.startDate, c.endDate]).toEqual([start, end]);
    // every day of the range is blocked (calendar view is not on QA, so coverage is checked through the slots API)
    for (let i = 0; i < length; i++) await expectBlocked(page, id, addDays(start, i));
    await attach('day-after-range', await getSlots(page, id, addDays(end, 1)));
    test.info().annotations.push({ type: 'note', description: EVN479_BLOCKED.calendar });
  });

  test('Test Case 6: Create a Partial Day Closure With a Start and End Time', async ({ page }) => {
    const t = await target(page);
    const { id, name } = t.rooms[0];
    const guard = await writeGuard(page);
    const day = await freeDayFor(page, t.facility, [id]);
    // the time range comes from the room's real bookable slots that day (slots before, inside and after it)
    const bookable = (await getSlots(page, id, day)).filter((s) => s.bookable).map((s) => s.startTime);
    expect(bookable.length, `too few bookable slots on ${day} for a partial closure`).toBeGreaterThanOrEqual(4);
    const time = { start: bookable[1], end: bookable[bookable.length - 2] };
    await gotoClosures(page);

    const c = await createClosure(page, {
      facility: t.facility, room: name, startDate: day, time, reason: reason('TC6'),
    });
    await afterCreate(page, guard, c);
    expect([c.allDay, c.startTime, c.endTime], 'saved time range').toEqual([false, time.start, time.end]);

    // inside the range blocked, outside still bookable
    await expectBlocked(page, id, day, time.start, time.end);
    const all = await getSlots(page, id, day);
    const outside = [...slotsIn(all, undefined, time.start), ...slotsIn(all, time.end)].filter((s) => bookable.includes(s.startTime));
    await attach('slots-outside-closure', outside);
    expect(outside.length).toBeGreaterThan(0);
    for (const s of outside) expect(s.bookable, `${s.startTime} is outside the closure and stays bookable`).toBe(true);
  });


  // -------------------------------------------------------------------------
  // TC7: conflict warning (read-only: only POST /closures/validates, Save is never clicked)
  // -------------------------------------------------------------------------

  test('Test Case 7: Warn When the Closure Period Has Active Bookings', async ({ page }) => {
    // a future "booked" session on an active room, taken from the API; when QA has none, ONE free Internal Use
    // booking is created (createInternalBooking, EVN-426 flow) on a room resolved at runtime and cancelled in afterEach
    const tomorrow = todayPlus(1);
    const activeIds = new Set((await listRooms(page)).filter((r) => r.status === 'active').map((r) => r.resourceId));
    let booked = (await listBookingSessions(page)).bookingSessions.find(
      (s) => s.status === 'booked' && s.bookingDate >= tomorrow && activeIds.has(s.resource.resourceId)
    );
    if (!booked) {
      const t = await target(page);
      const createGuard = await guardBookingWrites(page, isCreateBooking);
      await gotoBookings(page);
      const { session } = await createInternalBooking(
        page, t.facility, t.rooms[0].name, EVN479_DATA.daysAhead, `${EVN479_DATA.reasonPrefix}-TC7-BOOKING-${Date.now()}`, EVN479_DATA.searchWindowDays
      );
      bookingsToCancel.push(session);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      expect(createGuard.aborted, 'only POST /bookings may be sent while creating the TC7 booking').toEqual([]);
      booked = session;
      test.info().annotations.push({ type: 'data', description: `no future booked session on QA: created Internal Use booking ${session.bookingNumber}` });
    }
    expect(booked, EVN479_BLOCKED.noBookedSession).toBeTruthy();
    await attach('booked-session', booked);

    const guard = await guardWrites(page, isValidate);

    await gotoClosures(page);
    const drawer = await openAddClosure(page);
    const tcReason = reason('TC7');
    await fillClosure(page, drawer, {
      facility: booked!.facility.name, room: booked!.resource.name, startDate: booked!.bookingDate, reason: tcReason,
    });
    await expect(drawer, 'conflict warning for the existing booking').toContainText(EVN479_TEXT.conflictWarning);

    await drawer.getByRole('button', { name: 'Cancel', exact: true }).last().click();
    await expect(drawer).toBeHidden();
    await attach('allowed-requests', guard.allowed);
    expect(guard.allowed.every((w) => w.endsWith('/closures/validates')), 'only validation calls were sent').toBe(true);
    await expectNoWrites(guard);
    expect(await findClosureByReason(page, tcReason), 'Cancel must not save anything').toBeUndefined();
  });

  // -------------------------------------------------------------------------
  // TC8: reopen from the Closure Information panel (on by default)
  // Requirement: a "Reopen" action in the panel. Delete is NOT accepted as reopen (decided 2026-10-28):
  // if the panel has no Reopen action, the test FAILS. The closure is still removed by afterEach.
  // -------------------------------------------------------------------------

  test('Test Case 8: Reopen a Closed Slot From the Closure Information Panel', async ({ page }) => {
    const t = await target(page);
    const { id, name } = t.rooms[0];
    const guard = await writeGuard(page);
    const day = await freeDayFor(page, t.facility, [id]);
    await gotoClosures(page);
    const c = await createClosure(page, { facility: t.facility, room: name, startDate: day, reason: reason('TC8') });
    await afterCreate(page, guard, c);
    await expectBlocked(page, id, day);

    const panel = await openClosureInfo(page, c);
    await expect(panel).toContainText(EVN479_TEXT.allDayInPanel);
    const buttons = (await panel.getByRole('button').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
    await attach('closure-information-buttons', buttons);
    const reopen = panel.getByRole('button', { name: EVN479_TEXT.reopenButton });
    if ((await reopen.count()) === 0) {
      test.info().annotations.push({ type: 'Final result: Fail', description: EVN479_BLOCKED.reopen });
    }
    await expect(reopen, `${EVN479_BLOCKED.reopen} Buttons in the panel: ${buttons.join(', ')}`).toBeVisible({ timeout: 5000 });
    await reopen.click();

    // the slot is available again (the closure is cleaned up in afterEach)
    await expect
      .poll(async () => (await getSlots(page, id, day)).some((s) => s.bookable), { message: `${day} should be bookable again`, timeout: 60000 })
      .toBe(true);
    expect(guard.aborted, 'unexpected writes').toEqual([]);
  });
});

