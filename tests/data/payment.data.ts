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

export const RELATED_BUG_EVN569 = 'EVN-569: NGE - Behaviour and page navigation when a payment fails (Backlog, open)';

/** Reasons for checks that cannot be run on QA (the test is skipped as BLOCKED, never passed) */
export const PAYMENT_BLOCKED = {
  tc16:
    'BLOCKED: no "insufficient funds" test card. The cards provided are only Low Risk (success) and Medium Risk (3DS authentication failure / declined); ' +
    'their failure reason is not insufficient funds, so they cannot replace this scenario. The Payment Team must provide an insufficient-funds test card (.env: NGCOM_CARD_INSUFFICIENT_FUNDS).',
  tc19:
    'BLOCKED: a session that is "about to expire" cannot be produced on QA. The ABO session cookie (session) lasts about 5 days, the IdP session about 24 hours; ' +
    'there is no configurable short timeout or test endpoint. QA must provide a configurable short session timeout (e.g. 2 minutes) or a short TTL for the test account.',
  tc15:
    'BLOCKED: Not able to verify in QA, as we are using test data, any CVV will pass. ' +
    'The Payment Team must provide a test card that is declined for a wrong CVV (or a CVV check setting in the Veritrans test environment).',
} as const;

/**
 * Agreed final results of checks that are not executed on QA but are recorded as FAIL (the test fails on purpose with
 * this reason; it is never reported as passed or skipped).
 */
export const PAYMENT_FAIL = {
  tc14: 'Mark as fail as current QA environment did not process if expired, only payment did not pass. Need to confirm in UAT',
  /** Manual test table: Fail (Unable to test) - the missing / expired verification code cannot be produced on QA */
  tc18: 'Unable to test: a missing / expired verification code cannot be produced on QA (the QA 3-D Secure page is a dummy page with only an OK button)',
  /** Manual test table: Fail - special characters are accepted in the Cardholder Name (Payment Team controls this field) */
  tc24: 'Special characters can be entered in the Cardholder Name and are not blocked (controlled by the Payment Team)',
} as const;



// ---------------------------------------------------------------------------
// Original test cases TC1-TC31 (kept 1:1: number, name, type, scenario, expected result, bug, note)
// ---------------------------------------------------------------------------

export type CaseType = 'Positive' | 'Negative' | 'Not specified in the original document';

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

const NEW = 'ABO logged in (ngcom-setup); this test creates a pending booking and opens its checkout page';
const SHARED = 'ABO logged in; checkout page (TC1/2/4/6 share one pending booking, no payment is submitted)';
const LOW = 'Low Risk card (saved card **11)';
const M1 = 'Medium Risk card 1 (Use Another Card)';
/** Medium Risk 2 is NOT declined on QA (TC27 run 2026-11-03: 2222...2224 paid successfully), so failures use M1 */
const M2 = M1;

const C = (id: number, title: string, original: string, type: CaseType, scenario: string, precondition: string,
  data: string, expected: string, extra: { bug?: string; note?: string } = {}): PaymentCase =>
  ({ id, title, original, type, scenario, precondition, data, expected, ...extra });

export const PAYMENT_CASES: Record<number, PaymentCase> = {
  // ---------- Payment Method (TC1-TC10) ----------
  1: C(1, 'View Available Payment Methods On The Payment Page', 'View the available payment methods on the payment page', 'Positive',
    'When the ABO opens the payment page, the system shows every eligible payment method for the order.', SHARED,
    'payment methods returned by the applicable-payment-method-providers API', 'All eligible payment methods are shown correctly.'),
  2: C(2, 'Select Payment Method And Display The Matching Input Form', 'Select a payment method and show the matching input form', 'Positive',
    'After the ABO selects a payment method, the system shows the matching input form or opens the matching payment page.', SHARED,
    '新しいクレジットカード / 登録済みのカード', 'The matching payment form or payment page is shown correctly.'),
  3: C(3, 'Retain Selected Payment Method During Page Navigation', 'Keep the selected payment method during page navigation', 'Positive',
    'After the ABO leaves the payment page and comes back, the payment method chosen before is still selected.', NEW,
    '新しいクレジットカード -> 設定する -> leave (back arrow) -> open the checkout page again', 'The system keeps the payment method chosen before.'),
  4: C(4, 'Prevent Proceeding Without Selecting A Payment Method', 'Block payment when no payment method is selected', 'Positive',
    'The ABO must select a payment method first, otherwise the payment cannot continue.', SHARED,
    'no payment method set (設定する not clicked), 利用規約 checked', 'Without a payment method the system stops the user from paying.'),
  5: C(5, 'Handle Payment Method With Unavailable Payment Gateway', 'Handle a payment method whose payment gateway is unavailable', 'Positive',
    'When the payment provider chosen by the ABO fails or is unavailable, the system shows a clear error, charges nothing and lets the ABO choose another payment method.',
    NEW + '; page.route aborts every request to Veritrans (*.veritrans.co.jp) to simulate a gateway failure',
    '新しいクレジットカード', 'A clear error message is shown; no successful payment is recorded; the ABO can choose another payment method.'),
  6: C(6, 'Handle Payment Method Loading Failure', 'Handle a failure to load the payment methods', 'Positive',
    'When the system cannot get the payment methods, the ABO sees a fallback page or a matching error state.',
    SHARED + '; page.route makes applicable-payment-method-providers return HTTP 500', '-',
    'The system shows a fallback page or a suitable error state.'),
  // TC7 (Block A Payment Method Disabled In The Backend With A Stale Client Cache) removed: not in the manual test table
  8: C(8, 'Switch Payment Method Before Confirming Payment', 'Switch the payment method before confirming the payment', 'Positive',
    'When the ABO changes the payment method before confirming, the system shows the form of the new method and keeps no data or state of the previous one.', NEW,
    '新しいクレジットカード (設定する) -> 登録済みのカード', 'The form of the new method is shown; the data of the previous method is cleared; its state is not kept.',
    { note: 'On QA this account can only use 一般カード (自動引き落とし is disabled by the server), so the test switches between 登録済みのカード and 新しいクレジットカード.' }),
  9: C(9, 'Switch Payment Method After Redirecting To The Payment Gateway', 'Switch the payment method after going to the payment gateway', 'Negative',
    'When the ABO goes to the payment gateway, comes back and chooses another payment method, no unfinished or extra pending transaction may be left.', NEW,
    `open Veritrans, close it (×) -> choose another method -> pay with the ${LOW}`, 'No unnecessary pending transaction is created.', { bug: RELATED_BUG_EVN569 }),
  10: C(10, 'Retry Payment With A New Payment Method After A Failed Payment', 'Pay again with a new payment method after a failed payment', 'Not specified in the original document',
    'After the first payment fails, the ABO pays successfully with another payment method.', NEW, `${M2} (fails) -> ${LOW}`, 'Only one payment record linked to the order is created.'),

  // ---------- Card (TC11-TC18) ----------
  11: C(11, 'Complete Payment With Valid Card Details', 'Complete a payment with valid card details', 'Positive',
    'The ABO completes a payment with valid card details.', NEW, `${LOW} + CVV`, 'The order status becomes Paid.'),
  12: C(12, 'Reject Invalid Card Number Before Submission', 'Reject an invalid card number before submission', 'Negative',
    'When the card number fails the checksum, form validation blocks it before the payment is submitted.', NEW,
    'Medium Risk card 1 number with a wrong last digit (fails the Luhn check)', 'The invalid card number is rejected before the payment is submitted.'),
  13: C(13, 'Reject Expired Card Expiry Date', 'Reject an expired card expiry date', 'Negative',
    'When the card expiry date is in the past, validation blocks the payment.', NEW, `${M1} + expired date`, 'The system blocks the payment.', { bug: RELATED_BUG_EVN569 }),
  14: C(14, 'Block An Unsupported Card Type', 'Block an unsupported card type', 'Negative',
    'A card type the merchant does not accept is detected and blocked before submission', '- (not executed on QA)',
    '- (not verified on QA, to be confirmed in UAT)', 'The unsupported card type is rejected.',
    { note: 'Mark as fail as current QA environment did not process if expired, only payment did not pass. Need to confirm in UAT' }),
  15: C(15, 'Handle A Card Decline Caused By An Incorrect CVV', 'Handle a card decline caused by a wrong CVV', 'Negative',
    'A payment declined for an incorrect security code is reported clearly and the ABO can retry', NEW,
    '- (QA test cards do not check the CVV, cannot be produced)', 'The payment fails; a suitable error message is shown; the ABO can try again.',
    { note: 'Not able to verify in QA, as we are using test data, any CVV will pass' }),
  16: C(16, 'Handle Card Payment Failure Caused By Insufficient Funds', 'Handle a card payment failure caused by insufficient funds', 'Negative',
    'When the card is declined for insufficient funds, the system shows the reason and the order stays unpaid.', NEW,
    'insufficient-funds test card (.env: NGCOM_CARD_INSUFFICIENT_FUNDS, not provided)', 'The order stays unpaid; a suitable failure reason is shown.',
    { note: 'Original note: there is no insufficient-funds test card at the moment, so this cannot be tested.' }),
  17: C(17, 'Handle Payment Failure Caused By Card Blocked Or Flagged By The Bank', 'Handle a payment failure caused by a card blocked or flagged by the bank', 'Negative',
    'When the issuing bank declines the payment, the system shows a generic error message without exposing sensitive data.', NEW, `${M1}`,
    'The payment fails; a generic error message is shown; no sensitive card data is exposed.'),
  18: C(18, 'Handle Missing Or Expired Additional Verification', 'Handle a missing or expired additional verification', 'Not specified in the original document',
    'When the ABO does not receive the verification code or the code has expired, the transaction fails normally and nothing is charged twice.', NEW,
    `${M2}; the 3-D Secure page is not completed (OK is not clicked, the checkout page is opened again)`, 'The transaction fails normally; no double charge.',
    { note: 'Manual test table: Fail (Unable to test)' }),
  // ---------- Timing and Session (TC19-TC21) ----------
  19: C(19, 'Submit Payment When The Session Is About To Expire', 'Submit the payment when the session is about to expire', 'Not specified in the original document',
    'When the ABO submits the payment just before the session expires, the payment still completes and is not interrupted by the session expiry.', 'ABO session about to expire (cannot be produced on QA)', '-',
    'The payment completes normally and is not interrupted because the session is about to expire.'),
  20: C(20, 'Prevent Duplicate Payment Submission', 'Prevent duplicate payment submissions', 'Positive',
    'Even when the ABO clicks the payment button several times, only one transaction is created.', NEW, `${LOW}; 「確認して支払う」 and 「CONFIRM PAYMENT」 each clicked 3 times quickly`,
    'Only one payment transaction is created.'),
  21: C(21, 'Prevent Duplicate Payment Of The Same Order In Two Sessions', 'Prevent a double payment of the same order in two sessions', 'Positive',
    'When the same order is open in two sessions at the same time, the system prevents a double payment.', NEW + '; a second browser session (same ABO) opens the same checkout page',
    `sessions A and B both use the ${LOW}`, 'The order can be paid successfully only once.'),
  // ---------- Data Validation (TC22-TC26) ----------
  22: C(22, 'Prevent Submission When Required Payment Fields Are Empty', 'Block submission when a required payment field is empty', 'Positive',
    'The ABO cannot submit the payment while any required payment field is empty.', NEW, `${M1} form: card number / expiry / CVV / name left empty one at a time`, 'Form validation blocks the submission.'),
  23: C(23, 'Reject Invalid Characters In Numeric-Only Payment Fields', 'Reject invalid characters in numeric-only payment fields', 'Negative',
    'Fields that only accept digits must reject letters and special characters.', NEW,
    `${M1} form: letters and special characters typed into card number / expiry / CVV one at a time (other fields valid), then PROCEED TO CONFIRM (CONFIRM PAYMENT is not clicked)`,
    'Invalid characters are rejected.'),
  24: C(24, 'Validate Cardholder Name Or Account Name Field', 'Validate the Cardholder Name / Account Name field', 'Negative',
    'The system limits or rejects special characters and over-long input in the name field.', NEW, 'a 60-character name; a name with the special characters "<>!@#$%"',
    'Invalid or over-long input is handled by the actual validation rules of the application.', { note: 'Manual test table: Fail (special characters can be entered, controlled by the Payment Team)' }),
  25: C(25, 'Prevent Payment Of An Order Already Settled Through Another Channel', 'Block payment of an order already settled through another channel', 'Negative',
    'When the order has already been paid through another channel, the system blocks another payment.', NEW + '; the order is first paid in another browser session (other channel)',
    `session B: ${LOW}; original session: ${LOW} again`, 'The double payment is blocked.'),
  26: C(26, 'Prevent Payment Of A Cancelled Or Voided Order', 'Block payment of a cancelled or voided order', 'Not specified in the original document',
    'When the payment page is still open but the order has been cancelled or voided, the system blocks the payment.',
    NEW + '; the payment page stays open while the order is cancelled in another session (on QA the ABO can only cancel paid bookings, so session B pays first and then cancels)',
    `session B: ${LOW} payment, then cancel; original session: ${LOW}`, 'A cancelled or voided order cannot be paid.'),
  // ---------- Retry Payment (TC27-TC31) ----------
  27: C(27, 'Display The Original Payment Failure Reason On The Retry Payment Page', 'Show the original failure reason on the retry payment page', 'Negative',
    'When the ABO opens the retry payment page, the reason of the previous payment failure is shown.', NEW,
    `${M2} (fails) -> 支払いを再試行 -> 確認して支払う (opens the retry payment page, no card is entered, no payment)`, 'The original payment failure reason is shown.',
    { bug: RELATED_BUG_EVN569 }),
  28: C(28, 'Retry Payment Successfully With The Same Payment Method', 'Retry the payment successfully with the same payment method', 'Positive',
    'After the cause of the failure is solved, the ABO pays again with the same payment method.', NEW,
    `${M1} (fails) -> 支払いを再試行 -> same payment method (新しいクレジットカード) with the ${LOW}`, 'The system lets the payment succeed.', { bug: RELATED_BUG_EVN569 }),
  29: C(29, 'Retry Payment Successfully With A Different Payment Method', 'Retry the payment successfully with a different payment method', 'Positive',
    'The ABO pays again with another payment method.', NEW, `${M1} (fails) -> お支払方法の変更 -> 登録済みのカード (${LOW})`,
    'The payment succeeds and is still linked to the same original order.', { bug: RELATED_BUG_EVN569 }),
  30: C(30, 'Prevent Retry Payment Of An Order Already Paid Through Another Channel', 'Block a retry payment of an order already paid through another channel', 'Negative',
    'When the retry payment page is still open but the order has been paid through another channel, the system blocks another payment.',
    NEW + '; the first payment fails and the retry payment page stays open; the order is paid in another browser session',
    `${M1} (fails); session B: ${LOW}; original session: ${LOW} again`, 'The double payment is blocked.', { bug: RELATED_BUG_EVN569 }),
  31: C(31, 'Prevent Duplicate Payment Records After Multiple Retries', 'Prevent duplicate payment records after several retries', 'Not specified in the original document',
    'After several retries of the same order, only one payment record is kept and it reflects the final successful payment.', NEW,
    `${M1} (fails) -> ${M1} again (fails) -> ${LOW} (succeeds)`, 'The order has only one valid payment record.'),
};

