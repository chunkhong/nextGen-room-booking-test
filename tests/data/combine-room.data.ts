/**
 * Combine Room Management 测试数据(EVN-281 / EVN-279)
 *
 * 复用 room.data.ts 的 ROOM_DATA / ROOM_UPLOAD_LIMITS / ACTIVE_BOOKING(Room 表单、上传、Booking 规则相同)。
 * 这里只放 Combine Room 特有的配置。
 */

export const COMBINE_DATA = {
  /** 自动化创建的组成 Room 名称标签(最终名称形如 AUTO-ROOM-CMB-{时间戳}-{序号}) */
  roomLabel: 'CMB',
  /**
   * Test Case 2: 另一个 Facility,其下的 Room 不应出现在 Adjacent Room 候选中。
   * 已确认(2026-10-05 QA): Facility "Amway PJ HQ" 下有 Active Room "jin" / "ji";
   * 如环境数据变化,可用环境变量覆盖。
   */
  otherFacilityName: process.env.COMBINE_OTHER_FACILITY || 'Amway PJ HQ',
  /** Test Case 6: 手动修改的容量(与自动合计值不同即可) */
  customCapacity: Number(process.env.COMBINE_CUSTOM_CAPACITY || 7),
  /** 各组成 Room 的容量 / 面积,保证合计值可预期且各不相同 */
  rooms: [
    { capacity: 10, squareFootage: 100 },
    { capacity: 20, squareFootage: 250 },
    { capacity: 30, squareFootage: 400 },
  ],
} as const;
