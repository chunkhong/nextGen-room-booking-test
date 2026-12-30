import { expect, Locator } from '@playwright/test';
import { AboBasePage } from './AboBasePage';
import { switchToTab } from '../../utils/ngcomLogin';
import { EVN292_TEXT } from '../data/evn292.data';

/**
 * ABO Portal - search panel of the 部屋を予約 tab (confirmed testids):
 *   - 場所 dropdown: book-venue-panel-search-where-dropdown-test-id / -result-test-id
 *   - search button: book-venue-panel-search-submit (ルームを探す)
 *   - すべて表示: book-venue-panel-available-action
 */
export class BookRoomPanel extends AboBasePage {
  private get whereInput(): Locator {
    return this.tid('book-venue-panel-search-where-dropdown-test-id');
  }

  private get whereOptions(): Locator {
    return this.tid('book-venue-panel-search-where-dropdown-result-test-id');
  }

  private get submitButton(): Locator {
    return this.tid('book-venue-panel-search-submit');
  }

  /** Switch to the 部屋を予約 tab and wait until the search panel is usable */
  async open(): Promise<void> {
    await switchToTab(this.page, EVN292_TEXT.bookRoomTab);
    await this.expectVisible(this.submitButton);
  }

  /** Choose a facility in the 場所 dropdown (options matched by their exact full text) */
  async selectFacility(name: string): Promise<void> {
    await this.whereInput.click();
    await this.expectVisible(this.whereOptions.first(), 10000);
    await this.whereOptions.filter({ hasText: new RegExp(`^\\s*${escapeRegExp(name)}\\s*$`) }).first().click();
    await expect(this.whereInput).toHaveValue(name);
  }

  /** Click ルームを探す and wait for the search results page */
  async submit(): Promise<void> {
    await this.submitButton.click();
    await this.page.waitForURL(/\/booking\/rooms\?/, { timeout: AboBasePage.TIMEOUT });
  }
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
