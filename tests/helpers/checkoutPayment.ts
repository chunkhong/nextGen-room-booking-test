import { expect, FrameLocator, Locator, Page } from '@playwright/test';
import { CheckoutPage } from '../pages/CheckoutPage';
import { EVN337_TEXT } from '../data/evn337.data';

/**
 * Payment steps for EVN-337 TC5-TC7, taken from tests/NGCOM-BookAndPay.spec.ts (that file is unchanged).
 * Flow (confirmed by NGCOM-BookAndPay, updated 2026-10-29): [お支払方法の変更 if only the summary is shown]
 *   -> 新しいクレジットカード -> 設定する (wait for POST /checkouts/{id}/payments) -> 利用規約に同意します
 *   -> 確認して支払う -> Veritrans iframe#pop-veritrans: CONTINUE -> CVV -> PROCEED TO CONFIRM -> CONFIRM PAYMENT
 *   -> /booking/checkout/{orderId}/success
 * WARNING: this creates a real, paid booking on QA. NGCOM-EVN-337 cancels it again in the afterAll of its payment group.
 */

export interface ConfirmedIds {
  bookingNumber: string;
  orderNumber: string;
}

/** 新しいクレジットカード -> 設定する, then wait until the method is saved (summary "新しいカードで支払う") */
export async function saveNewCardPaymentMethod(page: Page, checkout: CheckoutPage): Promise<void> {
  await checkout.chooseNewCard();
  const savePayment = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/checkouts\/[^/]+\/payments$/.test(r.url()),
    { timeout: 30000 }
  );
  await checkout.savePaymentButton.click();
  expect((await savePayment).ok(), '設定する did not save the payment method').toBeTruthy();
  await expect(checkout.paymentMethod).toContainText(EVN337_TEXT.newCardSummary, { timeout: 20000 });
}

/**
 * Card typed into the Veritrans "Credit Card" form when the account has NO saved card
 * (the POP opens directly on the empty form instead of "Saved Cards"). Values come from .env:
 * NGCOM_CARD_LOW_RISK_NUMBER (full 16-digit approved QA Low Risk card = payment succeeds; NGCOM_CARD_LOW_RISK is the
 * 12-digit form only used to identify the saved card and is rejected by Veritrans as "Invalid card number"),
 * NGCOM_CARD_EXPIRY (MMYY), NGCOM_CARD_HOLDER.
 */
function newCardFromEnv(cvv: string): { number: string; expiry: string; cvv: string; holder: string } {
  return {
    number: process.env.NGCOM_CARD_LOW_RISK_NUMBER || '',
    expiry: process.env.NGCOM_CARD_EXPIRY || '1230',
    cvv,
    holder: process.env.NGCOM_CARD_HOLDER || 'AUTO TEST',
  };
}

/**
 * Veritrans POP -> PROCEED TO CONFIRM -> CONFIRM PAYMENT. Two start screens are handled:
 *   - "Saved Cards" (account with a saved card): CONTINUE -> CVV (same as NGCOM-BookAndPay);
 *   - empty "Credit Card" form (account without a saved card, e.g. a new ABO account): type the Low Risk card
 *     from .env (card number placeholder "1234 5678 9012 3456", MMYY, CVV, Cardholder Name - confirmed in
 *     tests/pages/VeritransPopPage.ts).
 * A third outcome is reported instead of waiting 60 s: the checkout page shows 「支払いに失敗しました」 before the POP
 * opens (seen 2026-12-18 with jpn.qa+40273918: no iframe#pop-veritrans at all). The error then lists the payment API
 * responses captured since 確認して支払う, so the cause (account / payment backend) is visible in the report.
 */
export async function completeVeritransPayment(page: Page, cvv: string, apiLog: string[] = []): Promise<void> {
  const pay: FrameLocator = page.frameLocator('iframe#pop-veritrans');
  const continueBtn = pay.getByRole('button', { name: /^continue$/i });
  const cardNumber = pay.getByPlaceholder('1234 5678 9012 3456');
  const failedDialog = page.getByRole('dialog').filter({ hasText: PAYMENT_FAILED_TITLE });
  await expect(continueBtn.or(cardNumber).first().or(failedDialog)).toBeVisible({ timeout: 60000 });
  if (await failedDialog.isVisible()) {
    const popOpened = (await page.locator('iframe#pop-veritrans').count()) > 0;
    throw new Error(
      `Payment failed before the card step: 「${PAYMENT_FAILED_TITLE}」 shown, Veritrans POP ${popOpened ? 'was' : 'was NOT'} opened. ` +
        `Payment API responses: ${apiLog.length ? apiLog.join(' | ') : '(none captured)'}`
    );
  }

  if (await continueBtn.isVisible()) {
    await continueBtn.click();
    // The only editable tel input on the view-card page is the CVV (card number / expiry are read-only)
    const cvvInput = pay.locator('input[type="tel"]').first();
    await expect(cvvInput).toBeVisible({ timeout: 30000 });
    await cvvInput.fill(cvv);
  } else {
    const card = newCardFromEnv(cvv);
    if (!card.number) {
      throw new Error('Veritrans shows the new-card form (no saved card on this ABO account): set NGCOM_CARD_LOW_RISK_NUMBER in .env');
    }
    // Type like a user: the inputs format the value while typing
    await cardNumber.pressSequentially(card.number);
    await pay.getByPlaceholder('MMYY').pressSequentially(card.expiry);
    await pay.locator('input[type="tel"]:not([placeholder])').first().pressSequentially(card.cvv);
    await pay.getByPlaceholder('TARO YAMADA').fill(card.holder);
  }

  const proceedBtn = pay.getByRole('button', { name: /proceed to confirm/i });
  await expect(proceedBtn).toBeEnabled({ timeout: 15000 });
  await proceedBtn.click();

  const confirmBtn = pay.getByRole('button', { name: /confirm payment/i });
  await expect(confirmBtn).toBeVisible({ timeout: 30000 });
  await confirmBtn.click();
}

/** Thank You page /booking/checkout/{orderId}/success */
export function successUrlPattern(): RegExp {
  return /\/booking\/checkout\/[^/]+\/success/;
}

/** Read 予約ID / 注文ID from the Thank You page (same patterns as NGCOM-BookAndPay) */
export async function readThankYouIds(main: Locator): Promise<ConfirmedIds> {
  await expect(main).toContainText(EVN337_TEXT.bookingIdPattern, { timeout: 20000 });
  await expect(main).toContainText(EVN337_TEXT.orderIdPattern, { timeout: 20000 });
  const text = await main.innerText();
  const bookingNumber = EVN337_TEXT.bookingIdPattern.exec(text)?.[1];
  const orderNumber = EVN337_TEXT.orderIdPattern.exec(text)?.[1];
  if (!bookingNumber || !orderNumber) throw new Error('Cannot read 予約ID / 注文ID on the Thank You page');
  return { bookingNumber, orderNumber };
}

/** Dialog title on the checkout page when the payment is rejected (confirmed 2026-12-18) */
const PAYMENT_FAILED_TITLE = '支払いに失敗しました';

/** Record payment-related API responses (checkout / payment / order / Veritrans) with status and a short body */
function capturePaymentApi(page: Page): { log: string[]; stop: () => void } {
  const log: string[] = [];
  const onResponse = async (r: import('@playwright/test').Response) => {
    const url = r.url();
    if (!/\/api\/.*(checkout|payment|order|veritrans|token)/i.test(url) && !/veritrans/i.test(url)) return;
    if (r.request().method() === 'OPTIONS') return;
    const body = r.status() >= 400 ? (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300) : '';
    log.push(`${r.request().method()} ${new URL(url).pathname} -> ${r.status()}${body ? ` ${body}` : ''}`);
  };
  page.on('response', onResponse);
  return { log, stop: () => page.off('response', onResponse) };
}

/** Accept terms, optionally opt in to marketing, save the card, place the order and pay */
export async function confirmAndPay(
  page: Page,
  checkout: CheckoutPage,
  opts: { cvv: string; marketing: boolean }
): Promise<void> {
  await saveNewCardPaymentMethod(page, checkout);
  await checkout.setChecked(checkout.termsCheckbox, true);
  await checkout.setChecked(checkout.marketingCheckbox, opts.marketing);
  await expect(checkout.placeOrderButton).toBeEnabled({ timeout: 20000 });
  const api = capturePaymentApi(page);
  try {
    await checkout.placeOrderButton.click();
    await completeVeritransPayment(page, opts.cvv, api.log);
  } finally {
    api.stop();
  }
}
