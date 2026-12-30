import { expect, Locator, Page, Response } from '@playwright/test';
import { AboBasePage } from './AboBasePage';
import { RoomCard } from './RoomCard';
import { escapeRegExp } from './BookRoomPanel';
import { EVN292_TEXT } from '../data/evn292.data';
import { parseYmd, pickerDayLabel } from '../helpers/date';
import { EffectiveFilter } from '../helpers/roomRate';

/** Filter conditions of the URL (confirmed: /booking/rooms?facilityId=..&durationId=..&dateTime=YYYY-MM-DD&tab=..) */
export interface SearchParams {
  facilityId: string | null;
  durationId: string | null;
  dateTime: string | null;
  tab: string | null;
}

/**
 * ABO Portal - 検索結果 page (/business/events/booking/rooms).
 *
 * Confirmed structure:
 *   left filter search-results-filter:
 *     - すべてクリア: search-filter-clear
 *     - 施設: search-filter-facility-group (role=radiogroup); the radios are hidden inputs, the visible text label must be clicked
 *     - 日付と時刻: datetime-picker-trigger -> dialog datetime-picker-modal (date only, no time)
 *     - 所要時間: search-filter-duration-group, radio values "any" / "60 mins" and so on
 *   results on the right, results-section:
 *     - room type tabs: role=tab inside results-section-tabs, the selected one has aria-selected=true
 *     - with results: booking-section-title (利用可能な部屋) / booking-section-subtitle (N 件) / book-room-grid
 *     - no results: results-section-empty (検索結果がありません。)
 */
export class SearchResultsPage extends AboBasePage {
  /**
   * Latest room query sent by the frontend (recorded per facilityId):
   *   GET /combookingas/v1/facilities/{facilityId}/resources?dateTimeFrom=YYYY-MM-DD&durationMinutes=60&...
   * used to read the conditions the page "really applies". Confirmed: when the results page is opened directly without dateTime in the URL,
   * the page adds a default date by itself (the trigger shows e.g. "Tue, Oct 20"); after すべてクリア no date is sent at all.
   * This object must be created before navigating to the results page, to capture the request of the first load.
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

  /** Date / duration actually used by the latest query of the current facility */
  effectiveFilter(): EffectiveFilter {
    const facilityId = this.params().facilityId;
    const query = facilityId ? this.queries.get(facilityId) : undefined;
    if (!query) throw new Error(`No room query was captured for facility ${facilityId}`);
    const date = query.searchParams.get('dateTimeFrom');
    const duration = query.searchParams.get('durationMinutes');
    return { date: date ? parseYmd(date.slice(0, 10)) : null, durationMinutes: duration ? Number(duration) : null };
  }

  // ---- Page areas ----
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

  // ---- Filters ----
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

  /** 所要時間 radio; minutes null = 指定なし (value=any) */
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

  // ---- Reading ----

  /** Filter conditions of the current URL */
  params(): SearchParams {
    const url = new URL(this.page.url());
    const get = (k: string) => url.searchParams.get(k);
    return { facilityId: get('facilityId'), durationId: get('durationId'), dateTime: get('dateTime'), tab: get('tab') };
  }

  /** "N 件" under the title "利用可能な部屋"; 0 when "no results" is shown */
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

  /** Name of the first facility in the facility filter (the default after すべてクリア, confirmed) */
  async firstFacilityName(): Promise<string> {
    return (await this.tid('radio-test-id', this.facilityGroup).first().innerText()).trim();
  }

  /**
   * 施設 filter: every offered facility with its facilityId (radio value), in page order. Names and values are read in
   * one evaluate, each pair from its own option container. The accessible name of the radio is not used: the page gives
   * the radios random ids ("facility-1234") that sometimes collide, and then one radio gets both names and the other
   * none (QA 2026-12-22: "Auto_Inactive_Test_08 AUTO-EVN64-FIXTURE").
   */
  async facilityOptions(): Promise<{ name: string; facilityId: string }[]> {
    const options = await this.tid('radio-test-id', this.facilityGroup).evaluateAll((items) =>
      items.map((item) => ({
        name: (item as HTMLElement).innerText.trim(),
        facilityId: item.querySelector<HTMLInputElement>('input[type="radio"]')?.value ?? '',
      }))
    );
    return options.filter((o) => o.name && o.facilityId);
  }

  /** Group the cards by their vertical screen position and return the card count of each row (cards of one row have the same top) */
  async cardsPerRow(): Promise<number[]> {
    const ys = await this.cards.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    const rows = new Map<number, number>();
    for (const y of ys) {
      const key = [...rows.keys()].find((k) => Math.abs(k - y) <= 2) ?? y;
      rows.set(key, (rows.get(key) ?? 0) + 1);
    }
    return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, n]) => n);
  }

  // ---- Waiting ----

  /**
   * Wait until the results area is stable: either "no results" is shown, or "N 件" matches the number of rendered cards.
   * Cards render progressively and "N 件" alone can mislead, so toPass retries until both match.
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
   * Run an action that changes a filter condition:
   *   1) start listening to the room query API (GET /facilities/{id}/resources, confirmed),
   *   2) run the action and wait until the matching URL parameter is updated,
   *   3) wait for the API response (up to 10 s when there is no request), then wait until the results area is stable.
   * This avoids asserting on old results.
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


  // ---- Filter actions ----

  /** 施設: the radio is a hidden custom input, the visible text label is clicked; returns the facilityId of the chosen facility */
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

  /** 所要時間: click the "{N}分" label (null = 指定なし) */
  async selectDuration(minutes: number | null): Promise<void> {
    const label = minutes === null ? EVN292_TEXT.durationAny : `${minutes}分`;
    const durationId = minutes === null ? 'any' : `${minutes} mins`;
    await this.applyFilter(
      () => this.durationGroup.getByText(label, { exact: true }).click(),
      (p) => p.durationId === durationId
    );
    await expect(this.durationRadio(minutes)).toBeChecked();
  }

  /** Room type tab (すべて / Meeting / Conference ...); tabParam is the expected value of tab in the URL */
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
   * 日付と時刻: open the date dialog -> go to the target month -> click the day -> 適用.
   * The dialog has a date only, no time (confirmed). The accessible name of a day button looks like "27 10月 2026".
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

  /**
   * すべてクリア: wait until the facility is back to expectedFacilityId, the duration back to any, the room type tab back
   * to all, and the date either cleared or back to defaultDate (the date the page had in its URL on arrival).
   */
  async clearAll(expectedFacilityId: string, defaultDate: string | null = null): Promise<void> {
    await this.applyFilter(
      () => this.clearAllLink.click(),
      (p) =>
        p.facilityId === expectedFacilityId &&
        p.durationId === 'any' &&
        (!p.dateTime || p.dateTime === defaultDate) &&
        (!p.tab || p.tab === 'all')
    );
  }

  // ---- Navigation ----

  /** Card of the given room name (exact match) */
  card(roomName: string): RoomCard {
    return new RoomCard(
      this.cards.filter({ has: this.page.getByTestId('book-room-card-room-name').getByText(roomName, { exact: true }) }).first()
    );
  }

  /** Click 「予約する」 on the given room card and wait for the room detail page /booking/rooms/{id} */
  async openRoomDetail(roomName: string): Promise<void> {
    const button = this.card(roomName).bookNowButton;
    await expect(button).toHaveText(EVN292_TEXT.bookNow);
    await button.click();
    await this.page.waitForURL(/\/booking\/rooms\/[^/?#]+$/, { timeout: AboBasePage.TIMEOUT });
  }
}

