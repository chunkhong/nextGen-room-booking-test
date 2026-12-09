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
} from './helpers/room.helpers';
import { cleanupResources } from './helpers/cleanup';

/**
 * 测试目标: Admin Portal - Combine Room Management(Jira EVN-281 / EVN-279,20 个测试用例)
 *
 * 登录: 复用 chromium-admin 项目的 storageState(tests/admin.setup.ts)。本文件不包含任何账号/密码。
 * Helper: 复用 tests/helpers/room.helpers.ts(与 Admin-Room-Management.spec.ts 共用)。
 * 页面流程(2026-10-05 对 QA 环境只读探测确认):
 *   Rooms 列表 "..." -> Combine Room -> /rooms/combine/add/{baseId}
 *   -> "+ Add Adjacent Room" -> 选择 Adjacent Room -> Rooms Combined With / Summary of Combined Rooms 自动生成
 *   -> 设备 / Room Rate -> Save。Combined Room 的详情 / 编辑使用与单个 Room 相同的 /rooms/{id}、/rooms/edit/{id}。
 * 测试数据: 每个用例通过 UI 在 ROOM_DATA.facilityName 下创建 AUTO-ROOM-CMB- 前缀的单个 Room 作为组成 Room,
 *          afterEach 中通过 API 删除(先删 Combined Room,再删单个 Room)并用 GET 确认;删不掉的标 "CLEANUP NEEDED"。
 *          beforeAll 先删除上次中断运行留下的 AUTO-ROOM-CMB- 数据。不修改任何现有数据。
 */

test.describe('Admin Combine Room Management (EVN-281 / EVN-279)', () => {
  test.describe.configure({ timeout: 10 * 60 * 1000 });

  let created: CreatedData;

  // 清理以前被中断的运行遗留的测试数据:只删除本 spec 自动创建的 AUTO-ROOM-CMB- Room,
  // 以及包含这些 Room 的 Combined Room(先删 Combined,再删单个 Room);每个删除都用 GET 确认,删不掉的标 CLEANUP NEEDED
  test.beforeAll(async ({ request }) => {
    const prefix = `${ROOM_DATA.prefix}-${COMBINE_DATA.roomLabel}-`;
    const res = await request.get(`${API_BASE}/resources?limit=100`, { headers: API_HEADERS });
    if (!res.ok()) {
      console.log(`[Combine Room] leftover check skipped: GET /resources -> HTTP ${res.status()}`);
      return;
    }
    const all: RoomData[] = (await res.json()).data?.resources ?? [];
    // 新接口没有 venueNames:单个 Room 看 name,Combined Room 通过 venueIds 换算成组成 Room 名称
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
  });

  test.afterEach(async ({ page, browser }) => {
    // Test 18 / 20 first: cancel the ABO booking on the combined room (an active booking blocks deleting it)
    for (const roomId of created.aboBookingRoomIds ?? []) await cancelAboBookingsForRoom(browser, roomId);
    // 先删 Combined Room,再删单个 Room;每个删除都用 GET 确认(404),删不掉的标 CLEANUP NEEDED
    await cleanupResources('Combine Room', page.request, API_BASE, API_HEADERS, [
      ...created.combinedIds.map((id) => ({ path: `/resources/${id}`, label: `Combined Room ${id}` })),
      ...created.roomIds.map((id) => ({ path: `/resources/${id}`, label: `Room ${id}` })),
    ]);
  });

  // -------------------------------------------------------------------------
  // 1. 添加相邻房间
  // -------------------------------------------------------------------------

  test('1. Add One Or More Adjacent Rooms To A Base Room', async ({ page }) => {
    const [base, adjA, adjB] = await createComponentRooms(page, created, 3);

    await openCombineRoomFromList(page, base);
    const cardA = await addAdjacentRoom(page, adjA.name);
    const cardB = await addAdjacentRoom(page, adjB.name);

    // 每个选择的相邻房间都被添加
    await expect(adjacentRoomCards(page)).toHaveCount(2);
    // 行内显示所选房间的详细信息(容量 / 布局)。
    // 页面文字为 "Maximum Capacity:20Room Layout:Theater"(数字后紧跟 "Room",没有空格,不能用 \b)
    for (const [card, adj] of [[cardA, adjA], [cardB, adjB]] as const) {
      await expect(card).toContainText(new RegExp(`Maximum Capacity:\\s*${adj.capacity}(?!\\d)`));
      // 已确认系统 bug(BUG-2,见 bug-reports/Admin-Room-Management-bugs.md,不在脚本中绕过):
      // 新建 Room 时选择的 Room Layout(Conference)未被保存,任何页面都显示默认值 Theater。
      // 用 soft 断言让其余检查继续执行;bug 修复前本用例保持失败。
      await expect
        .soft(card, `[系统 bug BUG-2] 相邻房间 ${adj.name} 创建时 Room Layout 为 ${ROOM_DATA.room.layout},组合页面显示的 Layout 与之不一致`)
        .toContainText(new RegExp(`Room Layout:\\s*${ROOM_DATA.room.layout}`));
    }

    // "Rooms Combined With" 中显示每个相邻房间的名称 / 面积 / 容量
    const combinedWith = roomsCombinedWithSection(page);
    for (const adj of [adjA, adjB]) {
      await expect(combinedWith).toContainText(adj.name);
      await expect(combinedWith).toContainText(String(adj.squareFootage));
      await expect(combinedWith).toContainText(String(adj.capacity));
    }
    await expect(combinedWith).not.toContainText(base.name);
  });

  test('2. Restrict Adjacent Room List To The Same Facility', async ({ page }) => {
    const [base, sameFacility] = await createComponentRooms(page, created, 2);
    const other = await createComponentRoom(page, created, { facilityName: COMBINE_DATA.otherFacilityName });

    await openCombineRoomFromList(page, base);
    const options = await adjacentRoomOptions(page, await addAdjacentRoomRow(page));

    // 同一 Facility 的房间可以被选择
    expect(options).toContain(sameFacility.name);
    // 其他 Facility 的房间不出现:先用本用例新建的 Room 校验,再用 API 校验全部候选
    expect(options, `其他 Facility(${COMBINE_DATA.otherFacilityName})的房间不应出现`).not.toContain(other.name);
    const all = await listRooms(page);
    const baseFacilityId = all.find((r) => r.resourceId === base.id)?.facilityId;
    expect(baseFacilityId, '未能通过 API 找到基础房间的 Facility').toBeTruthy();
    const outsiders = options.filter((name) => {
      const rooms = all.filter((r) => r.type === 'single-room' && roomNames(r).includes(name));
      return rooms.length > 0 && rooms.every((r) => r.facilityId !== baseFacilityId);
    });
    expect(outsiders, '相邻房间候选中出现了其他 Facility 的房间').toEqual([]);
  });

  test('3. Exclude The Base Room From The Adjacent Room List', async ({ page }) => {
    const [base, adj] = await createComponentRooms(page, created, 2);

    await openCombineRoomFromList(page, base);
    const options = await adjacentRoomOptions(page, await addAdjacentRoomRow(page));

    expect(options, '候选列表应包含同一 Facility 的其他房间').toContain(adj.name);
    expect(options, '基础房间不应出现在相邻房间候选中').not.toContain(base.name);
  });

  test('4. Prevent Selecting An Already Selected Room Again', async ({ page }) => {
    const [base, adjA, adjB] = await createComponentRooms(page, created, 3);

    await openCombineRoomFromList(page, base);
    await addAdjacentRoom(page, adjA.name);

    // 再次添加相邻房间: 已选择的房间不在候选中,其他房间仍可选
    const options = await adjacentRoomOptions(page, await addAdjacentRoomRow(page));
    expect(options, '已选择的相邻房间不应再次出现在候选中').not.toContain(adjA.name);
    expect(options).toContain(adjB.name);
    expect(options).not.toContain(base.name);
  });

  test('5. Auto-Generate Combined Room Summary From Selected Rooms', async ({ page }) => {
    const rooms = await createComponentRooms(page, created, 3);
    const [base, adjA, adjB] = rooms;

    await openCombineRoomFromList(page, base);
    await addAdjacentRoom(page, adjA.name);
    await addAdjacentRoom(page, adjB.name);

    // 与各房间原本保存的值(API)比较
    const actual = await Promise.all(rooms.map((r) => getRoom(page, r.id)));
    const summary = await readCombinedSummary(page);
    expect(summary.roomName, '组合房间名称应自动生成').toBe(`${base.name} + ${adjA.name} + ${adjB.name}`);
    expect(summary.squareFootage, '总面积应为各房间面积之和').toBe(actual.reduce((s, r) => s + r.floorArea, 0));
    expect(summary.maximumCapacity, '总容量应为各房间容量之和').toBe(actual.reduce((s, r) => s + r.maximumCapacity, 0));
  });

  test('6. Manually Override Total Capacity Of Combined Room', async ({ page }) => {
    const [base, adj] = await createComponentRooms(page, created, 2);

    await openCombineRoomFromList(page, base);
    await addAdjacentRoom(page, adj.name);

    // 记录自动计算的容量,改为自定义值
    const auto = (await readCombinedSummary(page)).maximumCapacity;
    expect(auto).toBe(base.capacity + adj.capacity);
    const custom = COMBINE_DATA.customCapacity;
    expect(custom, '自定义容量必须与自动计算值不同').not.toBe(auto);
    await combinedCapacityInput(page).fill(String(custom));
    await expect(combinedCapacityInput(page)).toHaveValue(String(custom));

    // Room Rate 为保存的必填项(与 Add Room 规则一致)
    await addRoomRate(page, ROOM_DATA.roomRate.days);
    const combined = await saveCombinedRoom(page, created, [base.name, adj.name]);

    // 自定义容量被保存
    expect((await getRoom(page, combined.id)).maximumCapacity, '保存后应保留自定义容量').toBe(custom);
  });

  test('7. Remove An Adjacent Room And Update Summary', async ({ page }) => {
    const [base, adjA, adjB] = await createComponentRooms(page, created, 3);

    await openCombineRoomFromList(page, base);
    await addAdjacentRoom(page, adjA.name);
    const cardB = await addAdjacentRoom(page, adjB.name);
    const before = await readCombinedSummary(page);
    expect(before.squareFootage).toBe(base.squareFootage + adjA.squareFootage + adjB.squareFootage);
    expect(before.maximumCapacity).toBe(base.capacity + adjA.capacity + adjB.capacity);

    // 删除其中一个相邻房间
    await cardB.getByRole('button', { name: 'Delete adjacent room' }).click();
    await expect(adjacentRoomCards(page)).toHaveCount(1);

    // Summary 重新计算
    await expect.poll(async () => (await readCombinedSummary(page)).roomName).toBe(`${base.name} + ${adjA.name}`);
    const after = await readCombinedSummary(page);
    expect(after.squareFootage, '删除后总面积应重新计算').toBe(base.squareFootage + adjA.squareFootage);
    expect(after.maximumCapacity, '删除后总容量应重新计算').toBe(base.capacity + adjA.capacity);
    await expect(roomsCombinedWithSection(page)).not.toContainText(adjB.name);
    await expect(combinedSummarySection(page)).not.toContainText(adjB.name);

    // 被删除的房间重新出现在候选中
    const options = await adjacentRoomOptions(page, await addAdjacentRoomRow(page));
    expect(options, '被删除的相邻房间应重新可选').toContain(adjB.name);
    expect(options).not.toContain(adjA.name);
  });

  // -------------------------------------------------------------------------
  // 2. 图片上传
  // 用户确认(2026-10-05): Combine Room 页面没有图片上传区;8 / 9 指的是创建组成 Room(单个房间)时的上传。
  // 与 Admin-Room-Management 的 3 / 4 使用相同的上传组件与 helper。
  // -------------------------------------------------------------------------

  test('8. Upload Room Photos Within Size Format And Count Limits', async ({ page }) => {
    // 页面建议尺寸(1002 x 400)的真实图片,数量为允许的最大值
    const photos: UploadFile[] = [];
    for (let i = 0; i < ROOM_UPLOAD_LIMITS.maxPhotos; i++) {
      const mime = ROOM_UPLOAD_LIMITS.acceptedMimeTypes[i % ROOM_UPLOAD_LIMITS.acceptedMimeTypes.length];
      photos.push(await realImage(page, `combine-photo-${i + 1}`, mime));
    }
    // createRoomViaUi 内部逐张上传,并校验每张都上传到 S3、计数为 N/4、缩略图数量正确
    const room = await createComponentRoom(page, created, { photos });

    // 已确认系统 bug(BUG-1,见 bug-reports/Admin-Room-Management-bugs.md,不在脚本中绕过):
    // 新建 Room 时上传的照片不会被保存(images 为 [])。bug 修复前本用例保持失败。
    const data = await getRoom(page, room.id);
    expect(data.images.length, '上传数量不应超过允许的最大数量').toBeLessThanOrEqual(ROOM_UPLOAD_LIMITS.maxPhotos);
    expect(
      data.images,
      `[系统 bug BUG-1] 创建组成房间时上传了 ${photos.length} 张照片,但保存后 images 为 ${data.images.length} 张`
    ).toHaveLength(photos.length);

    // 第一张照片作为 Room Listing 缩略图
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    const thumb = roomRow(page, room.name).getByRole('img', { name: room.name }).first();
    await expect(thumb).toBeVisible();
    await expect(thumb).toHaveAttribute('src', new RegExp(escapeRegExp(data.images[0].uploadId)));
  });

  test('9. Reject Room Photos Exceeding Size Format Or Count Limits', async ({ page }) => {
    await openAddRoom(page);
    await expect(uploadCounter(page)).toHaveText(uploadCounterText(0));

    await test.step('超过最大文件大小', async () => {
      const oversize = validImage('combine-oversize', 'image/jpeg', ROOM_UPLOAD_LIMITS.maxFileSizeMB * 1024 * 1024 + 1024);
      await uploadPhotos(page, [oversize]);
      await expectUploadRejected(page, 0);
    });

    await test.step('不支持的文件格式', async () => {
      const { name, mimeType } = ROOM_UPLOAD_LIMITS.unsupportedFile;
      expect(ROOM_UPLOAD_LIMITS.acceptedMimeTypes, 'unsupportedFile 必须不在允许格式内').not.toContain(mimeType);
      await uploadPhotos(page, [{ name, mimeType, buffer: tinyGif() }]);
      await expectUploadRejected(page, 0);
    });

    await test.step('超过最大允许数量', async () => {
      const max = ROOM_UPLOAD_LIMITS.maxPhotos;
      await uploadPhotos(page, Array.from({ length: max }, (_, i) => validImage(`combine-ok-${i + 1}`, 'image/png')));
      await expect(uploadCounter(page)).toHaveText(uploadCounterText(max));
      await uploadPhotos(page, [validImage('combine-extra', 'image/png')]);
      await expectUploadRejected(page, max);
    });
    // 错误提示文案未确认: 设置 ROOM_UPLOAD_ERROR_PATTERN 后 expectUploadRejected 会同时校验提示
    if (!ROOM_UPLOAD_LIMITS.rejectMessagePattern) {
      test.info().annotations.push({ type: 'note', description: '未配置 ROOM_UPLOAD_ERROR_PATTERN,只校验文件未被加入上传列表' });
    }
  });

  // -------------------------------------------------------------------------
  // 3. 设备(在 Combine Room 页面添加,保存后在 Combined Room 详情页校验)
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
    expect(combined.addOnName, 'Facility 下应至少有一个可选的 Add-On Equipment').toBeTruthy();

    await gotoRoomDetail(page, combined.id);
    const addOn = detailSection(page, 'Add-On Equipment');
    await expect(addOn).toContainText(combined.addOnName!);
    await expect(addOn).toContainText(ROOM_DATA.addOnPrice);
  });

  test('12. Remove Equipment From Combined Room', async ({ page }) => {
    const combined = await createCombinedRoom(page, created, { permanentEquipment: ROOM_DATA.permanentEquipment, addOn: true });
    // 用户确认的真实流程: 详情页 "Combined Room Management" 右上角 Edit -> /rooms/combine/edit/{id}
    // (不能直接打开单个 Room 的 /rooms/edit/{id},在那里保存 Combined Room 会被后端以 409 type-mismatch 拒绝)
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
    expect(await permanentEquipmentText(page), '永久设备应已删除').not.toContain(ROOM_DATA.permanentEquipment);
    await expect(detailSection(page, 'Add-On Equipment').getByText(combined.addOnName!), '附加设备应已删除').toHaveCount(0);
  });

  // -------------------------------------------------------------------------
  // 4. 房间费率
  // -------------------------------------------------------------------------

  test('13. Create Room Rate For Combined Room', async ({ page }) => {
    const r = ROOM_DATA.roomRate;
    const [base, adj] = await createComponentRooms(page, created, 2);
    await openCombineRoomFromList(page, base);
    await addAdjacentRoom(page, adj.name);
    const minDuration = await addRoomRate(page, r.days);

    // 新建的费率出现在 Combine 页面的费率列表中,配置值正确
    const expectRate = async (row: ReturnType<typeof rateRows>) => {
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(r.daysLabel);
      await expect(row).toContainText(`${r.start} - ${r.end}`);
      await expect(row).toContainText(minDuration);
      await expect(row).toContainText(r.price);
    };
    await expectRate(rateRows(page).filter({ hasText: r.name }));

    // 保存后 Combined Room 详情中同样存在该费率
    const combined = await saveCombinedRoom(page, created, [base.name, adj.name]);
    await gotoRoomDetail(page, combined.id);
    await expectRate(rateRows(page).filter({ hasText: r.name }));
  });

  // -------------------------------------------------------------------------
  // 5. 查看 / 6. 编辑 / 7. 激活 / 8. 停用 / 9. 删除
  // 入口与用户手动操作一致: Room Listing 搜索子房间名 -> Combined Room 行(同时包含两个子房间名)
  // -------------------------------------------------------------------------

  test('14. View Existing Combined Room Details', async ({ page }) => {
    const combined = await createCombinedRoom(page, created, { permanentEquipment: ROOM_DATA.permanentEquipment });
    const { base, adjacent } = combined;

    // 从 Listing 点击 Combined Room 行进入只读详情页
    // 已确认(2026-10-07 页面快照): Combined Room 详情页为 /rooms/combine/{id},标题 "Combined Room Management",
    // 依次显示 Room Information(Base Room)、Rooms Combined With、Summary of Combined Rooms、Adjacent Rooms、设备、费率
    const row = await searchCombinedRow(page, base.name, adjacent.name);
    await row.getByRole('button', { name: 'Expand Row' }).first().click();
    await expect(page).toHaveURL(new RegExp(`/rooms/combine/${combined.id}$`), { timeout: PAGE_READY_TIMEOUT });
    const main = page.getByRole('main');
    await expect(main.getByText('Combined Room Management')).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
    await expect(main.getByText('Room Information')).toBeVisible();

    // 组成房间与 Summary(名称 / 合计面积 / 合计容量与 API 一致)
    await expect(main).toContainText('Rooms Combined With');
    await expect(main).toContainText(`${base.name} + ${adjacent.name}`);
    const data = await getRoom(page, combined.id);
    await expect(main).toContainText(new RegExp(`Total Square Footage\\s*${data.floorArea}\\s*sqft`));
    await expect(main).toContainText(new RegExp(`Total Maximum Capacity\\s*${data.maximumCapacity}(?!\\d)`));
    await expect(main).toContainText('Adjacent Rooms');
    await expect(main.getByRole('row').filter({ hasText: adjacent.name })).toHaveCount(1);
    // 设备、费率
    await expect.poll(() => permanentEquipmentText(page), { timeout: PAGE_READY_TIMEOUT }).toContain(ROOM_DATA.permanentEquipment);
    await expect(rateRows(page).filter({ hasText: ROOM_DATA.roomRate.name })).toHaveCount(1);

    // 只读模式: 没有可编辑的输入框,只有 Edit / Delete 入口
    await expect(main.getByRole('textbox')).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Edit' })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Delete' })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Save' })).toHaveCount(0);
  });

  test('15. Edit Existing Combined Room Configuration', async ({ page }) => {
    const combined = await createCombinedRoom(page, created);
    const { base, adjacent } = combined;
    const custom = COMBINE_DATA.customCapacity;
    expect(custom, '修改后的容量必须与原合计值不同').not.toBe(base.capacity + adjacent.capacity);

    await gotoCombinedRoomEdit(page, combined.id, base.name, adjacent.name);
    await combinedCapacityInput(page).fill(String(custom));
    await expect(combinedCapacityInput(page)).toHaveValue(String(custom));
    await saveCombinedRoomEdit(page, combined.id);

    // 修改后的值显示在 Combined Room 记录中(API + Listing)
    await expect
      .poll(async () => (await getRoom(page, combined.id)).maximumCapacity, { timeout: PAGE_READY_TIMEOUT })
      .toBe(custom);
    const row = await searchCombinedRow(page, base.name, adjacent.name);
    // 列表各单元格文字会连在一起(如 "Meeting room7350 sqft"),按完全相等的文字定位容量单元格
    await expect(row.getByText(String(custom), { exact: true })).toBeVisible();
  });

  test('16. Activate An Inactive Combined Room', async ({ page }) => {
    // 前置: 新建时直接选择 Inactive 会被 BUG-4 阻塞(接口返回 201 但保存为 Active,
    // 见 bug-reports/Admin-Combine-Room-Management-bugs.md)。本用例的目标是验证 Activate,
    // 因此先按默认值新建 Active 的 Combined Room,再通过列表 "..." -> Deactivate 停用(与 Test 17 相同的流程)。
    const combined = await createCombinedRoom(page, created);
    const { base, adjacent } = combined;
    expect((await getRoom(page, combined.id)).status).toBe('active');

    const activeRow = await searchCombinedRow(page, base.name, adjacent.name);
    await openCombinedRowMenuItem(activeRow, page, 'Deactivate');
    await confirmCombinedStatusDialog(page, combined.id, 'Deactivate');
    await expect
      .poll(async () => (await getRoom(page, combined.id)).status, {
        message: '前置步骤: 停用 Combined Room 后状态应为 inactive',
        timeout: PAGE_READY_TIMEOUT,
      })
      .toBe('inactive');

    // 测试: 通过列表 "..." -> Activate 激活 Inactive 的 Combined Room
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
    // 停用 Combined Room 不影响组成房间本身的状态
    expect((await getRoom(page, base.id)).status).toBe('active');
    expect((await getRoom(page, adjacent.id)).status).toBe('active');
  });

  // 18 / 20: same Active Booking rule as Admin-Room-Management 15 / 18 (backend 409
  // combookingas-resource-has-existing-bookings, popup "Unable to Deactivate Room" / "Unable to Delete Room").
  // The combined room is built in ACTIVE_BOOKING.aboLocation (bookable on the ABO Portal), booked and paid as the ABO,
  // and the booking is cancelled again in afterEach (cancelAboBookingsForRoom) before the rooms are deleted.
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
    expect(res.ok() || res.status() === 504, `删除 Combined Room 失败: HTTP ${res.status()}`).toBeTruthy();

    // Combined Room 已删除;组成房间仍然存在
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
 * Test 18 / 20: combined room (2 component rooms, every day bookable) in ACTIVE_BOOKING.aboLocation, then one paid
 * ABO booking on the combined room (bookRoomOnAbo waits until the backend knows the booking).
 */
async function createBookableCombinedRoom(page: Page, browser: Browser, created: CreatedData): Promise<CombinedRoom> {
  const everyDay = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
  const opts = { facilityName: ACTIVE_BOOKING.aboLocation, rateDays: everyDay };
  const base = await createComponentRoom(page, created, { ...opts, ...COMBINE_DATA.rooms[0] });
  const adjacent = await createComponentRoom(page, created, { ...opts, ...COMBINE_DATA.rooms[1] });
  await openCombineRoomFromList(page, base);
  await addAdjacentRoom(page, adjacent.name);
  await addRoomRate(page, everyDay);
  const combined = await saveCombinedRoom(page, created, [base.name, adjacent.name]);
  await bookRoomOnAbo(page, browser, created, combined);
  return { ...combined, base, adjacent };
}

// ---------------------------------------------------------------------------
// 辅助函数(仅本文件使用)
// ---------------------------------------------------------------------------

type ComponentRoom = CreatedRoom & { capacity: number; squareFootage: number };

/** 创建一个组成 Room(名称前缀 AUTO-ROOM-CMB-),返回值带上容量 / 面积便于计算合计 */
async function createComponentRoom(page: Page, created: CreatedData, opts: RoomOptions = {}): Promise<ComponentRoom> {
  const room = await createRoomViaUi(page, created, { nameLabel: COMBINE_DATA.roomLabel, ...opts });
  return {
    ...room,
    capacity: opts.capacity ?? ROOM_DATA.room.capacity,
    squareFootage: opts.squareFootage ?? ROOM_DATA.room.squareFootage,
  };
}

/** 在 ROOM_DATA.facilityName 下创建 n 个组成 Room,容量 / 面积取自 COMBINE_DATA.rooms(各不相同) */
async function createComponentRooms(page: Page, created: CreatedData, n: number): Promise<ComponentRoom[]> {
  const rooms: ComponentRoom[] = [];
  for (let i = 0; i < n; i++) {
    const spec = COMBINE_DATA.rooms[i % COMBINE_DATA.rooms.length];
    rooms.push(await createComponentRoom(page, created, { capacity: spec.capacity, squareFootage: spec.squareFootage }));
  }
  return rooms;
}

interface CombinedRoomOptions {
  permanentEquipment?: string;
  /** 添加一个 Add-On Equipment(设备名取下拉第一项),价格为 ROOM_DATA.addOnPrice */
  addOn?: boolean;
  /** Summary 中的 Room Status(已确认为下拉,选项 Active / Inactive) */
  status?: 'Active' | 'Inactive';
}

type CombinedRoom = RoomRef & { addOnName?: string; base: ComponentRoom; adjacent: ComponentRoom };

/**
 * 通过 Combine Room 页面创建 Combined Room(2 个组成 Room),可同时添加设备 / 设置状态。
 * Combine 页面的设备区域与 Add Room 页面使用相同的按钮与字段(已确认: "+ Add Permanent Equipment" /
 * "+ Add Equipment"),因此复用 addPermanentEquipment / addAddOnEquipment。
 */
async function createCombinedRoom(page: Page, created: CreatedData, opts: CombinedRoomOptions = {}): Promise<CombinedRoom> {
  const [base, adjacent] = await createComponentRooms(page, created, 2);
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
 * Summary of Combined Rooms 中的 Room Status 下拉。
 * 2026-10-07 页面快照确认: 该 textbox 没有 id / name("input#dropdown-room-status" 不存在),
 * 结构为 [label "Room Status"] + [button "Dropdown" > textbox],因此按 label 所在的最内层容器定位。
 */
async function selectSummaryStatus(page: Page, status: 'Active' | 'Inactive'): Promise<void> {
  const summary = combinedSummarySection(page);
  // 2026-10-19 新域名: label 显示为 "Room Status *",精确匹配找不到,改为正则匹配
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

/** 若删除设备时出现确认弹窗(Cancel / Confirm)则点击 Confirm;未出现则直接继续 */
async function confirmIfShown(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Confirm' }) });
  if (await dialog.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false)) {
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog).toBeHidden();
  }
}

/**
 * 进入 Combined Room 编辑页(用户 2026-10-07 手动确认的流程):
 * 详情页 "Combined Room Management" 右上角 Edit -> /rooms/combine/edit/{id}
 */
async function gotoCombinedRoomEdit(page: Page, id: string, baseName: string, adjacentName: string): Promise<void> {
  // 先用 API 确认传入的确实是 Combined Room 的 ID(区分"ID 传错"与"页面跳转错")
  const room = await getRoom(page, id);
  expect(
    room.type,
    `传入的 ID ${id} 不是 Combined Room (type=${room.type}, name=${roomNames(room).join(' + ')})`
  ).toBe('combined-room');
  // 与手动操作一致(用户 2026-10-07 确认): Room Listing 搜索子房间名 -> Combined Room 行的 "..." -> Edit。
  // 直接 page.goto(/rooms/{id}) 时详情页按单个 Room 显示,Edit 会跳到 /rooms/edit/{id}。
  const combinedRow = await searchCombinedRow(page, baseName, adjacentName);
  await openCombinedRowMenuItem(combinedRow, page, 'Edit');
  await expect(page).toHaveURL(new RegExp(`/rooms/combine/edit/${id}`), { timeout: PAGE_READY_TIMEOUT });
  await expect(page.getByRole('main').getByRole('button', { name: 'Save' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  // 等编辑页把现有数据加载出来(组合房间的 Summary 区块)
  await expect(combinedSummarySection(page)).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

/**
 * Room Listing 中搜索子房间名,返回对应的 Combined Room 行。
 * Combined Room 行同时列出两个子房间名("+" 与名称是分开的元素,用 "+" 正则匹配不到,2026-10-07 页面快照确认),
 * 因此按两个名字同时出现来定位。
 */
async function searchCombinedRow(page: Page, baseName: string, adjacentName: string): Promise<Locator> {
  await gotoRoomList(page);
  const row = dataRows(page).filter({ hasText: baseName }).filter({ hasText: adjacentName });
  // 新建 / 修改后的 Combined Room 偶尔不会立即出现在搜索结果中;重新点击 Search 重试
  await expect(async () => {
    await submitSearch(page, baseName);
    await expect(row, `搜索 ${baseName} 后应出现 1 行 Combined Room(${baseName} + ${adjacentName})`).toHaveCount(1, {
      timeout: 10000,
    });
  }).toPass({ timeout: PAGE_READY_TIMEOUT });
  return row;
}

/** Combined Room 行的 "..." 菜单(与单个 Room 的 openRowMenuItem 相同的菜单结构) */
async function openCombinedRowMenuItem(row: Locator, page: Page, item: RowMenuItem): Promise<void> {
  await row.getByRole('button', { name: '...' }).click();
  await clickRowMenuItem(page, item);
}

/**
 * 确认 Combined Room 的 Activate / Deactivate 弹窗。
 * 弹窗标题未针对 Combined Room 确认,按单个 Room 的规则匹配 "Activate Room" / "Deactivate Room"(大小写敏感,互不匹配)。
 * QA 网关偶发 504 时不直接失败,由调用方轮询 API 确认状态。
 */
async function confirmCombinedStatusDialog(page: Page, id: string, action: 'Activate' | 'Deactivate'): Promise<void> {
  const dialog = page.getByRole('dialog').filter({ hasText: new RegExp(`(^|[^a-z])${action}\\b`) });
  await expect(dialog.getByRole('button', { name: 'Confirm' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  // 与 saveCombinedRoomEdit 一致: 路径包含 /resources/{id} 的写请求(Combined Room 的接口路径未单独确认)
  const response = page.waitForResponse(
    (r) => r.request().method() !== 'GET' && new URL(r.url()).pathname.includes(`/combookingas/v1/resources/${id}`),
    { timeout: PAGE_READY_TIMEOUT }
  );
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  const res = await response;
  if (res.status() === 504) {
    test.info().annotations.push({ type: 'warning', description: `${action} Combined Room ${id} 返回 HTTP 504,改为通过 API 确认状态` });
    return;
  }
  expect(res.ok(), `${action} Combined Room 失败: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`).toBeTruthy();
  await expect(dialog).toBeHidden();
}

/**
 * 点击 Combined Room 编辑页的 Save 并确认保存成功。
 * 只认对该资源的写请求;QA 网关偶发 504 时不直接失败,由调用方在详情页确认结果(与 saveRoomEdit 一致)。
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
    test.info().annotations.push({ type: 'warning', description: `保存 Combined Room ${id} 返回 HTTP 504,改为在详情页确认结果` });
    return;
  }
  expect(res.ok(), `保存 Combined Room ${id} 失败: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`).toBeTruthy();
  await expect(page).not.toHaveURL(/\/rooms\/combine\/edit\//, { timeout: PAGE_READY_TIMEOUT });
}
