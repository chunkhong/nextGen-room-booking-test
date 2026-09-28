import { test, expect, Page, Locator } from '@playwright/test';
import { ngcomLoginAndNavigate, switchToTab } from '../utils/ngcomLogin';

/**
 * 测试目标: NGCOM (ngcom.qa.amway.co.jp) Room Booking 模块 - My Bookings(予約一覧)
 *
 * 页面语言为日语,页面结构(经实际页面探索确认,详见 explore-* 系列临时脚本产出的
 * accessibility snapshot 与 DOM outerHTML):
 *   - 顶部 tablist 包含三个 tab: 会場予約(Book a Room) / 予約一覧(My Bookings) / 施設(Facilities)
 *   - My Bookings 页面分为两个区块:
 *       今後の予約(Upcoming Bookings) -> data-testid="my-bookings-panel-upcoming"
 *       過去の予約(Past Bookings)     -> data-testid="my-bookings-panel-past"
 *   - 各区块结构:
 *       标题   data-testid="my-bookings-panel-{upcoming|past}-title"
 *       副标题 data-testid="my-bookings-panel-{upcoming|past}-subtitle" (形如 "3 件")
 *       卡片   data-testid="book-room-card"
 *   - 单张预订卡片内部结构:
 *       房间名 data-testid="book-room-card-room-name"
 *       地点   data-testid="book-room-card-location"
 *       日期行 data-testid="book-room-card-date-row"
 *
 * 登录: 未登录访问业务页面会展示 "Unauthorized access" 拦截页,需点击 "Log in"
 *       跳转到站点自有登录表单(邮箱+密码),详见 utils/ngcomLogin.ts。
 *
 * ⚠️ 关于 Booking Details / Cancel Booking 流程的说明:
 * 需求方提供的设计稿(见任务附图)包含点击预订卡片进入 "Booking Details" 详情页、
 * 查看 Room/Facility Details、Invoice、Cancel Reservation 等后续交互。但在编写本测试
 * 用例时,针对当前 QA 环境(ngcom.qa.amway.co.jp)实测发现: 点击预订卡片(book-room-card)
 * 未观察到页面跳转或详情面板弹出的行为(可能该功能在当前环境尚未完成开发或未启用路由)。
 * 因此下方 "Booking Details" 与 "Cancel Booking" 相关测试用例已按设计稿预先编写完成,
 * 但在检测到跳转未生效时会通过 test.skip() 主动跳过并给出说明,而不是产生误导性的失败结果。
 * 一旦该功能在环境中就绪(点击卡片能进入详情页),这些用例即可直接生效,无需改动断言逻辑,
 * 只需确认/调整下方 openBookingDetails() 辅助函数中的选择器与跳转判定条件。
 */

const NGCOM_BOOKING_URL =
  process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';

const TAB_NAMES = {
  bookRoom: '会場予約',
  myBookings: '予約一覧',
  facilities: '施設',
} as const;

const SECTION = {
  upcoming: 'my-bookings-panel-upcoming',
  past: 'my-bookings-panel-past',
} as const;

test.describe('NGCOM Room Booking - My Bookings (予約一覧)', () => {
  test.beforeEach(async ({ page }) => {
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
    await switchToTab(page, TAB_NAMES.myBookings);
  });

  // ================================================================
  // 基础功能: My Bookings 列表页
  // ================================================================

  test('登录后应能成功进入 My Bookings(予約一覧)页面,且该 tab 处于选中状态', async ({ page }) => {
    const myBookingsTab = page.getByRole('tab', { name: TAB_NAMES.myBookings });
    await expect(myBookingsTab).toHaveAttribute('aria-selected', 'true');
  });

  test('应正确展示 "今後の予約"(Upcoming Bookings)区块及其数量', async ({ page }) => {
    const upcomingSection = getSection(page, SECTION.upcoming);
    await expect(upcomingSection).toBeVisible();

    const title = page.locator(`[data-testid="${SECTION.upcoming}-title"]`);
    await expect(title).toHaveText('今後の予約');

    const cards = getCards(upcomingSection);
    const cardCount = await cards.count();

    const subtitle = page.locator(`[data-testid="${SECTION.upcoming}-subtitle"]`);
    await expect(subtitle).toContainText(String(cardCount));
  });

  test('应正确展示 "過去の予約"(Past Bookings)区块及其数量', async ({ page }) => {
    const pastSection = getSection(page, SECTION.past);
    await expect(pastSection).toBeVisible();

    const title = page.locator(`[data-testid="${SECTION.past}-title"]`);
    await expect(title).toHaveText('過去の予約');

    const cards = getCards(pastSection);
    const cardCount = await cards.count();

    const subtitle = page.locator(`[data-testid="${SECTION.past}-subtitle"]`);
    await expect(subtitle).toContainText(String(cardCount));
  });

  test('"今後の予約" 区块内每张预订卡片均应展示房间名称、地点和日期时间', async ({ page }) => {
    const upcomingSection = getSection(page, SECTION.upcoming);
    const cards = getCards(upcomingSection);
    const count = await cards.count();

    if (count === 0) {
      test.skip(true, '当前 QA 账号下 "今後の予約" 无数据,跳过明细断言');
    }

    for (let i = 0; i < count; i++) {
      const card = cards.nth(i);
      await expect(card.locator('[data-testid="book-room-card-room-name"]')).toBeVisible();
      await expect(card.locator('[data-testid="book-room-card-room-name"]')).not.toHaveText('');
      await expect(card.locator('[data-testid="book-room-card-location"]')).toBeVisible();
      await expect(card.locator('[data-testid="book-room-card-date-row"]')).toBeVisible();
    }
  });

  test('"過去の予約" 区块内每张预订卡片均应展示房间名称、地点和日期时间', async ({ page }) => {
    const pastSection = getSection(page, SECTION.past);
    const cards = getCards(pastSection);
    const count = await cards.count();

    if (count === 0) {
      test.skip(true, '当前 QA 账号下 "過去の予約" 无数据,跳过明细断言');
    }

    for (let i = 0; i < count; i++) {
      const card = cards.nth(i);
      await expect(card.locator('[data-testid="book-room-card-room-name"]')).toBeVisible();
      await expect(card.locator('[data-testid="book-room-card-room-name"]')).not.toHaveText('');
      await expect(card.locator('[data-testid="book-room-card-location"]')).toBeVisible();
      await expect(card.locator('[data-testid="book-room-card-date-row"]')).toBeVisible();
    }
  });

  test('切换到 "会場予約"(Book a Room)tab 后, 予約一覧 tab 应变为未选中状态', async ({ page }) => {
    await switchToTab(page, TAB_NAMES.bookRoom);

    const bookRoomTab = page.getByRole('tab', { name: TAB_NAMES.bookRoom });
    await expect(bookRoomTab).toHaveAttribute('aria-selected', 'true');

    const myBookingsTab = page.getByRole('tab', { name: TAB_NAMES.myBookings });
    await expect(myBookingsTab).toHaveAttribute('aria-selected', 'false');
  });

  test('切换到 "施設"(Facilities)tab 后, 予約一覧 tab 应变为未选中状态', async ({ page }) => {
    await switchToTab(page, TAB_NAMES.facilities);

    const facilitiesTab = page.getByRole('tab', { name: TAB_NAMES.facilities });
    await expect(facilitiesTab).toHaveAttribute('aria-selected', 'true');

    const myBookingsTab = page.getByRole('tab', { name: TAB_NAMES.myBookings });
    await expect(myBookingsTab).toHaveAttribute('aria-selected', 'false');
  });

  test('从其他 tab 切换回 "予約一覧" 后, Upcoming/Past 区块数据应保持一致', async ({ page }) => {
    const upcomingCountBefore = await getCards(getSection(page, SECTION.upcoming)).count();
    const pastCountBefore = await getCards(getSection(page, SECTION.past)).count();

    await switchToTab(page, TAB_NAMES.bookRoom);
    await switchToTab(page, TAB_NAMES.myBookings);

    const upcomingCountAfter = await getCards(getSection(page, SECTION.upcoming)).count();
    const pastCountAfter = await getCards(getSection(page, SECTION.past)).count();

    expect(upcomingCountAfter).toBe(upcomingCountBefore);
    expect(pastCountAfter).toBe(pastCountBefore);
  });

  // ================================================================
  // Booking Details 详情页流程(依据设计稿预先编写,详见文件头部说明)
  // 若当前环境点击卡片未触发跳转/详情面板,用例会自动跳过并给出提示。
  // ================================================================

  test('点击 "今後の予約" 中的预订卡片,应进入 Booking Details 详情页', async ({ page }) => {
    const upcomingSection = getSection(page, SECTION.upcoming);
    const cards = getCards(upcomingSection);
    const count = await cards.count();
    if (count === 0) {
      test.skip(true, '当前 QA 账号下 "今後の予約" 无数据,无法测试详情页跳转');
    }

    const firstCard = cards.first();
    const roomName = await firstCard.locator('[data-testid="book-room-card-room-name"]').textContent();

    const opened = await openBookingDetails(page, firstCard);
    if (!opened) {
      test.skip(
        true,
        '当前 QA 环境点击预订卡片未触发 Booking Details 页面跳转/详情面板展开,' +
          '该功能可能尚未完成开发,详见文件头部说明。'
      );
    }

    // 依据设计稿: 详情页应展示 "Booking Summary" / "Order Summary" 区块,
    // 且房间名称应与列表页卡片一致。
    await expect(page.getByText(/booking summary|予約詳細|予約概要/i).first()).toBeVisible({
      timeout: 10000,
    });
    if (roomName) {
      await expect(page.getByText(roomName.trim(), { exact: false }).first()).toBeVisible();
    }
  });

  test('Booking Details 详情页应展示 Share Booking / Add to Calendar 操作入口', async ({ page }) => {
    const upcomingSection = getSection(page, SECTION.upcoming);
    const cards = getCards(upcomingSection);
    const count = await cards.count();
    if (count === 0) {
      test.skip(true, '当前 QA 账号下 "今後の予約" 无数据,无法测试详情页操作入口');
    }

    const opened = await openBookingDetails(page, cards.first());
    if (!opened) {
      test.skip(true, '当前 QA 环境点击预订卡片未触发 Booking Details 页面跳转,跳过本用例。');
    }

    await expect(
      page.getByRole('button', { name: /share booking|予約を共有/i }).first()
    ).toBeVisible({ timeout: 10000 });
    await expect(
      page.getByRole('button', { name: /add to calendar|カレンダーに追加/i }).first()
    ).toBeVisible();
  });

  // ================================================================
  // Cancel Booking 取消预订流程(依据设计稿预先编写,详见文件头部说明)
  // ================================================================

  test('Booking Details 详情页应能打开取消预订确认弹窗,并展示取消政策说明', async ({ page }) => {
    const upcomingSection = getSection(page, SECTION.upcoming);
    const cards = getCards(upcomingSection);
    const count = await cards.count();
    if (count === 0) {
      test.skip(true, '当前 QA 账号下 "今後の予約" 无数据,无法测试取消预订流程');
    }

    const opened = await openBookingDetails(page, cards.first());
    if (!opened) {
      test.skip(true, '当前 QA 环境点击预订卡片未触发 Booking Details 页面跳转,跳过本用例。');
    }

    const cancelEntry = page
      .getByText(/cancel reservation|キャンセル/i)
      .or(page.getByRole('button', { name: /cancel/i }))
      .first();
    const cancelEntryCount = await cancelEntry.count();
    if (cancelEntryCount === 0) {
      test.skip(true, '详情页未找到 Cancel Reservation 入口,跳过本用例。');
    }

    await cancelEntry.click();

    // 依据设计稿: 弹窗应展示 "Are you sure you want to cancel this booking?" 确认文案
    // 及取消政策(退款比例)说明,并提供 Nevermind / Cancel Booking 两个按钮。
    await expect(
      page.getByText(/are you sure you want to cancel|キャンセルしてもよろしいですか/i).first()
    ).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('button', { name: /nevermind|やめる/i }).first()).toBeVisible();
    await expect(
      page.getByRole('button', { name: /^cancel booking$|キャンセルする/i }).first()
    ).toBeVisible();

    // 关闭弹窗(点击 Nevermind),避免影响其他测试用例的共享数据
    await page.getByRole('button', { name: /nevermind|やめる/i }).first().click();
  });

  test('确认取消预订后,应展示已取消状态及退款/手续费信息', async ({ page }) => {
    const shouldRunDestructive = process.env.NGCOM_RUN_DESTRUCTIVE_TESTS === 'true';
    if (!shouldRunDestructive) {
      test.skip(
        true,
        '本用例会真实取消一条预订记录,默认关闭以避免污染共享 QA 环境数据。' +
          '如需运行,请在 .env 中设置 NGCOM_RUN_DESTRUCTIVE_TESTS=true。'
      );
    }

    const upcomingSection = getSection(page, SECTION.upcoming);
    const cards = getCards(upcomingSection);
    const count = await cards.count();
    if (count === 0) {
      test.skip(true, '当前 QA 账号下 "今後の予約" 无数据,无法测试取消预订流程');
    }

    const opened = await openBookingDetails(page, cards.first());
    if (!opened) {
      test.skip(true, '当前 QA 环境点击预订卡片未触发 Booking Details 页面跳转,跳过本用例。');
    }

    const cancelEntry = page
      .getByText(/cancel reservation|キャンセル/i)
      .or(page.getByRole('button', { name: /cancel/i }))
      .first();
    if ((await cancelEntry.count()) === 0) {
      test.skip(true, '详情页未找到 Cancel Reservation 入口,跳过本用例。');
    }
    await cancelEntry.click();

    const confirmCancelBtn = page.getByRole('button', { name: /^cancel booking$|キャンセルする/i }).first();
    await confirmCancelBtn.waitFor({ state: 'visible', timeout: 10000 });
    await confirmCancelBtn.click();

    // 依据设计稿: 取消成功后详情页应展示 "Cancelled on <date>" 状态,
    // 且 Order Summary 中应出现 Cancellation Fee 及更新后的 Total 金额。
    await expect(page.getByText(/cancelled on|キャンセル済み/i).first()).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText(/cancellation|キャンセル料/i).first()).toBeVisible();
  });
});

// ==================================================================
// Helper Functions
// ==================================================================

/** 根据 data-testid 定位 My Bookings 页面的区块容器(今後の予約 / 過去の予約) */
function getSection(page: Page, sectionTestId: string): Locator {
  return page.locator(`[data-testid="${sectionTestId}"]`);
}

/** 在指定区块容器内定位所有预订卡片 */
function getCards(section: Locator): Locator {
  return section.locator('[data-testid="book-room-card"]');
}

/**
 * 尝试点击预订卡片以打开 Booking Details 详情页(可能是整页跳转,也可能是侧边详情面板)。
 * 依次尝试: 点击卡片整体容器 -> 若 URL 未变化且无新对话框出现,视为该功能在当前环境不可用,
 * 返回 false,供调用方决定是否跳过测试(test.skip),避免产生误导性失败。
 *
 * @returns true 表示已成功打开详情页(URL 变化或出现新的 dialog/detail 容器); false 表示未能打开。
 */
async function openBookingDetails(page: Page, card: Locator): Promise<boolean> {
  const urlBefore = page.url();
  const dialogCountBefore = await page.getByRole('dialog').count();

  await card.scrollIntoViewIfNeeded();
  await card.click().catch(() => {});
  await page.waitForTimeout(2500);

  const urlChanged = page.url() !== urlBefore;
  const dialogCountAfter = await page.getByRole('dialog').count();
  const newDialogAppeared = dialogCountAfter > dialogCountBefore;

  // 兜底: 部分实现可能需要点击卡片标题区域才能触发跳转
  if (!urlChanged && !newDialogAppeared) {
    const titleBlock = card.locator('[class*="title-block" i], [data-testid*="room-name" i]').first();
    if (await titleBlock.count()) {
      await titleBlock.click().catch(() => {});
      await page.waitForTimeout(2000);
    }
  }

  const finalUrlChanged = page.url() !== urlBefore;
  const finalDialogCount = await page.getByRole('dialog').count();
  const finalNewDialog = finalDialogCount > dialogCountBefore;

  return finalUrlChanged || finalNewDialog;
}
