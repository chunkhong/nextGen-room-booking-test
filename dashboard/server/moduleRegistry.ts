import type { ModuleSafety } from '../src/types/index';

/**
 * Dashboard 模块允许清单 (allowlist)。
 *
 * 规则:
 *  - 只有列在这里的文件才可能出现在 Dashboard; tests/ 中新增的文件不会自动加入。
 *  - 这里只保存 id、文件路径和安全分级; 模块名称 / Ticket ID / test cases / project
 *    全部在运行时从真实文件和 playwright.config.ts 读取 (见 server/modules.ts), 不在此处手写。
 *  - 文件不存在、或文件中没有任何 test() 声明的条目, 不会作为模块显示。
 *  - 每个文件都有自己独立的顶层 test.describe, 因此一个文件对应一个模块。
 *  - 新增 / 删除条目必须由用户明确要求。
 *
 * safety.evidence 中的行号均已对照文件核实。
 */
export interface RegisteredModule {
  /** 稳定 ID (沿用原 Dashboard), 也是运行白名单的唯一键 */
  id: string;
  /** 相对项目根目录的路径, 必须位于 tests/ 内 */
  file: string;
  safety: ModuleSafety;
}

export const MODULE_REGISTRY: readonly RegisteredModule[] = [
  {
    id: 'evn-141',
    file: 'tests/EVN-141.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: [
        'Lines 9-10 (comment): each test creates an AUTO-EVN141- Equipment / Room through the UI',
        'Line 56 test.afterEach: deletes the created Room and Equipment through the API',
      ],
    },
  },
  {
    id: 'evn-64',
    file: 'tests/EVN-64.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: [
        'Lines 13-17 (comment): the QA backend cannot delete Facilities; Test Cases 2 / 4 create a new AUTO-EVN64- Facility on every run and deactivate it',
        'Line 90 test.afterEach: deletes created Rooms and deactivates created Facilities',
      ],
    },
  },
  {
    id: 'admin-room-management',
    file: 'tests/Admin-Room-Management.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: [
        'Lines 21-22 (comment): each test creates an AUTO-ROOM- Room through the UI and deletes it through the API in afterEach',
        'Line 106 test.afterEach: deletes the created Combined Rooms and Rooms',
      ],
    },
  },
  {
    id: 'admin-combine-room-management',
    file: 'tests/Admin-Combine-Room-Management.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: ['Line 91 test.afterEach: deletes the created Combined Rooms and Rooms'],
    },
  },
  {
    id: 'evn-t205',
    file: 'tests/EVN-T205.spec.ts',
    safety: {
      level: 'read-only',
      evidence: [
        'Lines 76-82: page.route("**/api/**") replaces every API request with a 500 response, so the save request never reaches the server',
        'Line 57: logs in automatically with utils/login.ts (that helper does not handle MFA)',
      ],
    },
  },
  {
    id: 'ngcom-book-and-pay',
    file: 'tests/NGCOM-BookAndPay.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: ['Line 12 (comment): this test creates a real booking and a (test card) payment in QA'],
    },
  },
  {
    id: 'ngcom-book-a-room',
    file: 'tests/NGCOM-BookARoom.spec.ts',
    safety: {
      level: 'unknown',
      evidence: ['The file does not state whether it is read-only and does not block write requests; manual review is required before any real execution'],
    },
  },
  {
    id: 'ngcom-booking-flow',
    file: 'tests/NGCOM-booking-flow.spec.ts',
    safety: {
      level: 'read-only',
      evidence: [
        'Lines 14-15 (comment): "Safety: read-only"; beforeEach aborts every non-GET combookingas request',
        'Lines 128-130: non-GET requests are aborted with route.abort()',
      ],
    },
  },
  {
    id: 'ngcom-evn-292',
    file: 'tests/NGCOM-EVN-292.spec.ts',
    safety: {
      level: 'read-only',
      evidence: ['Line 15 (comment): "Data: read-only. No bookings are created; only search / filter / navigation."'],
    },
  },
  {
    id: 'ngcom-my-bookings',
    file: 'tests/NGCOM-MyBookings.spec.ts',
    safety: {
      level: 'writes-data',
      evidence: [
        'Last test (取消预订): creates and pays for its OWN AUTO-MYBOOKINGS-CANCEL test booking, then cancels it; no switch',
        'test.afterEach: cancels the test booking if the test did not; failures are reported as "CLEANUP NEEDED"',
        'Line 266: the cancel-booking dialog test calls test.skip when the Upcoming Bookings section has no data',
      ],
    },
  },
];
