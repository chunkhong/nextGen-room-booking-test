import { expect, Frame, FrameLocator, Locator, Page } from '@playwright/test';

/**
 * Veritrans POP payment popup (iframe#pop-veritrans) opened by 「確認して支払う」 on the ABO checkout page.
 * Screens and elements confirmed on QA (2026-11-03):
 *   Saved Cards:   radio "**** **** **** **11 Expiry : 12/29", radio "Use Another Card", button "Continue"
 *   Credit Card:   textbox placeholder "1234 5678 9012 3456" (maxlength 16), textbox "MMYY" (maxlength 4),
 *                  CVV = tel input without placeholder (maxlength 4), textbox "TARO YAMADA" (Cardholder Name, maxlength 45),
 *                  error text "Invalid card number", button "Proceed To Confirm"
 *   Saved card view (after Continue with a saved card): the only tel input is the CVV, button "Proceed To Confirm"
 *   Payment Confirmation: button "Confirm Payment", list "Card Number / Expiry date / Cardholder Name"
 *   3DS Authentication: nested frame api3.veritrans.co.jp/dummy-3dsecure/acceptor2 with button "OK" (Medium Risk cards)
 *   Header: close link (× / back arrow), a link without name inside the navigation.
 */
export class VeritransPopPage {
  readonly frame: FrameLocator;

  constructor(private readonly page: Page) {
    this.frame = page.frameLocator('iframe#pop-veritrans');
  }

  get iframe(): Locator {
    return this.page.locator('iframe#pop-veritrans');
  }

  get body(): Locator {
    return this.frame.locator('body');
  }

  /** Header text of the current screen ("Saved Cards", "Credit Card", "Payment Confirmation", "3DS Authentication") */
  get header(): Locator {
    return this.frame.getByRole('navigation');
  }

  get closeLink(): Locator {
    return this.frame.getByRole('navigation').getByRole('link').first();
  }

  // ---------- Saved Cards ----------
  savedCard(last2: string): Locator {
    return this.frame.getByRole('radio', { name: new RegExp(`\\*\\*${last2}\\b`) }).first();
  }

  get useAnotherCard(): Locator {
    return this.frame.getByText('Use Another Card', { exact: true });
  }

  get continueButton(): Locator {
    return this.frame.getByRole('button', { name: /^continue$/i });
  }

  // ---------- Credit Card form ----------
  get cardNumber(): Locator {
    return this.frame.getByPlaceholder('1234 5678 9012 3456');
  }

  get expiry(): Locator {
    return this.frame.getByPlaceholder('MMYY');
  }

  /** CVV: the tel input without a placeholder (new-card form and saved-card view) */
  get cvv(): Locator {
    return this.frame.locator('input[type="tel"]:not([placeholder])').first();
  }

  get holder(): Locator {
    return this.frame.getByPlaceholder('TARO YAMADA');
  }

  get invalidCardNumber(): Locator {
    return this.frame.getByText(/invalid card number/i);
  }

  /** Any validation message shown in the card form. Confirmed text: "Invalid card number" (card number field) */
  get formError(): Locator {
    return this.frame.getByText(/invalid|required|incorrect|expired|not valid|please enter|無効|正しく|入力してください/i).first();
  }

  /**
   * Visual state of one input (the input and its 3 parent elements): aria-invalid, class names and the computed
   * background / border colours. Compared with the state of the same field holding a VALID value: confirmed on QA that
   * an invalid CVV is shown only as a red highlighted field without any text.
   */
  async errorMarkers(input: Locator): Promise<string> {
    return input.evaluate((el) => {
      const parts: string[] = [`aria-invalid=${el.getAttribute('aria-invalid') ?? ''}`];
      let node: Element | null = el;
      for (let i = 0; i < 4 && node; i++, node = node.parentElement) {
        const cs = getComputedStyle(node);
        parts.push(`${node.className.toString()} {bg:${cs.backgroundColor} ${cs.backgroundImage} border:${cs.borderColor}}`);
      }
      return parts.join(' | ');
    });
  }

  get proceedButton(): Locator {
    return this.frame.getByRole('button', { name: /proceed to confirm/i });
  }

  // ---------- Payment Confirmation ----------
  get confirmButton(): Locator {
    return this.frame.getByRole('button', { name: /confirm payment/i });
  }

  get confirmationHeading(): Locator {
    return this.frame.getByRole('heading', { name: /please confirm below details/i });
  }

  // ---------- actions ----------
  /** First POP screen is loaded: "Saved Cards" (CONTINUE) or, for an account without a saved card, the empty card form */
  async waitForSavedCards(timeout = 60000): Promise<void> {
    await expect(this.continueButton.or(this.cardNumber).first()).toBeVisible({ timeout });
  }

  /**
   * Method 1 (Low Risk): saved card -> CONTINUE -> CVV -> PROCEED TO CONFIRM (confirm is a separate step).
   * When the checkout method is 登録済みのカード, POP may open directly on the saved-card CVV view: then the list
   * step is skipped.
   * Account WITHOUT a saved card (confirmed on QA 2026-12-07): POP opens directly on the empty card form; the full
   * Low Risk number (fullNumber, .env NGCOM_CARD_LOW_RISK_NUMBER) is typed instead.
   */
  async useSavedCard(last2: string, cvv: string, newCard?: { fullNumber: string; expiry: string; holder: string }): Promise<void> {
    await expect(this.continueButton.or(this.proceedButton).first()).toBeVisible({ timeout: 60000 });
    // the empty card form renders its inputs shortly after the PROCEED button: give it a moment before deciding
    if (!(await this.continueButton.isVisible())) {
      await this.cardNumber.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
    }
    if (await this.cardNumber.isVisible()) {
      if (!newCard?.fullNumber) {
        throw new Error('Veritrans shows the empty card form (no saved card on this ABO account): set NGCOM_CARD_LOW_RISK_NUMBER in .env');
      }
      await this.fillCard({ number: newCard.fullNumber, expiry: newCard.expiry, cvv, holder: newCard.holder });
      await expect(this.proceedButton).toBeEnabled({ timeout: 15000 });
      await this.proceedButton.click();
      return;
    }
    if (await this.continueButton.isVisible()) {
      const card = this.savedCard(last2);
      await expect(card, `saved card **${last2} should be listed in Veritrans "Saved Cards"`).toBeVisible({ timeout: 20000 });
      await card.check({ force: true });
      await this.continueButton.click();
    }
    await expect(this.cvv).toBeVisible({ timeout: 30000 });
    await this.cvv.fill(cvv);
    await expect(this.proceedButton).toBeEnabled({ timeout: 15000 });
    await this.proceedButton.click();
  }

  /**
   * Method 2 (Medium Risk): Use Another Card -> CONTINUE -> empty card form.
   * An account without a saved card (e.g. address55@gmail.com, since 2026-11-12) opens directly on the empty form.
   */
  async openNewCardForm(): Promise<void> {
    await expect(this.continueButton.or(this.cardNumber).first()).toBeVisible({ timeout: 60000 });
    if (await this.cardNumber.isVisible()) return;
    await this.useAnotherCard.click();
    await this.continueButton.click();
    await expect(this.cardNumber).toBeVisible({ timeout: 30000 });
  }

  /** Type like a user (the inputs format the value while typing). Empty values are skipped */
  async fillCard(card: { number?: string; expiry?: string; cvv?: string; holder?: string }): Promise<void> {
    if (card.number) await this.cardNumber.pressSequentially(card.number);
    if (card.expiry) await this.expiry.pressSequentially(card.expiry);
    if (card.cvv) await this.cvv.pressSequentially(card.cvv);
    if (card.holder) await this.holder.fill(card.holder);
  }

  async clear(input: Locator): Promise<void> {
    await input.click();
    await input.press('ControlOrMeta+a');
    await input.press('Backspace');
  }

  /** true when the Payment Confirmation screen is shown (i.e. the form was accepted) */
  async reachedConfirmation(timeout = 8000): Promise<boolean> {
    return this.confirmButton.waitFor({ state: 'visible', timeout }).then(() => true).catch(() => false);
  }

  async confirm(): Promise<void> {
    await expect(this.confirmButton).toBeVisible({ timeout: 30000 });
    await this.confirmButton.click();
  }

  /** Nested dummy 3-D Secure challenge frame (Medium Risk cards) */
  threeDsFrame(): Frame | undefined {
    return this.page.frames().find((f) => /dummy-3dsecure\/acceptor/.test(f.url()));
  }

  async close(): Promise<void> {
    await this.closeLink.click();
  }
}
