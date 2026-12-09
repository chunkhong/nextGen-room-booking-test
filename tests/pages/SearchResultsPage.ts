import { expect, Locator, Page, Response } from '@playwright/test';
import { AboBasePage } from './AboBasePage';
import { RoomCard } from './RoomCard';
import { escapeRegExp } from './BookRoomPanel';
import { EVN292_TEXT } from '../data/evn292.data';
import { parseYmd, pickerDayLabel } from '../helpers/date';
import { EffectiveFilter } from '../helpers/roomRate';

/** URL 中的筛选条件(已确认: /booking/rooms?facilityId=..&durationId=..&dateTime=YYYY-MM-DD&tab=..) */
export interface SearchParams {
  facilityId: string | null;
  durationId: string | null;
  dateTime: string | null;
  tab: string | null;
}

/**
 * ABO Portal - 検索結果 页面(/business/events/booking/rooms)。
 *
 * 已确认的结构:
 *   左侧筛选 search-results-filter:
 *     - すべてクリア: search-filter-clear
 *     - 施設: search-filter-facility-group(role=radiogroup),radio 为隐藏 input,需点击可见的文字标签
 *     - 日付と時刻: datetime-picker-trigger -> 弹窗 datetime-picker-modal(只有日期,没有时刻)
 *     - 所要時間: search-filter-duration-group,radio value 为 "any" / "60 mins" 等
 *   右侧结果 results-section:
 *     - 房间类型 tab: results-section-tabs 内 role=tab,选中项 aria-selected=true
 *     - 有结果: booking-section-title(利用可能な部屋)/ booking-section-subtitle(N 件)/ book-room-grid
 *     - 无结果: results-section-empty(検索結果がありません。)
 */
export class SearchResultsPage extends AboBasePage {
  /**
   * 前端最近一次发出的房间查询请求(按 facilityId 记录):
   *   GET /combookingas/v1/facilities/{facilityId}/resources?dateTimeFrom=YYYY-MM-DD&durationMinutes=60&...
   * 用来读取页面"实际生效"的条件。已确认: 直接打开结果页且 URL 没有 dateTime 时,
   * 页面会自动带一个默认日期(触发器显示如 "Tue, Oct 20");すべてクリア 后则完全不带日期。
   * 必须在跳转到结果页之前创建本对象,才能捕获首次加载的请求。
   */
  private readonly queries = new Map<string, URL>();

  constructor(page: Page) {
    super(page);
    page.on('request', (r) => {
      const url = new URL(r.url());
      const m = /\/combookingas\/v1\/facilities\/([^/]+)\/resources$/.exec(url.pathname);
      if (m) this.queries.set(m[1], url);
    });
  }

  /** 当前设施最近一次查询实际使用的日期 / 时长 */
  effectiveFilter(): EffectiveFilter {
    const facilityId = this.params().facilityId;
    const query = facilityId ? this.queries.get(facilityId) : undefined;
    if (!query) throw new Error(`No room query was captured for facility ${facilityId}`);
    const date = query.searchParams.get('dateTimeFrom');
    const duration = query.searchParams.get('durationMinutes');
    return { date: date ? parseYmd(date.slice(0, 10)) : null, durationMinutes: duration ? Number(duration) : null };
  }

  // ---- 页面区域 ----
  get title(): Locator {
    return this.tid('search-results-header-title');
  }

  get filterPanel(): Locator {
    return this.tid('search-results-filter');
  }

  get resultsTitle(): Locator {
    return this.tid('booking-section-title');
  }

  get resultsCount(): Locator {
    return this.tid('booking-section-subtitle');
  }

  get grid(): Locator {
    return this.tid('book-room-grid');
  }

  get cards(): Locator {
    return this.tid('book-room-card', this.grid);
  }

  get emptyState(): Locator {
    return this.tid('results-section-empty');
  }

  get emptyIllustration(): Locator {
    return this.tid('results-section-empty-illustration');
  }

  // ---- 筛选器 ----
  get clearAllLink(): Locator {
    return this.tid('search-filter-clear');
  }

  get facilityGroup(): Locator {
    return this.tid('search-filter-facility-group');
  }

  facilityRadio(name: string): Locator {
    return this.facilityGroup.getByRole('radio', { name, exact: true });
  }

  get dateTrigger(): Locator {
    return this.tid('datetime-picker-trigger');
  }

  get datePickerModal(): Locator {
    return this.tid('datetime-picker-modal');
  }

  get durationGroup(): Locator {
    return this.tid('search-filter-duration-group');
  }

  /** 所要時間 radio;minutes 为 null 时是 指定なし(value=any) */
  durationRadio(minutes: number | null): Locator {
    return this.tid(minutes === null ? 'search-filter-duration-any' : `search-filter-duration-${minutes} mins`);
  }

  get roomTypeTabs(): Locator {
    return this.tid('results-section-tabs').getByRole('tab');
  }

  roomTypeTab(label: string): Locator {
    return this.roomTypeTabs.filter({ hasText: new RegExp(`^\\s*${escapeRegExp(label)}\\s*$`) });
  }

  get selectedRoomTypeTab(): Locator {
    return this.tid('results-section-tabs').locator('[role="tab"][aria-selected="true"]');
  }

  // ---- 读取 ----

  /** 当前 URL 中的筛选条件 */
  params(): SearchParams {
    const url = new URL(this.page.url());
    const get = (k: string) => url.searchParams.get(k);
    return { facilityId: get('facilityId'), durationId: get('durationId'), dateTime: get('dateTime'), tab: get('tab') };
  }

  /** 标题 "利用可能な部屋" 下的 "N 件";显示 "无结果" 时为 0 */
  async count(): Promise<number> {
    if (await this.emptyState.isVisible()) return 0;
    return AboBasePage.parseCount(await this.resultsCount.innerText());
  }

  async cardList(): Promise<RoomCard[]> {
    const n = await this.cards.count();
    return Array.from({ length: n }, (_, i) => new RoomCard(this.cards.nth(i)));
  }

  async cardNames(): Promise<string[]> {
    return (await this.tid('book-room-card-room-name', this.grid).allInnerTexts()).map((t) => t.trim());
  }

  /** 设施筛选组中第一个设施的名称(すべてクリア 后的默认设施,已确认) */
  async firstFacilityName(): Promise<string> {
    return (await this.tid('radio-test-id', this.facilityGroup).first().innerText()).trim();
  }

  /** 施設 filter: every offered facility with its facilityId (radio value), in page order */
  async facilityOptions(): Promise<{ name: string; facilityId: string }[]> {
    const names = (await this.tid('radio-test-id', this.facilityGroup).allInnerTexts()).map((t) => t.trim()).filter(Boolean);
    const out: { name: string; facilityId: string }[] = [];
    for (const name of names) {
      const facilityId = await this.facilityRadio(name).getAttribute('value');
      if (facilityId) out.push({ name, facilityId });
    }
    return out;
  }

  /** 按卡片的屏幕纵坐标分组,返回每一行的卡片数量(同一行卡片的 top 相同) */
  async cardsPerRow(): Promise<number[]> {
    const ys = await this.cards.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    const rows = new Map<number, number>();
    for (const y of ys) {
      const key = [...rows.keys()].find((k) => Math.abs(k - y) <= 2) ?? y;
      rows.set(key, (rows.get(key) ?? 0) + 1);
    }
    return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, n]) => n);
  }

  // ---- 等待 ----

  /**
   * 等待结果区域稳定: 要么显示 "无结果",要么 "N 件" 与渲染出的卡片数量一致。
   * 卡片是逐步渲染的,只看 "N 件" 会误判,所以用 toPass 重试到两者一致。
   */
  async waitForResults(): Promise<void> {
    await expect(this.title).toHaveText(EVN292_TEXT.pageTitle, { timeout: AboBasePage.TIMEOUT });
    await expect(async () => {
      if (await this.emptyState.isVisible()) return;
      await expect(this.resultsCount).toHaveText(/\d+\s*件/, { timeout: 3000 });
      await expect(this.cards).toHaveCount(await this.count(), { timeout: 3000 });
    }).toPass({ timeout: AboBasePage.TIMEOUT, intervals: [500, 1000, 2000] });
  }

  /**
   * 执行一个会改变筛选条件的操作:
   *   1) 先开始监听房间查询接口(GET /facilities/{id}/resources,已确认),
   *   2) 执行操作,等待 URL 中对应参数更新,
   *   3) 等接口返回(没有请求时最多等 10 秒)后再等待结果区域稳定。
   * 这样可以避免在旧结果上做断言。
   */
  private async applyFilter(action: () => Promise<void>, urlCheck: (p: SearchParams) => boolean): Promise<void> {
    const response: Promise<Response | null> = this.page
      .waitForResponse((r) => /\/combookingas\/v1\/facilities\/[^/]+\/resources/.test(new URL(r.url()).pathname), { timeout: 10000 })
      .catch(() => null);
    await action();
    await expect.poll(() => urlCheck(this.params()), { timeout: AboBasePage.TIMEOUT }).toBe(true);
    await response;
    await this.waitForResults();
  }


  // ---- 筛选操作 ----

  /** 施設: radio 是隐藏的自定义 input,点击可见的文字标签;返回所选设施的 facilityId */
  async selectFacility(name: string): Promise<string> {
    const radio = this.facilityRadio(name);
    const facilityId = await radio.getAttribute('value');
    if (!facilityId) throw new Error(`Facility "${name}" not found in the 施設 filter`);
    await this.applyFilter(
      () => this.facilityGroup.getByText(name, { exact: true }).click(),
      (p) => p.facilityId === facilityId
    );
    await expect(radio).toBeChecked();
    return facilityId;
  }

  /** 所要時間: 点击 "{N}分" 标签(null = 指定なし) */
  async selectDuration(minutes: number | null): Promise<void> {
    const label = minutes === null ? EVN292_TEXT.durationAny : `${minutes}分`;
    const durationId = minutes === null ? 'any' : `${minutes} mins`;
    await this.applyFilter(
      () => this.durationGroup.getByText(label, { exact: true }).click(),
      (p) => p.durationId === durationId
    );
    await expect(this.durationRadio(minutes)).toBeChecked();
  }

  /** 房间类型 tab(すべて / Meeting / Conference ...),tabParam 为 URL 中 tab 的期望值 */
  async selectRoomType(label: string, tabParam: string): Promise<void> {
    await this.applyFilter(() => this.roomTypeTab(label).click(), (p) => p.tab === tabParam);
    await expect(this.roomTypeTab(label)).toHaveAttribute('aria-selected', 'true');
  }

  /** Visible room type tab labels in page order (whatever language the page uses) */
  async roomTypeLabels(): Promise<string[]> {
    return (await this.roomTypeTabs.allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  }

  /**
   * Click a room type tab by its label as shown on the page and return the URL "tab" value the page sets for it.
   * No label -> URL mapping is needed: the value is read from the URL after the click (language independent).
   */
  async selectRoomTypeTab(label: string): Promise<string> {
    const before = this.params().tab;
    const tab = this.roomTypeTab(label);
    if ((await tab.getAttribute('aria-selected')) === 'true') return before ?? '';
    await this.applyFilter(() => tab.click(), (p) => p.tab !== before);
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    return this.params().tab ?? '';
  }

  /**
   * 日付と時刻: 打开日期弹窗 -> 翻到目标月份 -> 点击日期 -> 適用。
   * 弹窗只有日期,没有时刻(已确认)。日期按钮的无障碍名称形如 "27 10月 2026"。
   */
  async selectDate(date: Date, ymd: string): Promise<void> {
    await this.dateTrigger.click();
    const modal = this.datePickerModal;
    await this.expectVisible(modal, 10000);

    const calendar = this.tid('calendar-container', modal);
    for (let i = 0; i < 24; i++) {
      const m = /(\d{1,2})月\s*(\d{4})/.exec(await calendar.innerText());
      if (!m) throw new Error('Cannot read the month shown in the date picker');
      const diff = (date.getFullYear() - Number(m[2])) * 12 + (date.getMonth() + 1 - Number(m[1]));
      if (diff === 0) break;
      await this.tid(diff > 0 ? 'navigation-right' : 'navigation-left', modal).click();
      await expect(calendar).not.toContainText(`${m[1]}月 ${m[2]}`);
    }

    const day = modal.getByRole('button', { name: pickerDayLabel(date), exact: true });
    await expect(day, `Date ${ymd} is not selectable in the date picker`).toHaveAttribute('aria-disabled', 'false');
    await day.click();
    await expect(day).toHaveAttribute('aria-pressed', 'true');

    await this.applyFilter(
      () => modal.getByRole('button', { name: EVN292_TEXT.apply, exact: true }).click(),
      (p) => p.dateTime === ymd
    );
    await expect(modal).toBeHidden();
  }

  /** すべてクリア: 等待设施回到 expectedFacilityId、时长回到 any、日期被清除 */
  async clearAll(expectedFacilityId: string): Promise<void> {
    await this.applyFilter(
      () => this.clearAllLink.click(),
      (p) => p.facilityId === expectedFacilityId && p.durationId === 'any' && !p.dateTime
    );
  }

  // ---- 跳转 ----

  /** 指定房间名(精确匹配)的卡片 */
  card(roomName: string): RoomCard {
    return new RoomCard(
      this.cards.filter({ has: this.page.getByTestId('book-room-card-room-name').getByText(roomName, { exact: true }) }).first()
    );
  }

  /** 点击指定房间卡片上的「予約する」,等待进入房间详情页 /booking/rooms/{id} */
  async openRoomDetail(roomName: string): Promise<void> {
    const button = this.card(roomName).bookNowButton;
    await expect(button).toHaveText(EVN292_TEXT.bookNow);
    await button.click();
    await this.page.waitForURL(/\/booking\/rooms\/[^/?#]+$/, { timeout: AboBasePage.TIMEOUT });
  }
}

