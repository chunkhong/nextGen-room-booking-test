/**
 * ABO Payment Module (TC1-TC31) - test data / settings / original test case metadata.
 *
 * Card data comes ONLY from environment variables (.env, git-ignored). Nothing is hard-coded here.
 * Approved Veritrans QA test cards and how to use them (user, 2026-11-03):
 *   Low Risk (success)      -> the card already SAVED on the account (POP "Saved Cards": VISA **** **11, 12/29)
 *                              -> CONTINUE -> CVV (NGCOM_CARD_CVV) -> PROCEED TO CONFIRM -> CONFIRM PAYMENT
 *   Medium Risk 1 / 2 (fail) -> POP "Use Another Card" -> CONTINUE -> card form (number / MMYY / CVV / name)
 *                              -> PROCEED TO CONFIRM -> CONFIRM PAYMENT -> dummy 3-D Secure page "OK" -> declined
 * Confirmed on QA (probes 2026-11-03):
 *   - declined: checkout shows dialog 「カード認証に失敗しました」 + button 「支払いを再試行」;
 *     POST /compaymentas/v1/payment-details -> status AUTHORIZE_FAILED, capturedAmount 0.
 *   - new-card form: card number maxlength 16 + only digits kept, Luhn error "Invalid card number";
 *     MMYY maxlength 4; CVV maxlength 4; Cardholder Name maxlength 45.
 */

export const PAYMENT_CARDS = {
  /** Low Risk card = the saved card (only its last digits are shown in POP) */
  lowRiskLast2: process.env.NGCOM_CARD_LOW_RISK_LAST2 || '11',
  /** Full Low Risk number as given by the user (12 digits) - only used to identify the saved card */
  lowRisk: process.env.NGCOM_CARD_LOW_RISK || '',
  /**
   * Full 16-digit Low Risk number: typed into the POP card form when the account has NO saved card
   * (confirmed on QA 2026-12-07: POP opens directly on the empty "Credit Card" form, no "Saved Cards" list)
   */
  lowRiskNumber: process.env.NGCOM_CARD_LOW_RISK_NUMBER || '',
  mediumRisk1: process.env.NGCOM_CARD_MEDIUM_RISK_1 || '',
  mediumRisk2: process.env.NGCOM_CARD_MEDIUM_RISK_2 || '',
  cvv: process.env.NGCOM_CARD_CVV || process.env.NGCOM_TEST_CARD_CVV || '',
  /** MMYY in the future (expiry is not part of the approved data) */
  expiry: process.env.NGCOM_CARD_EXPIRY || '1230',
  /** MMYY in the past (TC13) */
  expiredExpiry: process.env.NGCOM_CARD_EXPIRED_EXPIRY || '0120',
  /** CVV that is not the card's CVV (TC15) */
  wrongCvv: process.env.NGCOM_CARD_WRONG_CVV || '000',
  holder: process.env.NGCOM_CARD_HOLDER || 'AUTO TEST',
} as const;

/** Low Risk card typed into the POP form when the account has no saved card (VeritransPopPage.useSavedCard) */
export const LOW_RISK_NEW_CARD = {
  fullNumber: PAYMENT_CARDS.lowRiskNumber,
  expiry: PAYMENT_CARDS.expiry,
  holder: PAYMENT_CARDS.holder,
} as const;

export const PAYMENT_DATA = {
  /**
   * Test room: NOT hard-coded. The file-level beforeAll of NGCOM-EVN-PAYMENT resolves it at runtime
   * (tests/helpers/paymentRoom.ts: ABO lookup first, Admin creates a facility / room when none is usable).
   * Set PAYMENT_ROOM_ID to force one room (the run fails if that room is not usable).
   */
  roomId: process.env.PAYMENT_ROOM_ID || '',
  /** First bookable day on or after today + offset (other modules use 60-86 days) */
  dateOffsetDays: Number(process.env.PAYMENT_OFFSET || 110),
  searchDays: 60,
  /** Booking Purpose prefix: leftovers of an interrupted run are found (and cancelled when paid) by this prefix */
  purposePrefix: 'AUTO-PAYMENT ',
  /** GET /orders/{id} payStatus (confirmed: "unpaid" before payment; "paid" confirmed in EVN-311) */
  paidStatus: 'paid',
  unpaidStatus: 'unpaid',
  /** payStatus after the ABO cancels a paid booking (confirmed on QA 2026-11-03, transaction VOID) */
  cancelledStatus: 'cancelled',
} as const;

export function paymentPurpose(tc: string): string {
  return `${PAYMENT_DATA.purposePrefix}${tc} ${Date.now()}`;
}

/** Page / gateway texts (confirmed on QA 2026-11-03) */
export const PAYMENT_TEXT = {
  cardGroup: '一般カード',
  savedCard: '登録済みのカード',
  newCard: '新しいクレジットカード',
  newCardSummary: '新しいカードで支払う',
  newCardNotice: '新しいクレジットカード情報を入力してください',
  autoDebit: '自動引き落とし',
  autoDebitDisabledNote: '前回のご注文の引き落とし確認中のため選択できません',
  installments: 'お支払回数',
  acceptedBrands: ['Mastercard', 'VISA'],
  failureTitle: 'カード認証に失敗しました',
  retryButton: '支払いを再試行',
  /**
   * Shown after leaving the gateway without paying (confirmed on QA 2026-12-08, TC9):
   * 「お支払いを完了できませんでした」「…ご請求は発生していません…」 + button 「お支払い方法設定に戻る」
   */
  incompleteTitle: 'お支払いを完了できませんでした',
  backToMethodButton: 'お支払い方法設定に戻る',
  /** Shown when the same order is being paid in another window (confirmed on QA 2026-11-03, TC21) */
  inProgressElsewhere: '支払い処理を実行中です',
  popSavedCards: /saved cards/i,
  popCreditCard: /credit card/i,
  popConfirmation: /payment confirmation/i,
  popUseAnotherCard: 'Use Another Card',
  popInvalidCardNumber: /invalid card number/i,
  /** Any visible error text (matched broadly on purpose: the exact texts are not specified) */
  errorPattern: /エラー|失敗|できません|お試し|再試行|利用できません|問題が発生|invalid|error|failed|unavailable|declined|expired/i,
} as const;

/**
 * UI label of each payment method code from POST /compaymentas/v1/applicable-payment-method-providers.
 * Since the QA data rebuild (seen 2026-12-07) the API returns JP_DD_GUARANTEE / JP_AMWAY_CREDIT_CARD / CREDIT_DEBIT_CARD
 * (JP_AJ_GUARANTEE is no longer returned; kept for older data).
 */
export const PAYMENT_METHOD_UI: Record<string, string> = {
  CREDIT_DEBIT_CARD: '一般カード',
  JP_AJ_GUARANTEE: '自動引き落とし',
  JP_DD_GUARANTEE: 'PT保証付き自動引き落とし',
  JP_AMWAY_CREDIT_CARD: 'アムウェイカード',
};

/** Auto-debit method codes (either one is shown as 「…自動引き落とし」) */
export const AUTO_DEBIT_CODES = ['JP_AJ_GUARANTEE', 'JP_DD_GUARANTEE'];

export const RELATED_BUG_EVN569 = 'EVN-569: NGE - 付款失败时的处理行为及页面跳转 (Backlog, 待处理)';

/** Reasons for checks that cannot be run on QA (the test is skipped as BLOCKED, never passed) */
export const PAYMENT_BLOCKED = {
  tc16:
    'BLOCKED: 没有「余额不足」测试卡。已提供的卡只有 Low Risk(成功)和 Medium Risk(3DS 认证失败 / 拒付),' +
    '失败原因不是余额不足,不能替代本场景。需要 Payment Team 提供余额不足测试卡(.env: NGCOM_CARD_INSUFFICIENT_FUNDS)。',
  tc19:
    'BLOCKED: 无法在 QA 上让会话「即将过期」。ABO 会话 cookie(session)有效期约 5 天,IdP 会话约 24 小时,' +
    '没有可配置的短超时或测试接口。需要 QA 提供可配置的短会话超时(例如 2 分钟)或测试账号专用的短 TTL。',
  tc15:
    'BLOCKED: Not able to verify in QA, as we are using test data, any CVV will pass。' +
    '需要 Payment Team 提供会因 CVV 错误而拒付的测试卡(或 Veritrans 测试环境的 CVV 校验配置)。',
} as const;

/**
 * Agreed final results of checks that are not executed on QA but are recorded as FAIL (the test fails on purpose with
 * this reason; it is never reported as passed or skipped).
 */
export const PAYMENT_FAIL = {
  tc14: 'Mark as fail as current QA environment did not process if expired, only payment did not pass. Need to confirm in UAT',
  /** Manual test table: Fail (Unable to test) - the missing / expired verification code cannot be produced on QA */
  tc18: 'Unable to test: QA 无法构造「未收到 / 已过期的验证码」(QA 的 3-D Secure 是 dummy 页面,只有 OK 按钮)',
  /** Manual test table: Fail - special characters are accepted in the Cardholder Name (Payment Team controls this field) */
  tc24: '持卡人姓名可以输入特殊字符,没有被拦截(归 Payment Team 控制)',
} as const;



// ---------------------------------------------------------------------------
// Original test cases TC1-TC31 (kept 1:1: number, name, type, scenario, expected result, bug, note)
// ---------------------------------------------------------------------------

export type CaseType = 'Positive' | 'Negative' | '原始文档未指定';

export interface PaymentCase {
  id: number;
  /** Test title in the report */
  title: string;
  /** Original name */
  original: string;
  type: CaseType;
  scenario: string;
  precondition: string;
  data: string;
  expected: string;
  bug?: string;
  note?: string;
}

const NEW = 'ABO 已登录(ngcom-setup);本用例新建一个待付款预订并进入结账页';
const SHARED = 'ABO 已登录;结账页(TC1/2/4/6 共用一个待付款预订,不提交付款)';
const LOW = 'Low Risk 卡(已保存卡 **11)';
const M1 = 'Medium Risk 卡 1(Use Another Card)';
/** Medium Risk 2 is NOT declined on QA (TC27 run 2026-11-03: 2222...2224 paid successfully), so failures use M1 */
const M2 = M1;

const C = (id: number, title: string, original: string, type: CaseType, scenario: string, precondition: string,
  data: string, expected: string, extra: { bug?: string; note?: string } = {}): PaymentCase =>
  ({ id, title, original, type, scenario, precondition, data, expected, ...extra });

export const PAYMENT_CASES: Record<number, PaymentCase> = {
  // ---------- Payment Method (TC1-TC10) ----------
  1: C(1, 'View Available Payment Methods On The Payment Page', '查看付款页面上可用的付款方式', 'Positive',
    'ABO 进入付款页面时,系统会显示当前订单所有符合条件的付款方式。', SHARED,
    'applicable-payment-method-providers 接口返回的付款方式', '所有符合条件的付款方式都应正确显示。'),
  2: C(2, 'Select Payment Method And Display The Matching Input Form', '选择付款方式并显示对应的输入表单', 'Positive',
    'ABO 选择一种付款方式后,系统会显示相应的输入表单或跳转到对应的付款页面。', SHARED,
    '新しいクレジットカード / 登録済みのカード', '正确显示对应的付款表单或付款页面。'),
  3: C(3, 'Retain Selected Payment Method During Page Navigation', '在页面导航过程中保留已选择的付款方式', 'Positive',
    'ABO 离开付款页面后再次返回,之前选择的付款方式仍然保持选中状态。', NEW,
    '新しいクレジットカード -> 設定する -> 离开(返回箭头)-> 再次打开结账页', '系统应保留之前选择的付款方式。'),
  4: C(4, 'Prevent Proceeding Without Selecting A Payment Method', '未选择付款方式时阻止继续付款', 'Positive',
    'ABO 必须先选择付款方式,否则无法继续付款。', SHARED,
    '不设定付款方式(不点 設定する),勾选利用規約', '未选择付款方式时,系统应阻止用户继续付款。'),
  5: C(5, 'Handle Payment Method With Unavailable Payment Gateway', '处理付款网关不可用的付款方式', 'Positive',
    '当 ABO 选择的付款服务提供商发生故障或无法使用时,系统应显示清晰的错误提示,不应扣款,并允许 ABO 改用其他付款方式。',
    NEW + ';通过 page.route 中断所有发往 Veritrans(*.veritrans.co.jp)的请求,模拟付款网关故障',
    '新しいクレジットカード', '显示清晰的错误提示;不产生成功付款记录;允许 ABO 改用其他付款方式。'),
  6: C(6, 'Handle Payment Method Loading Failure', '处理付款方式加载失败的情况', 'Positive',
    '当系统无法获取付款方式时,应向 ABO 显示备用页面或相应的错误状态。',
    SHARED + ';通过 page.route 让 applicable-payment-method-providers 返回 HTTP 500', '-',
    '系统显示备用页面或适当的错误状态。'),
  // TC7 (Block A Payment Method Disabled In The Backend With A Stale Client Cache) removed: not in the manual test table
  8: C(8, 'Switch Payment Method Before Confirming Payment', '在确认付款前切换付款方式', 'Positive',
    'ABO 在确认付款前更换付款方式,系统应显示新付款方式对应的表单,并且不应残留之前付款方式的数据或状态。', NEW,
    '新しいクレジットカード(設定する)-> 登録済みのカード', '显示新的付款方式表单;清除之前付款方式的数据;不保留之前付款方式的状态。',
    { note: 'QA 上本账号只有「一般カード」可用(自動引き落とし被服务器禁用),因此在 登録済みのカード 与 新しいクレジットカード 之间切换。' }),
  9: C(9, 'Switch Payment Method After Redirecting To The Payment Gateway', '跳转至付款网关后切换付款方式', 'Negative',
    'ABO 跳转到付款网关后返回系统并选择另一种付款方式时,不应留下未完成或多余的待处理交易记录。', NEW,
    `进入 Veritrans 后关闭(×)返回 -> 改选另一种方式 -> ${LOW} 付款`, '不应产生不必要的待处理交易记录。', { bug: RELATED_BUG_EVN569 }),
  10: C(10, 'Retry Payment With A New Payment Method After A Failed Payment', '上一次付款失败后,使用新的付款方式重新付款', '原始文档未指定',
    '第一次付款失败后,ABO 使用另一种付款方式成功付款。', NEW, `${M2}(失败)-> ${LOW}`, '系统只应生成一条与该订单关联的付款记录。'),

  // ---------- Card (TC11-TC18) ----------
  11: C(11, 'Complete Payment With Valid Card Details', '使用有效的银行卡资料完成付款', 'Positive',
    'ABO 使用有效的银行卡资料完成付款。', NEW, `${LOW} + CVV`, '订单状态更新为 Paid(已付款)。'),
  12: C(12, 'Reject Invalid Card Number Before Submission', '在提交前拒绝无效的银行卡号码', 'Negative',
    '如果银行卡号码未通过校验算法(Checksum),系统应在提交付款前通过表单验证拦截。', NEW,
    'Medium Risk 卡 1 号码最后一位改错(Luhn 校验失败)', '在提交付款之前拒绝无效的银行卡号码。'),
  13: C(13, 'Reject Expired Card Expiry Date', '拒绝已过期的银行卡有效期', 'Negative',
    '如果银行卡有效期已经过期,系统应通过验证拦截付款。', NEW, `${M1} + 过期有效期`, '系统阻止付款。', { bug: RELATED_BUG_EVN569 }),
  14: C(14, 'Block An Unsupported Card Type', '阻止使用不受支持的银行卡类型', 'Negative',
    'A card type the merchant does not accept is detected and blocked before submission', '-(不在 QA 上执行)',
    '-(QA 未验证,需在 UAT 确认)', '拒绝不受支持的银行卡类型。',
    { note: 'Mark as fail as current QA environment did not process if expired, only payment did not pass. Need to confirm in UAT' }),
  15: C(15, 'Handle A Card Decline Caused By An Incorrect CVV', '处理因 CVV 安全码错误导致的银行卡付款失败', 'Negative',
    'A payment declined for an incorrect security code is reported clearly and the ABO can retry', NEW,
    '-(QA 测试卡不校验 CVV,无法构造)', '付款失败;显示适当的错误信息;允许 ABO 重新尝试付款。',
    { note: 'Not able to verify in QA, as we are using test data, any CVV will pass' }),
  16: C(16, 'Handle Card Payment Failure Caused By Insufficient Funds', '处理因余额不足导致的银行卡付款失败', 'Negative',
    '如果银行卡因余额不足而被拒绝付款,系统应显示相应的失败原因,并保持订单为未付款状态。', NEW,
    '余额不足测试卡(.env: NGCOM_CARD_INSUFFICIENT_FUNDS,未提供)', '订单保持未付款状态;显示适当的失败原因。',
    { note: '原始备注: 目前没有余额不足的测试银行卡,因此无法进行测试。' }),
  17: C(17, 'Handle Payment Failure Caused By Card Blocked Or Flagged By The Bank', '处理因银行卡被银行冻结或标记而导致的付款失败', 'Negative',
    '如果发卡银行拒绝该笔付款,系统应显示通用错误信息,而不应泄露敏感信息。', NEW, `${M1}`,
    '付款失败;显示通用错误信息;不泄露银行卡敏感信息。'),
  18: C(18, 'Handle Missing Or Expired Additional Verification', '处理未收到或已过期的额外验证信息', '原始文档未指定',
    '如果 ABO 没有收到验证代码,或者验证代码已经过期,交易应正常失败,并且不应产生重复扣款。', NEW,
    `${M2};出现 3-D Secure 验证页时不完成验证(不点 OK,直接重新打开结账页)`, '交易正常失败;不产生重复扣款。',
    { note: '手工测试表: Fail(Unable to test)' }),
  // ---------- Timing and Session (TC19-TC21) ----------
  19: C(19, 'Submit Payment When The Session Is About To Expire', '在会话即将超时时提交付款', '原始文档未指定',
    '如果 ABO 在会话即将超时时立即提交付款,付款仍应正常完成,而不应因为会话失效而中断。', 'ABO 会话即将过期(QA 无法构造)', '-',
    '付款应正常完成,不应因为会话即将过期而意外中断。'),
  20: C(20, 'Prevent Duplicate Payment Submission', '防止重复提交付款请求', 'Positive',
    '如果 ABO 多次点击付款按钮,系统也只能产生一笔交易。', NEW, `${LOW};「確認して支払う」与「CONFIRM PAYMENT」各连续点击 3 次`,
    '系统只能产生一笔付款交易。'),
  21: C(21, 'Prevent Duplicate Payment Of The Same Order In Two Sessions', '防止同一订单在两个不同会话中重复付款', 'Positive',
    '如果同一个订单同时在两个不同的会话中打开,系统应阻止重复付款。', NEW + ';第二个浏览器会话(同一 ABO)同时打开同一结账页',
    `会话 A、会话 B 都使用 ${LOW}`, '同一个订单只能成功付款一次。'),
  // ---------- Data Validation (TC22-TC26) ----------
  22: C(22, 'Prevent Submission When Required Payment Fields Are Empty', '必填付款字段为空时阻止提交', 'Positive',
    '只要有任何必填付款字段为空,ABO 就不能提交付款。', NEW, `${M1} 表单:卡号 / 有效期 / CVV / 姓名逐个留空`, '表单验证阻止付款提交。'),
  23: C(23, 'Reject Invalid Characters In Numeric-Only Payment Fields', '拒绝仅允许数字输入的付款字段中的无效字符', 'Negative',
    '对于只允许输入数字的字段,系统应拒绝字母或特殊符号。', NEW,
    `${M1} 表单:卡号 / 有效期 / CVV 逐个输入字母和特殊符号(其他字段有效)后点击 PROCEED TO CONFIRM(不点 CONFIRM PAYMENT)`,
    '拒绝无效字符。'),
  24: C(24, 'Validate Cardholder Name Or Account Name Field', '验证持卡人姓名或账户名称字段', 'Negative',
    '系统应限制或拒绝姓名字段中的特殊字符,以及过长的输入内容。', NEW, '60 个字符的姓名;含特殊字符 "<>!@#$%" 的姓名',
    '按照应用实际验证规则处理无效或过长的输入。', { note: '手工测试表: Fail(可输特殊字符,归 Payment Team 控制)' }),
  25: C(25, 'Prevent Payment Of An Order Already Settled Through Another Channel', '阻止已经通过其他渠道结清的订单再次付款', 'Negative',
    '如果订单已经通过其他付款渠道完成支付,系统应阻止再次付款。', NEW + ';订单先在另一个浏览器会话中付款成功(其他渠道)',
    `会话 B: ${LOW};原会话: 再次 ${LOW}`, '阻止重复付款。'),
  26: C(26, 'Prevent Payment Of A Cancelled Or Voided Order', '阻止已取消或已作废的订单付款', '原始文档未指定',
    '如果付款页面仍然打开,但订单已经被取消或作废,系统应阻止付款。',
    NEW + ';付款页面保持打开,订单在另一个会话中被取消(QA 上 ABO 只能取消已付款的预订,因此先在会话 B 付款再取消)',
    `会话 B: ${LOW} 付款后取消;原会话: ${LOW}`, '已取消或已作废的订单不能继续付款。'),
  // ---------- Retry Payment (TC27-TC31) ----------
  27: C(27, 'Display The Original Payment Failure Reason On The Retry Payment Page', '在重新付款页面显示原始付款失败原因', 'Negative',
    'ABO 进入重新付款页面时,应能够看到上一次付款失败的原因。', NEW,
    `${M2}(失败)-> 支払いを再試行 -> 確認して支払う(进入重新付款页面,不输入卡、不付款)`, '显示原始付款失败原因。',
    { bug: RELATED_BUG_EVN569 }),
  28: C(28, 'Retry Payment Successfully With The Same Payment Method', '使用相同的付款方式成功重新付款', 'Positive',
    '当导致付款失败的问题得到解决后,ABO 使用相同的付款方式重新付款。', NEW,
    `${M1}(失败)-> 支払いを再試行 -> 同一付款方式(新しいクレジットカード)使用 ${LOW}`, '系统允许付款成功。', { bug: RELATED_BUG_EVN569 }),
  29: C(29, 'Retry Payment Successfully With A Different Payment Method', '使用不同的付款方式成功重新付款', 'Positive',
    'ABO 使用另一种付款方式重新付款。', NEW, `${M1}(失败)-> お支払方法の変更 -> 登録済みのカード(${LOW})`,
    '付款成功;付款仍然关联到原来的同一个订单。', { bug: RELATED_BUG_EVN569 }),
  30: C(30, 'Prevent Retry Payment Of An Order Already Paid Through Another Channel', '阻止已经通过其他渠道付款的订单再次重新付款', 'Negative',
    '如果重新付款页面仍然处于打开状态,但订单已经通过其他渠道完成付款,系统应阻止再次付款。',
    NEW + ';第一次付款失败,重新付款页面保持打开;订单在另一个浏览器会话中付款成功',
    `${M1}(失败);会话 B: ${LOW};原会话: 再次 ${LOW}`, '阻止重复付款。', { bug: RELATED_BUG_EVN569 }),
  31: C(31, 'Prevent Duplicate Payment Records After Multiple Retries', '防止多次重新付款产生重复付款记录', '原始文档未指定',
    '针对同一个订单进行多次重新付款后,系统应只保留一条付款记录,并正确反映最终成功的付款结果。', NEW,
    `${M1}(失败)-> ${M1} 再次(失败)-> ${LOW}(成功)`, '同一个订单只存在一条有效付款记录。'),
};

