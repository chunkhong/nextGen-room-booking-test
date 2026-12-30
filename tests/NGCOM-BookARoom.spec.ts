import { test, expect, Page, Locator } from '@playwright/test';
import { ngcomLoginAndNavigate, switchToTab } from '../utils/ngcomLogin';

/**
 * Target: NGCOM Room Booking module - Book a Room (部屋を予約)
 * All selectors come from probes of the real pages (bookprobe / bookprobe2 / bookprobe3):
 *   - search panel: 場所 (where) / 日時 (datetime-picker) / ルームタイプ (what) / ルームを探す (submit)
 *   - bookable rooms section book-venue-panel-available, 今後の予約 section book-venue-panel-upcoming
 *   - search results page /booking/rooms?facilityId=..&durationId=any&dateTime=YYYY-MM-DD&tab=..
 * Login reuses utils/ngcomLogin.ts (storageState saved by tests/ngcom.setup.ts).
 */

const NGCOM_BOOKING_URL =
  process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';

const TAB_NAMES = { bookRoom: '部屋を予約', myBookings: '予約一覧', facilities: '施設' } as const;

const TEST_DATA = {
  location: 'Amway Plaza Tokyo',
  alternateLocation: 'Amway Plaza Nagoya',
  roomType: 'Meeting',
  allRoomTypes: 'すべてのルームタイプ',
  /** Day of next month to choose, so a past date is never chosen */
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

  test('The Book a Room tab is selected', async ({ page }) => {
    await expect(page.getByRole('tab', { name: TAB_NAMES.bookRoom })).toHaveAttribute('aria-selected', 'true');
  });

  test('The search panel shows 場所 / 日時 / ルームタイプ / ルームを探す', async ({ page }) => {
    await expect(tid(page, 'book-venue-panel-search-where-dropdown-label-test-id')).toHaveText('場所');
    await expect(tid(page, 'book-venue-panel-search-what-dropdown-label-test-id')).toHaveText('ルームタイプ');
    await expect(tid(page, 'datetime-picker-trigger').first()).toContainText('日時');
    await expect(tid(page, 'book-venue-panel-search-submit')).toHaveText(/ルームを探す/);
    // default values
    await expect(dropdownInput(page, 'where')).toHaveValue(TEST_DATA.location);
    await expect(dropdownInput(page, 'what')).toHaveValue(TEST_DATA.allRoomTypes);
  });

  test('The 場所 dropdown contains every location option', async ({ page }) => {
    await openDropdown(page, 'where');
    const options = (await dropdownOptions(page, 'where').allInnerTexts()).map((t) => t.trim());
    for (const loc of EXPECTED_LOCATIONS) {
      expect(options).toContain(loc);
    }
  });

  test('The ルームタイプ dropdown contains every room type', async ({ page }) => {
    await openDropdown(page, 'what');
    const options = (await dropdownOptions(page, 'what').allInnerTexts()).map((t) => t.trim());
    expect(options).toEqual(EXPECTED_ROOM_TYPES);
  });

  test('After choosing a 場所 the input shows the chosen value', async ({ page }) => {
    await selectDropdownOption(page, 'where', TEST_DATA.alternateLocation);
    await expect(dropdownInput(page, 'where')).toHaveValue(TEST_DATA.alternateLocation);
  });

  test('After choosing a ルームタイプ the input shows the chosen value', async ({ page }) => {
    await selectDropdownOption(page, 'what', TEST_DATA.roomType);
    await expect(dropdownInput(page, 'what')).toHaveValue(TEST_DATA.roomType);
  });

  test('The 日時 picker can move to next month and choose a date', async ({ page }) => {
    const picked = await pickDayInNextMonth(page, TEST_DATA.dayOfNextMonth);
    await expect(tid(page, 'datetime-picker-trigger').first()).toContainText(
      `${monthShort(picked)} ${picked.getDate()}`
    );
  });

  test('Bookable rooms section: the title is the current location and the cards are complete', async ({ page }) => {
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
      test.skip(true, 'the current account has no upcoming booking, this test is skipped.');
    }
    await expect(tid(cards.first(), 'book-room-card-date-row')).toHaveText(/\w{3}, \w{3} \d{1,2} from \d{1,2}:\d{2}/);
  });
  test('Search flow: after choosing location / type / date the search results page opens', async ({ page }) => {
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

  test('Search results page: the left filter selects the searched location and the count matches the cards', async ({ page }) => {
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
// Helpers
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
 * Open the 日時 picker -> move to next month -> click the given day and return the chosen date
 * Note: when the picker opens it shows the month of the "currently selected date" (the default may already be in another month),
 * not the month of today, so the target month is read from the picker title, not calculated with new Date().
 */
async function pickDayInNextMonth(page: Page, day: number): Promise<Date> {
  await tid(page, 'datetime-picker-trigger').first().click();
  const dropdown = tid(page, 'datetime-picker-dropdown').first();
  await expect(dropdown).toBeVisible({ timeout: 10000 });

  // the title looks like "10月 2026"
  const shown = await readPickerMonth(dropdown);
  const target = new Date(shown.getFullYear(), shown.getMonth() + 1, day);
  const targetLabel = `${target.getMonth() + 1}月 ${target.getFullYear()}`;

  await tid(dropdown, 'navigation-right').first().click();
  await expect(dropdown).toContainText(targetLabel);

  // the accessible name of a day button looks like "10 11月 2026": an exact match avoids clicking a day of the neighbouring month
  await dropdown.getByRole('button', { name: `${day} ${targetLabel}`, exact: true }).click();

  // some implementations do not close after choosing a date: press Escape as a fallback
  if (await dropdown.isVisible()) {
    await page.keyboard.press('Escape');
  }
  return target;
}

/** Read the month shown by the 日時 picker (title "M月 YYYY") and return the 1st of that month */
async function readPickerMonth(dropdown: Locator): Promise<Date> {
  await expect(dropdown).toContainText(/\d{1,2}月\s*\d{4}/);
  const m = (await dropdown.innerText()).match(/(\d{1,2})月\s*(\d{4})/);
  if (!m) throw new Error('cannot read the current month from the 日時 picker');
  return new Date(Number(m[2]), Number(m[1]) - 1, 1);
}

/** English month abbreviation matching the trigger text "日時 Wed, Oct 7" */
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
