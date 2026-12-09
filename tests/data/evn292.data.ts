/**
 * EVN-292 [ABO] 搜索结果页面 - 测试数据 / 可配置项
 *
 * 修改这里(或设置对应环境变量)即可调整测试行为,不需要改动 tests/NGCOM-EVN-292.spec.ts。
 * 标注 "已确认" 的值来自 2026-10 对 QA 环境 ABO Portal 页面的只读探测。
 */

/** 默认测试日期: 至少 14 天后的第一个星期二(避开周末;日本公休日不做判断,见 EVN292_DATA.testDate 说明) */
function defaultTestDate(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 14);
  while (d.getDay() !== 2) d.setDate(d.getDate() + 1);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export const EVN292_DATA = {
  /**
   * Facilities are NOT hard-coded: every test reads the 施設 filter of the results page and the active rooms of each
   * facility (GET /facilities/{id}/resources) at runtime, then picks (see discoverFacilities in NGCOM-EVN-292.spec.ts):
   *   - gridFacility:  the facility with the most active rooms (grid / card / filter tests)
   *   - otherFacility: a second facility with rooms (Test Case 6)
   *   - emptyFacility: an offered facility without active rooms (Test Case 5), if there is one
   * The env vars below only override that choice (leave them unset to follow the QA data automatically).
   */
  searchFacility: process.env.EVN292_SEARCH_FACILITY || '',
  gridFacility: process.env.EVN292_GRID_FACILITY || '',
  otherFacility: process.env.EVN292_OTHER_FACILITY || '',
  emptyFacility: process.env.EVN292_EMPTY_FACILITY || '',
  /** Test Case 8 / 11: 所要時間 筛选(分钟,已确认选项: 30 / 60 / 90 / 120 / 240) */
  durationMinutes: Number(process.env.EVN292_DURATION_MINUTES || 60),
  /**
   * Test Case 7 / 11: 日付と時刻 筛选的日期(YYYY-MM-DD)。
   * 注意: 页面上的日期选择器只有日期,没有时刻选择(已确认)。
   * 断言按 Room Rate 的 "Available Days" 判断,Public Holiday 类型的费率不参与判断,
   * 因此请选择非日本公休日的日期(默认值为 14 天后的星期二)。
   */
  testDate: process.env.EVN292_TEST_DATE || defaultTestDate(),
  /** Test Case 4: 网格每行最多卡片数 */
  maxCardsPerRow: 3,
} as const;

/**
 * Test Case 5 fallback (agreed 2026-11-18, option B): only used when no filter combination on the existing QA data
 * returns the no-results page (or when EVN292_FORCE_FIXTURE=1). Then, through the Admin Portal:
 *   - a fixed facility (reused, the QA backend cannot delete Facilities) is activated, or created once if missing;
 *   - one test room is created in it whose Room Rate is only 10:00 - 10:30 every day (Min Duration is 30 mins);
 *   - on ABO: the room is shown with 所要時間 指定なし, and 60分 must return the no-results page;
 *   - afterwards the room is deleted and the facility is set back to Inactive (hidden from ABO again).
 * Needs a valid Admin session (playwright/.auth/admin.json; run the admin-setup project, MFA, if it has expired).
 */
export const EVN292_FIXTURE = {
  force: process.env.EVN292_FORCE_FIXTURE === '1',
  facilityName: process.env.EVN292_FIXTURE_FACILITY || 'AUTO-EVN292-FIXTURE',
  /** Room name = AUTO-ROOM-EVN292-{timestamp}-{n}; leftovers with this prefix are deleted before creating */
  roomLabel: 'EVN292',
  rateWindow: { start: '10:00', end: '10:30' },
  /** Room Type of the test room; '' = first option of the Room Type dropdown (not relevant for TC5) */
  roomType: process.env.EVN292_FIXTURE_ROOM_TYPE || '',
  /** 所要時間 longer than rateWindow: no room of the fixture facility can match it */
  noResultMinutes: 60,
  facility: {
    description: 'Created by Playwright EVN-292 Test Case 5 (no-results fallback)',
    phoneNumber: '312345678',
    address1: '1-1 Marunouchi',
    address2: 'EVN292 Bldg 3F',
    city: 'Chiyoda-ku',
    state: 'Tokyo',
    zipCode: '100-0001',
    mapLatLng: '35.681236, 139.767125',
  },
  /** Operating hours of the facility (Save needs at least one entry); covers rateWindow on every day */
  hours: { start: '09:00', end: '17:00', days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] },
  /** Admin changes can take a while to reach ABO: max polling time */
  aboSyncTimeoutMs: Number(process.env.EVN292_ABO_SYNC_MS || 3 * 60 * 1000),
} as const;

/** 页面上的固定日语文案(已确认) */
export const EVN292_TEXT = {
  pageTitle: '検索結果',
  availableRooms: '利用可能な部屋',
  emptyTitle: '検索結果がありません。',
  datePlaceholder: '日時を選択',
  durationAny: '指定なし',
  allRoomTypes: 'すべて',
  apply: '適用',
  bookNow: '予約する',
  bookRoomTab: '部屋を予約',
} as const;

/** 房间类型 tab 文案 -> URL 参数 tab 的值(已确认) */
export const ROOM_TYPE_TAB_PARAM: Readonly<Record<string, string>> = {
  すべて: 'all',
  Meeting: 'meeting-room',
  Conference: 'conference-room',
  Kitchen: 'kitchen',
  Auditorium: 'auditorium',
  Beauty: 'beauty-room',
  Counseling: 'counseling-room',
  Artistry: 'artistry-private-session',
  Classroom: 'classroom',
};
