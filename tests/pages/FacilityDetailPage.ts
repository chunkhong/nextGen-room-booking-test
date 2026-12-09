import { expect, Locator } from '@playwright/test';
import { AboBasePage } from './AboBasePage';
import { RoomCard } from './RoomCard';
import { escapeRegExp } from './BookRoomPanel';
import { EVN392_TEXT } from '../data/evn392.data';
import { pickerDayLabel } from '../helpers/date';

/**
 * ABO Portal - Facility Detail page /business/events/booking/facilities/{facilityId}
 * Opened from the 施設 tab (each facility is a role=button card with an h3 name).
 * All testids below were confirmed on QA (2026-10-20):
 *   gallery:  facility-detail-page-gallery-main-image / -thumbnail-{i} (aria-current=true when active)
 *             prev / next = span role=button aria-label 前の画像 / 次の画像
 *   overview: facility-detail-page-overview-amenities / -share (inside role=button 施設を共有) / -name /
 *             -description / -map (google-map) / -address / -hours-row-{i} / -contact
 *   search:   facility-detail-page-search, datetime-picker-trigger (calendar opens as role=dialog, no 適用 button:
 *             clicking a day closes it), room type dropdown -what-dropdown-test-id / -result-test-id, -search-submit
 *   rooms:    facility-detail-page-rooms / -rooms-title / -rooms-action (すべて表示) / carousel with book-room-card,
 *             carousel-button-left|right, carousel-dots-{i} (active class contains "active")
 */
export class FacilityDetailPage extends AboBasePage {
  // ---------- page ----------
  get root(): Locator {
    return this.tid('facility-detail-page');
  }

  /** facilityId from the URL */
  facilityId(): string {
    const m = /\/booking\/facilities\/([^/?#]+)/.exec(new URL(this.page.url()).pathname);
    if (!m) throw new Error(`Not on a facility detail page: ${this.page.url()}`);
    return m[1];
  }

  async goto(bookingUrl: string, facilityId: string): Promise<void> {
    await this.page.goto(`${bookingUrl}/facilities/${facilityId}`, { waitUntil: 'domcontentloaded' });
    await this.waitForLoaded();
  }

  /**
   * Open the facility page and return the body of the GET /api/combookingas/v1/facilities/{id} response the page
   * itself sends (the data the page renders). Throws if the page does not request it or it is not HTTP 200.
   */
  async gotoAndReadFacility<T = unknown>(bookingUrl: string, facilityId: string): Promise<T> {
    const response = this.page.waitForResponse(
      (r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/api/combookingas/v1/facilities/${facilityId}`),
      { timeout: AboBasePage.TIMEOUT }
    );
    await this.page.goto(`${bookingUrl}/facilities/${facilityId}`, { waitUntil: 'domcontentloaded' });
    const res = await response;
    if (res.status() !== 200) throw new Error(`GET /facilities/${facilityId} returned HTTP ${res.status()}`);
    const body = (await res.json()).data as T;
    await this.waitForLoaded();
    return body;
  }

  async waitForLoaded(): Promise<void> {
    await this.expectVisible(this.root);
    await this.expectVisible(this.name);
  }

  // ---------- gallery ----------
  get mainImage(): Locator {
    return this.tid('facility-detail-page-gallery-main-image');
  }

  get thumbnails(): Locator {
    return this.tid('facility-detail-page-gallery').locator('button[data-testid^="facility-detail-page-gallery-thumbnail-"]');
  }

  thumbnail(index: number): Locator {
    return this.tid(`facility-detail-page-gallery-thumbnail-${index}`);
  }

  thumbnailImage(index: number): Locator {
    return this.tid(`facility-detail-page-gallery-thumbnail-image-${index}`);
  }

  get activeThumbnail(): Locator {
    return this.thumbnails.and(this.page.locator('[aria-current="true"]'));
  }

  get prevImageButton(): Locator {
    return this.page.getByRole('button', { name: EVN392_TEXT.prevImage, exact: true });
  }

  get nextImageButton(): Locator {
    return this.page.getByRole('button', { name: EVN392_TEXT.nextImage, exact: true });
  }

  // ---------- overview ----------
  get amenities(): Locator {
    return this.tid('facility-detail-page-overview-amenities');
  }

  get shareButton(): Locator {
    return this.page.getByRole('button', { name: EVN392_TEXT.share, exact: true });
  }

  get name(): Locator {
    return this.tid('facility-detail-page-overview-name');
  }

  get description(): Locator {
    return this.tid('facility-detail-page-overview-description');
  }

  get map(): Locator {
    return this.tid('facility-detail-page-overview-map');
  }

  get address(): Locator {
    return this.tid('facility-detail-page-overview-address');
  }

  get hours(): Locator {
    return this.tid('facility-detail-page-overview-hours');
  }

  get hoursRows(): Locator {
    return this.hours.locator('[data-testid^="facility-detail-page-overview-hours-row-"]');
  }

  get contact(): Locator {
    return this.tid('facility-detail-page-overview-contact');
  }

  get toast(): Locator {
    return this.tid('toast-result-testid');
  }

  // ---------- search form ----------
  get searchForm(): Locator {
    return this.tid('facility-detail-page-search');
  }

  get dateTrigger(): Locator {
    return this.tid('datetime-picker-trigger', this.searchForm);
  }

  /** The calendar popup (role=dialog named nextgen-datepicker-component) */
  get datePicker(): Locator {
    return this.page.getByRole('dialog', { name: 'nextgen-datepicker-component' });
  }

  dayButton(date: Date): Locator {
    return this.datePicker.getByRole('button', { name: pickerDayLabel(date), exact: true });
  }

  get roomTypeInput(): Locator {
    return this.tid('facility-detail-page-search-what-dropdown-test-id');
  }

  get roomTypeOptions(): Locator {
    return this.tid('facility-detail-page-search-what-dropdown-result-test-id');
  }

  get findRoomButton(): Locator {
    return this.tid('facility-detail-page-search-submit');
  }

  async openDatePicker(): Promise<void> {
    await this.dateTrigger.click();
    await this.expectVisible(this.datePicker, 10000);
  }

  /** Month shown in the open calendar, read from the last day button (e.g. "31 10月 2026") */
  private async visibleMonth(): Promise<{ year: number; month: number }> {
    const label =
      (await this.datePicker.getByRole('button', { name: /^\d{1,2} \d{1,2}月 \d{4}$/ }).last().getAttribute('aria-label')) ?? '';
    const m = /^\d{1,2} (\d{1,2})月 (\d{4})$/.exec(label.trim());
    if (!m) throw new Error(`Cannot read the calendar month from "${label}"`);
    return { year: Number(m[2]), month: Number(m[1]) };
  }

  /** Move the open calendar to the month of `date` */
  async goToMonth(date: Date): Promise<void> {
    for (let i = 0; i < 24; i++) {
      const current = await this.visibleMonth();
      const diff = (date.getFullYear() - current.year) * 12 + (date.getMonth() + 1 - current.month);
      if (diff === 0) return;
      await this.tid(diff > 0 ? 'navigation-right' : 'navigation-left', this.datePicker).click();
      await expect.poll(async () => JSON.stringify(await this.visibleMonth())).not.toBe(JSON.stringify(current));
    }
    throw new Error(`Could not reach the month of ${date.toDateString()}`);
  }

  /** Pick a date; the calendar closes by itself (confirmed, there is no 適用 button) */
  async selectDate(date: Date): Promise<void> {
    if (!(await this.datePicker.isVisible())) await this.openDatePicker();
    await this.goToMonth(date);
    await expect(this.dayButton(date)).toBeEnabled();
    await this.dayButton(date).click();
    await expect(this.datePicker).toBeHidden();
  }

  /**
   * Choose a room type in the ルームタイプ dropdown and return the chosen label.
   * label given: that option (text matched exactly). No label: the first valid option read from the open list
   * (non-empty and not the "all room types" option), so nothing depends on the room types QA has at the moment.
   * In both cases the input must show the chosen text.
   */
  async selectRoomType(label?: string): Promise<string> {
    await this.roomTypeInput.click();
    await this.expectVisible(this.roomTypeOptions.first(), 10000);
    let option: Locator;
    if (label) {
      option = this.roomTypeOptions.filter({ hasText: new RegExp(`^\\s*${escapeRegExp(label)}\\s*$`) }).first();
    } else {
      const texts = (await this.roomTypeOptions.allInnerTexts()).map((t) => t.trim());
      const index = texts.findIndex((t) => t !== '' && t !== EVN392_TEXT.allRoomTypes);
      if (index < 0) throw new Error(`No room type option besides "${EVN392_TEXT.allRoomTypes}" (options: ${texts.join(', ') || '(none)'})`);
      option = this.roomTypeOptions.nth(index);
    }
    const chosen = (await option.innerText()).trim();
    await option.click();
    await expect(this.roomTypeInput).toHaveValue(chosen);
    return chosen;
  }

  /** Click ルームを探す and wait for the search results URL */
  async findRoom(): Promise<void> {
    await this.findRoomButton.click();
    await this.page.waitForURL(/\/booking\/rooms\?/, { timeout: AboBasePage.TIMEOUT });
  }

  // ---------- rooms ----------
  get roomsSection(): Locator {
    return this.tid('facility-detail-page-rooms');
  }

  get roomsTitle(): Locator {
    return this.tid('facility-detail-page-rooms-title');
  }

  get viewAllLink(): Locator {
    return this.tid('facility-detail-page-rooms-action');
  }

  get roomCards(): Locator {
    return this.tid('book-room-card', this.roomsSection);
  }

  get carouselLeft(): Locator {
    return this.tid('carousel-button-left', this.roomsSection);
  }

  get carouselRight(): Locator {
    return this.tid('carousel-button-right', this.roomsSection);
  }

  get carouselDots(): Locator {
    return this.roomsSection.locator('[data-testid^="carousel-dots-"]');
  }

  /** Index of the active carousel dot (class contains "active"), -1 if none */
  async activeDotIndex(): Promise<number> {
    const classes = await this.carouselDots.evaluateAll((els) => els.map((e) => e.getAttribute('class') ?? ''));
    return classes.findIndex((c) => /\bactive/.test(c));
  }

  /** Card left positions (px) relative to the viewport, used to see the carousel move */
  async cardLefts(): Promise<number[]> {
    return this.roomCards.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
  }

  /** Cards fully inside the viewport width */
  async visibleCardCount(): Promise<number> {
    const width = this.page.viewportSize()?.width ?? 1280;
    return this.roomCards.evaluateAll(
      (els, w) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= w; }).length,
      width
    );
  }

  roomCard(roomName: string): RoomCard {
    return new RoomCard(
      this.roomCards.filter({ has: this.page.getByTestId('book-room-card-room-name').getByText(roomName, { exact: true }) }).first()
    );
  }

  async roomNames(): Promise<string[]> {
    return (await this.tid('book-room-card-room-name', this.roomsSection).allInnerTexts()).map((t) => t.trim());
  }
}
