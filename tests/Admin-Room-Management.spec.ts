import { test, expect } from '@playwright/test';
import {
  ROOM_DATA,
  RATE_DAYS,
  ROOM_UPLOAD_LIMITS,
  ACTIVE_BOOKING,
} from './data/room.data';

/**
 * 测试目标: Admin Portal - 1.1 Admin Room Management(18 个测试用例)
 *
 * 登录: 复用 chromium-admin 项目的 storageState(tests/admin.setup.ts);Test Case 15 / 18 的
 *       Booking 在 ABO Portal(NGCOM)创建,复用 utils/ngcomLogin.ts。本文件不包含任何账号/密码。
 * 选择器: 来自 2026-10-01 对 QA 环境页面的只读探测(英文界面 /en-us/):
 *   - 列表: /en-us/affiliate/booking?tab=rooms,搜索框 "Search by room name",行菜单 "..." 中有
 *           Edit / Deactivate(或 Activate) / Combine Room / Delete
 *   - 详情(只读): /rooms/{id};编辑: /rooms/edit/{id};组合: /rooms/combine/add/{id}
 *   - 确认弹窗: "Deactivate Room" / "Delete Room"(Cancel / Confirm)
 *   - Room Rate 抽屉: 选 Public Holiday 后其余日期被禁用,选任一日期后 Public Holiday 被禁用
 * 测试数据: 每个用例通过 UI 创建 AUTO-ROOM- 前缀的 Room(Facility: ROOM_DATA.facilityName),
 *          afterEach 中通过 API 删除(先删 Combined Room,再删单个 Room),不修改任何现有数据。
 * Helper 说明: 共用 helper(API / 列表 / 表单 / Room Rate / 上传 / 状态弹窗 / Active Booking 等)
 *          位于 tests/helpers/room.helpers.ts,与 tests/Admin-Combine-Room-Management.spec.ts 共用。
 *          EVN-64 / EVN-141 中的同类 helper 仍为各自文件内私有函数,未改动。
 */

// 共用 helper 已移至 tests/helpers/room.helpers.ts(Combine Room spec 也复用)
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
  dayLabel,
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
    await expect(row).toContainText(ROOM_DATA.facilityName);
    await expect(row).toContainText(ROOM_DATA.room.roomType);
    await expect(row).toContainText(String(ROOM_DATA.room.capacity));
    await expect(row).toContainText('Active');

    const data = await getRoom(page, room.id);
    expect(data.status).toBe('active');
    expect(data.maximumCapacity).toBe(ROOM_DATA.room.capacity);
    expect(data.floorArea).toBe(ROOM_DATA.room.squareFootage);
  });

  test('3. Upload Room Photos Within Size Format And Count Limits', async ({ page }) => {
    // 使用页面建议尺寸(1002 x 400)的真实图片,而不是 1x1 像素的占位图
    const photos: UploadFile[] = [];
    for (let i = 0; i < ROOM_UPLOAD_LIMITS.maxPhotos; i++) {
      const mime = ROOM_UPLOAD_LIMITS.acceptedMimeTypes[i % ROOM_UPLOAD_LIMITS.acceptedMimeTypes.length];
      photos.push(await realImage(page, `room-photo-${i + 1}`, mime));
    }

    // 记录新建 Room 时前端提交的 venue.images,用于失败时对比(证据附件)
    let submittedImages: unknown = '(未捕获到 POST /resources 请求)';
    page.on('request', (req) => {
      if (req.method() !== 'POST' || !new URL(req.url()).pathname.endsWith('/combookingas/v1/resources')) return;
      try {
        submittedImages = JSON.parse(req.postData() ?? '{}').venue?.images;
      } catch {
        submittedImages = (req.postData() ?? '').slice(0, 500);
      }
    });
    const room = await createRoomViaUi(page, created, { photos });

    // 已确认系统 bug(不在脚本中绕过,2026-10-02 与用户手动操作一致):
    //   新建 Room 时上传的照片不会被保存。照片已成功上传到 S3(PUT 200),前端 POST /resources 的
    //   venue.images 中也带上了全部 uploadId,后端返回 201,但 GET /resources/{id} 的 images 为 []。
    //   同一个 Room 在 Edit 页面上传照片并保存后,images 能正常保存并在详情页显示。
    //   本用例在 bug 修复前保持失败。
    const data = await getRoom(page, room.id);
    await test.info().attach('create-room-images', {
      body: JSON.stringify({ submittedImages, savedImages: data.images }, null, 2),
      contentType: 'application/json',
    });
    expect(
      data.images,
      `[系统 bug] 新建 Room 时上传了 ${photos.length} 张照片(已提交给后端),但保存后 images 为 ${data.images.length} 张`
    ).toHaveLength(photos.length);

    // 第一张照片作为 Room Listing 缩略图: 行内 img 指向 images[0]
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    const thumb = roomRow(page, room.name).getByRole('img', { name: room.name }).first();
    await expect(thumb).toBeVisible();
    await expect(thumb).toHaveAttribute('src', new RegExp(escapeRegExp(data.images[0].uploadId)));
  });

  test('4. Reject Room Photos Exceeding Size Format Or Count Limits', async ({ page }) => {
    await openAddRoom(page);
    await expect(uploadCounter(page)).toHaveText(uploadCounterText(0));

    await test.step('不支持的文件格式', async () => {
      const { name, mimeType } = ROOM_UPLOAD_LIMITS.unsupportedFile;
      expect(ROOM_UPLOAD_LIMITS.acceptedMimeTypes, 'unsupportedFile 必须不在允许格式内').not.toContain(mimeType);
      await uploadPhotos(page, [{ name, mimeType, buffer: tinyGif() }]);
      await expectUploadRejected(page, 0);
    });

    await test.step('超过允许的文件大小', async () => {
      const oversize = validImage('room-oversize', 'image/jpeg', ROOM_UPLOAD_LIMITS.maxFileSizeMB * 1024 * 1024 + 1024);
      await uploadPhotos(page, [oversize]);
      await expectUploadRejected(page, 0);
    });

    await test.step('超过允许的照片数量', async () => {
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
    expect(room.addOnName, 'Facility 下应至少有一个可选的 Add-On Equipment').toBeTruthy();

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
    // 删光后 Add-On 表格可能不显示,用 count=0 判断(表格不存在也成立)
    await expect(detailSection(page, 'Add-On Equipment').getByText(room.addOnName!)).toHaveCount(0);
  });

  test('8. Create Room Rate For Room', async ({ page }) => {
    const name = uniqueName('RATE');
    const r = ROOM_DATA.roomRate;
    await openAddRoom(page);
    await fillRoomInformation(page, name);
    await addRoomRate(page, r.days);

    // 新建的 Room Rate 出现在 Rate List 中
    const rateRow = rateRows(page).filter({ hasText: r.name });
    await expect(rateRow).toHaveCount(1);
    await expect(rateRow).toContainText(r.daysLabel);
    await expect(rateRow).toContainText(`${r.start} - ${r.end}`);
    await expect(rateRow).toContainText(r.price);

    // 保存后 Room 详情中同样存在该 Room Rate
    const room = await saveNewRoom(page, created, name);
    await gotoRoomDetail(page, room.id);
    const savedRow = rateRows(page).filter({ hasText: r.name });
    await expect(savedRow).toContainText(r.daysLabel);
    await expect(savedRow).toContainText(`${r.start} - ${r.end}`);
    await expect(savedRow).toContainText(r.price);
  });

  test('9. Restrict Simultaneous Selection Of Public Holiday And Individual Days', async ({ page }) => {
    await openAddRoom(page);
    const drawer = await openRoomRateDrawer(page);
    const daysBox = drawer.getByRole('textbox', { name: 'Select Available Days' });
    await daysBox.click();
    const individual = RATE_DAYS.filter((d) => d !== 'Public Holiday');

    await test.step('选择 Public Holiday 后不能再选择单独的日期', async () => {
      await dayLabel(drawer, 'Public Holiday').click();
      await expect(dayCheckbox(drawer, 'Public Holiday')).toBeChecked();
      for (const d of individual) await expect(dayCheckbox(drawer, d)).toBeDisabled();
      // 取消 Public Holiday,恢复可选
      await dayLabel(drawer, 'Public Holiday').click();
      for (const d of individual) await expect(dayCheckbox(drawer, d)).toBeEnabled();
    });

    await test.step('选择单独日期后不能再选择 Public Holiday', async () => {
      await dayLabel(drawer, 'Monday').click();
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

    // 从 Listing 点击 Room 进入只读详情页
    await roomRow(page, room.name).getByRole('button', { name: 'Expand Row' }).first().click();
    await expect(page).toHaveURL(new RegExp(`/rooms/${room.id}$`), { timeout: PAGE_READY_TIMEOUT });
    const main = page.getByRole('main');
    await expect(main.getByText('Room Information')).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
    await expect(main).toContainText(room.name);
    await expect(main).toContainText(ROOM_DATA.facilityName);
    await expect(main).toContainText(ROOM_DATA.room.roomType);
    // 已确认系统 bug(不在脚本中绕过):Add Room 时 Room Layout 选择 Conference(下拉框回显已确认为 Conference),
    // 且前端 POST /resources 请求体中为 venue.layout=["Conference"](2026-10-02 抓包确认),
    // 但保存后详情页显示 "Room Layout: Theater"。用 soft 断言,让其余检查继续执行,本用例在 bug 修复前保持失败。
    await expect
      .soft(main, `[系统 bug] 创建时选择的 Room Layout 为 ${ROOM_DATA.room.layout},详情页显示的 Layout 与之不一致`)
      .toContainText(new RegExp(`Room Layout\\s*${escapeRegExp(ROOM_DATA.room.layout)}`));
    await expect(main).toContainText(ROOM_DATA.room.description);
    await expect.poll(() => permanentEquipmentText(page), { timeout: PAGE_READY_TIMEOUT }).toContain(ROOM_DATA.permanentEquipment);
    await expect(rateRows(page).filter({ hasText: ROOM_DATA.roomRate.name })).toHaveCount(1);

    // 只读模式: 没有可编辑的输入框,只有 Edit / Delete 入口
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

    // 修改后的值显示在 Room 记录中(Listing + 详情 + API)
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
    // Confluence: 属于 Active Combined Room 的 Room 也可以被 Deactivate,不应用任何限制规则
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
    // 功能尚未部署: 没有开关,功能上线前预计失败

    // 1) 找到/选择一个存在 Active Booking 的 Room
    const room = await ensureRoomWithActiveBooking(page, browser, created);
    expect((await getRoom(page, room.id)).status).toBe('active');

    // 2) 尝试 Deactivate
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    const patch = page.waitForResponse(isRoomMutation(room.id), { timeout: 15000 }).catch(() => null);
    await openRowMenuItem(page, room.name, 'Deactivate');
    await confirmIfAsked(page, 'Deactivate Room');

    // 3) 验证无法 Deactivate + 4) 验证 UI / Error 行为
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
    expect(res.ok(), `删除 Room 失败: HTTP ${res.status()}`).toBeTruthy();

    // 该 Room 不再出现在 Room Listing 中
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

    // 设计稿: "Unable to Delete Room" 弹窗,并通过 "View Rooms" 跳转到相关 Room
    const blocked = page.getByRole('dialog').filter({ hasText: 'Unable to Delete Room' });
    await expect(blocked).toBeVisible();
    const res = await del;
    if (res) expect(res.status(), '属于 Combined Room 的 Room 删除应被后端拒绝').toBeGreaterThanOrEqual(400);
    expect((await page.request.get(`${API_BASE}/resources/${base.id}`, { headers: API_HEADERS })).status()).toBe(200);

    const urlBefore = page.url();
    await blocked.getByRole('button', { name: 'View Rooms' }).click();
    await expect(blocked).toBeHidden();
    // 跳转后应能看到相关的 Room(Combined Room 行中包含被删除的 Room 名称)
    await test.info().attach('view-rooms-navigation', { body: `${urlBefore} -> ${page.url()}`, contentType: 'text/plain' });
    await expect(page.getByText(base.name).first()).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
    await expect(page.getByText(adjacent.name).first()).toBeVisible();
  });

  test('18. Prevent Room Deletion When Active Bookings Exist', async ({ page, browser }) => {
    // 功能尚未部署: 没有开关,功能上线前预计失败

    // 1) 找到/选择一个存在 Active Booking 的 Room
    const room = await ensureRoomWithActiveBooking(page, browser, created);

    // 2) 尝试 Delete
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    const del = page.waitForResponse(isApi('DELETE', `/resources/${room.id}`), { timeout: 15000 }).catch(() => null);
    await openRowMenuItem(page, room.name, 'Delete');
    await confirmIfAsked(page, 'Delete Room');

    // 3) 验证无法 Delete + 4) 验证 UI / Error 行为
    await expectBlockedByActiveBooking(page, await del, ACTIVE_BOOKING.deleteBlockedTitle);
    expect((await page.request.get(`${API_BASE}/resources/${room.id}`, { headers: API_HEADERS })).status()).toBe(200);
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    await expect(roomRow(page, room.name).first()).toBeVisible();
  });
});
