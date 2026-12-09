import { test, expect, Page, Locator, Browser, Response } from '@playwright/test';
import * as fs from 'fs';
import { ngcomLoginAndNavigate, switchToTab, NGCOM_AUTH_FILE } from '../../utils/ngcomLogin';
import { ROOM_DATA, RATE_DAYS, ROOM_UPLOAD_LIMITS, ACTIVE_BOOKING } from '../data/room.data';
import { BookingDetailApi } from './bookingDetailApi';
import { cancelOwnBooking, createPaidBooking } from './aboBooking';
import { AboBasePage } from '../pages/AboBasePage';
import { reportCleanupNeeded } from './cleanup';

/**
 * Admin Room / Combine Room 共用的 helper(从 tests/Admin-Room-Management.spec.ts 抽出,逻辑未改动)。
 * 使用方: tests/Admin-Room-Management.spec.ts、tests/Admin-Combine-Room-Management.spec.ts
 * 选择器均来自对 QA 环境页面的只读探测,详见各函数注释。
 */

export const ADMIN_ORIGIN = new URL(
  process.env.FACILITY_BOOKING_URL ||
    'https://admin-qa.jp-preprod.ngcom.amway.net/en-us/affiliate/booking?tab=facilities'
).origin;
export const ROOM_LIST_URL = `${ADMIN_ORIGIN}/en-us/affiliate/booking?tab=rooms`;
export const ADD_ROOM_URL = `${ADMIN_ORIGIN}/en-us/affiliate/booking/rooms/add`;
export const ROOM_DETAIL_URL = (id: string) => `${ADMIN_ORIGIN}/en-us/affiliate/booking/rooms/${id}`;
export const EDIT_ROOM_URL = (id: string) => `${ADMIN_ORIGIN}/en-us/affiliate/booking/rooms/edit/${id}`;
export const API_BASE = `${ADMIN_ORIGIN}/api/combookingas/v1`;

export const NGCOM_BOOKING_URL =
  process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';

// Admin Portal 前端调用 combookingas API 时携带的固定业务头(非凭据,认证由 storageState 的 cookie 提供)
export const API_HEADERS = {
  'x-amway-channel': 'WEB',
  'x-amway-tenant': '070',
  'x-amway-country': 'jp',
  'x-amway-vertical': 'DEFAULT',
  'accept-language': 'en-us',
};

export const PAGE_READY_TIMEOUT = 60 * 1000;
export const FEATURE_NOT_DEPLOYED = 'Feature not deployed yet - unable to test';

export type RateDay = (typeof RATE_DAYS)[number];

export interface RoomRef {
  id: string;
  name: string;
}

export interface RoomData {
  resourceId: string;
  type: 'single-room' | 'combined-room';
  status: 'active' | 'inactive';
  /** 已确认: GET /resources 返回 facilityId 与 facility.name */
  facilityId: string;
  facility?: { name: string };
  /**
   * 旧域名(admin-qa.jp-preprod.amway.net)返回的组成房间名称列表。
   * 2026-10-19 起新域名(admin-qa.jp-preprod.ngcom.amway.net)不再返回该字段,改为
   * `name`(本 Room 名称)+ `venueIds`(组成 venue 的 ID)。请通过 roomNames() 读取名称,不要直接访问。
   */
  venueNames?: string[];
  /** 新域名返回: Room 名称(Combined Room 为组合后的名称) */
  name?: string;
  /** 新域名返回: 组成 venue 的 ID;单个 Room 为 1 个,Combined Room 为各组成 Room 的 venue ID */
  venueIds?: string[];
  maximumCapacity: number;
  floorArea: number;
  images: { uploadId: string; imageUrl: string }[];
}

/** Room 的名称(兼容新旧接口): 新接口取 name,旧接口取 venueNames */
export function roomNames(r: Pick<RoomData, 'name' | 'venueNames'>): string[] {
  return [r.name, ...(r.venueNames ?? [])].filter((n): n is string => !!n);
}

/**
 * Combined Room 的组成 Room 名称(兼容新旧接口)。
 * 旧接口: venueNames 直接就是组成 Room 名称。
 * 新接口: 只有 venueIds,通过 venueIds 与单个 Room 的 venueIds 匹配,换算成单个 Room 的名称。
 */
export function componentRoomNames(combined: RoomData, all: RoomData[]): string[] {
  if (combined.venueNames?.length) return combined.venueNames;
  const ids = combined.venueIds ?? [];
  return all
    .filter((r) => r.type === 'single-room' && (r.venueIds ?? []).some((v) => ids.includes(v)))
    .flatMap((r) => roomNames(r));
}

export interface CreatedData {
  /** 单个 Room;afterEach 中最后删除 */
  roomIds: string[];
  /** Combined Room;afterEach 中最先删除(解除对单个 Room 的占用) */
  combinedIds: string[];
  /** Test Case 15 / 18: 在 ABO Portal 为这些测试 Room 创建了预订;afterEach 先取消预订,再删除 Room */
  aboBookingRoomIds?: string[];
}

export interface RoomOptions {
  status?: 'Active' | 'Inactive';
  facilityName?: string;
  /** 默认 ROOM_DATA.room.capacity / squareFootage;Combine Room 用例需要各 Room 取不同值以校验合计 */
  capacity?: number;
  squareFootage?: number;
  /** 名称标签,默认 'RM'(最终名称为 AUTO-ROOM-{label}-{时间戳}-{序号}) */
  nameLabel?: string;
  photos?: UploadFile[];
  permanentEquipment?: string;
  /** 为 true 时添加一个 Add-On Equipment(设备名取下拉第一项),价格为 ROOM_DATA.addOnPrice */
  addOn?: boolean;
  rateDays?: readonly RateDay[];
  /** Room Rate 的开始 / 结束时间,默认 ROOM_DATA.roomRate(10:00 - 21:00) */
  rateWindow?: { start: string; end: string };
  /**
   * Room Type 选项,默认 ROOM_DATA.room.roomType。
   * 传入 '' 时取下拉中的第一个选项(QA 数据重建后选项会变化,如 2026-11-18 起不再有 "Meeting room")。
   */
  roomType?: string;
}

export interface CreatedRoom extends RoomRef {
  addOnName?: string;
}


// ---------------------------------------------------------------------------
// 辅助函数: 通用(与 EVN-64 / EVN-141 中的同名私有 helper 写法一致)
// ---------------------------------------------------------------------------

/** 当前文件内的名称序号(多个 spec 共用同一计数器不影响唯一性,名称中还包含时间戳) */
let nameSeq = 0;

/** 生成唯一的自动化测试名称,统一前缀便于识别与清理 */
export function uniqueName(label: string): string {
  nameSeq += 1;
  return `${ROOM_DATA.prefix}-${label}-${Date.now()}-${nameSeq}`;
}

/** 匹配 combookingas API 的响应(按方法 + 路径后缀) */
export function isApi(method: string, path: string) {
  return (r: Response) =>
    r.request().method() === method && new URL(r.url()).pathname.endsWith(`/combookingas/v1${path}`);
}

/** 对指定 Room 的任意写操作(状态修改 / 编辑保存的 HTTP 方法未在需求中定义,不限定 PATCH/PUT) */
export function isRoomMutation(id: string) {
  return (r: Response) =>
    r.request().method() !== 'GET' && new URL(r.url()).pathname.endsWith(`/combookingas/v1/resources/${id}`);
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function getRoom(page: Page, id: string): Promise<RoomData> {
  const res = await page.request.get(`${API_BASE}/resources/${id}`, { headers: API_HEADERS });
  if (res.status() !== 200) throw new Error(`查询 Room ${id} 失败: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  return (await res.json()).data;
}

export async function listRooms(page: Page): Promise<RoomData[]> {
  const res = await page.request.get(`${API_BASE}/resources?limit=100`, { headers: API_HEADERS });
  if (!res.ok()) return [];
  return (await res.json()).data?.resources ?? [];
}

/** 按 Room 名称查找 resourceId(Room 保存接口偶尔返回 504,但后端实际已创建) */
export async function findRoomIdByName(page: Page, roomName: string, type: RoomData['type'] = 'single-room'): Promise<string | undefined> {
  return (await listRooms(page)).find((r) => r.type === type && roomNames(r).includes(roomName))?.resourceId;
}

/** 自定义下拉: 点击 textbox 打开 -> 选择 option -> 校验回显 */
export async function selectOption(root: Page | Locator, textboxName: string, option: string): Promise<void> {
  const textbox = root.getByRole('textbox', { name: textboxName, exact: true });
  await textbox.click();
  await root.getByRole('option', { name: option, exact: true }).click();
  await expect(textbox).toHaveValue(option);
}

/**
 * 自定义下拉: 选择第一个选项并返回其文字。
 * 页面上所有下拉的 option 都在 main 中(收起的也在 DOM 里),因此只在该下拉自己的
 * dropdown-wrapper-test-id 容器内查找(与 addAddOnEquipment 相同的结构,已确认)。
 */
export async function selectFirstOption(page: Page, textboxName: string): Promise<string> {
  const main = page.getByRole('main');
  const textbox = main.getByRole('textbox', { name: textboxName, exact: true });
  const dropdown = main.getByTestId('dropdown-wrapper-test-id').filter({ has: page.getByRole('textbox', { name: textboxName, exact: true }) }).first();
  await textbox.click();
  const option = dropdown.getByRole('option').first();
  await expect(option, `dropdown "${textboxName}" has no option`).toBeVisible();
  const text = (await option.innerText()).trim();
  await option.click();
  await expect(textbox).toHaveValue(text);
  return text;
}

// ---------------------------------------------------------------------------
// 辅助函数: Room Listing
// ---------------------------------------------------------------------------

export async function gotoRoomList(page: Page): Promise<void> {
  const pagination = page.getByText(/^\d+-\d+ of \d+$/);
  // 首次进入时页面偶尔长时间停在 "Loading...",最多重新加载 2 次(与 EVN-64 gotoFacilityList 一致)
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt === 1) await page.goto(ROOM_LIST_URL, { waitUntil: 'domcontentloaded' });
    else await page.reload({ waitUntil: 'domcontentloaded' });
    if (await expect(pagination).toBeVisible({ timeout: PAGE_READY_TIMEOUT / 2 }).then(() => true).catch(() => false)) break;
  }
  await expect(page.getByRole('button', { name: 'Add New Room' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  await expect(pagination).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

export function searchBox(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Search by room name' });
}

export async function submitSearch(page: Page, keyword: string): Promise<void> {
  await searchBox(page).fill(keyword);
  const response = page.waitForResponse(isApi('GET', '/resources'), { timeout: PAGE_READY_TIMEOUT }).catch(() => null);
  await page.getByRole('button', { name: 'Search' }).click();
  await response;
}

export async function searchRoom(page: Page, keyword: string): Promise<void> {
  // 刚创建的 Room 偶尔不会立即出现在搜索结果中("No Results Available",2026-10-07 实测);重新点击 Search 重试
  await expect(async () => {
    await submitSearch(page, keyword);
    await expect(roomRow(page, keyword).first()).toBeVisible({ timeout: 10000 });
  }).toPass({ timeout: PAGE_READY_TIMEOUT });
}

export async function searchRoomExpectNone(page: Page, keyword: string): Promise<void> {
  await submitSearch(page, keyword);
  await expect(page.getByText('No Results Available').or(dataRows(page).first())).toBeVisible();
  await expect(roomRow(page, keyword)).toHaveCount(0);
}

/** Listing 中的数据行(每行末尾有 "..." 操作按钮;表格中还有空的分隔 row) */
export function dataRows(page: Page): Locator {
  return page.getByRole('row').filter({ has: page.getByRole('button', { name: '...' }) });
}

/** 单个 Room 的行;Combined Room 行显示为 "+ A + B",用 "+" 排除(AUTO-ROOM 名称中不含 "+") */
export function roomRow(page: Page, name: string): Locator {
  return dataRows(page).filter({ hasText: name }).filter({ hasNotText: /\+\s*\S/ });
}

export type RowMenuItem = 'Edit' | 'Deactivate' | 'Activate' | 'Combine Room' | 'Delete';

export async function openRowMenuItem(page: Page, name: string, item: RowMenuItem): Promise<void> {
  await roomRow(page, name).first().getByRole('button', { name: '...' }).click();
  await clickRowMenuItem(page, item);
}

/**
 * 点击已展开的 "..." 菜单项。
 * 2026-10-19(新域名)起菜单渲染为 menu > menuitem;保留 listitem 兼容旧结构。
 */
export async function clickRowMenuItem(page: Page, item: RowMenuItem): Promise<void> {
  await page
    .getByRole('menuitem', { name: item, exact: true })
    .or(page.getByRole('listitem').filter({ hasText: new RegExp(`^\\s*${item}\\s*$`) }))
    .first()
    .click();
}

/**
 * 确认 "Deactivate Room" / "Activate Room" 弹窗并等待保存成功。
 * 已确认: Deactivate 弹窗文案 "Are you sure you want to deactivate this room?"(Cancel / Confirm);
 * Activate 弹窗按同样规则假设为 "Activate Room" / "...activate this room?"。
 */
export async function confirmStatusDialog(page: Page, room: RoomRef, action: 'Activate' | 'Deactivate'): Promise<void> {
  // 弹窗标题 "Activate Room" / "Deactivate Room",直接点 Confirm(大小写敏感,"Activate Room" 不会匹配 "Deactivate Room")
  const confirm = page.getByRole('dialog').filter({ hasText: `${action} Room` });
  await expect(confirm.getByRole('button', { name: 'Confirm' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  const response = page.waitForResponse(isRoomMutation(room.id), { timeout: PAGE_READY_TIMEOUT });
  await confirm.getByRole('button', { name: 'Confirm' }).click();
  const res = await response;
  if (res.status() === 504) {
    // QA 网关偶发 504(combookingas-gateway-timeout),后端通常已处理;改为轮询 API 确认状态(与 saveRoomEdit 一致)
    test.info().annotations.push({ type: 'warning', description: `${action} Room ${room.name} 返回 HTTP 504,改为通过 API 确认状态` });
    const expected = action === 'Activate' ? 'active' : 'inactive';
    await expect
      .poll(async () => (await getRoom(page, room.id)).status, {
        message: `${action} Room ${room.name} 返回 HTTP 504,且状态未变为 ${expected}`,
        timeout: PAGE_READY_TIMEOUT,
      })
      .toBe(expected);
    // 弹窗可能因 504 未自动关闭;刷新列表以显示最新状态
    await gotoRoomList(page);
    await searchRoom(page, room.name);
    return;
  }
  if (!res.ok()) throw new Error(`${action} Room ${room.name} 失败: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  await expect(confirm).toBeHidden();
}

/** 若出现普通确认弹窗(Cancel / Confirm)则点击 Confirm;被阻止时系统可能直接显示 "Unable to ..." 弹窗 */
export async function confirmIfAsked(page: Page, title: string): Promise<void> {
  const confirm = page
    .getByRole('dialog')
    .filter({ hasText: title })
    .filter({ hasNotText: /Unable to/ })
    .filter({ has: page.getByRole('button', { name: 'Confirm' }) });
  if (await confirm.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)) {
    await confirm.getByRole('button', { name: 'Confirm' }).click();
  }
}

// ---------------------------------------------------------------------------
// 辅助函数: Add / Edit Room 表单(字段名与 EVN-141 createActiveRoomUsingEquipment 一致)
// ---------------------------------------------------------------------------

export async function openAddRoom(page: Page): Promise<void> {
  const roomName = page.getByRole('main').getByRole('textbox', { name: 'Room Name *' });
  // The Add Room page sometimes stays on "Loading... Thank you for your patience." (QA 2026-11-13, Combine Test 10);
  // reload up to 2 times, same as gotoRoomList.
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt === 1) await page.goto(ADD_ROOM_URL, { waitUntil: 'domcontentloaded' });
    else await page.reload({ waitUntil: 'domcontentloaded' });
    if (await expect(roomName).toBeVisible({ timeout: PAGE_READY_TIMEOUT / 2 }).then(() => true).catch(() => false)) return;
  }
  await expect(roomName).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

export async function gotoEditRoom(page: Page, id: string): Promise<void> {
  await page.goto(EDIT_ROOM_URL(id), { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('main').getByRole('textbox', { name: 'Room Name *' })).toHaveValue(/.+/, { timeout: PAGE_READY_TIMEOUT });
}

export async function gotoRoomDetail(page: Page, id: string): Promise<void> {
  await page.goto(ROOM_DETAIL_URL(id), { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('main').getByText('Room Information')).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  await expect(page.getByRole('main').getByRole('button', { name: 'Edit' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

/** 填写 Room Information(必填项 + 描述);Facility 只能在 Add 页面选择(Edit 页面为 disabled) */
export async function fillRoomInformation(page: Page, name: string, opts: RoomOptions = {}): Promise<void> {
  const main = page.getByRole('main');
  const r = ROOM_DATA.room;
  await main.getByRole('textbox', { name: 'Room Name *' }).fill(name);
  await main.getByRole('textbox', { name: 'Room Description' }).fill(r.description);
  await selectOption(main, 'Facility', opts.facilityName ?? ROOM_DATA.facilityName);
  await selectOption(main, 'Room Status', opts.status ?? 'Active');
  if (opts.roomType === '') await selectFirstOption(page, 'Room Type');
  else await selectOption(main, 'Room Type', opts.roomType ?? r.roomType);
  await main.getByRole('textbox', { name: 'Maximum Capacity *' }).fill(String(opts.capacity ?? r.capacity));
  await main.getByRole('textbox', { name: 'Square Footage *' }).fill(String(opts.squareFootage ?? r.squareFootage));
  // Room Layout 为多选下拉: checkbox 本身不可见,需点击其 label
  await main.getByRole('textbox', { name: 'Room Layout' }).click();
  await page.locator(`label[for="checkbox-${r.layout}-${r.layout}"]`).click();
  await expect(main.getByRole('textbox', { name: 'Room Layout' })).toHaveValue(r.layout);
  await main.getByRole('textbox', { name: 'Room Name *' }).click(); // 收起下拉
}

export async function addPermanentEquipment(page: Page, equipmentName: string): Promise<void> {
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '+ Add Permanent Equipment' }).click();
  await main.getByRole('textbox', { name: 'Equipment Name *' }).last().fill(equipmentName);
}

/**
 * 添加一个 Add-On Equipment(设备名取当前 Facility 下拉中的第一项)并填写价格,返回设备名。
 * 只在新增行自己的 listbox 内查找选项:Combine Room 页面上还有 Summary 区的多个下拉(Room Layout / Status /
 * Cleaning),它们的选项在收起动画中仍短暂 :visible,用全局 [role=option]:visible 会点到它们
 * (报 "element is not stable / not visible")。
 * 已确认结构: Equipment Name textbox 外层 button "Dropdown",其后紧跟的兄弟 listbox "Dropdown" 即该行的选项。
 */
export async function addAddOnEquipment(page: Page, price: string): Promise<string> {
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '+ Add Equipment' }).click();
  const nameBox = main.getByRole('textbox', { name: 'Equipment Name', exact: true }).last();
  // 该行的下拉容器(data-testid=dropdown-wrapper-test-id)同时包含 textbox 与其 listbox。
  // 注意: filter({ has }) 的 locator 是相对每个候选容器查找的,不能以 main 开头,否则一个也匹配不上。
  const dropdown = main
    .getByTestId('dropdown-wrapper-test-id')
    .filter({ has: page.getByRole('textbox', { name: 'Equipment Name', exact: true }) })
    .last();
  await nameBox.click();
  const option = dropdown.getByRole('option').first();
  await expect(option, `Facility "${ROOM_DATA.facilityName}" 下没有可选的 Add-On Equipment`).toBeVisible();
  const equipmentName = (await option.innerText()).trim();
  await option.click();
  await expect(nameBox).toHaveValue(equipmentName);
  await main.getByRole('textbox', { name: 'Price (JPY) *' }).last().fill(price);
  return equipmentName;
}

// ---------------------------------------------------------------------------
// 辅助函数: Room Rate 抽屉
// 已确认: Available Days 的 checkbox id 为 "checkbox-{index}-{Day}"(0 Monday ... 7 Public Holiday);
//         开始/结束时间 testid drawer-start-time-results-test-id / drawer-end-time-results-test-id;
//         Min Duration 选项 testid drawer-min-duration-li-element
// ---------------------------------------------------------------------------

export async function openRoomRateDrawer(page: Page): Promise<Locator> {
  await page.getByRole('main').getByRole('button', { name: '+ Add Room Rate' }).click();
  const drawer = page.getByRole('dialog').filter({ hasText: 'Add Room Rate' });
  await expect(drawer.getByRole('textbox', { name: 'Room Rate Name *' })).toBeVisible();
  return drawer;
}

export function dayCheckbox(drawer: Locator, day: RateDay): Locator {
  return drawer.locator(`input[type="checkbox"][id="checkbox-${RATE_DAYS.indexOf(day)}-${day}"]`);
}

export function dayLabel(drawer: Locator, day: RateDay): Locator {
  return drawer.locator(`label[for="checkbox-${RATE_DAYS.indexOf(day)}-${day}"]`);
}

/**
 * 通过抽屉新增一条 Room Rate(名称 / 日期 / 时间 / 最短时长 / 价格),返回所选的最短时长文字(如 "30 mins")。
 * window: 可选的开始 / 结束时间,默认 ROOM_DATA.roomRate 的 10:00 - 21:00(EVN-292 TC5 用 10:00 - 10:30)。
 */
export async function addRoomRate(
  page: Page,
  days: readonly RateDay[],
  window: { start: string; end: string } = ROOM_DATA.roomRate
): Promise<string> {
  const r = ROOM_DATA.roomRate;
  const drawer = await openRoomRateDrawer(page);
  await drawer.getByRole('textbox', { name: 'Room Rate Name *' }).fill(r.name);
  await drawer.getByRole('textbox', { name: 'Select Available Days' }).click();
  for (const d of days) await dayLabel(drawer, d).click();
  await drawer.getByRole('textbox', { name: 'Room Rate Name *' }).click(); // 收起下拉
  await drawer.getByRole('textbox', { name: 'Select a Start Time' }).click();
  await drawer.getByTestId('drawer-start-time-results-test-id').getByRole('option', { name: window.start, exact: true }).click();
  await drawer.getByRole('textbox', { name: 'Select a End Time' }).click();
  await drawer.getByTestId('drawer-end-time-results-test-id').getByRole('option', { name: window.end, exact: true }).click();
  // Since 2026-11-13 (QA) Min Duration is pre-filled ("30 mins") and disabled; older builds required picking it.
  const minDurationBox = drawer.getByRole('textbox', { name: 'Select a Min Duration' });
  let minDuration: string;
  if (await minDurationBox.isDisabled()) {
    minDuration = (await minDurationBox.inputValue()).trim();
    expect(minDuration, 'disabled Min Duration should already have a value').not.toBe('');
  } else {
    await minDurationBox.click();
    const minDurationOption = drawer.getByTestId('drawer-min-duration-li-element').first();
    minDuration = (await minDurationOption.innerText()).trim();
    await minDurationOption.click();
  }
  await drawer.getByRole('textbox', { name: 'Price/Slot (JPY) *' }).fill(r.price);
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer).toBeHidden();
  return minDuration;
}

/** Room Rate 表格中的数据行(Add / Edit / 详情页通用;表头含 "Room Rate Name") */
export function rateRows(page: Page): Locator {
  return page
    .getByRole('main')
    .getByRole('table')
    .filter({ has: page.getByRole('columnheader', { name: /Room Rate Name/ }) })
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: 'Expand Row' }) });
}

/**
 * 详情页中某个区块(Permanent Equipment / Add-On Equipment)的容器。
 * 已确认(详情页 /rooms/{id},没有 testid):
 *   - Permanent Equipment: 标题 "Permanent Equipment" + 标签 "Equipment Name",下面是设备名称文字
 *   - Add-On Equipment: 一个表格,列头 "Add-On Equipment Name" / "Price (JPY)";无数据时不显示表格
 */
export function detailSection(page: Page, title: 'Add-On Equipment'): Locator {
  return page
    .getByRole('main')
    .getByRole('table')
    .filter({ has: page.getByRole('columnheader', { name: new RegExp(`${title} Name`) }) });
}

/**
 * 详情页 Permanent Equipment 区块的文字:取 "Permanent Equipment" 与 "Add-On Equipment" 两个标题之间的内容。
 * 两个区块在 DOM 中是同一容器下的兄弟节点,没有单独包住 Permanent Equipment 的元素,因此按文字截取。
 */
export async function permanentEquipmentText(page: Page): Promise<string> {
  const text = await page.getByRole('main').innerText();
  const start = text.indexOf('Permanent Equipment');
  const end = text.indexOf('Add-On Equipment', start);
  if (start < 0 || end < 0) return '';
  return text.slice(start + 'Permanent Equipment'.length, end);
}

// ---------------------------------------------------------------------------
// 辅助函数: 保存 / 创建测试数据
// ---------------------------------------------------------------------------

/** 点击 Add Room 页面的 Save,返回新 Room(网关偶发 504 时按名称确认,与 EVN-141 一致) */
export async function saveNewRoom(page: Page, created: CreatedData, roomName: string): Promise<RoomRef> {
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: 'Save' })).toBeEnabled();
  const response = page.waitForResponse(isApi('POST', '/resources'), { timeout: PAGE_READY_TIMEOUT });
  await main.getByRole('button', { name: 'Save' }).click();
  const res = await response;
  const body = await res.text().catch(() => '');
  let roomId: string | undefined = /"resourceId":"([^"]+)"/.exec(body)?.[1];
  if (!roomId && res.status() >= 400 && res.status() < 500) {
    // 4xx 是后端明确拒绝(不是网关超时),不再按名称轮询 60 秒,直接报出后端返回的原因
    throw new Error(
      `Room ${roomName} 保存被拒绝: HTTP ${res.status()} ${body.slice(0, 500)}\n请求体: ${(res.request().postData() ?? '(no body)').slice(0, 2000)}`
    );
  }
  if (!roomId) {
    await expect
      .poll(async () => (roomId = await findRoomIdByName(page, roomName)), {
        message: `Room 保存返回 HTTP ${res.status()},且未能在列表中找到 ${roomName}`,
        timeout: PAGE_READY_TIMEOUT,
      })
      .toBeTruthy();
  }
  created.roomIds.push(roomId!);
  return { id: roomId!, name: roomName };
}

/** 通过 UI(Add Room 页面)创建测试 Room;Room Rate 为保存的必填项,默认添加 ROOM_DATA.roomRate */
export async function createRoomViaUi(page: Page, created: CreatedData, opts: RoomOptions = {}): Promise<CreatedRoom> {
  const name = uniqueName(opts.nameLabel ?? 'RM');
  await openAddRoom(page);
  await fillRoomInformation(page, name, opts);
  if (opts.photos?.length) await uploadPhotosAndWait(page, opts.photos);
  if (opts.permanentEquipment) await addPermanentEquipment(page, opts.permanentEquipment);
  const addOnName = opts.addOn ? await addAddOnEquipment(page, ROOM_DATA.addOnPrice) : undefined;
  await addRoomRate(page, opts.rateDays ?? ROOM_DATA.roomRate.days, opts.rateWindow);
  const room = await saveNewRoom(page, created, name);
  return { ...room, addOnName };
}

/**
 * 点击 Edit Room 页面的 Save 并等待保存成功。
 * QA 网关偶发 504(combookingas-gateway-timeout),但后端实际已保存;遇到 504 不直接失败,
 * 由调用方随后在详情页断言数据是否真正保存(与 saveNewRoom 的处理一致)。
 */
export async function saveRoomEdit(page: Page, id: string): Promise<void> {
  const save = page.getByRole('main').getByRole('button', { name: 'Save' });
  await expect(save).toBeEnabled();
  const response = page.waitForResponse(isRoomMutation(id), { timeout: PAGE_READY_TIMEOUT });
  await save.click();
  const res = await response;
  if (res.status() === 504) {
    test.info().annotations.push({ type: 'warning', description: `保存 Room ${id} 返回 HTTP 504,改为在详情页确认结果` });
    await page.waitForTimeout(2000);
    return;
  }
  if (!res.ok()) throw new Error(`保存 Room ${id} 失败: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  await expect(page).not.toHaveURL(/\/rooms\/edit\//, { timeout: PAGE_READY_TIMEOUT });
}

// ---------------------------------------------------------------------------
// 辅助函数: Combine Room 页面(/rooms/combine/add/{baseId})
// 已确认(2026-10-05 QA 只读探测):
//   - 标题 "Combine Room";按钮 Cancel / Save(必填项完成前 Save 为 disabled)
//   - Adjacent Rooms: "+ Add Adjacent Room" 每次新增一行;每行 data-testid="adjacent-room-card-{key}",
//     下拉 textbox "Adjacent Room Name",删除按钮 "Delete adjacent room",
//     行内文字 "Maximum Capacity: {n} Room Layout: {layout}"
//   - 下拉候选: 同一 Facility 的 Active 单个 Room;不含 Base Room;其他行已选中的 Room 不再出现
//   - 选中后出现 "Rooms Combined With"(data-testid=rooms-combined-with-test-id)与
//     "Summary of Combined Rooms"(data-testid=summary-of-combined-rooms-test-id):
//       Room Name = "Base + A + B",Square Footage = 合计 "{n} sqft",
//       Maximum Capacity = 合计(input#input-maximum-capacity,可编辑)
// ---------------------------------------------------------------------------

export const COMBINE_ROOM_URL = (baseId: string) => `${ADMIN_ORIGIN}/en-us/affiliate/booking/rooms/combine/add/${baseId}`;

/** 从 Room Listing 的行菜单进入 Combine Room 页面(与用户确认的入口一致) */
export async function openCombineRoomFromList(page: Page, base: RoomRef): Promise<void> {
  await gotoRoomList(page);
  await searchRoom(page, base.name);
  await openRowMenuItem(page, base.name, 'Combine Room');
  await expect(page).toHaveURL(new RegExp(`/rooms/combine/add/${base.id}`), { timeout: PAGE_READY_TIMEOUT });
  await expect(page.getByRole('main').getByRole('button', { name: '+ Add Adjacent Room' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

/** 所有 Adjacent Room 行(按页面顺序) */
export function adjacentRoomCards(page: Page): Locator {
  return page.getByRole('main').locator('[data-testid^="adjacent-room-card-"]');
}

/** 新增一行 Adjacent Room,返回该行 */
export async function addAdjacentRoomRow(page: Page): Promise<Locator> {
  const before = await adjacentRoomCards(page).count();
  await page.getByRole('main').getByRole('button', { name: '+ Add Adjacent Room' }).click();
  await expect(adjacentRoomCards(page)).toHaveCount(before + 1);
  return adjacentRoomCards(page).nth(before);
}

/**
 * 展开某一行的 Adjacent Room 下拉,返回该行的候选名称(读取后收起下拉)。
 * 只读取当前行 card 内的 option(每行有自己的 listbox,其他行的 listbox 在 DOM 中隐藏)。
 */
export async function adjacentRoomOptions(page: Page, card: Locator): Promise<string[]> {
  const box = card.getByRole('textbox', { name: 'Adjacent Room Name' });
  await box.click();
  const options = card.getByRole('option');
  await expect(options.first()).toBeVisible();
  const names = (await options.allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  await box.click(); // 再次点击收起下拉
  await expect(options.first()).toBeHidden();
  return names;
}

/**
 * 在指定行选择一个 Adjacent Room 并校验回显。
 * 注意: 页面上每一行都有自己的下拉 listbox(其他行的下拉在 DOM 中保持隐藏),
 * 因此只在当前行的 card 内查找选项,不能用全局 [role=option]:visible
 * (否则会匹配到正在收起动画中的其他行选项,点击时报 "element is not visible")。
 */
export async function selectAdjacentRoom(page: Page, card: Locator, roomName: string): Promise<void> {
  const box = card.getByRole('textbox', { name: 'Adjacent Room Name' });
  await box.click();
  await card.getByRole('option', { name: roomName, exact: true }).click();
  await expect(box).toHaveValue(roomName);
}

/** 新增一行并选择 Adjacent Room,返回该行 */
export async function addAdjacentRoom(page: Page, roomName: string): Promise<Locator> {
  const card = await addAdjacentRoomRow(page);
  await selectAdjacentRoom(page, card, roomName);
  return card;
}

export function roomsCombinedWithSection(page: Page): Locator {
  return page.getByRole('main').getByTestId('rooms-combined-with-test-id');
}

export function combinedSummarySection(page: Page): Locator {
  return page.getByRole('main').getByTestId('summary-of-combined-rooms-test-id');
}

/** Summary 中的 Maximum Capacity 输入框(已确认 id=input-maximum-capacity) */
export function combinedCapacityInput(page: Page): Locator {
  return page.getByRole('main').locator('input#input-maximum-capacity');
}

export interface CombinedSummary {
  roomName: string;
  squareFootage: number;
  maximumCapacity: number;
}

/**
 * Summary 中某个字段的 textbox:按 label 文本定位最内层的 [label + textbox] 容器。
 * 2026-10-19 新域名页面快照确认: Summary 字段已从纯文本改为输入框,label 末尾带 " *"
 * (如 "Room Name *"、"Total Square Footage *"),且 Total Square Footage 的 textbox 没有 accessible name。
 */
function summaryFieldInput(section: Locator, label: RegExp): Locator {
  const page = section.page();
  return section
    .locator('div')
    .filter({ has: page.getByText(label) })
    .filter({ has: page.getByRole('textbox') })
    .last()
    .getByRole('textbox')
    .first();
}

/** 输入框存在则读取其值;不存在(旧页面为纯文本)返回 undefined,由调用方回退到 innerText 解析 */
async function inputValueIfPresent(input: Locator): Promise<string | undefined> {
  const present = await input
    .waitFor({ state: 'attached', timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  return present ? (await input.inputValue()).trim() : undefined;
}

/** 读取 Summary of Combined Rooms 中自动生成的名称 / 面积 / 容量(新页面读输入框,旧页面回退到文本解析) */
export async function readCombinedSummary(page: Page): Promise<CombinedSummary> {
  const section = combinedSummarySection(page);
  await expect(section).toBeVisible();

  // Room Name: 新页面为 label "Room Name *" + textbox(accessible name "Room Name & Floor")
  const nameInput = section
    .getByRole('textbox', { name: 'Room Name & Floor' })
    .or(summaryFieldInput(section, /^\s*Room Name\s*\*?\s*$/))
    .first();
  // Total Square Footage: 新页面为 label "Total Square Footage *" + disabled textbox,值如 "750 sqft"
  const footageInput = summaryFieldInput(section, /^\s*(Total\s+)?Square Footage\s*\*?\s*$/);

  const nameValue = await inputValueIfPresent(nameInput);
  const footageValue = await inputValueIfPresent(footageInput);

  // 旧页面(纯文本)兼容: 输入框不存在时按 innerText 解析
  const legacyText = nameValue === undefined || footageValue === undefined
    ? (await section.innerText()).replace(/\s+/g, ' ')
    : '';
  const roomName = nameValue ?? /Room Name\s*(.+?)\s*Room Layout/.exec(legacyText)?.[1]?.trim() ?? '';
  const footageRaw = footageValue ?? /Square Footage\s*([\d,]+)\s*sqft/.exec(legacyText)?.[1];
  const squareFootage = Number(/[\d,]+/.exec(footageRaw ?? '')?.[0]?.replace(/,/g, '') ?? NaN);

  const maximumCapacity = Number(await combinedCapacityInput(page).inputValue());
  return { roomName, squareFootage, maximumCapacity };
}

/**
 * 通过 UI 创建 Combined Room(用户提供的流程 + 设计稿):
 * Listing "..." -> Combine Room -> /rooms/combine/add/{baseId} -> + Add Adjacent Room ->
 * 选择 Adjacent Room -> + Add Room Rate -> Save。Combined Room 默认 Active。
 * 注: Combine 页面 Save 前是否还有其他必填项未确认,Room Rate 按 Add Room 的规则添加。
 */
export async function createCombinedRoomViaUi(page: Page, created: CreatedData, base: RoomRef, adjacent: RoomRef): Promise<RoomRef> {
  await openCombineRoomFromList(page, base);
  await addAdjacentRoom(page, adjacent.name);
  await addRoomRate(page, ROOM_DATA.roomRate.days);
  return saveCombinedRoom(page, created, [base.name, adjacent.name]);
}

/** 点击 Combine Room 页面的 Save,按名称查找并记录新建的 Combined Room(网关偶发 504 时也能确认) */
export async function saveCombinedRoom(page: Page, created: CreatedData, expectedNames: string[]): Promise<RoomRef> {
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: 'Save' })).toBeEnabled();
  const response = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.includes('/combookingas/v1/resources'),
    { timeout: PAGE_READY_TIMEOUT }
  );
  await main.getByRole('button', { name: 'Save' }).click();
  const res = await response;
  // 附上创建请求体,便于核对页面上选择的值(如 Summary 中的 Room Status)是否被提交
  await test.info().attach('combined-room-create-request', {
    body: `HTTP ${res.status()}\n${res.request().postData() ?? '(no body)'}`,
    contentType: 'text/plain',
  });
  const statusInBody = (res.request().postData() ?? '').match(/"status"\s*:\s*"[^"]*"/g);
  console.log(`[saveCombinedRoom] POST HTTP ${res.status()} status 字段: ${statusInBody?.join(', ') ?? '(请求体中没有 status)'}`);
  // 只接受 type=combined-room、组成 Room 完全一致、且不是本用例创建的子房间(单个 Room)的 ID。
  // 新接口没有 venueNames,组成 Room 通过 venueIds 换算(见 componentRoomNames),因此需要完整的 Room 列表。
  const isTargetCombined = (r: RoomData | undefined, all: RoomData[]) => {
    if (!r || r.type !== 'combined-room' || created.roomIds.includes(r.resourceId)) return false;
    const parts = componentRoomNames(r, all);
    return parts.length === expectedNames.length && expectedNames.every((n) => parts.includes(n));
  };

  // 1) 优先使用创建接口返回的 resourceId,并用 GET 校验其确实是该 Combined Room
  let combinedId: string | undefined;
  if (res.ok()) {
    const fromResponse: string | undefined = await res
      .json()
      .then((b) => b?.data?.resourceId)
      .catch(() => undefined);
    if (fromResponse && isTargetCombined(await getRoom(page, fromResponse).catch(() => undefined), await listRooms(page))) {
      combinedId = fromResponse;
    }
  }
  // 2) 504 等情况: 从列表按组成 Room 查找(同样排除子房间 ID)
  if (!combinedId) {
    const findCombined = async () => {
      const all = await listRooms(page);
      return all.find((r) => isTargetCombined(r, all))?.resourceId;
    };
    await expect
      .poll(async () => (combinedId = await findCombined()), {
        message: `Combined Room 保存返回 HTTP ${res.status()},且未能找到由 ${expectedNames.join(' + ')} 组成的 Combined Room`,
        timeout: PAGE_READY_TIMEOUT,
      })
      .toBeTruthy();
  }
  created.combinedIds.push(combinedId!);
  return { id: combinedId!, name: expectedNames.join(' + ') };
}

// ---------------------------------------------------------------------------
// 辅助函数: Room Thumbnail(s) 上传(Test Case 3 / 4;选择器与 EVN-64 Facility 上传组件相同,已确认)
// ---------------------------------------------------------------------------

export interface UploadFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export function uploadCounter(page: Page): Locator {
  return page.getByTestId('image-thumbnail-editor-count');
}

export function uploadCounterText(count: number): RegExp {
  return new RegExp(`Uploaded\\s*${count}\\s*/\\s*${ROOM_UPLOAD_LIMITS.maxPhotos}\\s*photos`, 'i');
}

export function uploadedThumbnails(page: Page): Locator {
  return page.getByTestId('image-thumbnail-container').getByRole('img');
}

export async function uploadPhotos(page: Page, files: UploadFile[]): Promise<void> {
  await page.getByTestId('image-thumbnail-editor-input').setInputFiles(files);
}

/**
 * 与手动操作一致: 逐张上传,并等待该照片真正上传到 S3(PUT 成功)后再上传下一张。
 * 一次性同时选择多张时,前端会中断前一个 S3 上传(net::ERR_ABORTED),导致保存后 images 为空。
 * startCount: 上传前已有的照片数(Edit 页面可能已有照片)。
 */
export async function uploadPhotosAndWait(page: Page, files: UploadFile[], startCount = 0): Promise<void> {
  for (const [i, photo] of files.entries()) {
    const s3Put = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().includes('.amazonaws.com'),
      { timeout: PAGE_READY_TIMEOUT }
    );
    await uploadPhotos(page, [photo]);
    const res = await s3Put;
    expect(res.ok(), `第 ${i + 1} 张照片上传到 S3 失败: HTTP ${res.status()}`).toBeTruthy();
    await expect(uploadCounter(page)).toHaveText(uploadCounterText(startCount + i + 1));
  }
  await expect(uploadedThumbnails(page)).toHaveCount(startCount + files.length);
}

/** 校验上传被拒绝: 计数与缩略图数量保持不变;若配置了错误文案,同时校验提示 */
export async function expectUploadRejected(page: Page, expectedCount: number): Promise<void> {
  await expect(uploadCounter(page)).toHaveText(uploadCounterText(expectedCount));
  await expect(uploadedThumbnails(page)).toHaveCount(expectedCount);
  if (ROOM_UPLOAD_LIMITS.rejectMessagePattern) {
    await expect(page.getByText(new RegExp(ROOM_UPLOAD_LIMITS.rejectMessagePattern, 'i')).first()).toBeVisible();
  }
}

/**
 * 用浏览器 canvas 生成页面建议尺寸(1002 x 400)的真实 PNG / JPEG,不依赖额外的库。
 * 每张图颜色不同,便于在截图中区分上传顺序。
 */
export async function realImage(page: Page, baseName: string, mimeType: string, width = 1002, height = 400): Promise<UploadFile> {
  const dataUrl = await page.evaluate(
    ({ w, h, mime, seed }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, `hsl(${(seed * 67) % 360}, 70%, 55%)`);
      grad.addColorStop(1, `hsl(${(seed * 67 + 120) % 360}, 70%, 35%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 48px sans-serif';
      ctx.fillText(`Playwright Room Photo ${seed}`, 40, h / 2);
      return canvas.toDataURL(mime, 0.9);
    },
    { w: width, h: height, mime: mimeType, seed: Number(/(\d+)$/.exec(baseName)?.[1] ?? 1) }
  );
  const buffer = Buffer.from(dataUrl.split(',')[1], 'base64');
  return { name: `${baseName}.${mimeType === 'image/png' ? 'png' : 'jpg'}`, mimeType, buffer };
}

/** 1x1 像素的有效 PNG / JPEG;padToBytes 用于生成超过大小限制的文件(在文件末尾追加填充字节) */
export function validImage(baseName: string, mimeType: string, padToBytes = 0): UploadFile {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  const jpg = Buffer.from(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
    'base64'
  );
  const isPng = mimeType === 'image/png';
  const base = isPng ? png : jpg;
  const buffer = padToBytes > base.length ? Buffer.concat([base, Buffer.alloc(padToBytes - base.length)]) : base;
  return { name: `${baseName}.${isPng ? 'png' : 'jpg'}`, mimeType, buffer };
}

export function tinyGif(): Buffer {
  return Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
}

// ---------------------------------------------------------------------------
// 辅助函数: Active Booking(Test Case 15 / 18)
//
// 代码库中没有现成的 "创建 / 查找 Active Booking" helper(NGCOM-MyBookings / NGCOM-BookARoom 只读取
// 页面展示,不创建预订),因此在这里实现。功能尚未部署,以下流程依据用户提供的设计稿:
//   ABO Portal Room 详情 -> "Book Room"(実際は "予約する")-> Choose Date & Time (1/2) -> Next
//   -> Add Booking Details (2/2) -> Checkout
// 弹窗内的选择器 / 文案均为假设(见 tests/data/room.data.ts 的 ACTIVE_BOOKING),部署后需核对。
// ---------------------------------------------------------------------------

/**
 * 找到/准备一个存在 Active Booking 的 Room:
 *   1) 若配置了 ROOM_WITH_ACTIVE_BOOKING,直接使用该现有 Room(不创建数据);
 *   2) 否则在 Admin 创建一个 Active 的测试 Room,再在 ABO Portal 中为它创建一条 Booking。
 */
export async function ensureRoomWithActiveBooking(page: Page, browser: Browser, created: CreatedData): Promise<RoomRef> {
  if (ACTIVE_BOOKING.existingRoomName) {
    const id = await findRoomIdByName(page, ACTIVE_BOOKING.existingRoomName);
    if (!id) throw new Error(`未找到 ROOM_WITH_ACTIVE_BOOKING 指定的 Room: ${ACTIVE_BOOKING.existingRoomName}`);
    return { id, name: ACTIVE_BOOKING.existingRoomName };
  }
  const room = await createRoomViaUi(page, created, {
    facilityName: ACTIVE_BOOKING.aboLocation,
    rateDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  });
  await bookRoomOnAbo(page, browser, created, room);
  return room;
}

/**
 * Create one paid ABO booking on the given automation-created Room (single or combined) and wait until the
 * backend knows it (see waitUntilAdminSeesBooking). The Room id is registered for cleanup BEFORE booking,
 * so afterEach (cancelAboBookingsForRoom) cancels the booking even if a later step fails.
 */
export async function bookRoomOnAbo(page: Page, browser: Browser, created: CreatedData, room: RoomRef): Promise<string> {
  (created.aboBookingRoomIds ??= []).push(room.id);
  let bookingNumber = '';
  await withAboPortal(browser, async (abo) => {
    bookingNumber = await createAboBooking(abo, room);
  });
  await waitUntilAdminSeesBooking(page, bookingNumber, room);
  return bookingNumber;
}

/**
 * The backend only blocks Deactivate / Delete (HTTP 409 combookingas-resource-has-existing-bookings, confirmed on QA
 * 2026-11-13) once it knows the booking. Right after paying, that check lags: a booking ~30 s old did NOT block
 * (PATCH -> 200), while older bookings on the same kind of test Room did (DELETE -> 409).
 * So first wait until the Admin booking list shows the booking as booked + paid, then wait a settle time.
 */
async function waitUntilAdminSeesBooking(page: Page, bookingNumber: string, room: RoomRef): Promise<void> {
  await expect
    .poll(
      async () => {
        const res = await page.request.get(
          `${API_BASE}/booking-sessions?limit=100&searchTerm=${encodeURIComponent(bookingNumber)}`,
          { headers: API_HEADERS }
        );
        if (!res.ok()) return `HTTP ${res.status()}`;
        const s = ((await res.json()).data?.bookingSessions ?? []).find(
          (x: { bookingNumber: string }) => x.bookingNumber === bookingNumber
        );
        return s ? `${s.status}/${s.order?.paymentStatus}/${s.resource?.resourceId === room.id}` : 'not listed';
      },
      { message: `Admin booking list should show ${bookingNumber} as booked + paid on ${room.name}`, timeout: 120000, intervals: [5000] }
    )
    .toBe('booked/paid/true');
  await page.waitForTimeout(ACTIVE_BOOKING.settleMs);
}

/**
 * Cleanup for Test Case 15 / 18: cancel every own ABO booking on the given (automation-created) Room, as the ABO,
 * through cancelOwnBooking (Booking Details page, confirmed for EVN-311) and verify the status through the API.
 * The Room is new and only used by this test, so every booking on it was made by the test.
 * Never throws; anything not cancelled is reported as "CLEANUP NEEDED".
 */
export async function cancelAboBookingsForRoom(browser: Browser, roomId: string): Promise<void> {
  const origin = new URL(NGCOM_BOOKING_URL).origin;
  const context = await browser.newContext(fs.existsSync(NGCOM_AUTH_FILE) ? { storageState: NGCOM_AUTH_FILE } : {});
  try {
    const abo = await context.newPage();
    await ngcomLoginAndNavigate(abo, NGCOM_BOOKING_URL);
    const api = new BookingDetailApi(abo.request, origin);
    const mine: string[] = [];
    for (const item of await api.list('upcoming')) {
      if (item.status !== 'booked') continue;
      const onRoom =
        item.resource?.resourceId === roomId ||
        (!item.resource && (await api.booking(item.bookingId).catch(() => undefined))?.session?.resource?.id === roomId);
      if (onRoom) mine.push(item.bookingNumber);
    }
    if (mine.length === 0) {
      console.log(`[Room Management] cleanup: no ABO booking found on test Room ${roomId}`);
      return;
    }
    for (const bookingNumber of mine) {
      const r = await cancelOwnBooking(abo, origin, bookingNumber);
      await test.info().attach(`cleanup ABO booking (${bookingNumber})`, { body: JSON.stringify(r, null, 2), contentType: 'text/plain' });
      if (r.cancelled) console.log(`[Room Management] cleanup: ABO booking ${bookingNumber} ${r.detail}`);
      else reportCleanupNeeded('Room Management', `ABO booking ${bookingNumber} on test Room ${roomId} not cancelled: ${r.detail}`);
    }
  } catch (e) {
    reportCleanupNeeded('Room Management', `ABO booking cleanup for test Room ${roomId} failed: ${String(e).slice(0, 300)}`);
  } finally {
    await context.close().catch(() => {});
  }
}

/** 在独立的浏览器上下文中以 ABO 账号打开 ABO Portal(与 EVN-64 withAboPortal 相同) */
export async function withAboPortal(browser: Browser, fn: (abo: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext(fs.existsSync(NGCOM_AUTH_FILE) ? { storageState: NGCOM_AUTH_FILE } : {});
  const abo = await context.newPage();
  try {
    await ngcomLoginAndNavigate(abo, NGCOM_BOOKING_URL);
    await fn(abo);
  } finally {
    await context.close();
  }
}

/**
 * ABO Portal: 为测试 Room 创建一条已付款(booked)的预订。
 * 不再从「部屋を予約」轮播里找卡片(只显示默认场所的前 10 个房间,新建的 Room 不在其中),
 * 而是按 Room ID 打开房间详情页,复用 EVN-337 / MyBookings 已确认的 createPaidBooking 流程。
 */
export async function createAboBooking(abo: Page, room: RoomRef): Promise<string> {
  await AboBasePage.dismissConsentOverlay(abo);
  const created = await createPaidBooking(abo, {
    origin: new URL(NGCOM_BOOKING_URL).origin,
    bookingUrl: NGCOM_BOOKING_URL,
    roomId: room.id,
    offsetDays: ACTIVE_BOOKING.dateOffsetDays,
    purpose: `${ACTIVE_BOOKING.bookingPurposePrefix} ${Date.now()}`,
    cvv: ACTIVE_BOOKING.cvv,
    slotCount: 1,
    acceptPaidWithoutThankYou: true,
  });
  console.log(`[Room Management] ABO booking ${created.bookingNumber} (${created.slot}) created on test Room ${room.name}`);
  await test.info().attach(`active booking on ${room.name}`, { body: JSON.stringify(created, null, 2), contentType: 'text/plain' });
  return created.bookingNumber;
}

/**
 * 校验操作因 Active Booking 被阻止:
 *   - 若调用了接口,必须是失败响应(>= 400);
 *   - 页面显示 "Unable to ..." 弹窗(标题按 Combined Room 设计稿假设),说明中提到 booking。
 * 为便于排查,先把接口响应与页面提示附加到报告。
 */
export async function expectBlockedByActiveBooking(page: Page, response: Response | null, title: string): Promise<void> {
  const body = response ? await response.text().catch(() => '') : '(未调用接口)';
  const feedback = page.getByRole('dialog').or(page.getByRole('alert'));
  const shown = (await feedback.allInnerTexts().catch(() => [])).map((t) => t.trim()).filter(Boolean).join(' | ');
  await test.info().attach('active-booking-blocked', {
    body: `HTTP ${response?.status() ?? '-'} ${body}\nUI: ${shown}`,
    contentType: 'text/plain',
  });

  if (response) {
    expect(response.status(), `存在 Active Booking 时操作应被后端拒绝, 实际响应: ${body}`).toBeGreaterThanOrEqual(400);
  }
  const blocked = page.getByRole('dialog').filter({ hasText: title });
  await expect(blocked, `应显示 "${title}" 提示, 实际页面提示: "${shown}"`).toBeVisible();
  await expect(blocked).toContainText(new RegExp(ACTIVE_BOOKING.blockedMessagePattern, 'i'));
}
