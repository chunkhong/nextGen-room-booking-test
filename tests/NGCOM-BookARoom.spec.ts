import { test, expect, Page, Locator } from '@playwright/test';
import { ngcomLoginAndNavigate, switchToTab } from '../utils/ngcomLogin';

/**
 * 测试目标: NGCOM Room Booking 模块 - Book a Room(部屋を予約)
 * 选择器均来自实际页面探测结果(bookprobe / bookprobe2 / bookprobe3):
 *   - 搜索面板: 場所(where) / 日時(datetime-picker) / ルームタイプ(what) / ルームを探す(submit)
 *   - 可预订房间区块 book-venue-panel-available, 今後の予約区块 book-venue-panel-upcoming
 *   - 搜索结果页 /booking/rooms?facilityId=..&durationId=any&dateTime=YYYY-MM-DD&tab=..
 * 登录复用 utils/ngcomLogin.ts (storageState 由 tests/ngcom.setup.ts 保存)。
 */

const NGCOM_BOOKING_URL =
  process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';

const TAB_NAMES = { bookRoom: '部屋を予約', myBookings: '予約一覧', facilities: '施設' } as const;

const TEST_DATA = {
  location: 'Amway Plaza Tokyo',
  alternateLocation: 'Amway Plaza Nagoya',
  roomType: 'Meeting',
  allRoomTypes: 'すべてのルームタイプ',
  /** 选择下一个月的第几天,避免选中已过去的日期 */
  dayOfNextMonth: 10,
} as const;

const EXPECTED_LOCATIONS = ['Amway Plaza Tokyo', 'Amway PJ HQ', 'Amway Plaza Nagoya', 'Amway Plaza Osaka'];
const EXPECTED_ROOM_TYPES = [
  'すべてのルームタイプ', 'Meeting', 'Conference', 'Kitchen',
  'Auditorium', 'Beauty', 'Counseling', 'Artistry', 'Classroom',
];

type DropdownField = 'where' | 'what';

test.describe('NGCOM Room Booking - Book a Room (部屋を予約)', () => {
  test.beforeEach(async ({ page }) => {
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
    await switchToTab(page, TAB_NAMES.bookRoom);
    await expect(tid(page, 'book-venue-panel-search-submit')).toBeVisible({ timeout: 30000 });
  });

  test('Book a Room tab 应处于选中状态', async ({ page }) => {
    await expect(page.getByRole('tab', { name: TAB_NAMES.bookRoom })).toHaveAttribute('aria-selected', 'true');
  });

  test('搜索面板应展示 場所 / 日時 / ルームタイプ / ルームを探す', async ({ page }) => {
    await expect(tid(page, 'book-venue-panel-search-where-dropdown-label-test-id')).toHaveText('場所');
    await expect(tid(page, 'book-venue-panel-search-what-dropdown-label-test-id')).toHaveText('ルームタイプ');
    await expect(tid(page, 'datetime-picker-trigger').first()).toContainText('日時');
    await expect(tid(page, 'book-venue-panel-search-submit')).toHaveText(/ルームを探す/);
    // 默认值
    await expect(dropdownInput(page, 'where')).toHaveValue(TEST_DATA.location);
    await expect(dropdownInput(page, 'what')).toHaveValue(TEST_DATA.allRoomTypes);
  });

  test('場所 下拉框应包含全部场所选项', async ({ page }) => {
    await openDropdown(page, 'where');
    const options = (await dropdownOptions(page, 'where').allInnerTexts()).map((t) => t.trim());
    for (const loc of EXPECTED_LOCATIONS) {
      expect(options).toContain(loc);
    }
  });

  test('ルームタイプ 下拉框应包含全部房间类型', async ({ page }) => {
    await openDropdown(page, 'what');
    const options = (await dropdownOptions(page, 'what').allInnerTexts()).map((t) => t.trim());
    expect(options).toEqual(EXPECTED_ROOM_TYPES);
  });

  test('选择 場所 后输入框应显示所选值', async ({ page }) => {
    await selectDropdownOption(page, 'where', TEST_DATA.alternateLocation);
    await expect(dropdownInput(page, 'where')).toHaveValue(TEST_DATA.alternateLocation);
  });

  test('选择 ルームタイプ 后输入框应显示所选值', async ({ page }) => {
    await selectDropdownOption(page, 'what', TEST_DATA.roomType);
    await expect(dropdownInput(page, 'what')).toHaveValue(TEST_DATA.roomType);
  });

  test('日時 选择器可切换到下个月并选择日期', async ({ page }) => {
    const picked = await pickDayInNextMonth(page, TEST_DATA.dayOfNextMonth);
    await expect(tid(page, 'datetime-picker-trigger').first()).toContainText(
      `${monthShort(picked)} ${picked.getDate()}`
    );
  });

  test('可预订房间区块: 标题为当前场所, 卡片信息完整', async ({ page }) => {
    const panel = tid(page, 'book-venue-panel-available');
    await expect(tid(panel, 'book-venue-panel-available-title')).toHaveText(TEST_DATA.location);
    await expect(tid(panel, 'book-venue-panel-available-action')).toHaveText('すべて表示');

    const cards = tid(panel, 'book-room-card');
    await expect(cards.first()).toBeVisible({ timeout: 20000 });
    const first = cards.first();
    await expect(tid(first, 'book-room-card-room-name')).not.toBeEmpty();
    await expect(tid(first, 'book-room-card-location')).toHaveText(TEST_DATA.location);
    await expect(tid(first, 'book-room-card-book-now')).toHaveText('予約する');
  });

  test('今後の予約区块应展示标题和带日期的预订卡片', async ({ page }) => {
    const panel = tid(page, 'book-venue-panel-upcoming');
    await expect(tid(panel, 'book-venue-panel-upcoming-title')).toHaveText('今後の予約');
    const cards = tid(panel, 'book-room-card');
    if ((await cards.count()) === 0) {
      test.skip(true, '当前账号没有即将到来的预订,跳过本用例。');
    }
    await expect(tid(cards.first(), 'book-room-card-date-row')).toHaveText(/\w{3}, \w{3} \d{1,2} from \d{1,2}:\d{2}/);
  });
  test('搜索流程: 选择场所/类型/日期后跳转到搜索结果页', async ({ page }) => {
    await selectDropdownOption(page, 'where', TEST_DATA.location);
    await selectDropdownOption(page, 'what', TEST_DATA.roomType);
    const picked = await pickDayInNextMonth(page, TEST_DATA.dayOfNextMonth);

    await tid(page, 'book-venue-panel-search-submit').click();

    await page.waitForURL(/\/booking\/rooms\?/, { timeout: 30000 });
    const url = new URL(page.url());
    expect(url.searchParams.get('facilityId')).toBeTruthy();
    expect(url.searchParams.get('dateTime')).toBe(formatYmd(picked));

    await expect(tid(page, 'search-results-header-title')).toHaveText('検索結果', { timeout: 30000 });
    await expect(tid(page, 'booking-section-subtitle').first()).toHaveText(/\d+\s*件/);

    const cards = tid(tid(page, 'book-room-grid'), 'book-room-card');
    await expect(cards.first()).toBeVisible({ timeout: 20000 });
    const locations = (await tid(cards, 'book-room-card-location').allInnerTexts()).map((t) => t.trim());
    for (const loc of locations) {
      expect(loc).toBe(TEST_DATA.location);
    }
  });

  test('搜索结果页: 左侧筛选应选中所搜索的场所, 数量与卡片数一致', async ({ page }) => {
    await selectDropdownOption(page, 'where', TEST_DATA.location);
    await tid(page, 'book-venue-panel-search-submit').click();
    await page.waitForURL(/\/booking\/rooms\?/, { timeout: 30000 });

    const facilityId = new URL(page.url()).searchParams.get('facilityId');
    expect(facilityId).toBeTruthy();
    await expect(tid(page, `search-filter-facility-${facilityId}`)).toBeChecked({ timeout: 20000 });

    const cards = tid(tid(page, 'book-room-grid'), 'book-room-card');
    await expect(cards.first()).toBeVisible({ timeout: 20000 });
    const subtitle = (await tid(page, 'booking-section-subtitle').first().innerText()).trim();
    const count = Number(subtitle.match(/(\d+)\s*件/)?.[1] ?? NaN);
    expect(count).toBe(await cards.count());
  });
});

// ---------------------------------------------------------------------------
// 辅助函数
// ---------------------------------------------------------------------------

function tid(root: Page | Locator, testId: string): Locator {
  return root.getByTestId(testId);
}

function dropdownInput(page: Page, field: DropdownField): Locator {
  return tid(page, `book-venue-panel-search-${field}-dropdown-test-id`);
}

function dropdownOptions(page: Page, field: DropdownField): Locator {
  return tid(page, `book-venue-panel-search-${field}-dropdown-result-test-id`);
}

async function openDropdown(page: Page, field: DropdownField): Promise<void> {
  await dropdownInput(page, field).click();
  await expect(dropdownOptions(page, field).first()).toBeVisible({ timeout: 10000 });
}

async function selectDropdownOption(page: Page, field: DropdownField, text: string): Promise<void> {
  await openDropdown(page, field);
  await dropdownOptions(page, field)
    .filter({ hasText: new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`) })
    .first()
    .click();
  await expect(dropdownInput(page, field)).toHaveValue(text);
}

/**
 * 打开日時选择器 -> 切到下一个月 -> 点击指定日期,返回所选日期
 * 注意: 选择器打开时显示的是"当前已选日期"所在月份(默认值可能已跨月),
 * 而不是今天所在月份,所以目标月份要从选择器标题中读取,不能用 new Date() 推算。
 */
async function pickDayInNextMonth(page: Page, day: number): Promise<Date> {
  await tid(page, 'datetime-picker-trigger').first().click();
  const dropdown = tid(page, 'datetime-picker-dropdown').first();
  await expect(dropdown).toBeVisible({ timeout: 10000 });

  // 标题形如 "10月 2026"
  const shown = await readPickerMonth(dropdown);
  const target = new Date(shown.getFullYear(), shown.getMonth() + 1, day);
  const targetLabel = `${target.getMonth() + 1}月 ${target.getFullYear()}`;

  await tid(dropdown, 'navigation-right').first().click();
  await expect(dropdown).toContainText(targetLabel);

  // 日期按钮的无障碍名称形如 "10 11月 2026",可精确匹配,避免误点相邻月份的日期
  await dropdown.getByRole('button', { name: `${day} ${targetLabel}`, exact: true }).click();

  // 某些实现选中日期后不会自动关闭,按 Escape 兜底
  if (await dropdown.isVisible()) {
    await page.keyboard.press('Escape');
  }
  return target;
}

/** 读取日時选择器当前显示的月份(标题 "M月 YYYY"),返回该月 1 日 */
async function readPickerMonth(dropdown: Locator): Promise<Date> {
  await expect(dropdown).toContainText(/\d{1,2}月\s*\d{4}/);
  const m = (await dropdown.innerText()).match(/(\d{1,2})月\s*(\d{4})/);
  if (!m) throw new Error('无法从日時选择器中读取当前月份');
  return new Date(Number(m[2]), Number(m[1]) - 1, 1);
}

/** 与触发器文本 "日時 Wed, Oct 7" 对应的英文月份缩写 */
function monthShort(date: Date): string {
  return date.toLocaleString('en-US', { month: 'short' });
}

function formatYmd(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${mm}-${dd}`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
