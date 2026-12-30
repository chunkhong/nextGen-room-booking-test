import { expect, Locator, Page, Request } from '@playwright/test';
import { AboBasePage } from './AboBasePage';
import { formatYmd, pickerDayLabel } from '../helpers/date';

/** One enabled 30-minute slot in Step 1 */
export interface SlotInfo {
  /** input value, e.g. "{resourceId}-20261021-10:00" (also part of its testid) */
  value: string;
  /** start time in minutes from midnight */
  startMinutes: number;
  /** displayed range, e.g. "10:00–10:30" (en dash, no leading zero) */
  time: string;
  /** price in yen */
  price: number;
}

/** One day from GET /resources/{id}/calendar */
export interface CalendarDay {
  date: string;
  bookable: boolean;
}

export type CounterName = 'attendees' | 'advanced-ticket-price' | 'day-of-ticket-price';

/** How setTicketPrice got the value in: typed digits (expected) or the +/- fallback */
export type TicketPriceMethod = 'typed' | 'typed-select-all' | 'buttons';

/** aria-label prefix of each stepper's +/- buttons (confirmed, e.g. "参加者数を増やす") */
const COUNTER_LABEL: Record<CounterName, string> = {
  attendees: '参加者数',
  'advanced-ticket-price': '前売りチケット価格',
  'day-of-ticket-price': '当日チケット価格',
};

const PANEL = 'booking-flow-modal-panel-addBookingDetails';
const ADD_ONS = 'booking-flow-modal-panel-selectAddOns';

/**
 * "JPY 1,100" / "+JPY 200" / "8,000 円" / "￥8,000" -> 1100 / 200 / 8000 / 8000.
 * The modal used "JPY 1,100" (confirmed 2026-10); since the QA data rebuild (2026-11-20) slot labels can show "8,000 円".
 */
export function parseJpy(text: string): number {
  const m = /(?:JPY\s*|[￥¥]\s*)([\d,]+)|([\d,]+)\s*円/.exec(text);
  if (!m) throw new Error(`No JPY amount in "${text}"`);
  return Number((m[1] ?? m[2]).replace(/,/g, ''));
}

/**
 * Regex source for an amount in every format the modal has used: "¥ 0" / "￥ 0" (ticket price inputs, QA 2026-12-23),
 * "1,100 円" (totals and slots, QA since 2026-11-20) or "JPY 1,100".
 * The thousands separator is optional: the ticket price counters show none ("JPY 1001").
 */
function amountSource(yen: number): string {
  const digits = yen.toLocaleString('en-US').replace(/,/g, ',?');
  return `(?:JPY ${digits}|[¥￥] ?${digits}|${digits} ?円)`;
}

/** The whole text is this amount, e.g. "¥ 500" / "500 円" / "JPY 500" (after an optional fixed prefix) */
export function amountPattern(yen: number, prefix = ''): RegExp {
  return new RegExp(`^${escapeRegExp(prefix)}${amountSource(yen)}$`);
}

/** Footer date label, e.g. "10月21日(水)" (confirmed) */
export function footerDateLabel(date: Date): string {
  return `${date.getMonth() + 1}月${date.getDate()}日(${'日月火水木金土'[date.getDay()]})`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Footer total, e.g. "30 分 = 100 円", "1 時間 = 2,200 円", "30 分 + 追加設備 = 1,300 円" (or the older "= JPY 1,100").
 * The duration label for non-whole hours (e.g. 90 minutes) is not confirmed, so it is matched loosely.
 */
export function totalPattern(minutes: number, yen: number, withAddOns = false): RegExp {
  const duration =
    minutes < 60 ? `${minutes} 分` : minutes % 60 === 0 ? `${minutes / 60} 時間` : '[^=+]+?';
  const addOns = withAddOns ? ' \\+ 追加設備' : '';
  return new RegExp(`^${duration}${addOns} = ${amountSource(yen)}$`);
}

/**
 * ABO Portal - booking modal opened by 部屋を予約 on the room detail page.
 *   Step 1 日時の選択 (1/2): calendar + 30-minute slots.
 *   Step 2 予約内容の追加 (2/2): purpose, layout, notes, counters, add-ons, Checkout.
 * All testids / aria-labels below are confirmed on QA unless marked PLACEHOLDER.
 */
export class BookingPage extends AboBasePage {
  /** GET /resources/{id}/calendar requests that have not finished yet (see waitForCalendarData) */
  private readonly pendingCalendar = new Set<Request>();

  constructor(page: Page) {
    super(page);
    page.on('request', (r) => {
      if (r.method() === 'GET' && /\/resources\/[^/]+\/calendar\?/.test(r.url())) this.pendingCalendar.add(r);
    });
    page.on('requestfinished', (r) => this.pendingCalendar.delete(r));
    page.on('requestfailed', (r) => this.pendingCalendar.delete(r));
  }

  // ---------- modal frame ----------
  get dialog(): Locator {
    return this.page.getByRole('dialog');
  }

  get stepTitle(): Locator {
    return this.tid('booking-flow-modal-step-title');
  }

  /** × in the header (span role=button aria-label=閉じる) */
  get closeButton(): Locator {
    return this.dialog.getByRole('button', { name: '閉じる', exact: true });
  }

  /** キャンセル (Step 1 footer) */
  get cancelButton(): Locator {
    return this.tid('booking-flow-modal-cancel');
  }

  /** 次へ on Step 1, チェックアウト on Step 2 */
  get nextButton(): Locator {
    return this.tid('booking-flow-modal-next');
  }

  /** 戻る (Step 2 footer) */
  get backButton(): Locator {
    return this.tid('booking-flow-modal-back');
  }

  /** e.g. "30 分 = JPY 1,100" (only shown after a slot is chosen) */
  get total(): Locator {
    return this.tid('booking-flow-modal-total');
  }

  /** e.g. "10月21日(水) 10:00–10:30" */
  get summary(): Locator {
    return this.tid('booking-flow-modal-summary');
  }

  /** Footer date before a slot is chosen, e.g. "10月14日(水)" */
  get footerDate(): Locator {
    return this.tid('booking-flow-modal-date');
  }

  /** Error banner on Step 2 after a failed Checkout (role=alert) */
  get checkoutError(): Locator {
    return this.tid('booking-flow-modal-checkout-error');
  }

  // ---------- Step 1: date & time ----------
  get calendar(): Locator {
    return this.tid('booking-flow-modal-calendar');
  }

  /** Day buttons of the visible month; accessible name like "21 10月 2026" (confirmed) */
  get dayButtons(): Locator {
    return this.calendar.getByRole('button', { name: /^\d{1,2} \d{1,2}月 \d{4}$/ });
  }

  dayButton(date: Date): Locator {
    return this.calendar.getByRole('button', { name: pickerDayLabel(date), exact: true });
  }

  /** The selected day (aria-pressed=true) */
  get selectedDay(): Locator {
    return this.calendar.getByRole('button', { pressed: true });
  }

  /** Number of selectable days in the visible month (native disabled or aria-disabled both count as disabled) */
  async enabledDayCount(): Promise<number> {
    return this.dayButtons.evaluateAll(
      (els) => els.filter((e) => !(e.hasAttribute('disabled') || e.getAttribute('aria-disabled') === 'true')).length
    );
  }

  get nextMonthButton(): Locator {
    return this.tid('navigation-right');
  }

  get prevMonthButton(): Locator {
    return this.tid('navigation-left');
  }

  /** radiogroup of 30-minute slots */
  get slotGroup(): Locator {
    return this.tid('booking-flow-modal-slots-scroll');
  }

  get slotInputs(): Locator {
    return this.slotGroup.locator('input[type="radio"]');
  }

  get checkedSlots(): Locator {
    return this.slotGroup.locator('input[type="radio"]:checked');
  }

  slotInput(value: string): Locator {
    return this.tid(`booking-flow-modal-slots-slot-${value}-input`);
  }

  async expectStep1(): Promise<void> {
    await expect(this.stepTitle).toContainText('(1/2)', { timeout: AboBasePage.TIMEOUT });
    await this.expectVisible(this.slotGroup);
  }

  /** Month header of the calendar, e.g. "1月 2027" */
  get monthHeader(): Locator {
    return this.calendar.getByText(/^\s*\d{1,2}月 \d{4}\s*$/).first();
  }

  /** Visible month as { year, month(1-12) }, read from the calendar header */
  private async visibleMonth(): Promise<{ year: number; month: number }> {
    const text = (await this.monthHeader.innerText()).trim();
    const m = /^(\d{1,2})月 (\d{4})$/.exec(text);
    if (!m) throw new Error(`Cannot read the calendar month from "${text}"`);
    return { year: Number(m[2]), month: Number(m[1]) };
  }

  /**
   * Wait until the days show their real state. After a month change every day is first rendered disabled and only
   * updated when GET /resources/{id}/calendar for that month returns (months already loaded send no request).
   */
  private async waitForCalendarData(): Promise<void> {
    let quiet = 0;
    await expect
      .poll(() => (quiet = this.pendingCalendar.size === 0 ? quiet + 1 : 0), {
        message: 'the calendar data of the visible month should be loaded',
        timeout: AboBasePage.TIMEOUT,
        intervals: [150],
      })
      .toBeGreaterThanOrEqual(3);
  }

  /**
   * Wait until the default date is final. The modal first shows today's month with today pressed (often disabled), then
   * moves by itself to the first bookable day, which can be in a later month (seen within 1 s, QA 2026-12-23). Reading
   * or moving the calendar before that races with the jump. Needs a room with at least one bookable day.
   */
  async waitForDefaultDate(): Promise<void> {
    await expect(this.selectedDay, 'the calendar should preselect a bookable day').toHaveAttribute('aria-disabled', 'false', {
      timeout: AboBasePage.TIMEOUT,
    });
    await this.waitForCalendarData();
  }

  /** Date of the selected day in the visible month */
  async selectedDate(): Promise<Date> {
    const label = (await this.selectedDay.getAttribute('aria-label')) ?? '';
    const m = /^(\d{1,2}) (\d{1,2})月 (\d{4})$/.exec(label.trim());
    if (!m) throw new Error(`Cannot read the selected date from "${label}"`);
    return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  }

  /** Move the calendar to the month of `date` (max 24 moves), one confirmed month per click, also across years */
  async goToMonth(date: Date): Promise<void> {
    await expect(this.monthHeader).toBeVisible();
    for (let i = 0; i < 24; i++) {
      const { year, month } = await this.visibleMonth();
      const diff = (date.getFullYear() - year) * 12 + (date.getMonth() + 1 - month);
      if (diff === 0) {
        await this.waitForCalendarData();
        await expect(this.dayButton(date)).toBeVisible();
        return;
      }
      const next = new Date(year, month - 1 + Math.sign(diff), 1);
      await (diff > 0 ? this.nextMonthButton : this.prevMonthButton).click();
      await expect(this.monthHeader).toHaveText(`${next.getMonth() + 1}月 ${next.getFullYear()}`);
    }
    throw new Error(`Could not move the calendar to ${formatYmd(date)}`);
  }

  /** Select a date and wait for its slots (GET /resources/{id}/slots?date=) */
  async selectDate(date: Date): Promise<void> {
    await this.goToMonth(date);
    const day = this.dayButton(date);
    if ((await day.getAttribute('aria-pressed')) !== 'true') {
      const slotsLoaded = this.page.waitForResponse(
        (r) => r.request().method() === 'GET' && r.url().includes(`/slots?date=${formatYmd(date)}`),
        { timeout: AboBasePage.TIMEOUT }
      );
      await day.click();
      await slotsLoaded;
    }
    await expect(day).toHaveAttribute('aria-pressed', 'true');
    await expect(this.slotInputs.first()).toBeVisible({ timeout: AboBasePage.TIMEOUT });
  }

  /**
   * Read the enabled slots shown for the selected date.
   * Read BEFORE choosing: once slots are merged, the start slot's aria-label shows the merged range.
   */
  async enabledSlots(): Promise<SlotInfo[]> {
    const raw = await this.slotGroup.locator('input[type="radio"]:not([disabled])').evaluateAll((els) =>
      els.map((e) => ({ value: e.getAttribute('value') ?? '', label: e.getAttribute('aria-label') ?? '' }))
    );
    return raw.map(({ value, label }) => {
      // aria-label "10:00–10:30、JPY 1,100" (confirmed)
      const m = /^(\d{1,2}):(\d{2})[–-](\d{1,2}:\d{2})、(.+)$/.exec(label);
      if (!m) throw new Error(`Unexpected slot aria-label "${label}"`);
      return {
        value,
        startMinutes: Number(m[1]) * 60 + Number(m[2]),
        time: `${m[1]}:${m[2]}–${m[3]}`,
        price: parseJpy(m[4]),
      };
    });
  }

  /** First run of `count` back-to-back enabled slots (30-minute steps) */
  static consecutive(slots: SlotInfo[], count: number): SlotInfo[] | undefined {
    for (let i = 0; i + count <= slots.length; i++) {
      const run = slots.slice(i, i + count);
      if (run.every((s, k) => k === 0 || s.startMinutes === run[k - 1].startMinutes + 30)) return run;
    }
    return undefined;
  }

  /**
   * Click a slot. The radio input sits on top of its label and intercepts pointer events (confirmed),
   * so the input itself is clicked.
   */
  async clickSlot(slot: SlotInfo): Promise<void> {
    await this.slotInput(slot.value).click({ force: true });
  }

  async goToStep2(): Promise<void> {
    await expect(this.nextButton).toBeEnabled();
    await this.nextButton.click();
    await this.expectStep2();
  }


  // ---------- Step 2: booking details ----------
  async expectStep2(): Promise<void> {
    await expect(this.stepTitle).toContainText('(2/2)', { timeout: AboBasePage.TIMEOUT });
    await this.expectVisible(this.purposeInput);
  }

  /** 予約の目的 * (mandatory). maxlength="250" on QA */
  get purposeInput(): Locator {
    return this.tid(`${PANEL}-purpose`);
  }

  /** 備考 (optional). No maxlength attribute on QA (confirmed) */
  get notesInput(): Locator {
    return this.tid(`${PANEL}-notes`);
  }

  /** レイアウト dropdown (Boardroom / Classroom / Theater / U-Shape / Banquet / Hollow Square) */
  get layoutInput(): Locator {
    return this.tid(`${PANEL}-layout-test-id`);
  }

  get layoutOptions(): Locator {
    return this.tid(`${PANEL}-layout-result-test-id`);
  }

  /**
   * Room Layout is optional: the dropdown is disabled when the room has no layout configured in Admin. Waits a moment
   * before deciding, in case it is only disabled while the room data loads.
   */
  async layoutAvailable(): Promise<boolean> {
    return expect(this.layoutInput)
      .toBeEnabled({ timeout: 3000 })
      .then(() => true)
      .catch(() => false);
  }

  /** Texts of every Room Layout option (opens and closes the dropdown); [] when the room has no layout */
  async layoutLabels(): Promise<string[]> {
    if (!(await this.layoutAvailable())) return [];
    await this.layoutInput.click();
    await this.expectVisible(this.layoutOptions.first(), 10000);
    const labels = (await this.layoutOptions.allInnerTexts()).map((t) => t.trim()).filter(Boolean);
    await this.layoutInput.click();
    return labels;
  }

  /**
   * Choose a layout and return its text. name '' = the first option (the options depend on the room).
   * Returns '' without clicking when the dropdown is disabled; a layout asked for by name is then an error.
   */
  async selectLayout(name = ''): Promise<string> {
    if (!(await this.layoutAvailable())) {
      if (name) throw new Error(`Room Layout "${name}" cannot be chosen: the dropdown is disabled (the room has no layout)`);
      return '';
    }
    await this.layoutInput.click();
    await this.expectVisible(this.layoutOptions.first(), 10000);
    const option = name
      ? this.layoutOptions.filter({ hasText: new RegExp(`^\\s*${escapeRegExp(name)}\\s*$`) }).first()
      : this.layoutOptions.first();
    const text = (await option.innerText()).trim();
    await option.click();
    await expect(this.layoutInput).toHaveValue(text);
    return text;
  }

  get countersRow(): Locator {
    return this.tid(`${PANEL}-counters`);
  }

  counterValue(name: CounterName): Locator {
    return this.tid(`${PANEL}-counters-${name}-value`);
  }

  /** "+" / "-" are div role=button with aria-label "{label}を増やす" / "{label}を減らす" (confirmed) */
  plusButton(name: CounterName): Locator {
    return this.countersRow.getByRole('button', { name: `${COUNTER_LABEL[name]}を増やす`, exact: true });
  }

  minusButton(name: CounterName): Locator {
    return this.countersRow.getByRole('button', { name: `${COUNTER_LABEL[name]}を減らす`, exact: true });
  }

  /**
   * Numeric counter value: "8" -> 8, "JPY 1,001" -> 1001, "1,001 円" -> 1001, "" -> NaN.
   * The ticket price inputs switched from a "JPY " prefix to a " 円" suffix with the QA data rebuild (2026-11-20).
   */
  async readCounter(name: CounterName): Promise<number> {
    const raw = (await this.counterValue(name).inputValue()).replace(/JPY|円|[￥¥]|,|\s/g, '');
    return raw === '' ? NaN : Number(raw);
  }

  /** Click + or - up to `times` times; stops early when the value no longer changes (bound reached) */
  async step(name: CounterName, direction: 'plus' | 'minus', times: number): Promise<number> {
    const button = direction === 'plus' ? this.plusButton(name) : this.minusButton(name);
    let value = await this.readCounter(name);
    for (let i = 0; i < times; i++) {
      await button.click();
      let next = await this.readCounter(name);
      if (next === value) {
        await this.page.waitForTimeout(200);
        next = await this.readCounter(name);
        if (next === value) break;
      }
      value = next;
    }
    return value;
  }

  /** Set the attendee count with +/- */
  async setAttendees(target: number): Promise<number> {
    const current = await this.readCounter('attendees');
    if (current === target) return current;
    return this.step('attendees', target > current ? 'plus' : 'minus', Math.abs(target - current));
  }

  /**
   * Set a ticket price (yen) by typing, as a user does (confirmed on QA: e.g. "JPY 2000" can be typed in).
   * The value must be typed key by key: fill() replaces the whole value in one event and is not accepted
   * (confirmed: fill("1000") -> "JPY 0", fill("1001") -> "").
   * Strategy, each one checked against the resulting value:
   *   1. cursor at the end, Backspace over the digits only (keeps the "JPY " prefix), type the digits;
   *   2. select all and type the digits;
   *   3. fallback: the +/- buttons (1 yen per click, confirmed), from whatever value is left.
   */
  async setTicketPrice(name: 'advanced-ticket-price' | 'day-of-ticket-price', yen: number): Promise<TicketPriceMethod> {
    const input = this.counterValue(name);
    const attempts: Array<[TicketPriceMethod, () => Promise<void>]> = [
      [
        'typed',
        async () => {
          // only the digits are deleted: a "JPY " prefix or a " 円" suffix (both seen on QA) is kept
          const value = await input.inputValue();
          const digits = (value.match(/[\d,]/g) ?? []).length;
          const suffix = /\d[\d,]*(\s*円\s*)$/.exec(value)?.[1] ?? '';
          await input.click();
          await input.press('End');
          for (let i = 0; i < suffix.length; i++) await input.press('ArrowLeft');
          for (let i = 0; i < digits; i++) await input.press('Backspace');
          await input.pressSequentially(String(yen));
        },
      ],
      [
        'typed-select-all',
        async () => {
          await input.click();
          await input.press('ControlOrMeta+a');
          await input.pressSequentially(String(yen));
        },
      ],
    ];
    for (const [method, attempt] of attempts) {
      await attempt();
      await input.press('Tab');
      if ((await this.readCounter(name)) === yen) return method;
    }

    // fallback: +/- buttons
    let current = await this.readCounter(name);
    if (Number.isNaN(current)) {
      await this.minusButton(name).click();
      current = await this.readCounter(name);
    }
    if (Number.isNaN(current)) throw new Error(`${name} has no numeric value after typing ${yen}`);
    const button = yen > current ? this.plusButton(name) : this.minusButton(name);
    for (let i = 0; i < Math.abs(yen - current); i++) await button.click({ noWaitAfter: true });
    await expect.poll(() => this.readCounter(name), { timeout: 15000 }).toBe(yen);
    return 'buttons';
  }


  /**
   * Ticket price warning banner (confirmed on QA at 1,001 yen, Japanese text).
   * Its own testid was not captured, so it is located as the shared alert component / role=alert inside the
   * Step 2 panel whose text mentions the 1,000 yen threshold.
   */
  get ticketWarning(): Locator {
    return this.tid(PANEL)
      .locator('[data-testid="alert-message-test-id"], [role="alert"], [data-testid*="warning"]')
      .filter({ hasText: /Participation fees|1,000/ })
      .first();
  }

  ticketWarningLink(name: string): Locator {
    return this.ticketWarning.getByRole('link', { name, exact: true });
  }

  /**
   * Requirement: the warning sits directly below the price row (and above the add-ons).
   * Compared with the ticket price steppers, not the -counters container: the container also wraps the warning
   * (confirmed: its box ends below the warning).
   */
  async expectWarningBelowPriceRow(): Promise<void> {
    const price = await this.tid(`${PANEL}-counters-advanced-ticket-price`).boundingBox();
    const warning = await this.ticketWarning.boundingBox();
    const addOns = await this.addOnsSection.boundingBox();
    if (!price || !warning) throw new Error('Ticket price row or warning is not rendered');
    expect(warning.y, 'warning should start below the ticket price row').toBeGreaterThanOrEqual(price.y + price.height - 1);
    if (addOns) expect(warning.y + warning.height, 'warning should end above the add-ons').toBeLessThanOrEqual(addOns.y + 1);
  }

  // ---------- Step 2: add-ons ----------
  get addOnsSection(): Locator {
    return this.tid(ADD_ONS);
  }

  /** "追加オプション（N件選択中）" (confirmed, full-width brackets) */
  get addOnsHeading(): Locator {
    return this.tid(`${ADD_ONS}-heading`);
  }

  static addOnsHeadingText(count: number): string {
    return `追加オプション（${count}件選択中）`;
  }

  get addOnCheckboxes(): Locator {
    return this.tid(`${ADD_ONS}-container-scroll`).locator('input[type="checkbox"]');
  }

  /** Add-ons as shown on the page: aria-label "Monitor (Pinnacle PJ)、+JPY 200" (confirmed) */
  async addOns(): Promise<{ name: string; price: number; index: number }[]> {
    const labels = await this.addOnCheckboxes.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
    return labels.map((label, index) => {
      const [name, price] = label.split('、');
      return { name: name.trim(), price: parseJpy(price ?? ''), index };
    });
  }

  /** The checkbox is visually covered by its card (same as the slot radios), so it is clicked directly */
  async toggleAddOn(index: number, checked: boolean): Promise<void> {
    const box = this.addOnCheckboxes.nth(index);
    if ((await box.isChecked()) !== checked) await box.click({ force: true });
    await expect(box).toBeChecked({ checked });
  }

  /**
   * Fill the fields Checkout needs on QA: purpose + attendees >= 1 (confirmed 2026-10), and - since the QA data
   * rebuild - a Room Layout (チェックアウト stays disabled without one, seen 2026-12-07). The first layout option is
   * chosen only when none is selected yet.
   */
  async fillMandatory(purpose: string, attendees: number): Promise<void> {
    await this.purposeInput.fill(purpose);
    if (!((await this.readCounter('attendees')) >= 1)) await this.setAttendees(attendees);
    if (!(await this.nextButton.isEnabled()) && (await this.layoutInput.isVisible().catch(() => false)) && !(await this.layoutInput.inputValue()).trim()) {
      await this.selectLayout('');
    }
  }
}

