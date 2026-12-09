/**
 * Admin Room Management 测试数据 / 可配置项
 *
 * 修改这里即可调整测试行为,不需要改动 tests/Admin-Room-Management.spec.ts 的流程代码。
 * 标注 "已确认" 的值来自 2026-10-01 对 QA 环境页面的只读探测;
 * 标注 "假设" 的值目前无法从代码库或页面确认(相关功能尚未部署),功能就绪后请核对。
 */

export const ROOM_DATA = {
  /** 所有自动化创建的 Room 名称前缀,便于识别与清理 */
  prefix: 'AUTO-ROOM',
  /**
   * 测试 Room 所属 Facility(已确认: Add Room 的 Facility 下拉中存在;
   * 该 Facility 下有可选的 Add-On Equipment,EVN-141 也使用它)
   */
  facilityName: process.env.ROOM_FACILITY_NAME || 'PJ8 Tower',
  room: {
    description: 'Created by Playwright Room Management',
    editedDescription: 'Edited by Playwright Room Management',
    /** 已确认的 Room Type 选项之一 */
    roomType: 'Meeting room',
    capacity: 10,
    editedCapacity: 25,
    squareFootage: 100,
    /** 已确认: Room Layout 多选项为 Conference / Classroom / Theater */
    layout: 'Conference',
  },
  /** Permanent Equipment 为自由输入的名称(已确认: textbox "Equipment Name *") */
  permanentEquipment: 'AUTO Whiteboard',
  /** Add-On Equipment 价格(JPY);设备名取 Facility 下拉中的第一个选项 */
  addOnPrice: '500',
  /** Test Case 8 的 Room Rate(已确认: 开始时间 06:00-23:00, 每 30 分钟一档) */
  roomRate: {
    name: 'Weekday',
    days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    /** 下拉回显的缩写(已确认: 如 "Mon, Tue, Wed, Thu, Fri") */
    daysLabel: 'Mon, Tue, Wed, Thu, Fri',
    start: '10:00',
    end: '21:00',
    price: '1000',
  },
} as const;

/** 已确认: Available Days 下拉的 checkbox id 为 "checkbox-{index}-{Day}" */
export const RATE_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Public Holiday'] as const;

/**
 * Room 照片上传限制(Test Case 3 / 4)。
 * 已确认(Add Room 页面): "Upload clear JPG or PNG images under 5MB. Images display in upload order;
 * the first is the default for Room cards.",计数器 "Uploaded 0/4 photos",
 * <input type="file" accept="image/jpeg,image/png" multiple data-testid="image-thumbnail-editor-input">
 */
export const ROOM_UPLOAD_LIMITS = {
  acceptedMimeTypes: ['image/jpeg', 'image/png'],
  maxFileSizeMB: Number(process.env.ROOM_UPLOAD_MAX_MB || 5),
  maxPhotos: Number(process.env.ROOM_UPLOAD_MAX_PHOTOS || 4),
  unsupportedFile: { name: 'room-unsupported.gif', mimeType: 'image/gif' },
  /** 被拒绝时的错误提示(正则字符串)。文案未确认,默认留空 = 只校验 "未被加入上传列表" */
  rejectMessagePattern: process.env.ROOM_UPLOAD_ERROR_PATTERN || '',
};

/**
 * Test Case 15 / 18: "存在 Active Booking" 相关配置。
 *
 * 该功能尚未部署,下面的值均为 "假设",部署后需要核对:
 *   - Booking 在 ABO Portal(NGCOM)创建: Room 卡片 "予約する" -> Choose Date & Time (1/2)
 *     -> Next -> Add Booking Details (2/2) -> Checkout(依据设计稿)。
 *   - 若 QA 中已有一个带 Active Booking 的 Room,设置 ROOM_WITH_ACTIVE_BOOKING=<Room 名称>,
 *     测试会直接使用它,不再创建 Booking。
 */
export const ACTIVE_BOOKING = {
  /** 已存在 Active Booking 的 Room 名称(可选) */
  existingRoomName: process.env.ROOM_WITH_ACTIVE_BOOKING || '',
  /** ABO Portal 中可预订的场所(已确认: NGCOM-BookARoom 的 場所 选项之一) */
  aboLocation: process.env.ROOM_BOOKING_ABO_LOCATION || 'Amway Plaza Tokyo',
  /**
   * ABO 预订: 按 Room ID 打开房间详情页 -> 部屋を予約 -> 选时段 -> 必填项 -> チェックアウト -> 付款
   * (tests/helpers/aboBooking.ts createPaidBooking,EVN-337 / MyBookings 已在 QA 确认),生成状态为 booked 的预订。
   * 测试 Room 是新建的,不会与其他用例抢同一时段。
   */
  bookingPurposePrefix: 'AUTO-ROOM-RM-ACTIVE',
  /** 从 today + offset 起找第一个可预订日(EVN-337 用 60-72 天、MyBookings 用 80 天,已确认在预订窗口内) */
  dateOffsetDays: Number(process.env.ROOM_BOOKING_OFFSET || 30),
  /** Veritrans 已保存卡的 CVV(与 EVN-337 相同变量与默认值) */
  cvv: process.env.NGCOM_TEST_CARD_CVV || '123',
  /**
   * 付款后、点 Deactivate / Delete 前的等待(毫秒)。后端的 "有预订" 检查在预订刚付款后有延迟:
   * 约 30 秒的预订未被拦截(HTTP 200),较早的预订被拦截(HTTP 409)。QA 2026-11-13 实测。
   */
  settleMs: Number(process.env.ROOM_BOOKING_SETTLE_MS || 90000),
  /** 假设: 阻止 Deactivate / Delete 时的弹窗标题与说明(正则) */
  deactivateBlockedTitle: process.env.ROOM_BOOKING_DEACTIVATE_TITLE || 'Unable to Deactivate Room',
  deleteBlockedTitle: process.env.ROOM_BOOKING_DELETE_TITLE || 'Unable to Delete Room',
  blockedMessagePattern: process.env.ROOM_BOOKING_BLOCKED_PATTERN || 'booking',
};

/**
 * Test Case 15 / 18 依赖的功能尚未部署。已没有开关:这两条每次都会运行,功能上线前预计失败。
 * 注意: ensureRoomWithActiveBooking 会在 ABO Portal 为测试 Room 创建一个预订,afterEach 只删除 Room,没有代码取消这个预订。
 */
