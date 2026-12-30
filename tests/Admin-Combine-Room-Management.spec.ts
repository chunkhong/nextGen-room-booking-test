import { test, expect, Page, Locator, Browser } from '@playwright/test';
import { ROOM_DATA, ROOM_UPLOAD_LIMITS, ACTIVE_BOOKING } from './data/room.data';
import { COMBINE_DATA } from './data/combine-room.data';
import {
  API_BASE,
  API_HEADERS,
  PAGE_READY_TIMEOUT,
  FEATURE_NOT_DEPLOYED,
  RowMenuItem,
  RoomData,
  roomNames,
  componentRoomNames,
  clickRowMenuItem,
  isApi,
  CreatedData,
  CreatedRoom,
  RoomRef,
  RoomOptions,
  UploadFile,
  createRoomViaUi,
  openAddRoom,
  gotoRoomList,
  searchRoom,
  submitSearch,
  dataRows,
  roomRow,
  gotoRoomDetail,
  escapeRegExp,
  addPermanentEquipment,
  addAddOnEquipment,
  permanentEquipmentText,
  detailSection,
  rateRows,
  uploadPhotos,
  uploadCounter,
  uploadCounterText,
  expectUploadRejected,
  realImage,
  validImage,
  tinyGif,
  getRoom,
  listRooms,
  openCombineRoomFromList,
  adjacentRoomCards,
  addAdjacentRoomRow,
  addAdjacentRoom,
  adjacentRoomOptions,
  roomsCombinedWithSection,
  combinedSummarySection,
  combinedCapacityInput,
  readCombinedSummary,
  saveCombinedRoom,
  addRoomRate,
  isRoomMutation,
  confirmIfAsked,
  bookRoomOnAbo,
  cancelAboBookingsForRoom,
  expectBlockedByActiveBooking,
  priceText,
  ADMIN_ORIGIN,
  resolveAboFacility,
  cleanupCreatedFacilities,
  cleanupCreatedEquipment,
  ensureAddOnFacility,
} from './helpers/room.helpers';
import { cleanupResources, reportCleanupNeeded } from './helpers/cleanup';
import { AdminFacilityApi } from './helpers/facilityApi';

/**
 * Target: Admin Portal - Combine Room Management (Jira EVN-281 / EVN-279, 20 test cases)
 *
 * Login: reuses the storageState of the chromium-admin project (tests/admin.setup.ts). This file contains no account / password.
 * Helpers: reuses tests/helpers/room.helpers.ts (shared with Admin-Room-Management.spec.ts).
 * Page flow (confirmed by a read-only probe of the QA environment on 2026-10-05):
 *   Rooms list "..." -> Combine Room -> /rooms/combine/add/{baseId}
 *   -> "+ Add Adjacent Room" -> select an Adjacent Room -> Rooms Combined With / Summary of Combined Rooms are generated
 *   -> equipment / Room Rate -> Save. Combined Room details / edit use the same /rooms/{id}, /rooms/edit/{id} as a single Room.
 * Test data: each test creates single Rooms with the AUTO-ROOM-CMB- prefix through the UI (Facility: the first option of the
 *            Add Room dropdown, or ROOM_FACILITY_NAME; all component Rooms of one test share it),
 *          deleted through the API in afterEach (Combined Room first, then single Rooms) and confirmed with GET; failures are marked "CLEANUP NEEDED".
 *          beforeAll first deletes AUTO-ROOM-CMB- data left by an interrupted run. No existing data is modified.
 *          Test Case 2 needs 2 different Facilities: taken from the environment, missing ones are created as temporary
 *          AUTO-CMB-FAC-* Facilities (see ensureTwoFacilities) and retired in afterEach.
 *          Test Case 18 / 20 (paid ABO booking) fail as they are while the JP QA Veritrans payment / account issue lasts.
 */

test.describe('Admin Combine Room Management (EVN-281 / EVN-279)', () => {
  test.describe.configure({ timeout: 10 * 60 * 1000 });

  let created: CreatedData;
  /** Temporary Facilities created by Test Case 2 (retired in afterEach, after their rooms are deleted) */
  let tempFacilities: TempFacility[];

  // Clean up data left by an interrupted run: only the AUTO-ROOM-CMB- Rooms created by this spec,
  // and the Combined Rooms containing them (Combined first, then single Rooms); each delete is confirmed with GET, failures are marked CLEANUP NEEDED
  test.beforeAll(async ({ request }) => {
    const prefix = `${ROOM_DATA.prefix}-${COMBINE_DATA.roomLabel}-`;
    const res = await request.get(`${API_BASE}/resources?limit=100`, { headers: API_HEADERS });
    if (!res.ok()) {
      console.log(`[Combine Room] leftover check skipped: GET /resources -> HTTP ${res.status()}`);
      return;
    }
    const all: RoomData[] = (await res.json()).data?.resources ?? [];
    // The new API has no venueNames: a single Room uses name, a Combined Room is mapped to its component Room names through venueIds
    const isOurSingle = (r: RoomData) => {
      const names = roomNames(r);
      return names.length > 0 && names.every((n) => n.startsWith(prefix));
    };
    const ourCombined = (r: RoomData) => componentRoomNames(r, all).some((n) => n.startsWith(prefix));
    const leftovers = [
      ...all.filter((r) => r.type === 'combined-room' && ourCombined(r)),
      ...all.filter((r) => r.type === 'single-room' && isOurSingle(r)),
    ];
    if (leftovers.length === 0) return;
    await cleanupResources(
      'Combine Room leftovers',
      request,
      API_BASE,
      API_HEADERS,
      leftovers.map((r) => ({ path: `/resources/${r.resourceId}`, label: `${r.type} ${roomNames(r).join(' + ') || r.resourceId}` }))
    );
  });

  test.beforeEach(async () => {
    created = { roomIds: [], combinedIds: [] };
    tempFacilities = [];
  });

  test.afterEach(async ({ page, browser }) => {
    // Test 18 / 20 first: cancel the ABO booking on the combined room (an active booking blocks deleting it)
    for (const roomId of created.aboBookingRoomIds ?? []) await cancelAboBookingsForRoom(browser, roomId);
    // Delete the Combined Room first, then the single Rooms; each delete is confirmed with GET (404), failures are marked CLEANUP NEEDED
    await cleanupResources('Combine Room', page.request, API_BASE, API_HEADERS, [
      ...created.combinedIds.map((id) => ({ path: `/resources/${id}`, label: `Combined Room ${id}` })),
      ...created.roomIds.map((id) => ({ path: `/resources/${id}`, label: `Room ${id}` })),
    ]);
    // Test 2: temporary Facilities last (their rooms are gone now). QA cannot delete Facilities: retire() tries DELETE,
    // then deactivates them; a failure is reported as CLEANUP NEEDED, it does not fail the test.
    const facilityApi = new AdminFacilityApi(page.request, ADMIN_ORIGIN);
    for (const f of tempFacilities) {
      const r = await facilityApi.retire(f.id);
      if (!r.ok) reportCleanupNeeded('Combine Room', `temporary Facility ${f.name} (${f.id}): ${r.detail}`);
      else console.log(`[Combine Room] temporary Facility ${f.name}: ${r.detail}`);
    }
    // Test 11 / 12: temporary Add-On Equipment (rooms using it are gone now); Test 18 / 20: temporary ABO facility
    await cleanupCreatedEquipment(page, 'Combine Room', created);
    await cleanupCreatedFacilities(page, 'Combine Room', created);
  });

  // -------------------------------------------------------------------------
  // 1. Add adjacent rooms
  // -------------------------------------------------------------------------

  test('1. Add One Or More Adjacent Rooms To A Base Room', async ({ page }) => {
    const [base, adjA, adjB] = await createComponentRooms(page, created, 3);

    await openCombineRoomFromList(page, base);
    const cardA = await addAdjacentRoom(page, adjA.name);
    const cardB = await addAdjacentRoom(page, adjB.name);

    // every selected adjacent room is added
    await expect(adjacentRoomCards(page)).toHaveCount(2);
    // the row shows the details of the selected room (capacity / layout).
    // Page text is "Maximum Capacity:20Room Layout:Theater" (no space after the number, so \b cannot be used)
    for (const [card, adj] of [[cardA, adjA], [cardB, adjB]] as const) {
      await expect(card).toContainText(new RegExp(`Maximum Capacity:\\s*${adj.capacity}(?!\\d)`));
      // Confirmed system bug (BUG-2, see bug-reports/Admin-Room-Management-bugs.md, not worked around in the script):
      // the Room Layout chosen when creating a Room (Conference) is not saved; every page shows the default Theater.
      // A soft assertion lets the other checks continue; this test keeps failing until the bug is fixed.
      await expect
        .soft(card, `[system bug BUG-2] adjacent room ${adj.name} was created with Room Layout ${adj.layout}, the combine page shows a different Layout`)
        .toContainText(new RegExp(`Room Layout:\\s*${escapeRegExp(adj.layout)}`));
    }

    // "Rooms Combined With" shows the name / area / capacity of each adjacent room
    const combinedWith = roomsCombinedWithSection(page);
    for (const adj of [adjA, adjB]) {
      await expect(combinedWith).toContainText(adj.name);
      await expect(combinedWith).toContainText(String(adj.squareFootage));
      await expect(combinedWith).toContainText(String(adj.capacity));
    }
    await expect(combinedWith).not.toContainText(base.name);
  });

  test('2. Restrict Adjacent Room List To The Same Facility', async ({ page }) => {
    // 2 different active Facilities: taken from the environment, missing ones created (see ensureTwoFacilities)
    const { base: baseFacility, other: otherFacility } = await ensureTwoFacilities(page, tempFacilities);
    const base = await createComponentRoom(page, created, { facilityName: baseFacility.name, ...COMBINE_DATA.rooms[0] });
    const sameFacility = await createComponentRoom(page, created, { facilityName: baseFacility.name, ...COMBINE_DATA.rooms[1] });
    const other = await createComponentRoom(page, created, { facilityName: otherFacility.name, ...COMBINE_DATA.rooms[2] });
    // the rooms really are in the intended Facilities (the dropdown helper falls back to the first option otherwise)
    for (const [room, facility] of [[base, baseFacility], [sameFacility, baseFacility], [other, otherFacility]] as const) {
      expect(room.facilityName, `room ${room.name} should be created in ${facility.name}`).toBe(facility.name);
      expect((await getRoom(page, room.id)).facilityId, `facilityId of room ${room.name}`).toBe(facility.id);
    }

    await openCombineRoomFromList(page, base);
    const options = await adjacentRoomOptions(page, await addAdjacentRoomRow(page));

    // rooms of the same Facility can be selected
    expect(options).toContain(sameFacility.name);
    // rooms of other Facilities are not listed: checked with the room created by this test, then with the API for all candidates
    expect(options, `rooms of another Facility (${otherFacility.name}) should not be listed`).not.toContain(other.name);
    const all = await listRooms(page);
    const baseFacilityId = baseFacility.id;
    const outsiders = options.filter((name) => {
      const rooms = all.filter((r) => r.type === 'single-room' && roomNames(r).includes(name));
      return rooms.length > 0 && rooms.every((r) => r.facilityId !== baseFacilityId);
    });
    expect(outsiders, 'rooms of other Facilities are listed as adjacent room candidates').toEqual([]);
  });

  test('3. Exclude The Base Room From The Adjacent Room List', async ({ page }) => {
    const [base, adj] = await createComponentRooms(page, created, 2);

    await openCombineRoomFromList(page, base);
    const options = await adjacentRoomOptions(page, await addAdjacentRoomRow(page));

    expect(options, 'the candidate list should contain other rooms of the same Facility').toContain(adj.name);
    expect(options, 'the base room should not be an adjacent room candidate').not.toContain(base.name);
  });

  test('4. Prevent Selecting An Already Selected Room Again', async ({ page }) => {
    const [base, adjA, adjB] = await createComponentRooms(page, created, 3);

    await openCombineRoomFromList(page, base);
    await addAdjacentRoom(page, adjA.name);

    // add another adjacent room: the selected room is not a candidate any more, other rooms still are
    const options = await adjacentRoomOptions(page, await addAdjacentRoomRow(page));
    expect(options, 'a selected adjacent room should not be listed again').not.toContain(adjA.name);
    expect(options).toContain(adjB.name);
    expect(options).not.toContain(base.name);
  });

  test('5. Auto-Generate Combined Room Summary From Selected Rooms', async ({ page }) => {
    const rooms = await createComponentRooms(page, created, 3);
    const [base, adjA, adjB] = rooms;

    await openCombineRoomFromList(page, base);
    await addAdjacentRoom(page, adjA.name);
    await addAdjacentRoom(page, adjB.name);

    // compare with the values saved for each room (API)
    const actual = await Promise.all(rooms.map((r) => getRoom(page, r.id)));
    const summary = await readCombinedSummary(page);
    expect(summary.roomName, 'the combined room name should be generated automatically').toBe(`${base.name} + ${adjA.name} + ${adjB.name}`);
    expect(summary.squareFootage, 'the total area should be the sum of the room areas').toBe(actual.reduce((s, r) => s + r.floorArea, 0));
    expect(summary.maximumCapacity, 'the total capacity should be the sum of the room capacities').toBe(actual.reduce((s, r) => s + r.maximumCapacity, 0));
  });

  test('6. Manually Override Total Capacity Of Combined Room', async ({ page }) => {
    const [base, adj] = await createComponentRooms(page, created, 2);

    await openCombineRoomFromList(page, base);
    await addAdjacentRoom(page, adj.name);

    // record the calculated capacity, then change it to a custom value
    const auto = (await readCombinedSummary(page)).maximumCapacity;
    expect(auto).toBe(base.capacity + adj.capacity);
    const custom = COMBINE_DATA.customCapacity;
    expect(custom, 'the custom capacity must differ from the calculated value').not.toBe(auto);
    await combinedCapacityInput(page).fill(String(custom));
    await expect(combinedCapacityInput(page)).toHaveValue(String(custom));

    // Room Rate is required for saving (same rule as Add Room)
    await addRoomRate(page, ROOM_DATA.roomRate.days);
    const combined = await saveCombinedRoom(page, created, [base.name, adj.name]);

    // the custom capacity is saved
    expect((await getRoom(page, combined.id)).maximumCapacity, 'the custom capacity should be kept after saving').toBe(custom);
  });

  test('7. Remove An Adjacent Room And Update Summary', async ({ page }) => {
    const [base, adjA, adjB] = await createComponentRooms(page, created, 3);

    await openCombineRoomFromList(page, base);
    await addAdjacentRoom(page, adjA.name);
    const cardB = await addAdjacentRoom(page, adjB.name);
    const before = await readCombinedSummary(page);
    expect(before.squareFootage).toBe(base.squareFootage + adjA.squareFootage + adjB.squareFootage);
    expect(before.maximumCapacity).toBe(base.capacity + adjA.capacity + adjB.capacity);

    // remove one of the adjacent rooms
    await cardB.getByRole('button', { name: 'Delete adjacent room' }).click();
    await expect(adjacentRoomCards(page)).toHaveCount(1);

    // the Summary is recalculated
    await expect.poll(async () => (await readCombinedSummary(page)).roomName).toBe(`${base.name} + ${adjA.name}`);
    const after = await readCombinedSummary(page);
    expect(after.squareFootage, 'the total area should be recalculated after the removal').toBe(base.squareFootage + adjA.squareFootage);
    expect(after.maximumCapacity, 'the total capacity should be recalculated after the removal').toBe(base.capacity + adjA.capacity);
    await expect(roomsCombinedWithSection(page)).not.toContainText(adjB.name);
    await expect(combinedSummarySection(page)).not.toContainText(adjB.name);

    // the removed room is a candidate again
    const options = await adjacentRoomOptions(page, await addAdjacentRoomRow(page));
    expect(options, 'the removed adjacent room should be selectable again').toContain(adjB.name);
    expect(options).not.toContain(adjA.name);
  });

  // -------------------------------------------------------------------------
  // 2. Photo upload
  // Confirmed by the user (2026-10-05): the Combine Room page has no photo upload; 8 / 9 mean the upload when creating a component (single) Room.
  // Same upload component and helpers as 3 / 4 of Admin-Room-Management.
  // -------------------------------------------------------------------------

  test('8. Upload Room Photos Within Size Format And Count Limits', async ({ page }) => {
    // real images with the size suggested by the page (1002 x 400), as many as allowed
    const photos: UploadFile[] = [];
    for (let i = 0; i < ROOM_UPLOAD_LIMITS.maxPhotos; i++) {
      const mime = ROOM_UPLOAD_LIMITS.acceptedMimeTypes[i % ROOM_UPLOAD_LIMITS.acceptedMimeTypes.length];
      photos.push(await realImage(page, `combine-photo-${i + 1}`, mime));
    }
    // createRoomViaUi uploads them one by one and checks each one reaches S3, the counter shows N/4 and the thumbnail count is right
    const room = await createComponentRoom(page, created, { photos });

    // Confirmed system bug (BUG-1, see bug-reports/Admin-Room-Management-bugs.md, not worked around in the script):
    // photos uploaded when creating a Room are not saved (images is []). This test keeps failing until the bug is fixed.
    const data = await getRoom(page, room.id);
    expect(data.images.length, 'no more photos than the allowed maximum may be saved').toBeLessThanOrEqual(ROOM_UPLOAD_LIMITS.maxPhotos);
    expect(
      data.images,
      `[system bug BUG-1] ${photos.length} photos were uploaded when creating the component room, but ${data.images.length} images are saved`
    ).toHaveLength(photos.length);

    // the first photo is the Room Listing thumbnail
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    const thumb = roomRow(page, room.name).getByRole('img', { name: room.name }).first();
    await expect(thumb).toBeVisible();
    await expect(thumb).toHaveAttribute('src', new RegExp(escapeRegExp(data.images[0].uploadId)));
  });

  test('9. Reject Room Photos Exceeding Size Format Or Count Limits', async ({ page }) => {
    await openAddRoom(page);
    await expect(uploadCounter(page)).toHaveText(uploadCounterText(0));

    await test.step('file larger than the maximum size', async () => {
      const oversize = validImage('combine-oversize', 'image/jpeg', ROOM_UPLOAD_LIMITS.maxFileSizeMB * 1024 * 1024 + 1024);
      await uploadPhotos(page, [oversize]);
      await expectUploadRejected(page, 0);
    });

    await test.step('unsupported file format', async () => {
      const { name, mimeType } = ROOM_UPLOAD_LIMITS.unsupportedFile;
      expect(ROOM_UPLOAD_LIMITS.acceptedMimeTypes, 'unsupportedFile must not be an accepted format').not.toContain(mimeType);
      await uploadPhotos(page, [{ name, mimeType, buffer: tinyGif() }]);
      await expectUploadRejected(page, 0);
    });

    await test.step('more files than allowed', async () => {
      const max = ROOM_UPLOAD_LIMITS.maxPhotos;
      await uploadPhotos(page, Array.from({ length: max }, (_, i) => validImage(`combine-ok-${i + 1}`, 'image/png')));
      await expect(uploadCounter(page)).toHaveText(uploadCounterText(max));
      await uploadPhotos(page, [validImage('combine-extra', 'image/png')]);
      await expectUploadRejected(page, max);
    });
    // the error text is not confirmed: with ROOM_UPLOAD_ERROR_PATTERN set, expectUploadRejected also checks the message
    if (!ROOM_UPLOAD_LIMITS.rejectMessagePattern) {
      test.info().annotations.push({ type: 'note', description: 'ROOM_UPLOAD_ERROR_PATTERN is not set: only checks that the file is not added to the upload list' });
    }
  });

  // -------------------------------------------------------------------------
  // 3. Equipment (added on the Combine Room page, checked on the Combined Room details page after saving)
  // -------------------------------------------------------------------------

  test('10. Add Permanent Equipment To Combined Room', async ({ page }) => {
    const combined = await createCombinedRoom(page, created, { permanentEquipment: ROOM_DATA.permanentEquipment });

    await gotoRoomDetail(page, combined.id);
    await expect
      .poll(() => permanentEquipmentText(page), { timeout: PAGE_READY_TIMEOUT })
      .toContain(ROOM_DATA.permanentEquipment);
  });

  test('11. Add Add-On Equipment With Price To Combined Room', async ({ page }) => {
    const combined = await createCombinedRoom(page, created, { addOn: true });
    expect(combined.addOnName, 'the Facility should have at least one Add-On Equipment').toBeTruthy();

    await gotoRoomDetail(page, combined.id);
    const addOn = detailSection(page, 'Add-On Equipment');
    await expect(addOn).toContainText(combined.addOnName!);
    await expect(addOn).toContainText(ROOM_DATA.addOnPrice);
  });

  test('12. Remove Equipment From Combined Room', async ({ page }) => {
    const combined = await createCombinedRoom(page, created, { permanentEquipment: ROOM_DATA.permanentEquipment, addOn: true });
    // Real flow confirmed by the user: details page "Combined Room Management" -> Edit (top right) -> /rooms/combine/edit/{id}
    // (not the single-Room /rooms/edit/{id}: saving a Combined Room there is rejected by the backend with 409 type-mismatch)
    await gotoCombinedRoomEdit(page, combined.id, combined.base.name, combined.adjacent.name);
    const main = page.getByRole('main');
    await expect(main.getByRole('textbox', { name: 'Equipment Name *' })).toHaveValue(ROOM_DATA.permanentEquipment);

    await main.getByRole('button', { name: 'Delete equipment' }).first().click();
    await confirmIfShown(page);
    await main.getByRole('button', { name: 'Delete add-on equipment' }).first().click();
    await confirmIfShown(page);
    await expect(main.getByRole('textbox', { name: 'Equipment Name *' })).toHaveCount(0);
    await expect(main.getByRole('textbox', { name: 'Price (JPY) *' })).toHaveCount(0);
    await saveCombinedRoomEdit(page, combined.id);

    await gotoRoomDetail(page, combined.id);
    await expect(page.getByRole('main')).toContainText('Add-On Equipment');
    expect(await permanentEquipmentText(page), 'the permanent equipment should be removed').not.toContain(ROOM_DATA.permanentEquipment);
    await expect(detailSection(page, 'Add-On Equipment').getByText(combined.addOnName!), 'the add-on equipment should be removed').toHaveCount(0);
  });

  // -------------------------------------------------------------------------
  // 4. Room rates
  // -------------------------------------------------------------------------

  test('13. Create Room Rate For Combined Room', async ({ page }) => {
    const r = ROOM_DATA.roomRate;
    const [base, adj] = await createComponentRooms(page, created, 2);
    await openCombineRoomFromList(page, base);
    await addAdjacentRoom(page, adj.name);
    const minDuration = await addRoomRate(page, r.days);

    // the new rate is listed on the Combine page with the configured values
    const expectRate = async (row: ReturnType<typeof rateRows>) => {
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(r.daysLabel);
      await expect(row).toContainText(`${r.start} - ${r.end}`);
      await expect(row).toContainText(minDuration);
      // price shown as "1,000" (since 2026-12-18) or "1000"
      await expect(row).toContainText(priceText(r.price));
    };
    await expectRate(rateRows(page).filter({ hasText: r.name }));

    // after saving, the rate is also on the Combined Room details
    const combined = await saveCombinedRoom(page, created, [base.name, adj.name]);
    await gotoRoomDetail(page, combined.id);
    await expectRate(rateRows(page).filter({ hasText: r.name }));
  });

  // -------------------------------------------------------------------------
  // 5. View / 6. Edit / 7. Activate / 8. Deactivate / 9. Delete
  // Same entry as a user: search a component room name in Room Listing -> the Combined Room row (contains both component room names)
  // -------------------------------------------------------------------------

  test('14. View Existing Combined Room Details', async ({ page }) => {
    const combined = await createCombinedRoom(page, created, { permanentEquipment: ROOM_DATA.permanentEquipment });
    const { base, adjacent } = combined;

    // open the read-only details page by clicking the Combined Room row in the Listing
    // Confirmed (page snapshot 2026-10-07): the Combined Room details page is /rooms/combine/{id}, title "Combined Room Management",
    // showing Room Information (Base Room), Rooms Combined With, Summary of Combined Rooms, Adjacent Rooms, equipment, rates
    const row = await searchCombinedRow(page, base.name, adjacent.name);
    await row.getByRole('button', { name: 'Expand Row' }).first().click();
    await expect(page).toHaveURL(new RegExp(`/rooms/combine/${combined.id}$`), { timeout: PAGE_READY_TIMEOUT });
    const main = page.getByRole('main');
    await expect(main.getByText('Combined Room Management')).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
    await expect(main.getByText('Room Information')).toBeVisible();

    // component rooms and Summary (name / total area / total capacity match the API)
    await expect(main).toContainText('Rooms Combined With');
    await expect(main).toContainText(`${base.name} + ${adjacent.name}`);
    const data = await getRoom(page, combined.id);
    await expect(main).toContainText(new RegExp(`Total Square Footage\\s*${data.floorArea}\\s*sqft`));
    await expect(main).toContainText(new RegExp(`Total Maximum Capacity\\s*${data.maximumCapacity}(?!\\d)`));
    await expect(main).toContainText('Adjacent Rooms');
    await expect(main.getByRole('row').filter({ hasText: adjacent.name })).toHaveCount(1);
    // equipment, rates
    await expect.poll(() => permanentEquipmentText(page), { timeout: PAGE_READY_TIMEOUT }).toContain(ROOM_DATA.permanentEquipment);
    await expect(rateRows(page).filter({ hasText: ROOM_DATA.roomRate.name })).toHaveCount(1);

    // read-only mode: no editable inputs, only Edit / Delete
    await expect(main.getByRole('textbox')).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Edit' })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Delete' })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Save' })).toHaveCount(0);
  });

  test('15. Edit Existing Combined Room Configuration', async ({ page }) => {
    const combined = await createCombinedRoom(page, created);
    const { base, adjacent } = combined;
    const custom = COMBINE_DATA.customCapacity;
    expect(custom, 'the changed capacity must differ from the original total').not.toBe(base.capacity + adjacent.capacity);

    await gotoCombinedRoomEdit(page, combined.id, base.name, adjacent.name);
    await combinedCapacityInput(page).fill(String(custom));
    await expect(combinedCapacityInput(page)).toHaveValue(String(custom));
    await saveCombinedRoomEdit(page, combined.id);

    // the changed value is shown in the Combined Room record (API + Listing)
    await expect
      .poll(async () => (await getRoom(page, combined.id)).maximumCapacity, { timeout: PAGE_READY_TIMEOUT })
      .toBe(custom);
    const row = await searchCombinedRow(page, base.name, adjacent.name);
    // list cell texts run together (e.g. "Meeting room7350 sqft"): the capacity cell is located by its exact text
    await expect(row.getByText(String(custom), { exact: true })).toBeVisible();
  });

  test('16. Activate An Inactive Combined Room', async ({ page }) => {
    // Precondition: choosing Inactive on creation is blocked by BUG-4 (the API returns 201 but saves Active,
    // see bug-reports/Admin-Combine-Room-Management-bugs.md). This test verifies Activate,
    // so it creates an Active Combined Room with the defaults and deactivates it via the list "..." -> Deactivate (same flow as Test 17).
    const combined = await createCombinedRoom(page, created);
    const { base, adjacent } = combined;
    expect((await getRoom(page, combined.id)).status).toBe('active');

    const activeRow = await searchCombinedRow(page, base.name, adjacent.name);
    await openCombinedRowMenuItem(activeRow, page, 'Deactivate');
    await confirmCombinedStatusDialog(page, combined.id, 'Deactivate');
    await expect
      .poll(async () => (await getRoom(page, combined.id)).status, {
        message: 'precondition: the Combined Room should be inactive after deactivation',
        timeout: PAGE_READY_TIMEOUT,
      })
      .toBe('inactive');

    // test: activate the inactive Combined Room via the list "..." -> Activate
    const row = await searchCombinedRow(page, base.name, adjacent.name);
    await expect(row).toContainText('Inactive');
    await openCombinedRowMenuItem(row, page, 'Activate');
    await confirmCombinedStatusDialog(page, combined.id, 'Activate');

    await expect.poll(async () => (await getRoom(page, combined.id)).status, { timeout: PAGE_READY_TIMEOUT }).toBe('active');
    const after = await searchCombinedRow(page, base.name, adjacent.name);
    await expect(after).not.toContainText('Inactive');
    await expect(after).toContainText('Active');
  });

  test('17. Deactivate An Active Combined Room', async ({ page }) => {
    const combined = await createCombinedRoom(page, created);
    const { base, adjacent } = combined;
    expect((await getRoom(page, combined.id)).status).toBe('active');

    const row = await searchCombinedRow(page, base.name, adjacent.name);
    await openCombinedRowMenuItem(row, page, 'Deactivate');
    await confirmCombinedStatusDialog(page, combined.id, 'Deactivate');

    await expect.poll(async () => (await getRoom(page, combined.id)).status, { timeout: PAGE_READY_TIMEOUT }).toBe('inactive');
    await expect(await searchCombinedRow(page, base.name, adjacent.name)).toContainText('Inactive');
    // deactivating the Combined Room does not change the status of its component rooms
    expect((await getRoom(page, base.id)).status).toBe('active');
    expect((await getRoom(page, adjacent.id)).status).toBe('active');
  });

  // 18 / 20: same Active Booking rule as Admin-Room-Management 15 / 18 (backend 409
  // combookingas-resource-has-existing-bookings, popup "Unable to Deactivate Room" / "Unable to Delete Room").
  // The combined room is built in an ABO-bookable facility resolved at runtime (resolveAboFacility), booked and paid as
  // the ABO, and the booking is cancelled again in afterEach (cancelAboBookingsForRoom) before the rooms are deleted.
  test('18. Prevent Deactivation When Active Bookings Exist', async ({ page, browser }) => {
    const combined = await createBookableCombinedRoom(page, browser, created);
    expect((await getRoom(page, combined.id)).status).toBe('active');

    const row = await searchCombinedRow(page, combined.base.name, combined.adjacent.name);
    const write = page.waitForResponse(isRoomMutation(combined.id), { timeout: 15000 }).catch(() => null);
    await openCombinedRowMenuItem(row, page, 'Deactivate');
    await confirmIfAsked(page, 'Deactivate');

    await expectBlockedByActiveBooking(page, await write, ACTIVE_BOOKING.deactivateBlockedTitle);
    expect((await getRoom(page, combined.id)).status).toBe('active');
  });

  test('19. Delete A Combined Room', async ({ page }) => {
    const combined = await createCombinedRoom(page, created);
    const { base, adjacent } = combined;

    const row = await searchCombinedRow(page, base.name, adjacent.name);
    await openCombinedRowMenuItem(row, page, 'Delete');
    const confirm = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Confirm' }) });
    await expect(confirm).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
    const response = page.waitForResponse(isApi('DELETE', `/resources/${combined.id}`), { timeout: PAGE_READY_TIMEOUT });
    await confirm.getByRole('button', { name: 'Confirm' }).click();
    const res = await response;
    expect(res.ok() || res.status() === 504, `deleting the Combined Room failed: HTTP ${res.status()}`).toBeTruthy();

    // the Combined Room is deleted; the component rooms still exist
    await expect
      .poll(async () => (await page.request.get(`${API_BASE}/resources/${combined.id}`, { headers: API_HEADERS })).status(), {
        timeout: PAGE_READY_TIMEOUT,
      })
      .toBe(404);
    expect((await getRoom(page, base.id)).resourceId).toBe(base.id);
    expect((await getRoom(page, adjacent.id)).resourceId).toBe(adjacent.id);
    await gotoRoomList(page);
    await submitSearch(page, base.name);
    await expect(dataRows(page).filter({ hasText: base.name }).filter({ hasText: adjacent.name })).toHaveCount(0);
  });

  test('20. Prevent Deleting Combined Room When Active Bookings Exist', async ({ page, browser }) => {
    const combined = await createBookableCombinedRoom(page, browser, created);

    const row = await searchCombinedRow(page, combined.base.name, combined.adjacent.name);
    const del = page.waitForResponse(isApi('DELETE', `/resources/${combined.id}`), { timeout: 15000 }).catch(() => null);
    await openCombinedRowMenuItem(row, page, 'Delete');
    await confirmIfAsked(page, 'Delete');

    await expectBlockedByActiveBooking(page, await del, ACTIVE_BOOKING.deleteBlockedTitle);
    expect((await page.request.get(`${API_BASE}/resources/${combined.id}`, { headers: API_HEADERS })).status()).toBe(200);
    await expect(await searchCombinedRow(page, combined.base.name, combined.adjacent.name)).toHaveCount(1);
  });
});

/**
 * Test 18 / 20: combined room (2 component rooms, every day bookable) in an ABO-bookable Facility resolved at runtime
 * (resolveAboFacility: no fixed facility name; a temporary one is created and retired in afterEach when none qualifies),
 * then one paid ABO booking on the combined room (bookRoomOnAbo waits until the backend knows the booking).
 */
async function createBookableCombinedRoom(page: Page, browser: Browser, created: CreatedData): Promise<CombinedRoom> {
  const everyDay = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
  const facilityName = await resolveAboFacility(page, browser, created);
  const opts = { facilityName, rateDays: everyDay };
  const base = await createComponentRoom(page, created, { ...opts, ...COMBINE_DATA.rooms[0] });
  const adjacent = await createComponentRoom(page, created, { ...opts, ...COMBINE_DATA.rooms[1] });
  for (const r of [base, adjacent]) expect(r.facilityName, `component room ${r.name} must be created in ${facilityName}`).toBe(facilityName);
  await openCombineRoomFromList(page, base);
  await addAdjacentRoom(page, adjacent.name);
  await addRoomRate(page, everyDay);
  const combined = await saveCombinedRoom(page, created, [base.name, adjacent.name]);
  await bookRoomOnAbo(page, browser, created, combined);
  return { ...combined, base, adjacent };
}

// ---------------------------------------------------------------------------
// Helpers (used only in this file)
// ---------------------------------------------------------------------------

/** A Facility used by Test Case 2 */
interface TempFacility {
  id: string;
  name: string;
}

/**
 * Test Case 2: two different active Facilities, "create only what is missing":
 *   - >= 2 active Facilities: the 1st and the 2nd;
 *   - exactly 1: it is the base Facility, 1 temporary Facility is created as the other one;
 *   - 0: 2 temporary Facilities are created (base + other).
 * The list is read with the Admin session (GET /facilities?status=active, all pages); Facilities that the Add Room
 * dropdown does not offer are skipped, so rooms can really be created in both. Temporary Facilities are named
 * `${COMBINE_DATA.tempFacility.prefix}-{timestamp}-{n}`, pushed to `track` right after creation (so afterEach retires
 * them even if the test fails later) and the test waits until the Add Room dropdown lists them.
 */
async function ensureTwoFacilities(page: Page, track: TempFacility[]): Promise<{ base: TempFacility; other: TempFacility }> {
  const offered = await facilityDropdownOptions(page);
  const active = (await listActiveFacilities(page)).filter((f) => offered.includes(f.name));
  const chosen: TempFacility[] = active.slice(0, 2);
  const api = new AdminFacilityApi(page.request, ADMIN_ORIGIN);
  const t = COMBINE_DATA.tempFacility;
  while (chosen.length < 2) {
    const name = `${t.prefix}-${Date.now()}-${chosen.length + 1}`;
    const res = await api.create({
      name,
      description: t.description,
      contactNo: t.contactNo,
      address: { ...t.address },
      operationHours: t.operationHours.map((h) => ({ ...h, days: [...h.days] })),
      facilityMap: t.facilityMap,
    });
    if (!res.ok) throw new Error(`creating temporary Facility ${name} failed: ${res.detail}`);
    const f = { id: res.facilityId, name };
    track.push(f);
    chosen.push(f);
  }
  // newly created Facilities must be selectable in Add Room before rooms are created in them
  for (const f of track) {
    await expect
      .poll(async () => (await facilityDropdownOptions(page)).includes(f.name), {
        message: `temporary Facility ${f.name} should appear in the Add Room Facility dropdown`,
        timeout: PAGE_READY_TIMEOUT,
        intervals: [2000, 5000],
      })
      .toBe(true);
  }
  await test.info().attach('TC2 facilities', {
    body: JSON.stringify({ activeOffered: active.map((f) => f.name), base: chosen[0], other: chosen[1], created: track }, null, 2),
    contentType: 'text/plain',
  });
  return { base: chosen[0], other: chosen[1] };
}

/** Active Facilities (Admin API, every page of GET /facilities?status=active) */
async function listActiveFacilities(page: Page): Promise<TempFacility[]> {
  const out: TempFacility[] = [];
  let next: string | undefined;
  for (let i = 0; i < 20; i++) {
    const url = `${API_BASE}/facilities?status=active&limit=100${next ? `&next=${encodeURIComponent(next)}` : ''}`;
    const res = await page.request.get(url, { headers: API_HEADERS });
    if (!res.ok()) throw new Error(`GET /facilities failed: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`);
    const body = await res.json();
    const rows: { facilityId: string; name: string; status: string }[] = body.data?.facilities ?? [];
    out.push(...rows.filter((f) => f.status === 'active').map((f) => ({ id: f.facilityId, name: f.name })));
    next = body.pagination?.next || undefined;
    if (!next || rows.length === 0) break;
  }
  return out;
}

/** Names offered by the Facility dropdown of the Add Room page (the dropdown is opened and closed, nothing is saved) */
async function facilityDropdownOptions(page: Page): Promise<string[]> {
  await openAddRoom(page);
  const main = page.getByRole('main');
  const textbox = main.getByRole('textbox', { name: 'Facility', exact: true });
  await textbox.click();
  const wrapper = page.getByTestId('dropdown-wrapper-test-id').filter({ has: page.getByRole('textbox', { name: 'Facility', exact: true }) }).first();
  const options = wrapper.getByRole('option').or(wrapper.getByRole('listitem'));
  await expect(options.first(), 'the Add Room Facility dropdown shows no option').toBeVisible();
  const names = (await options.allInnerTexts()).map((s) => s.trim()).filter(Boolean);
  await textbox.click(); // close
  return names;
}

type ComponentRoom = CreatedRoom & { capacity: number; squareFootage: number };

/** Create one component Room (name prefix AUTO-ROOM-CMB-); the result includes capacity / area for the totals */
async function createComponentRoom(page: Page, created: CreatedData, opts: RoomOptions = {}): Promise<ComponentRoom> {
  const room = await createRoomViaUi(page, created, { nameLabel: COMBINE_DATA.roomLabel, ...opts });
  return {
    ...room,
    capacity: opts.capacity ?? ROOM_DATA.room.capacity,
    squareFootage: opts.squareFootage ?? ROOM_DATA.room.squareFootage,
  };
}

/** Create n component Rooms; with no facilityName they all get the first Facility of the dropdown (same Facility, required to combine) */
async function createComponentRooms(page: Page, created: CreatedData, n: number, facilityName?: string): Promise<ComponentRoom[]> {
  const rooms: ComponentRoom[] = [];
  for (let i = 0; i < n; i++) {
    const spec = COMBINE_DATA.rooms[i % COMBINE_DATA.rooms.length];
    rooms.push(await createComponentRoom(page, created, { capacity: spec.capacity, squareFootage: spec.squareFootage, facilityName }));
  }
  return rooms;
}

interface CombinedRoomOptions {
  permanentEquipment?: string;
  /** Add one Add-On Equipment (first item of the dropdown), price ROOM_DATA.addOnPrice */
  addOn?: boolean;
  /** Room Status in the Summary (confirmed dropdown with Active / Inactive) */
  status?: 'Active' | 'Inactive';
}

type CombinedRoom = RoomRef & { addOnName?: string; base: ComponentRoom; adjacent: ComponentRoom };

/**
 * Create a Combined Room (2 component Rooms) on the Combine Room page; equipment / status can be set at the same time.
 * The equipment area of the Combine page uses the same buttons and fields as Add Room (confirmed: "+ Add Permanent Equipment" /
 * "+ Add Equipment"), so addPermanentEquipment / addAddOnEquipment are reused.
 */
async function createCombinedRoom(page: Page, created: CreatedData, opts: CombinedRoomOptions = {}): Promise<CombinedRoom> {
  // an Add-On needs a facility with Active Add-On Equipment (found, or a temporary equipment is created and cleaned up)
  const facilityName = opts.addOn ? await ensureAddOnFacility(page, created) : undefined;
  const [base, adjacent] = await createComponentRooms(page, created, 2, facilityName);
  await openCombineRoomFromList(page, base);
  await addAdjacentRoom(page, adjacent.name);
  if (opts.status) await selectSummaryStatus(page, opts.status);
  if (opts.permanentEquipment) await addPermanentEquipment(page, opts.permanentEquipment);
  const addOnName = opts.addOn ? await addAddOnEquipment(page, ROOM_DATA.addOnPrice) : undefined;
  await addRoomRate(page, ROOM_DATA.roomRate.days);
  const combined = await saveCombinedRoom(page, created, [base.name, adjacent.name]);
  return { ...combined, addOnName, base, adjacent };
}

/**
 * Room Status dropdown in Summary of Combined Rooms.
 * Confirmed by the page snapshot of 2026-10-07: the textbox has no id / name ("input#dropdown-room-status" does not exist),
 * the structure is [label "Room Status"] + [button "Dropdown" > textbox], so it is located through the innermost container of the label.
 */
async function selectSummaryStatus(page: Page, status: 'Active' | 'Inactive'): Promise<void> {
  const summary = combinedSummarySection(page);
  // new domain 2026-10-19: the label reads "Room Status *", an exact match fails, so a regular expression is used
  const field = summary
    .locator('div')
    .filter({ has: page.getByText(/Room Status/) })
    .filter({ has: page.getByRole('textbox') })
    .last();
  const box = field.getByRole('textbox');
  await box.click();
  await summary.getByRole('option', { name: status, exact: true }).click();
  await expect(box).toHaveValue(status);
}

/** Click Confirm when a confirmation dialog (Cancel / Confirm) appears on removing equipment; otherwise continue */
async function confirmIfShown(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Confirm' }) });
  if (await dialog.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false)) {
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog).toBeHidden();
  }
}

/**
 * Open the Combined Room edit page (flow confirmed manually by the user on 2026-10-07):
 * details page "Combined Room Management" -> Edit (top right) -> /rooms/combine/edit/{id}
 */
async function gotoCombinedRoomEdit(page: Page, id: string, baseName: string, adjacentName: string): Promise<void> {
  // first confirm with the API that the ID is a Combined Room (tells "wrong ID" apart from "wrong navigation")
  const room = await getRoom(page, id);
  expect(
    room.type,
    `the ID ${id} is not a Combined Room (type=${room.type}, name=${roomNames(room).join(' + ')})`
  ).toBe('combined-room');
  // Same as the manual steps (confirmed by the user 2026-10-07): search a component room in Room Listing -> "..." of the Combined Room row -> Edit.
  // With page.goto(/rooms/{id}) the details page is shown as a single Room and Edit goes to /rooms/edit/{id}.
  const combinedRow = await searchCombinedRow(page, baseName, adjacentName);
  await openCombinedRowMenuItem(combinedRow, page, 'Edit');
  await expect(page).toHaveURL(new RegExp(`/rooms/combine/edit/${id}`), { timeout: PAGE_READY_TIMEOUT });
  await expect(page.getByRole('main').getByRole('button', { name: 'Save' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  // wait until the edit page has loaded the existing data (Summary block of the combined room)
  await expect(combinedSummarySection(page)).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

/**
 * Search a component room name in Room Listing and return the matching Combined Room row.
 * The row lists both component names ("+" and the names are separate elements, a "+" regex does not match; page snapshot 2026-10-07),
 * so the row is located by both names appearing together.
 */
async function searchCombinedRow(page: Page, baseName: string, adjacentName: string): Promise<Locator> {
  await gotoRoomList(page);
  const row = dataRows(page).filter({ hasText: baseName }).filter({ hasText: adjacentName });
  // a Combined Room just created / changed sometimes does not appear at once; click Search again to retry
  await expect(async () => {
    await submitSearch(page, baseName);
    await expect(row, `after searching ${baseName}, 1 Combined Room row (${baseName} + ${adjacentName}) should be listed`).toHaveCount(1, {
      timeout: 10000,
    });
  }).toPass({ timeout: PAGE_READY_TIMEOUT });
  return row;
}

/** "..." menu of a Combined Room row (same menu structure as openRowMenuItem of a single Room) */
async function openCombinedRowMenuItem(row: Locator, page: Page, item: RowMenuItem): Promise<void> {
  await row.getByRole('button', { name: '...' }).click();
  await clickRowMenuItem(page, item);
}

/**
 * Confirm the Activate / Deactivate dialog of a Combined Room.
 * The dialog title was not confirmed for Combined Rooms; it uses the single-Room rule "Activate Room" / "Deactivate Room" (case-sensitive).
 * An occasional 504 from the QA gateway does not fail directly: the caller polls the API for the status.
 */
async function confirmCombinedStatusDialog(page: Page, id: string, action: 'Activate' | 'Deactivate'): Promise<void> {
  const dialog = page.getByRole('dialog').filter({ hasText: new RegExp(`(^|[^a-z])${action}\\b`) });
  await expect(dialog.getByRole('button', { name: 'Confirm' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  // same as saveCombinedRoomEdit: write requests whose path contains /resources/{id} (the Combined Room API path was not confirmed separately)
  const response = page.waitForResponse(
    (r) => r.request().method() !== 'GET' && new URL(r.url()).pathname.includes(`/combookingas/v1/resources/${id}`),
    { timeout: PAGE_READY_TIMEOUT }
  );
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  const res = await response;
  if (res.status() === 504) {
    test.info().annotations.push({ type: 'warning', description: `${action} Combined Room ${id} returned HTTP 504, the status is confirmed through the API` });
    return;
  }
  expect(res.ok(), `${action} Combined Room failed: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`).toBeTruthy();
  await expect(dialog).toBeHidden();
}

/**
 * Click Save on the Combined Room edit page and confirm it was saved.
 * Only write requests to this resource count; an occasional 504 does not fail directly, the caller checks the details page (same as saveRoomEdit).
 */
async function saveCombinedRoomEdit(page: Page, id: string): Promise<void> {
  const save = page.getByRole('main').getByRole('button', { name: 'Save' });
  await expect(save).toBeEnabled();
  const response = page.waitForResponse(
    (r) => r.request().method() !== 'GET' && new URL(r.url()).pathname.includes(`/combookingas/v1/resources/${id}`),
    { timeout: PAGE_READY_TIMEOUT }
  );
  await save.click();
  const res = await response;
  if (res.status() === 504) {
    test.info().annotations.push({ type: 'warning', description: `saving Combined Room ${id} returned HTTP 504, the result is confirmed on the details page` });
    return;
  }
  expect(res.ok(), `saving Combined Room ${id} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`).toBeTruthy();
  await expect(page).not.toHaveURL(/\/rooms\/combine\/edit\//, { timeout: PAGE_READY_TIMEOUT });
}
