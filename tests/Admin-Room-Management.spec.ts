import { test, expect } from '@playwright/test';
import {
  ROOM_DATA,
  RATE_DAYS,
  ROOM_UPLOAD_LIMITS,
  ACTIVE_BOOKING,
} from './data/room.data';

/**
 * Target: Admin Portal - 1.1 Admin Room Management (18 test cases)
 *
 * Login: reuses the storageState of the chromium-admin project (tests/admin.setup.ts); the Bookings of Test Case 15 / 18
 *       are created on the ABO Portal (NGCOM) with utils/ngcomLogin.ts. This file contains no account / password.
 * Selectors: from a read-only probe of the QA environment pages on 2026-10-01 (English UI /en-us/):
 *   - list: /en-us/affiliate/booking?tab=rooms, search box "Search by room name", the row menu "..." has
 *           Edit / Deactivate (or Activate) / Combine Room / Delete
 *   - details (read-only): /rooms/{id}; edit: /rooms/edit/{id}; combine: /rooms/combine/add/{id}
 *   - confirmation dialogs: "Deactivate Room" / "Delete Room" (Cancel / Confirm)
 *   - Room Rate drawer: choosing Public Holiday disables the other days, choosing any day disables Public Holiday
 * Test data: each test creates a Room with the AUTO-ROOM- prefix through the UI. Facility: the first Facility of the Add Room
 *          dropdown (env ROOM_FACILITY_NAME to force one); assertions use the Facility / Room Type actually chosen
 *          (CreatedRoom.facilityName / roomType). Rooms are deleted through the API in afterEach (Combined Room first,
 *          then single Rooms); no existing data is modified.
 * Helpers: shared helpers (API / list / form / Room Rate / upload / status dialogs / Active Booking, ...)
 *          are in tests/helpers/room.helpers.ts, shared with tests/Admin-Combine-Room-Management.spec.ts.
 *          The similar helpers of EVN-64 / EVN-141 are still private functions of those files and were not changed.
 */

// Shared helpers moved to tests/helpers/room.helpers.ts (also used by the Combine Room spec)
import {
  ADMIN_ORIGIN,
  ROOM_LIST_URL,
  ADD_ROOM_URL,
  ROOM_DETAIL_URL,
  EDIT_ROOM_URL,
  API_BASE,
  NGCOM_BOOKING_URL,
  API_HEADERS,
  PAGE_READY_TIMEOUT,
  RateDay,
  RoomRef,
  RoomData,
  CreatedData,
  RoomOptions,
  CreatedRoom,
  uniqueName,
  isApi,
  isRoomMutation,
  escapeRegExp,
  getRoom,
  listRooms,
  findRoomIdByName,
  selectOption,
  gotoRoomList,
  searchBox,
  submitSearch,
  searchRoom,
  searchRoomExpectNone,
  dataRows,
  roomRow,
  RowMenuItem,
  openRowMenuItem,
  confirmStatusDialog,
  confirmIfAsked,
  openAddRoom,
  gotoEditRoom,
  gotoRoomDetail,
  fillRoomInformation,
  addPermanentEquipment,
  addAddOnEquipment,
  openRoomRateDrawer,
  dayCheckbox,
  toggleDay,
  priceText,
  addRoomRate,
  rateRows,
  detailSection,
  permanentEquipmentText,
  saveNewRoom,
  createRoomViaUi,
  saveRoomEdit,
  createCombinedRoomViaUi,
  UploadFile,
  uploadCounter,
  uploadCounterText,
  uploadedThumbnails,
  uploadPhotos,
  expectUploadRejected,
  realImage,
  validImage,
  tinyGif,
  ensureRoomWithActiveBooking,
  cancelAboBookingsForRoom,
  withAboPortal,
  createAboBooking,
  expectBlockedByActiveBooking,
  cleanupCreatedFacilities,
  cleanupCreatedEquipment,
} from './helpers/room.helpers';
import { cleanupResources, cleanupLeftoverRooms } from './helpers/cleanup';

test.describe('1.1 Admin Room Management', () => {
  test.describe.configure({ timeout: 10 * 60 * 1000 });

  let created: CreatedData;

  test.beforeAll(async ({ request }) => {
    // Leftovers of an interrupted run: Rooms named AUTO-ROOM-RM-* and Combined Rooms built from them (verified).
    // Narrow prefix on purpose: Combine Room (AUTO-ROOM-CMB-) may run in another worker at the same time.
    await cleanupLeftoverRooms('Room Management', request, API_BASE, API_HEADERS, `${ROOM_DATA.prefix}-RM-`);
  });

  test.beforeEach(async () => {
    created = { roomIds: [], combinedIds: [] };
  });

  test.afterEach(async ({ page, browser }) => {
    // TC15 / TC18 first: cancel the ABO booking on the test Room (an active booking blocks deleting the Room)
    for (const roomId of created.aboBookingRoomIds ?? []) await cancelAboBookingsForRoom(browser, roomId);
    // Combined Rooms next (they hold the single Rooms); each DELETE is verified with a GET (404)
    await cleanupResources('Room Management', page.request, API_BASE, API_HEADERS, [
      ...created.combinedIds.map((id) => ({ path: `/resources/${id}`, label: `Combined Room ${id}` })),
      ...created.roomIds.map((id) => ({ path: `/resources/${id}`, label: `Room ${id}` })),
    ]);
    // then the temporary Add-On Equipment (TC6 / TC7) and the temporary ABO facility (TC15 / TC18), if any were created
    await cleanupCreatedEquipment(page, 'Room Management', created);
    await cleanupCreatedFacilities(page, 'Room Management', created);
  });

  test('1. Search And Reset Room Listing', async ({ page }) => {
    const room = await createRoomViaUi(page, created);
    await gotoRoomList(page);
    const pagination = page.getByText(/^\d+-\d+ of \d+$/);
    const initialPagination = (await pagination.innerText()).trim();

    await searchRoom(page, room.name);
    await expect(dataRows(page)).toHaveCount(1);
    await expect(dataRows(page).first()).toContainText(room.name);

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(searchBox(page)).toHaveValue('');
    await expect(pagination).toHaveText(initialPagination);
    expect(await dataRows(page).count()).toBeGreaterThan(1);
  });

  test('2. Create New Room Under A Facility', async ({ page }) => {
    const room = await createRoomViaUi(page, created);

    await gotoRoomList(page);
    await searchRoom(page, room.name);
    const row = roomRow(page, room.name);
    // Facility / Room Type: the values the dropdowns really offered and the test chose (no fixed Facility)
    await expect(row).toContainText(room.facilityName);
    await expect(row).toContainText(room.roomType);
    await expect(row).toContainText(String(ROOM_DATA.room.capacity));
    await expect(row).toContainText('Active');

    const data = await getRoom(page, room.id);
    expect(data.status).toBe('active');
    expect(data.maximumCapacity).toBe(ROOM_DATA.room.capacity);
    expect(data.floorArea).toBe(ROOM_DATA.room.squareFootage);
  });

  test('3. Upload Room Photos Within Size Format And Count Limits', async ({ page }) => {
    // real images with the size suggested by the page (1002 x 400) instead of 1x1 pixel placeholders
    const photos: UploadFile[] = [];
    for (let i = 0; i < ROOM_UPLOAD_LIMITS.maxPhotos; i++) {
      const mime = ROOM_UPLOAD_LIMITS.acceptedMimeTypes[i % ROOM_UPLOAD_LIMITS.acceptedMimeTypes.length];
      photos.push(await realImage(page, `room-photo-${i + 1}`, mime));
    }

    // record the venue.images the frontend submits when creating the Room, to compare on failure (evidence attachment)
    let submittedImages: unknown = '(no POST /resources request captured)';
    page.on('request', (req) => {
      if (req.method() !== 'POST' || !new URL(req.url()).pathname.endsWith('/combookingas/v1/resources')) return;
      try {
        submittedImages = JSON.parse(req.postData() ?? '{}').venue?.images;
      } catch {
        submittedImages = (req.postData() ?? '').slice(0, 500);
      }
    });
    const room = await createRoomViaUi(page, created, { photos });

    // Confirmed system bug (not worked around in the script, matches the manual steps of 2026-10-02):
    //   photos uploaded when creating a Room are not saved. They reach S3 (PUT 200), the frontend POST /resources
    //   venue.images contains every uploadId and the backend returns 201, but GET /resources/{id} returns images [].
    //   Photos uploaded on the Edit page of the same Room are saved and shown on the details page.
    //   This test keeps failing until the bug is fixed.
    const data = await getRoom(page, room.id);
    await test.info().attach('create-room-images', {
      body: JSON.stringify({ submittedImages, savedImages: data.images }, null, 2),
      contentType: 'application/json',
    });
    expect(
      data.images,
      `[system bug] ${photos.length} photos were uploaded when creating the Room (submitted to the backend), but ${data.images.length} images are saved`
    ).toHaveLength(photos.length);

    // the first photo is the Room Listing thumbnail: the img of the row points to images[0]
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    const thumb = roomRow(page, room.name).getByRole('img', { name: room.name }).first();
    await expect(thumb).toBeVisible();
    await expect(thumb).toHaveAttribute('src', new RegExp(escapeRegExp(data.images[0].uploadId)));
  });

  test('4. Reject Room Photos Exceeding Size Format Or Count Limits', async ({ page }) => {
    await openAddRoom(page);
    await expect(uploadCounter(page)).toHaveText(uploadCounterText(0));

    await test.step('unsupported file format', async () => {
      const { name, mimeType } = ROOM_UPLOAD_LIMITS.unsupportedFile;
      expect(ROOM_UPLOAD_LIMITS.acceptedMimeTypes, 'unsupportedFile must not be an accepted format').not.toContain(mimeType);
      await uploadPhotos(page, [{ name, mimeType, buffer: tinyGif() }]);
      await expectUploadRejected(page, 0);
    });

    await test.step('file larger than the allowed size', async () => {
      const oversize = validImage('room-oversize', 'image/jpeg', ROOM_UPLOAD_LIMITS.maxFileSizeMB * 1024 * 1024 + 1024);
      await uploadPhotos(page, [oversize]);
      await expectUploadRejected(page, 0);
    });

    await test.step('more photos than allowed', async () => {
      const max = ROOM_UPLOAD_LIMITS.maxPhotos;
      await uploadPhotos(page, Array.from({ length: max }, (_, i) => validImage(`room-ok-${i + 1}`, 'image/png')));
      await expect(uploadCounter(page)).toHaveText(uploadCounterText(max));
      await uploadPhotos(page, [validImage('room-extra', 'image/png')]);
      await expectUploadRejected(page, max);
    });
  });

  test('5. Add Permanent Equipment To Room', async ({ page }) => {
    const room = await createRoomViaUi(page, created, { permanentEquipment: ROOM_DATA.permanentEquipment });

    await gotoRoomDetail(page, room.id);
    await expect.poll(() => permanentEquipmentText(page), { timeout: PAGE_READY_TIMEOUT }).toContain(ROOM_DATA.permanentEquipment);
  });

  test('6. Add Add-On Equipment With Price To Room', async ({ page }) => {
    const room = await createRoomViaUi(page, created, { addOn: true });
    expect(room.addOnName, 'the Facility should have at least one Add-On Equipment').toBeTruthy();

    await gotoRoomDetail(page, room.id);
    const addOn = detailSection(page, 'Add-On Equipment');
    await expect(addOn).toContainText(room.addOnName!);
    await expect(addOn).toContainText(ROOM_DATA.addOnPrice);
  });

  test('7. Remove Equipment From Room', async ({ page }) => {
    const room = await createRoomViaUi(page, created, { permanentEquipment: ROOM_DATA.permanentEquipment, addOn: true });
    await gotoEditRoom(page, room.id);
    const main = page.getByRole('main');
    await expect(main.getByRole('textbox', { name: 'Equipment Name *' })).toHaveValue(ROOM_DATA.permanentEquipment);

    await main.getByRole('button', { name: 'Delete equipment' }).first().click();
    await main.getByRole('button', { name: 'Delete add-on equipment' }).first().click();
    await expect(main.getByRole('textbox', { name: 'Equipment Name *' })).toHaveCount(0);
    await expect(main.getByRole('textbox', { name: 'Price (JPY) *' })).toHaveCount(0);
    await saveRoomEdit(page, room.id);

    await gotoRoomDetail(page, room.id);
    await expect(page.getByRole('main').getByText('Room Information')).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
    await expect(page.getByRole('main')).toContainText(room.name);
    await expect(page.getByRole('main')).toContainText('Add-On Equipment');
    expect(await permanentEquipmentText(page)).not.toContain(ROOM_DATA.permanentEquipment);
    // after removing everything the Add-On table may not be shown: count=0 is checked (also true when the table is gone)
    await expect(detailSection(page, 'Add-On Equipment').getByText(room.addOnName!)).toHaveCount(0);
  });

  test('8. Create Room Rate For Room', async ({ page }) => {
    const name = uniqueName('RATE');
    const r = ROOM_DATA.roomRate;
    await openAddRoom(page);
    await fillRoomInformation(page, name);
    await addRoomRate(page, r.days);

    // the new Room Rate is listed in the Rate List (price shown as "1,000" or "1000")
    const rateRow = rateRows(page).filter({ hasText: r.name });
    await expect(rateRow).toHaveCount(1);
    await expect(rateRow).toContainText(r.daysLabel);
    await expect(rateRow).toContainText(`${r.start} - ${r.end}`);
    await expect(rateRow).toContainText(priceText(r.price));

    // after saving, the Room Rate is also on the Room details
    const room = await saveNewRoom(page, created, name);
    await gotoRoomDetail(page, room.id);
    const savedRow = rateRows(page).filter({ hasText: r.name });
    await expect(savedRow).toContainText(r.daysLabel);
    await expect(savedRow).toContainText(`${r.start} - ${r.end}`);
    await expect(savedRow).toContainText(priceText(r.price));
  });

  test('9. Restrict Simultaneous Selection Of Public Holiday And Individual Days', async ({ page }) => {
    await openAddRoom(page);
    const drawer = await openRoomRateDrawer(page);
    const daysBox = drawer.getByRole('textbox', { name: 'Select Available Days' });
    await daysBox.click();
    const individual = RATE_DAYS.filter((d) => d !== 'Public Holiday');

    // days are located by checkbox role + name (English / Japanese), see dayCheckbox / toggleDay
    await test.step('after choosing Public Holiday, single days cannot be chosen', async () => {
      await toggleDay(drawer, 'Public Holiday');
      await expect(dayCheckbox(drawer, 'Public Holiday')).toBeChecked();
      for (const d of individual) await expect(dayCheckbox(drawer, d)).toBeDisabled();
      // clear Public Holiday: the days can be chosen again
      await toggleDay(drawer, 'Public Holiday');
      for (const d of individual) await expect(dayCheckbox(drawer, d)).toBeEnabled();
    });

    await test.step('after choosing a single day, Public Holiday cannot be chosen', async () => {
      await toggleDay(drawer, 'Monday');
      await expect(dayCheckbox(drawer, 'Monday')).toBeChecked();
      await expect(dayCheckbox(drawer, 'Public Holiday')).toBeDisabled();
      await expect(dayCheckbox(drawer, 'Public Holiday')).not.toBeChecked();
      await expect(daysBox).toHaveValue('Mon');
    });
  });

  test('10. View Existing Room Details', async ({ page }) => {
    const room = await createRoomViaUi(page, created, { permanentEquipment: ROOM_DATA.permanentEquipment });
    await gotoRoomList(page);
    await searchRoom(page, room.name);

    // open the read-only details page by clicking the Room in the Listing
    await roomRow(page, room.name).getByRole('button', { name: 'Expand Row' }).first().click();
    await expect(page).toHaveURL(new RegExp(`/rooms/${room.id}$`), { timeout: PAGE_READY_TIMEOUT });
    const main = page.getByRole('main');
    await expect(main.getByText('Room Information')).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
    await expect(main).toContainText(room.name);
    await expect(main).toContainText(room.facilityName);
    await expect(main).toContainText(room.roomType);
    // Confirmed system bug (not worked around in the script): Room Layout Conference is chosen in Add Room (the dropdown shows Conference),
    // and the frontend POST /resources body has venue.layout=["Conference"] (captured 2026-10-02),
    // but after saving the details page shows "Room Layout: Theater". A soft assertion lets the other checks continue; this test keeps failing until the fix.
    await expect
      .soft(main, `[system bug] the Room Layout chosen on creation is ${room.layout}, the details page shows a different Layout`)
      .toContainText(new RegExp(`Room Layout\\s*${escapeRegExp(room.layout)}`));
    await expect(main).toContainText(ROOM_DATA.room.description);
    await expect.poll(() => permanentEquipmentText(page), { timeout: PAGE_READY_TIMEOUT }).toContain(ROOM_DATA.permanentEquipment);
    await expect(rateRows(page).filter({ hasText: ROOM_DATA.roomRate.name })).toHaveCount(1);

    // read-only mode: no editable inputs, only Edit / Delete
    await expect(main.getByRole('textbox')).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Edit' })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Delete' })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Save' })).toHaveCount(0);
  });

  test('11. Edit Existing Room Configuration', async ({ page }) => {
    const room = await createRoomViaUi(page, created);
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    await openRowMenuItem(page, room.name, 'Edit');
    await expect(page).toHaveURL(new RegExp(`/rooms/edit/${room.id}`), { timeout: PAGE_READY_TIMEOUT });

    const main = page.getByRole('main');
    await expect(main.getByRole('textbox', { name: 'Room Name *' })).toHaveValue(room.name, { timeout: PAGE_READY_TIMEOUT });
    const description = `${ROOM_DATA.room.editedDescription} ${Date.now()}`;
    await main.getByRole('textbox', { name: 'Room Description' }).fill(description);
    await main.getByRole('textbox', { name: 'Maximum Capacity *' }).fill(String(ROOM_DATA.room.editedCapacity));
    await saveRoomEdit(page, room.id);

    // the changed values are shown in the Room record (Listing + details + API)
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    await expect(roomRow(page, room.name)).toContainText(String(ROOM_DATA.room.editedCapacity));
    await gotoRoomDetail(page, room.id);
    await expect(page.getByRole('main')).toContainText(description);
    expect((await getRoom(page, room.id)).maximumCapacity).toBe(ROOM_DATA.room.editedCapacity);
  });

  test('12. Activate An Inactive Room', async ({ page }) => {
    const room = await createRoomViaUi(page, created, { status: 'Inactive' });
    expect((await getRoom(page, room.id)).status).toBe('inactive');

    await gotoRoomList(page);
    await searchRoom(page, room.name);
    await expect(roomRow(page, room.name)).toContainText('Inactive');
    await openRowMenuItem(page, room.name, 'Activate');
    await confirmStatusDialog(page, room, 'Activate');

    await expect(roomRow(page, room.name)).not.toContainText('Inactive');
    await expect(roomRow(page, room.name)).toContainText('Active');
    expect((await getRoom(page, room.id)).status).toBe('active');
  });

  test('13. Deactivate A Room That Is Not Part Of A Combined Room', async ({ page }) => {
    const room = await createRoomViaUi(page, created);
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    await openRowMenuItem(page, room.name, 'Deactivate');
    await confirmStatusDialog(page, room, 'Deactivate');

    await expect(roomRow(page, room.name)).toContainText('Inactive');
    expect((await getRoom(page, room.id)).status).toBe('inactive');
  });

  test('14. Allow Room Deactivation When An Active Combined Room Exists', async ({ page }) => {
    // Confluence: a Room that belongs to an Active Combined Room can also be deactivated; no restriction applies
    const base = await createRoomViaUi(page, created);
    const adjacent = await createRoomViaUi(page, created);
    const combined = await createCombinedRoomViaUi(page, created, base, adjacent);
    expect((await getRoom(page, combined.id)).status).toBe('active');

    await gotoRoomList(page);
    await searchRoom(page, base.name);
    await openRowMenuItem(page, base.name, 'Deactivate');
    await confirmStatusDialog(page, base, 'Deactivate');

    await expect(page.getByText('Unable to Deactivate Room')).toHaveCount(0);
    expect((await getRoom(page, base.id)).status).toBe('inactive');
  });

  test('15. Prevent Room Deactivation When Active Bookings Exist', async ({ page, browser }) => {
    // Feature not deployed yet: there is no switch, expected to fail until the feature is released

    // 1) find / choose a Room with an Active Booking
    const room = await ensureRoomWithActiveBooking(page, browser, created);
    expect((await getRoom(page, room.id)).status).toBe('active');

    // 2) try to Deactivate
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    const patch = page.waitForResponse(isRoomMutation(room.id), { timeout: 15000 }).catch(() => null);
    await openRowMenuItem(page, room.name, 'Deactivate');
    await confirmIfAsked(page, 'Deactivate Room');

    // 3) check it cannot be deactivated + 4) check the UI / error behaviour
    await expectBlockedByActiveBooking(page, await patch, ACTIVE_BOOKING.deactivateBlockedTitle);
    expect((await getRoom(page, room.id)).status).toBe('active');
  });

  test('16. Delete A Room That Is Not Part Of A Combined Room', async ({ page }) => {
    const room = await createRoomViaUi(page, created);
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    await openRowMenuItem(page, room.name, 'Delete');

    const confirm = page.getByRole('dialog').filter({ hasText: 'Delete Room' });
    await expect(confirm).toContainText('Are you sure you want to delete this Room?');
    const response = page.waitForResponse(isApi('DELETE', `/resources/${room.id}`), { timeout: PAGE_READY_TIMEOUT });
    await confirm.getByRole('button', { name: 'Confirm' }).click();
    const res = await response;
    expect(res.ok(), `deleting the Room failed: HTTP ${res.status()}`).toBeTruthy();

    // the Room is no longer listed in Room Listing
    await gotoRoomList(page);
    await searchRoomExpectNone(page, room.name);
    await expect
      .poll(async () => (await page.request.get(`${API_BASE}/resources/${room.id}`, { headers: API_HEADERS })).status())
      .toBe(404);
  });

  test('17. Prevent Room Deletion When Room Is Part Of A Combined Room', async ({ page }) => {
    const base = await createRoomViaUi(page, created);
    const adjacent = await createRoomViaUi(page, created);
    await createCombinedRoomViaUi(page, created, base, adjacent);

    await gotoRoomList(page);
    await searchRoom(page, base.name);
    const del = page.waitForResponse(isApi('DELETE', `/resources/${base.id}`), { timeout: 15000 }).catch(() => null);
    await openRowMenuItem(page, base.name, 'Delete');
    await confirmIfAsked(page, 'Delete Room');

    // design: "Unable to Delete Room" dialog, with "View Rooms" leading to the related Room
    const blocked = page.getByRole('dialog').filter({ hasText: 'Unable to Delete Room' });
    await expect(blocked).toBeVisible();
    const res = await del;
    if (res) expect(res.status(), 'deleting a Room of a Combined Room should be rejected by the backend').toBeGreaterThanOrEqual(400);
    expect((await page.request.get(`${API_BASE}/resources/${base.id}`, { headers: API_HEADERS })).status()).toBe(200);

    const urlBefore = page.url();
    await blocked.getByRole('button', { name: 'View Rooms' }).click();
    await expect(blocked).toBeHidden();
    // after the navigation the related Room is shown (the Combined Room row contains the name of the Room being deleted)
    await test.info().attach('view-rooms-navigation', { body: `${urlBefore} -> ${page.url()}`, contentType: 'text/plain' });
    await expect(page.getByText(base.name).first()).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
    await expect(page.getByText(adjacent.name).first()).toBeVisible();
  });

  test('18. Prevent Room Deletion When Active Bookings Exist', async ({ page, browser }) => {
    // Feature not deployed yet: there is no switch, expected to fail until the feature is released

    // 1) find / choose a Room with an Active Booking
    const room = await ensureRoomWithActiveBooking(page, browser, created);

    // 2) try to Delete
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    const del = page.waitForResponse(isApi('DELETE', `/resources/${room.id}`), { timeout: 15000 }).catch(() => null);
    await openRowMenuItem(page, room.name, 'Delete');
    await confirmIfAsked(page, 'Delete Room');

    // 3) check it cannot be deleted + 4) check the UI / error behaviour
    await expectBlockedByActiveBooking(page, await del, ACTIVE_BOOKING.deleteBlockedTitle);
    expect((await page.request.get(`${API_BASE}/resources/${room.id}`, { headers: API_HEADERS })).status()).toBe(200);
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    await expect(roomRow(page, room.name).first()).toBeVisible();
  });
});
