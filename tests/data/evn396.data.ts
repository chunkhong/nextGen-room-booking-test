/**
 * EVN-396 [ABO] Booking Flow & Checkout - test data / settings
 *
 * Change values here (or set the matching environment variable) instead of editing tests/NGCOM-booking-flow.spec.ts.
 * Values marked "confirmed" come from read-only probes of the QA ABO Portal (2026-10).
 */

export const EVN396_DATA = {
  /**
   * Room under test: NOT hard-coded. beforeAll resolves it at runtime (tests/helpers/evn396Fixture.ts):
   * Facility first (existing, or a test facility created through Admin), then a usable Room in it
   * (existing, or a test room created through Admin). The old fixed room (Jaya Meeting Room) was removed by the
   * QA data rebuild (GET /resources/{id} -> 404).
   * Optional overrides: EVN396_ROOM_ID / EVN396_ROOM_NAME (that room or a clear error, never replaced by another room),
   * EVN396_FACILITY_ID / EVN396_FACILITY_NAME (preferred facility).
   * Test Case 1 needs a room that is bookable from exactly today + 7.
   */
  roomId: process.env.EVN396_ROOM_ID || '',
  /** Same as roomId but by exact room name (used when EVN396_ROOM_ID is empty) */
  roomName: process.env.EVN396_ROOM_NAME || '',
  facilityId: process.env.EVN396_FACILITY_ID || '',
  facilityName: process.env.EVN396_FACILITY_NAME || '',
  /** Test Case 1: requirement "the 7th day from today" (counted as today + 7) */
  defaultDateOffsetDays: Number(process.env.EVN396_DEFAULT_DATE_OFFSET || 7),
  /** Test Case 3: how many months ahead the calendar API is read to find the last bookable day (not the window itself) */
  windowScanMonths: 12,
  /** Date used for the slot / Step 2 tests: today + N days */
  testDateOffsetDays: Number(process.env.EVN396_TEST_DATE_OFFSET || 7),
  /** Test Case 7: field limits from the requirement */
  purposeMaxLength: 250,
  notesMaxLength: 250,
  purpose: 'Quarterly sales review',
  notes: 'Please provide 4 tables with 2 chairs per table.',
  /**
   * Room Layout to choose on Step 2. '' (default) = the first option of the dropdown, because the options depend on
   * the room (set EVN396_LAYOUT to force one, e.g. Classroom).
   */
  layout: process.env.EVN396_LAYOUT || '',
  attendees: 8,
  /** Test Case 8: lowest attendee count. The requirement does not give one, so the test only checks it never goes below 0 */
  attendeesMin: 0,
  /** Test Case 9: ticket prices (yen), below the warning threshold. Typed into the price boxes */
  advanceTicketPrice: 500,
  dayOfTicketPrice: 800,
  /** Test Case 10: a clearly-over-threshold price typed in (confirmed on QA: JPY 2000 shows the warning) */
  overThresholdTicketPrice: 2000,
  /** Test Case 10: warning shows when a ticket price is ABOVE this value */
  ticketWarningThreshold: 1000,
} as const;

/**
 * Test data created only when QA has no usable Facility / Room (see tests/helpers/evn396Fixture.ts).
 * afterAll deletes the created room / equipment and deactivates the test facility. After a failed test they are kept for
 * the next worker (Playwright re-runs beforeAll there). EVN396_CLEANUP=0 keeps the room / equipment for later runs.
 * EVN396_FORCE_FIXTURE=1 ignores the existing facilities and uses the test facility (to verify the creation path).
 */
export const EVN396_FIXTURE = {
  force: process.env.EVN396_FORCE_FIXTURE === '1',
  cleanup: process.env.EVN396_CLEANUP !== '0',
  /** room name label: AUTO-ROOM-EVN396-{timestamp}-{n} */
  roomLabel: 'EVN396',
  /** add-ons of the created room (Test Case 11 selects 2); missing equipment is created in the facility */
  minAddOns: 2,
  /** Room Rate of the created room: every weekday 10:00 - 21:00 (options confirmed in the Add Room Rate drawer) */
  rateWindow: { start: '10:00', end: '21:00' },
  /** a room is usable when the calendar has a bookable day in [today + from, today + to] (the range TC4-6 pick from) */
  bookableFromDays: 7,
  bookableToDays: 21,
  /** and one weekday Room Rate is at least this long (TC5 selects 3 consecutive 30-minute slots) */
  minRateWindowMinutes: 90,
  /** max wait until ABO returns data created in Admin */
  aboSyncTimeoutMs: Number(process.env.EVN396_ABO_SYNC_MS || 3 * 60 * 1000),
  facility: {
    name: process.env.EVN396_FIXTURE_FACILITY || 'AUTO-EVN396-FIXTURE',
    description: 'Created by Playwright EVN-396 (QA had no facility)',
    contactNo: '+81 312345678',
    address: { line1: '1-1 Marunouchi', city: 'Chiyoda-ku', state: 'Tokyo', postalCode: '100-0001', country: 'JPN' },
    operationHours: [{ days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], startTime: '09:00', endTime: '22:00' }],
    facilityMap: '35.681236, 139.767125',
  },
} as const;

/** Fixed page text. Japanese strings are confirmed on QA; English strings come from the EVN-396 requirement. */
export const EVN396_TEXT = {
  step1: '(1/2)',
  step2: '(2/2)',
  next: '次へ',
  checkout: 'チェックアウト',
  close: '閉じる',
  /**
   * Test Case 10: ticket price warning.
   * The requirement gives the English text; the ABO Portal runs in ja-jp, so the page shows the Japanese
   * translation (confirmed on QA 2026-12-30 at 1,001 yen: "1,000 円", "JPY 1,000" before). The test asserts the text of the locale under test.
   * English (requirement): "Participation fees over 1,000 yen require you submit a Meeting Plan.
   *   Please fill out and submit a meeting Planning Document and Financial Report."
   */
  ticketWarning:
    process.env.EVN396_LOCALE === 'en'
      ? 'Participation fees over 1,000 yen require you submit a Meeting Plan. ' +
        'Please fill out and submit a meeting Planning Document and Financial Report.'
      : '参加費が1,000 円を超える場合は、ミーティングプランの提出が必要です。企画書と収支報告書に記入して提出してください。',
  /** Link texts: English "Planning Document" / "Financial Report" = Japanese 企画書 / 収支報告書 */
  planningDocument: process.env.EVN396_LOCALE === 'en' ? 'Planning Document' : '企画書',
  financialReport: process.env.EVN396_LOCALE === 'en' ? 'Financial Report' : '収支報告書',
  /**
   * Test Case 13: "time slot no longer available" message.
   * Confirmed on QA for a 409: 申し訳ありません。選択された時間枠は利用できなくなりました。戻って別の時間枠を選択してください。
   * (design: "Sorry, your selected time slot is no longer available. Please proceed back to select a new time slot.")
   */
  slotUnavailable: /選択された時間枠は利用できなくなりました|no longer available/,
  /** Confirmed generic checkout error (shown when the booking request fails for any reason) */
  genericCheckoutError: 'ご予約を完了できませんでした。もう一度お試しください。',
} as const;
