import { test, expect, Page, Locator, FrameLocator } from '@playwright/test';
import { ngcomLoginAndNavigate, switchToTab } from '../utils/ngcomLogin';
import { cancelOwnBooking, cancelLeftoverOwnBookings } from './helpers/aboBooking';
import { reportCleanupNeeded } from './helpers/cleanup';

/**
 * 测试目标: NGCOM Room Booking - 预订房间并使用信用卡完成支付 (E2E)
 * 流程: 部屋を予約 -> すべて表示 -> 施設: Pinnacle Petaling Jaya -> Jaya Meeting Room (Pinnacle) -> 予約する
 *       -> 房间详情 部屋を予約
 *       -> 日時の選択(1/2) -> 予約内容の追加(2/2) -> チェックアウト
 *       -> [お支払方法の変更] -> 新しいクレジットカード -> 設定する (等待保存成功) -> 確認して支払う
 *       -> Veritrans iframe: CONTINUE -> CVV -> PROCEED TO CONFIRM -> CONFIRM PAYMENT
 * 选择器均来自实际页面探测结果。
 * 注意: 本用例会在 QA 环境产生真实的预订与 (测试卡) 支付。
 * 清理: 结账页读到 予約ID 后立即登记;afterEach 以 ABO 身份在预订详情页取消该预订并通过 API 确认
 *       (tests/helpers/aboBooking.ts cancelOwnBooking);失败时在报告中标 "CLEANUP NEEDED"。
 */

const NGCOM_BOOKING_URL =
  process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;

const TAB_NAMES = { bookRoom: '部屋を予約', myBookings: '予約一覧' } as const;

const TEST_DATA = {
  roomName: 'Jaya Meeting Room (Pinnacle)',
  location: 'Pinnacle Petaling Jaya',
  purpose: `E2E 自動テスト ${Date.now()}`,
  /** 首选布局;该房间不提供时自动选择第一个可用布局 */
  layout: 'Boardroom',
  cvv: process.env.NGCOM_TEST_CARD_CVV || '123',
} as const;

const PANEL = 'booking-flow-modal-panel-addBookingDetails';

test.describe('NGCOM Room Booking - 预订并支付', () => {
  /** 予約ID of bookings this test created (registered on the checkout page, before paying) */
  let toCleanUp: string[] = [];

  test.beforeAll(async ({ browser }, testInfo) => {
    // Leftovers of an interrupted run: own upcoming bookings with purpose "E2E 自動テスト ..." (verified cancel)
    const context = await browser.newContext(testInfo.project.use);
    const p = await context.newPage();
    try {
      await dismissConsentOverlay(p);
      await ngcomLoginAndNavigate(p, NGCOM_BOOKING_URL);
      await cancelLeftoverOwnBookings(p, NGCOM_ORIGIN, 'BookAndPay', ['E2E 自動テスト ']);
    } finally {
      await context.close();
    }
  });

  test.beforeEach(() => {
    toCleanUp = [];
  });

  test.afterEach(async ({ page }) => {
    for (const bookingNumber of toCleanUp) {
      const r = await cancelOwnBooking(page, NGCOM_ORIGIN, bookingNumber);
      await test.info().attach(`cleanup (${bookingNumber})`, { body: JSON.stringify(r, null, 2), contentType: 'text/plain' });
      if (r.cancelled) console.log(`[BookAndPay] cleanup: ${bookingNumber} ${r.detail}`);
      else reportCleanupNeeded('BookAndPay', `予約ID ${bookingNumber} not cancelled: ${r.detail}`);
    }
  });

  test('预订 Jaya Meeting Room (Pinnacle) 并用信用卡支付成功', async ({ page }) => {
    test.setTimeout(5 * 60 * 1000);
    await dismissConsentOverlay(page);

    // ---- 1. 登录并进入 部屋を予約 ----
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
    await switchToTab(page, TAB_NAMES.bookRoom);

    await openRoomFromFacilityList(page, TEST_DATA.location, TEST_DATA.roomName);

    // ---- 2. 房间详情页 ----
    await expect(tid(page, 'room-information-room-name')).toHaveText(TEST_DATA.roomName, { timeout: 30000 });
    await expect(tid(page, 'room-information-facility')).toHaveText(TEST_DATA.location);
    await tid(page, 'room-book-cta-button').click();

    // ---- 3. 日時の選択 (1/2) ----
    await expect(tid(page, 'booking-flow-modal-step-title')).toContainText('(1/2)', { timeout: 20000 });
    await expect(tid(page, 'booking-flow-modal-room-test-id')).toHaveValue(TEST_DATA.roomName);
    await selectFirstAvailableSlot(page);
    await expect(nextButton(page)).toBeEnabled();
    await nextButton(page).click();

    // ---- 4. 予約内容の追加 (2/2) ----
    await expect(tid(page, 'booking-flow-modal-step-title')).toContainText('(2/2)', { timeout: 20000 });
    await tid(page, `${PANEL}-purpose`).fill(TEST_DATA.purpose);
    await selectLayout(page, TEST_DATA.layout);

    // 每个步进器的 "+" 按钮限定在对应标签的容器内 (参加者数为必填,票价步进器按房间配置可能不存在)
    await incrementCounter(page, '参加者数');
    await incrementCounter(page, '前売りチケット価格', { optional: true });
    await incrementCounter(page, '当日チケット価格', { optional: true });

    await expect(nextButton(page)).toHaveText(/チェックアウト/);
    await expect(nextButton(page)).toBeEnabled();
    await nextButton(page).click();

    // ---- 5. チェックアウト 页 ----
    await page.waitForURL(/\/booking\/checkout\//, { timeout: 60000 });
    await expect(tid(page, 'booking-checkout-page-title')).toHaveText('チェックアウト', { timeout: 30000 });

    const bookingId = await readId(tid(page, 'booking-checkout-booking-summary-card-booking-id'), /予約ID[:：]\s*(\S+)/);
    const orderId = await readId(tid(page, 'booking-checkout-order-summary-card-order-id'), /注文ID[:：]\s*(\S+)/);
    console.log(`予約ID: ${bookingId} / 注文ID: ${orderId}`);
    // registered before paying: afterEach cancels it even if a later step fails
    toCleanUp.push(bookingId);
    await expect(tid(page, 'booking-checkout-booking-summary-card-room-name')).toHaveText(TEST_DATA.roomName);
    await expect(tid(page, 'booking-checkout-booking-summary-card-field-booking-purpose')).toContainText(TEST_DATA.purpose);

    // 展开 一般カード 手风琴 -> 选择 新しいクレジットカード
    // (已有支付方式时页面只显示摘要 + 「お支払方法の変更」,需先点击它才会出现手风琴;2026-10-29 确认)
    const cardAccordion = tid(page, 'credit-card-accordion-jp-testid');
    const changePayment = page.getByRole('link', { name: 'お支払方法の変更', exact: true }).last();
    await expect(cardAccordion.or(changePayment).first()).toBeVisible({ timeout: 30000 });
    if (!(await cardAccordion.isVisible())) {
      await changePayment.click();
      await expect(cardAccordion).toBeVisible({ timeout: 20000 });
    }
    const accordionBtn = tid(cardAccordion, 'accordion-test-id').first();
    if ((await accordionBtn.getAttribute('aria-expanded')) !== 'true') await accordionBtn.click();
    const newCardOption = tid(cardAccordion, 'card-radio-test-id').filter({ hasText: '新しいクレジットカード' }).first();
    await expect(newCardOption).toBeVisible({ timeout: 20000 });
    await newCardOption.click();
    await expect(newCardOption.getByRole('radio')).toBeChecked();

    // 設定する: 必须等待保存成功后才能点击 確認して支払う
    const savePayment = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/checkouts\/[^/]+\/payments$/.test(r.url()),
      { timeout: 30000 }
    );
    await cardAccordion.getByRole('button', { name: '設定する' }).click();
    expect((await savePayment).ok(), '設定する 保存支付方式失败').toBeTruthy();
    // 保存后支付方式区域折叠为摘要 "新しいカードで支払う"
    await expect(tid(page, 'checkout-payment-method')).toContainText('新しいカードで支払う', { timeout: 20000 });

    // 利用規約 checkbox
    const terms = tid(page, 'checkout-terms-input');
    if (!(await terms.isChecked())) await terms.check({ force: true });
    await expect(terms).toBeChecked();

    const placeOrderBtn = tid(page, 'place-order-btn');
    await expect(placeOrderBtn).toBeEnabled({ timeout: 20000 });
    await placeOrderBtn.click();

    // ---- 6. Veritrans 支付 iframe ----
    await completeVeritransPayment(page.frameLocator('iframe#pop-veritrans'), TEST_DATA.cvv);

    // ---- 7. 断言支付成功: /checkout/<id>/success 页 ----
    await page.waitForURL(/\/booking\/checkout\/[^/]+\/success/, { timeout: 90000 });
    const main = tid(page, 'main-content-test-id');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(/ありがとうございます/, { timeout: 30000 });
    await expect(main).toContainText('ご予約の確認メール');
    await expect(main).toContainText(`予約ID: ${bookingId}`);
    await expect(main.getByRole('heading', { name: TEST_DATA.roomName })).toBeVisible();
    await expect(main).toContainText(TEST_DATA.purpose);

    // ---- 8. 从确认页 (ありがとうございます！) 提取 予約ID / 注文ID / 预订时段 ----
    const confirmed = await readConfirmationDetails(main);
    console.log(
      `支付成功: ${page.url()} / 予約ID: ${confirmed.bookingId} / 注文ID: ${confirmed.orderId} / 日時: ${confirmed.slot.raw}`
    );
    // 确认页 ID 应与 checkout 页一致
    expect(confirmed.bookingId, '确认页 予約ID 与 checkout 页不一致').toBe(bookingId);
    expect(confirmed.orderId, '确认页 注文ID 与 checkout 页不一致').toBe(orderId);

    // ---- 9. 予約一覧 -> 今後の予約 中找到该预订卡片 -> 予約・注文詳細 ----
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL);
    await switchToTab(page, TAB_NAMES.myBookings);
    await openBookingFromMyBookings(page, TEST_DATA.roomName, confirmed.slot);

    // ---- 10. 详情页断言 予約ID / 注文ID 与确认页一致 ----
    await assertBookingDetailIds(page, confirmed, TEST_DATA.roomName);
  });
});

// ---------------------------------------------------------------------------
// 辅助函数
// ---------------------------------------------------------------------------

function tid(root: Page | Locator, testId: string): Locator {
  return root.getByTestId(testId);
}

function nextButton(page: Page): Locator {
  return tid(page, 'booking-flow-modal-next');
}

/** Tealium GDPR 同意弹窗 (#__tealiumGDPRecModal) 会拦截点击,出现时直接移除 */
async function dismissConsentOverlay(page: Page): Promise<void> {
  await page.addLocatorHandler(page.locator('#__tealiumGDPRecModal #cp-modal'), async () => {
    await page.locator('#__tealiumGDPRecModal').evaluate((el) => el.remove());
  });
}

/** 选择第一个可用时段;当天无可用时段时依次尝试之后的可选日期 */
async function selectFirstAvailableSlot(page: Page): Promise<void> {
  const calendar = tid(page, 'booking-flow-modal-calendar');
  const slots = tid(page, 'booking-flow-modal-slots').locator('input[type="radio"]:not([disabled])');
  await expect(tid(page, 'booking-flow-modal-slots')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1000);

  if (!(await slots.count())) {
    const days = calendar.getByRole('button', { name: /^\d{1,2} \d{1,2}月 \d{4}$/ });
    const total = await days.count();
    for (let i = 0; i < total && !(await slots.count()); i++) {
      const day = days.nth(i);
      if ((await day.isDisabled()) || (await day.getAttribute('aria-pressed')) === 'true') continue;
      await day.click();
      await page.waitForTimeout(1500);
    }
  }
  expect(await slots.count(), '未找到任何可预订的时段').toBeGreaterThan(0);
  await slots.first().check({ force: true });
  await expect(slots.first()).toBeChecked();
}

/**
 * 部屋を予約 tab -> すべて表示 -> 左侧 施設 筛选选择指定设施 -> 在结果中找到房间卡片 -> 予約する
 */
async function openRoomFromFacilityList(page: Page, facility: string, roomName: string): Promise<void> {
  // 1. 点击右上角 "すべて表示" 进入完整列表页 (该元素是 <span>,不是 link,按 testid + 文本定位)
  const viewAll = tid(page, 'book-venue-panel-available-action');
  await expect(viewAll).toHaveText('すべて表示', { timeout: 30000 });
  await viewAll.click();
  await page.waitForURL(/\/booking\/rooms/, { timeout: 30000 });
  await expect(tid(page, 'search-results-header-title')).toHaveText('検索結果', { timeout: 30000 });

  // 2. 左侧 "施設" 筛选中选择目标设施。
  //    radio 是隐藏的自定义 input,强制 check 无效,需点击筛选组内可见的同名文本标签。
  const facilityGroup = tid(page, 'search-filter-facility-group');
  const facilityRadio = facilityGroup.getByRole('radio', { name: facility, exact: true });
  await facilityGroup.getByText(facility, { exact: true }).click();
  await expect(facilityRadio).toBeChecked({ timeout: 20000 });

  // 等待结果刷新为该设施的房间
  const grid = tid(page, 'book-room-grid');
  await expect(tid(grid, 'book-room-card-location').first()).toHaveText(facility, { timeout: 30000 });

  // 3. 按房间名精确定位卡片 (避免匹配 "Gourmet Studio (Pinnacle) + Meeting Room" 之类的组合房间)
  const card = tid(grid, 'book-room-card')
    .filter({ has: tid(page, 'book-room-card-room-name').getByText(roomName, { exact: true }) })
    .first();
  await expect(card).toBeVisible({ timeout: 20000 });
  await expect(tid(card, 'book-room-card-location')).toHaveText(facility);

  // 4. 点击该卡片内的 "予約する"
  await card.getByRole('button', { name: '予約する' }).click();
}

/** 选择首选布局;该房间不提供时选择第一个可用布局 */
async function selectLayout(page: Page, preferred: string): Promise<void> {
  const input = tid(page, `${PANEL}-layout-test-id`);
  await input.click();
  const options = tid(page, `${PANEL}-layout-result-test-id`);
  await expect(options.first()).toBeVisible({ timeout: 10000 });
  const preferredOption = options.filter({ hasText: new RegExp(`^\\s*${preferred}\\s*$`) });
  const target = (await preferredOption.count()) ? preferredOption.first() : options.first();
  const text = (await target.innerText()).trim();
  await target.click();
  await expect(input).toHaveValue(text);
}

/** 点击指定标签 (参加者数 / 前売りチケット価格 / 当日チケット価格) 对应步进器的 "+" 按钮 */
async function incrementCounter(page: Page, label: string, opts: { optional?: boolean } = {}): Promise<void> {
  const plus = tid(page, `${PANEL}-counters`).getByRole('button', { name: `${label}を増やす`, exact: true });
  if (opts.optional && !(await plus.isVisible().catch(() => false))) return;
  await expect(plus).toBeVisible({ timeout: 10000 });
  await plus.click();
}

/** 预订时段,解析自确认页 日時 字段 (如 "Monday, October 12, 2026 11:00–11:30（0.5時間）") */
interface BookingSlot {
  raw: string;
  /** 英文月份 (October) */
  month: string;
  day: string;
  start: string;
  end: string;
}

interface ConfirmedBooking {
  bookingId: string;
  orderId: string;
  slot: BookingSlot;
}

const BOOKING_ID_PATTERN = /予約ID[:：]\s*([A-Z]\d+)/;
const ORDER_ID_PATTERN = /注文ID[:：]\s*(\d+)/;
const DATE_TIME_PATTERN = /[A-Z][a-z]+day, ([A-Z][a-z]+) (\d{1,2}), \d{4} (\d{2}:\d{2})\s*[–-]\s*(\d{2}:\d{2})/;

/** 从确认页 (ありがとうございます！) 读取 予約ID / 注文ID / 日時 */
async function readConfirmationDetails(main: Locator): Promise<ConfirmedBooking> {
  await expect(main).toContainText(BOOKING_ID_PATTERN, { timeout: 20000 });
  await expect(main).toContainText(ORDER_ID_PATTERN, { timeout: 20000 });
  await expect(main).toContainText(DATE_TIME_PATTERN, { timeout: 20000 });

  const text = await main.innerText();
  const bookingId = text.match(BOOKING_ID_PATTERN)?.[1];
  const orderId = text.match(ORDER_ID_PATTERN)?.[1];
  const dt = text.match(DATE_TIME_PATTERN);
  if (!bookingId || !orderId || !dt) throw new Error('确认页无法读取 予約ID / 注文ID / 日時');

  return {
    bookingId,
    orderId,
    slot: { raw: dt[0], month: dt[1], day: dt[2], start: dt[3], end: dt[4] },
  };
}

/**
 * 予約一覧 tab -> 今後の予約 区块中按 房间名(精确) + 日期时段(精确) 定位卡片 -> 点击进入 予約・注文詳細
 * 卡片日期行格式: "Mon, Oct 12 09:00–09:30"
 *
 * 支付成功后后端同步预订列表存在延迟 (实测支付后立即打开列表仍为旧数据),
 * 因此用 expect.toPass() 轮询: 每次重试都 reload 页面并重新切到 予約一覧 tab 刷新列表,
 * 直到目标卡片出现 (最多 120 秒)。
 * 必须同时匹配 房间名 + 时段: 同一时段可能存在其他房间 (如 Virence Room 1) 的预订。
 */
async function openBookingFromMyBookings(page: Page, roomName: string, slot: BookingSlot): Promise<void> {
  const myBookingsTab = page.getByRole('tab', { name: TAB_NAMES.myBookings });
  const upcoming = tid(page, 'my-bookings-panel-upcoming');

  // 日期行精确匹配, 如 /^\s*\w{3}, Oct 12\s+12:00\s*[–-]\s*12:30\s*$/
  const dateRow = new RegExp(
    `^\\s*\\w{3},\\s*${slot.month.slice(0, 3)}\\s+${slot.day}\\s+${slot.start}\\s*[–-]\\s*${slot.end}\\s*$`
  );
  const card = tid(upcoming, 'book-room-card')
    .filter({ has: tid(page, 'book-room-card-room-name').getByText(roomName, { exact: true }) })
    .filter({ has: tid(page, 'book-room-card-date-row').filter({ hasText: dateRow }) })
    .first();

  let attempt = 0;
  await expect(async () => {
    attempt++;
    // 首次直接检查当前列表; 之后每次重试都 reload 以拉取最新数据
    if (attempt > 1) {
      await page.reload({ waitUntil: 'domcontentloaded' });
    }
    // reload 后页面默认回到 部屋を予約 tab, 需重新切换到 予約一覧
    if ((await myBookingsTab.getAttribute('aria-selected', { timeout: 15000 })) !== 'true') {
      await myBookingsTab.click({ timeout: 15000 });
    }
    await expect(myBookingsTab).toHaveAttribute('aria-selected', 'true', { timeout: 10000 });

    // 等待 今後の予約 区块加载完成 (副标题出现 "N 件" 表示数据已渲染)
    await expect(tid(upcoming, 'my-bookings-panel-upcoming-title')).toHaveText('今後の予約', { timeout: 15000 });
    await expect(tid(upcoming, 'my-bookings-panel-upcoming-subtitle')).toHaveText(/\d+\s*件/, { timeout: 15000 });
    await expect(tid(upcoming, 'book-room-card').first()).toBeVisible({ timeout: 15000 });

    const total = (await tid(upcoming, 'my-bookings-panel-upcoming-subtitle').innerText()).trim();
    console.log(`[予約一覧] 第 ${attempt} 次查找 ${roomName} / ${slot.raw} (今後の予約: ${total})`);

    await expect(card, `今後の予約 中未找到 ${roomName} / ${slot.raw} 的预订卡片`).toBeVisible({ timeout: 5000 });
  }).toPass({ timeout: 120000, intervals: [3000, 5000] });

  await card.scrollIntoViewIfNeeded();
  await expect(tid(card, 'book-room-card-room-name')).toHaveText(roomName);
  await expect(tid(card, 'book-room-card-date-row')).toHaveText(dateRow);
  await card.click();
  await page.waitForURL(/\/booking\/my-bookings\/[^/?#]+/, { timeout: 30000 });
  await expect(tid(page, 'booking-detail-page-title')).toHaveText('予約・注文詳細', { timeout: 30000 });
}

/** 予約・注文詳細 页: 予約ID / 注文ID 必须与确认页一致,并校验房间名与时段 */
async function assertBookingDetailIds(page: Page, expected: ConfirmedBooking, roomName: string): Promise<void> {
  const summary = tid(page, 'booking-detail-booking-summary-card');
  const order = tid(page, 'booking-detail-order-summary-card');

  await expect(tid(summary, 'booking-detail-booking-summary-card-booking-id')).toHaveText(
    new RegExp(`^\\s*予約ID[:：]\\s*${expected.bookingId}\\s*$`),
    { timeout: 20000 }
  );
  await expect(tid(order, 'booking-detail-order-summary-card-order-id')).toHaveText(
    new RegExp(`^\\s*注文ID[:：]\\s*${expected.orderId}\\s*$`),
    { timeout: 20000 }
  );
  await expect(tid(summary, 'booking-detail-booking-summary-card-room-name')).toHaveText(roomName);
  await expect(tid(summary, 'booking-detail-booking-summary-card-field-date-time')).toContainText(
    new RegExp(`${expected.slot.start}\\s*[–-]\\s*${expected.slot.end}`)
  );
}

async function readId(locator: Locator, pattern: RegExp): Promise<string> {
  await expect(locator).toHaveText(pattern, { timeout: 20000 });
  const m = (await locator.innerText()).match(pattern);
  if (!m) throw new Error(`无法读取 ID: ${pattern}`);
  return m[1];
}

/** Veritrans POP: 保存卡 CONTINUE -> CVV -> PROCEED TO CONFIRM -> CONFIRM PAYMENT */
async function completeVeritransPayment(pay: FrameLocator, cvv: string): Promise<void> {
  const continueBtn = pay.getByRole('button', { name: /^continue$/i });
  await expect(continueBtn).toBeVisible({ timeout: 60000 });
  await continueBtn.click();

  // view-card 页唯一可编辑的 tel 输入框即 CVV (卡号/有效期为只读文本)
  const cvvInput = pay.locator('input[type="tel"]').first();
  await expect(cvvInput).toBeVisible({ timeout: 30000 });
  await cvvInput.fill(cvv);

  const proceedBtn = pay.getByRole('button', { name: /proceed to confirm/i });
  await expect(proceedBtn).toBeEnabled({ timeout: 15000 });
  await proceedBtn.click();

  const confirmBtn = pay.getByRole('button', { name: /confirm payment/i });
  await expect(confirmBtn).toBeVisible({ timeout: 30000 });
  await confirmBtn.click();
}
