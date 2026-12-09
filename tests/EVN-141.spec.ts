import { test, expect, Page, Locator, APIResponse, APIRequestContext } from '@playwright/test';
import { cleanupResources, cleanupLeftoverRooms } from './helpers/cleanup';

/**
 * 测试目标: Admin Portal - Manage Equipment (Story: EVN-141)
 *
 * 登录: 复用 chromium-admin 项目的 storageState(见 tests/admin.setup.ts / utils/adminAuth.ts),
 *       本文件不包含任何账号/密码/token。
 * 选择器: 全部来自对 QA 环境实际页面的探测结果(英文界面 /en-us/)。
 * 测试数据: 每个用例通过 UI 创建以 AUTO-EVN141- 为前缀的专用 Equipment / Room,
 *          afterEach 中通过 API 删除(先删 Room 再删 Equipment),并用 GET 确认已删除;没删掉的在报告中标 "CLEANUP NEEDED"。
 *          beforeAll 先删除上次中断运行留下的 AUTO-EVN141- 数据。不操作任何现有数据。
 */

const ADMIN_ORIGIN = new URL(
  process.env.FACILITY_BOOKING_URL ||
    'https://admin-qa.jp-preprod.ngcom.amway.net/en-us/affiliate/booking?tab=facilities'
).origin;
const EQUIPMENT_URL = `${ADMIN_ORIGIN}/en-us/affiliate/booking?tab=equipment`;
const ADD_ROOM_URL = `${ADMIN_ORIGIN}/en-us/affiliate/booking/rooms/add`;
const API_BASE = `${ADMIN_ORIGIN}/api/combookingas/v1`;

// Admin Portal 前端调用 combookingas API 时携带的固定业务头(非凭据,认证由 storageState 的 cookie 提供)
const API_HEADERS = {
  'x-amway-channel': 'WEB',
  'x-amway-tenant': '070',
  'x-amway-country': 'jp',
  'x-amway-vertical': 'DEFAULT',
  'accept-language': 'en-us',
};

const TEST_DATA = {
  prefix: 'AUTO-EVN141',
  facilityName: 'PJ8 Tower',
  quantity: 5,
  editedQuantity: 8,
  description: 'Created by Playwright EVN-141',
  editedDescription: 'Edited by Playwright EVN-141',
} as const;

// 页面加载较慢(首次渲染会显示 "Loading... Thank you for your patience.")
const PAGE_READY_TIMEOUT = 60 * 1000;

interface CreatedData {
  equipmentIds: string[];
  roomIds: string[];
}

test.describe('EVN-141 Admin Manage Equipment', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });

  let created: CreatedData;

  test.beforeAll(async ({ request }) => {
    // Leftovers of an interrupted run: AUTO-EVN141- Rooms (Equipment is deleted below once its Room is gone)
    await cleanupLeftoverRooms('EVN-141', request, API_BASE, API_HEADERS, `${TEST_DATA.prefix}-`);
    await cleanupLeftoverEquipment(request);
  });

  test.beforeEach(async () => {
    created = { equipmentIds: [], roomIds: [] };
  });

  test.afterEach(async ({ page }) => {
    // Rooms first (they hold the Equipment), then Equipment; each DELETE is verified with a GET (404)
    await cleanupResources('EVN-141', page.request, API_BASE, API_HEADERS, [
      ...created.roomIds.map((id) => ({ path: `/resources/${id}`, label: `Room ${id}` })),
      ...created.equipmentIds.map((id) => ({ path: `/equipment/${id}`, label: `Equipment ${id}` })),
    ]);
  });

  test('1. Search And Reset Equipment Listing Search', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    const pagination = page.getByText(/^\d+-\d+ of \d+$/);
    const initialPagination = (await pagination.innerText()).trim();

    await searchEquipment(page, eq.name);
    const rows = dataRows(page);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(eq.name);

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(searchBox(page)).toHaveValue('');
    await expect(pagination).toHaveText(initialPagination);
    expect(await dataRows(page).count()).toBeGreaterThan(1);
  });

  test('2. View Equipment Details From Listing', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created, { description: TEST_DATA.description });
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);

    await equipmentRow(page, eq.name).getByRole('button', { name: 'Expand Row' }).first().click();
    const panel = page.getByRole('dialog').filter({ hasText: 'Equipment Information' });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(eq.name);
    await expect(panel).toContainText('Active');
    await expect(panel).toContainText(String(TEST_DATA.quantity));
    await expect(panel).toContainText(TEST_DATA.facilityName);
    await expect(panel).toContainText(TEST_DATA.description);
    await expect(panel.getByRole('button', { name: 'Edit' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Delete' })).toBeVisible();
  });

  test('3. Add New Equipment With Valid Details', async ({ page }) => {
    const name = uniqueName('ADD');
    await gotoEquipmentList(page);
    await page.getByRole('button', { name: 'Add New Equipment' }).click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Add Equipment' });
    const save = dialog.getByRole('button', { name: 'Save' });

    // Status 默认为 Active;每填一个必填项前 Save 都应保持 disabled
    await expect(dialog.getByRole('textbox', { name: 'Select Status' })).toHaveValue('Active');
    await expect(save).toBeDisabled();
    await dialog.getByRole('textbox', { name: 'Name *' }).fill(name);
    await expect(save).toBeDisabled();
    await dialog.getByRole('textbox', { name: 'Qty *' }).fill(String(TEST_DATA.quantity));
    await expect(save).toBeDisabled();
    await selectOption(dialog, 'Select Facility', TEST_DATA.facilityName);
    await expect(save).toBeEnabled(); // Description 为可选项

    const response = page.waitForResponse(isApi('POST', '/equipment'));
    await save.click();
    const res = await response;
    expect(res.status()).toBe(201);
    created.equipmentIds.push((await res.json()).data.equipmentId);
    await expect(dialog).toBeHidden();

    await searchEquipment(page, name);
    const row = equipmentRow(page, name);
    await expect(row).toBeVisible();
    await expect(row).toContainText('Active');
    await expect(row).toContainText(TEST_DATA.facilityName);
  });

  test('4. Prevent Equipment With Duplicate Name Under Same Facility', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    await page.getByRole('button', { name: 'Add New Equipment' }).click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Add Equipment' });
    await selectOption(dialog, 'Select Facility', TEST_DATA.facilityName);
    await dialog.getByRole('textbox', { name: 'Qty *' }).fill(String(TEST_DATA.quantity));
    await dialog.getByRole('textbox', { name: 'Name *' }).fill(eq.name);

    const response = page.waitForResponse(isApi('POST', '/equipment'));
    await dialog.getByRole('button', { name: 'Save' }).click();
    const res = await response;
    const body = await res.text();
    const dupId = /"equipmentId":"([^"]+)"/.exec(body)?.[1];
    if (dupId) created.equipmentIds.push(dupId); // 若系统错误地放行,也要清理
    expect(res.status(), `重复名称应被拒绝, 实际响应: ${body}`).toBeGreaterThanOrEqual(400);
    await expect(page.getByText(/already exists|duplicate/i).first()).toBeVisible();

    // 同名 Equipment 仍然只有一条
    await page.keyboard.press('Escape');
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await expect(equipmentRow(page, eq.name)).toHaveCount(1);
  });

  test('5. Edit Existing Equipment Details', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Edit');

    const dialog = page.getByRole('dialog').filter({ hasText: 'Edit Equipment' });
    await expect(dialog.getByRole('textbox', { name: 'Name *' })).toHaveValue(eq.name);
    await dialog.getByRole('textbox', { name: 'Qty *' }).fill(String(TEST_DATA.editedQuantity));
    await dialog.getByRole('textbox', { name: 'Enter Description' }).fill(TEST_DATA.editedDescription);

    const response = page.waitForResponse(isApi('PATCH', `/equipment/${eq.id}`));
    await dialog.getByRole('button', { name: 'Save' }).click();
    expect((await response).ok()).toBeTruthy();
    await expect(dialog).toBeHidden();

    const row = equipmentRow(page, eq.name);
    await expect(row).toContainText(String(TEST_DATA.editedQuantity));
    const data = await getEquipment(page, eq.id);
    expect(data.quantity).toBe(TEST_DATA.editedQuantity);
    expect(data.description).toBe(TEST_DATA.editedDescription);
  });

  test('6. Deactivate Equipment Via Edit Status When Not Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Edit');

    const dialog = page.getByRole('dialog').filter({ hasText: 'Edit Equipment' });
    await selectOption(dialog, 'Select Status', 'Inactive');
    const response = page.waitForResponse(isApi('PATCH', `/equipment/${eq.id}`));
    await dialog.getByRole('button', { name: 'Save' }).click();
    expect((await response).ok()).toBeTruthy();
    await expect(dialog).toBeHidden();

    await expect(equipmentRow(page, eq.name)).toContainText('Inactive');
    expect((await getEquipment(page, eq.id)).status).toBe('inactive');
  });

  test('7. Deactivate Equipment Via Edit Status When Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    const room = await createActiveRoomUsingEquipment(page, created, eq.id);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Edit');

    const dialog = page.getByRole('dialog').filter({ hasText: 'Edit Equipment' });
    await selectOption(dialog, 'Select Status', 'Inactive');
    const patch = page.waitForResponse(isApi('PATCH', `/equipment/${eq.id}`)).catch(() => null);
    await dialog.getByRole('button', { name: 'Save' }).click();

    await expectBlockedByActiveRoom(page, room, await patch);
    expect((await getEquipment(page, eq.id)).status).toBe('active');
  });

  test('8. Deactivate Equipment Not Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Deactivate');

    const confirm = page.getByRole('dialog').filter({ hasText: 'Deactivate Equipment' });
    await expect(confirm).toContainText('Are you sure you want to deactivate this equipment?');
    const response = page.waitForResponse(isApi('PATCH', `/equipment/${eq.id}`));
    await confirm.getByRole('button', { name: 'Confirm' }).click();
    expect((await response).ok()).toBeTruthy();

    await expect(equipmentRow(page, eq.name)).toContainText('Inactive');
    expect((await getEquipment(page, eq.id)).status).toBe('inactive');

    // Inactive 的 Equipment 不应出现在 Add Room 的 Equipment 选择列表中(只打开下拉,不保存 Room)
    const options = await addRoomEquipmentOptions(page);
    expect(options.length).toBeGreaterThan(0);
    expect(options).not.toContain(eq.name);
  });

  test('9. Deactivate Equipment Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    const room = await createActiveRoomUsingEquipment(page, created, eq.id);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Deactivate');

    const patch = page.waitForResponse(isApi('PATCH', `/equipment/${eq.id}`)).catch(() => null);
    const confirm = page.getByRole('dialog').filter({ hasText: 'Deactivate Equipment' });
    await confirm.getByRole('button', { name: 'Confirm' }).click();

    await expectBlockedByActiveRoom(page, room, await patch);
    expect((await getEquipment(page, eq.id)).status).toBe('active');
  });

  test('10. Delete Equipment Not Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Delete');

    const confirm = page.getByRole('dialog').filter({ hasText: 'Delete Equipment' });
    await expect(confirm).toContainText('This action cannot be undone.');
    const response = page.waitForResponse(isApi('DELETE', `/equipment/${eq.id}`));
    await confirm.getByRole('button', { name: 'Confirm' }).click();
    expect((await response).ok()).toBeTruthy();

    await expect(equipmentRow(page, eq.name)).toHaveCount(0);
    const res = await page.request.get(`${API_BASE}/equipment/${eq.id}`, { headers: API_HEADERS });
    expect(res.status()).toBe(404);
  });

  test('11. Delete Equipment Used By Active Room', async ({ page }) => {
    const eq = await createEquipmentViaUi(page, created);
    const room = await createActiveRoomUsingEquipment(page, created, eq.id);
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await openRowMenuItem(page, eq.name, 'Delete');

    const del = page.waitForResponse(isApi('DELETE', `/equipment/${eq.id}`)).catch(() => null);
    const confirm = page.getByRole('dialog').filter({ hasText: 'Delete Equipment' });
    await confirm.getByRole('button', { name: 'Confirm' }).click();

    await expectBlockedByActiveRoom(page, room, await del);
    await page.keyboard.press('Escape');
    await gotoEquipmentList(page);
    await searchEquipment(page, eq.name);
    await expect(equipmentRow(page, eq.name)).toHaveCount(1);
    expect((await getEquipment(page, eq.id)).status).toBe('active');
  });
});

// ---------------------------------------------------------------------------
// 辅助函数
// ---------------------------------------------------------------------------

interface EquipmentRef {
  id: string;
  name: string;
}

let nameSeq = 0;

/** 生成唯一的自动化测试名称,统一前缀便于识别与清理 */
function uniqueName(label: string): string {
  nameSeq += 1;
  return `${TEST_DATA.prefix}-${label}-${Date.now()}-${nameSeq}`;
}

/** 匹配 combookingas API 的响应(按方法 + 路径后缀) */
function isApi(method: string, path: string) {
  return (r: { url(): string; request(): { method(): string } }) =>
    r.request().method() === method && new URL(r.url()).pathname.endsWith(`/combookingas/v1${path}`);
}

/**
 * 通过 UI(Add New Equipment 弹窗)创建一个 Active 的测试 Equipment,并登记清理。
 * 注: 直接用 page.request POST /equipment 会被后端以 400 combookingas-validation-failed 拒绝
 *     (同样的请求体经浏览器页面发出则返回 201),因此前置数据统一走 UI 创建;GET/DELETE 可直接走 API。
 */
async function createEquipmentViaUi(
  page: Page,
  created: CreatedData,
  opts: { description?: string; label?: string } = {}
): Promise<EquipmentRef> {
  const name = uniqueName(opts.label ?? 'EQ');
  await gotoEquipmentList(page);
  await page.getByRole('button', { name: 'Add New Equipment' }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Add Equipment' });
  await selectOption(dialog, 'Select Facility', TEST_DATA.facilityName);
  await dialog.getByRole('textbox', { name: 'Qty *' }).fill(String(TEST_DATA.quantity));
  if (opts.description) {
    await dialog.getByRole('textbox', { name: 'Enter Description' }).fill(opts.description);
  }
  await dialog.getByRole('textbox', { name: 'Name *' }).fill(name);
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled();

  const response = page.waitForResponse(isApi('POST', '/equipment'));
  await dialog.getByRole('button', { name: 'Save' }).click();
  const res = await response;
  if (res.status() !== 201) {
    throw new Error(`创建测试 Equipment ${name} 失败: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  }
  const id: string = (await res.json()).data.equipmentId;
  created.equipmentIds.push(id);
  await expect(dialog).toBeHidden();
  return { id, name };
}

async function getEquipment(page: Page, id: string): Promise<{ status: string; quantity: number; description: string }> {
  const res = await page.request.get(`${API_BASE}/equipment/${id}`, { headers: API_HEADERS });
  await expectStatus(res, 200, `查询 Equipment ${id}`);
  return (await res.json()).data;
}

/**
 * Leftovers of an interrupted run: delete every Equipment named AUTO-EVN141-* (verified, reported if still there).
 * Confirmed 2026-10-30: GET /equipment?limit=100 -> data.equipment[] + pagination.next (cursor, sent back as `next`);
 * the first page can be short (9 rows) while more pages exist, so all pages are read.
 */
async function cleanupLeftoverEquipment(request: APIRequestContext): Promise<void> {
  const list: { equipmentId: string; name?: string }[] = [];
  let next: string | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await request.get(`${API_BASE}/equipment?limit=100${next ? `&next=${encodeURIComponent(next)}` : ''}`, { headers: API_HEADERS });
    if (!res.ok()) {
      console.log(`[EVN-141] leftover Equipment check stopped: GET /equipment -> HTTP ${res.status()}`);
      break;
    }
    const body = await res.json();
    const rows = body.data?.equipment ?? [];
    list.push(...rows);
    next = body.pagination?.next || undefined;
    if (!next || rows.length === 0) break;
  }
  const ours = list.filter((e) => e.name?.startsWith(`${TEST_DATA.prefix}-`));
  if (ours.length === 0) return;
  console.log(`[EVN-141] removing ${ours.length} leftover Equipment`);
  await cleanupResources(
    'EVN-141 leftovers',
    request,
    API_BASE,
    API_HEADERS,
    ours.map((e) => ({ path: `/equipment/${e.equipmentId}`, label: `Equipment ${e.name}` }))
  );
}

async function expectStatus(res: APIResponse, status: number, action: string): Promise<void> {
  if (res.status() !== status) {
    throw new Error(`${action} 失败: HTTP ${res.status()} ${(await res.text()).slice(0, 500)}`);
  }
}

/** 按 Room 名称查找 resourceId(Room 保存接口偶尔返回 504,但后端实际已创建) */
async function findRoomIdByName(page: Page, roomName: string): Promise<string | undefined> {
  const res = await page.request.get(`${API_BASE}/resources?limit=100`, { headers: API_HEADERS });
  if (!res.ok()) return undefined;
  // 新域名(2026-10-19 起)返回 name,不再返回 venueNames;两者都检查
  const resources: { resourceId: string; name?: string; venueNames?: string[] }[] = (await res.json()).data?.resources ?? [];
  return resources.find((r) => r.name === roomName || r.venueNames?.includes(roomName))?.resourceId;
}

async function gotoEquipmentList(page: Page): Promise<void> {
  await page.goto(EQUIPMENT_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Add New Equipment' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  await expect(page.getByText(/^\d+-\d+ of \d+$/)).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
}

function searchBox(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Search by Equipment or Facility name' });
}

/**
 * 注意(已确认的后端缺陷): GET /equipment?name=... 先按 10 条分页、再在当前页内按名称过滤,
 * 前端只读第 1 页。当 Equipment 总数 > 10 且目标不在第 1 页时,搜索会返回空列表(No Results Available)。
 * 失败时把最后一次搜索接口的响应附加到报告,便于提交缺陷。
 */
async function searchEquipment(page: Page, keyword: string): Promise<void> {
  await searchBox(page).fill(keyword);
  const response = page.waitForResponse(
    (r) => isApi('GET', '/equipment')(r) && new URL(r.url()).searchParams.get('name') === keyword
  );
  await page.getByRole('button', { name: 'Search' }).click();
  const res = await response;
  const lastResponse = `${res.url()}\nHTTP ${res.status()}\n${(await res.text().catch(() => '')).slice(0, 3000)}`;
  try {
    await expect(equipmentRow(page, keyword).first()).toBeVisible();
  } catch (e) {
    await test.info().attach('search-response', { body: lastResponse, contentType: 'text/plain' });
    throw e;
  }
}

/** Listing 中的数据行(每行末尾有 "..." 操作按钮;表格中还有空的分隔 row) */
function dataRows(page: Page): Locator {
  return page.getByRole('row').filter({ has: page.getByRole('button', { name: '...' }) });
}

async function openRowMenuItem(page: Page, name: string, item: 'Edit' | 'Deactivate' | 'Delete'): Promise<void> {
  await equipmentRow(page, name).getByRole('button', { name: '...' }).click();
  // 2026-10-19(新域名)起 "..." 菜单渲染为 menu > menuitem;保留 listitem 兼容旧结构
  await page
    .getByRole('menuitem', { name: item, exact: true })
    .or(page.getByRole('listitem').filter({ hasText: new RegExp(`^\\s*${item}\\s*$`) }))
    .first()
    .click();
}

function equipmentRow(page: Page, name: string): Locator {
  return dataRows(page).filter({ hasText: name });
}

/** 自定义下拉: 点击 textbox 打开 -> 选择 option -> 校验回显 */
async function selectOption(root: Page | Locator, textboxName: string, option: string): Promise<void> {
  const textbox = root.getByRole('textbox', { name: textboxName, exact: true });
  await textbox.click();
  await root.getByRole('option', { name: option, exact: true }).click();
  await expect(textbox).toHaveValue(option);
}

/**
 * Negative 校验: 操作被阻止,且提示中列出正在使用该 Equipment 的 Active Room(名称或 ID)。
 * response 为 null 表示前端在调用接口前已拦截;若调用了接口,必须是失败响应。
 * 为便于排查,先记录接口响应与页面提示(alert / dialog)文本,附加到测试报告中。
 */
async function expectBlockedByActiveRoom(
  page: Page,
  room: { id: string; name: string },
  response: ResponseLike | null
): Promise<void> {
  const body = response ? await response.text().catch(() => '') : '(未调用接口)';
  const feedback = page.getByRole('alert').or(page.getByRole('dialog')).or(page.getByText(/in use by one or more rooms?/i));
  await expect
    .poll(async () => (await feedback.allInnerTexts()).join(' ').trim(), { timeout: 10000 })
    .not.toBe('')
    .catch(() => {});
  const shown = (await feedback.allInnerTexts()).map((t) => t.trim()).filter(Boolean).join(' | ');
  await test.info().attach('blocked-feedback', {
    body: `HTTP ${response?.status() ?? '-'} ${body}\nUI: ${shown}`,
    contentType: 'text/plain',
  });

  if (response) {
    expect(response.status(), `在用 Equipment 的操作应被后端拒绝, 实际响应: ${body}`).toBeGreaterThanOrEqual(400);
  }
  // Confirmed on QA 2026-11-13 (Delete): the page shows a red toast
  // "This equipment is in use by one or more rooms and cannot be deleted." (not role=alert, no room name);
  // the room is only named in the backend 409 body: "Equipment ... is assigned to active resource(s): <roomId>".
  // So: room name shown on the page -> OK; otherwise the generic in-use message must be shown AND the backend
  // response must name this room.
  const roomOnPage = page.getByText(new RegExp(`${escapeRegExp(room.name)}|${room.id}`)).first();
  const inUseMessage = page.getByText(/in use by one or more rooms?/i).first();
  await expect(
    roomOnPage.or(inUseMessage),
    `应提示该 Equipment 正被 Active Room 使用, 实际页面提示: "${shown}"`
  ).toBeVisible();
  if (!(await roomOnPage.isVisible())) {
    await test.info().attach('in-use-message', { body: await inUseMessage.innerText(), contentType: 'text/plain' });
    expect(response, '页面提示未列出 Room 名称时, 需由后端响应确认是哪个 Room').not.toBeNull();
    expect(body, `后端响应应指出正在使用该 Equipment 的 Room ${room.id}`).toContain(room.id);
  }
}

type ResponseLike = { status(): number; text(): Promise<string> };

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 通过 UI(Add Room 页面)创建一个 Active 的测试 Room,并把指定 Equipment 作为 Add-On Equipment 绑定。
 * 这是 Scenario 7 / 9 / 11 的前置数据;Room 登记到 created.roomIds,afterEach 中先于 Equipment 删除。
 */
async function createActiveRoomUsingEquipment(
  page: Page,
  created: CreatedData,
  equipmentId: string
): Promise<{ id: string; name: string }> {
  const equipment = await page.request.get(`${API_BASE}/equipment/${equipmentId}`, { headers: API_HEADERS });
  await expectStatus(equipment, 200, `查询 Equipment ${equipmentId}`);
  const equipmentName: string = (await equipment.json()).data.name;
  const roomName = uniqueName('ROOM');

  await page.goto(ADD_ROOM_URL, { waitUntil: 'domcontentloaded' });
  const main = page.getByRole('main');
  await expect(main.getByRole('textbox', { name: 'Room Name *' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });

  // Room Information
  await main.getByRole('textbox', { name: 'Room Name *' }).fill(roomName);
  await main.getByRole('textbox', { name: 'Room Description' }).fill(TEST_DATA.description);
  await selectOption(main, 'Facility', TEST_DATA.facilityName);
  await selectOption(main, 'Room Status', 'Active');
  await selectOption(main, 'Room Type', 'Meeting room');
  await main.getByRole('textbox', { name: 'Maximum Capacity *' }).fill('10');
  await main.getByRole('textbox', { name: 'Square Footage *' }).fill('10');
  // Room Layout 为多选下拉: checkbox 本身不可见,需点击其 label
  await main.getByRole('textbox', { name: 'Room Layout' }).click();
  await page.locator('label[for="checkbox-Conference-Conference"]').click();
  await expect(main.getByRole('textbox', { name: 'Room Layout' })).toHaveValue('Conference');
  await main.getByRole('textbox', { name: 'Room Name *' }).click(); // 收起下拉

  // Add-On Equipment
  await main.getByRole('button', { name: '+ Add Equipment' }).click();
  await selectOption(main, 'Equipment Name', equipmentName);
  await main.getByRole('textbox', { name: 'Price (JPY) *' }).fill('100');

  // Room Rate(侧边面板)
  await main.getByRole('button', { name: '+ Add Room Rate' }).click();
  const rate = page.getByRole('dialog').filter({ hasText: 'Add Room Rate' });
  await rate.getByRole('textbox', { name: 'Room Rate Name *' }).fill('Weekday');
  await rate.getByRole('textbox', { name: 'Select Available Days' }).click();
  for (const [i, day] of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].entries()) {
    await rate.locator(`label[for="checkbox-${i}-${day}"]`).click();
  }
  await expect(rate.getByRole('textbox', { name: 'Select Available Days' })).toHaveValue('Mon, Tue, Wed, Thu, Fri');
  await rate.getByRole('textbox', { name: 'Room Rate Name *' }).click(); // 收起下拉
  await rate.getByRole('textbox', { name: 'Select a Start Time' }).click();
  await rate.getByTestId('drawer-start-time-results-test-id').getByRole('option', { name: '10:00' }).click();
  await rate.getByRole('textbox', { name: 'Select a End Time' }).click();
  await rate.getByTestId('drawer-end-time-results-test-id').getByRole('option', { name: '21:00' }).click();
  // Since 2026-11-13 (QA) Min Duration is pre-filled ("30 mins") and disabled; older builds required picking it
  // (same handling as addRoomRate in tests/helpers/room.helpers.ts).
  const minDurationBox = rate.getByRole('textbox', { name: 'Select a Min Duration' });
  if (await minDurationBox.isDisabled()) {
    expect((await minDurationBox.inputValue()).trim(), 'disabled Min Duration should already have a value').not.toBe('');
  } else {
    await minDurationBox.click();
    await rate.getByTestId('drawer-min-duration-li-element').first().click();
  }
  await rate.getByRole('textbox', { name: 'Price/Slot (JPY) *' }).fill('1000');
  await rate.getByRole('button', { name: 'Save' }).click();
  await expect(rate).toBeHidden();

  // 保存 Room
  const response = page.waitForResponse(isApi('POST', '/resources'), { timeout: PAGE_READY_TIMEOUT });
  await main.getByRole('button', { name: 'Save' }).click();
  const res = await response;
  let roomId: string | undefined = /"resourceId":"([^"]+)"/.exec(await res.text().catch(() => ''))?.[1];
  if (!roomId) {
    // 网关偶发 504(upstream request timeout)时后端可能已创建成功,按名称轮询确认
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

/** 打开 Add Room 页面 -> 选择 Facility -> 添加 Add-On Equipment,返回下拉中的全部选项(不保存 Room) */
async function addRoomEquipmentOptions(page: Page): Promise<string[]> {
  await page.goto(ADD_ROOM_URL, { waitUntil: 'domcontentloaded' });
  const main = page.getByRole('main');
  await expect(main.getByRole('textbox', { name: 'Room Name *' })).toBeVisible({ timeout: PAGE_READY_TIMEOUT });
  await selectOption(main, 'Facility', TEST_DATA.facilityName);
  await main.getByRole('button', { name: '+ Add Equipment' }).click();
  const equipmentName = main.getByRole('textbox', { name: 'Equipment Name', exact: true });
  await equipmentName.click();
  // 页面上还有其他(隐藏的)下拉 listbox,只取当前展开、可见的选项
  const options = main.locator('[role="option"]:visible');
  await expect(options.first()).toBeVisible();
  return (await options.allInnerTexts()).map((t) => t.trim());
}
