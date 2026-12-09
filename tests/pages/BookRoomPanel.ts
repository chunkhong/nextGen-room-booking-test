import { expect, Locator } from '@playwright/test';
import { AboBasePage } from './AboBasePage';
import { switchToTab } from '../../utils/ngcomLogin';
import { EVN292_TEXT } from '../data/evn292.data';

/**
 * ABO Portal - 部屋を予約 tab 的搜索面板(已确认的 testid):
 *   - 場所 下拉: book-venue-panel-search-where-dropdown-test-id / -result-test-id
 *   - 搜索按钮: book-venue-panel-search-submit(ルームを探す)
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

  /** 切换到 部屋を予約 tab,等待搜索面板可用 */
  async open(): Promise<void> {
    await switchToTab(this.page, EVN292_TEXT.bookRoomTab);
    await this.expectVisible(this.submitButton);
  }

  /** 在 場所 下拉中选择设施(选项按整行文本精确匹配) */
  async selectFacility(name: string): Promise<void> {
    await this.whereInput.click();
    await this.expectVisible(this.whereOptions.first(), 10000);
    await this.whereOptions.filter({ hasText: new RegExp(`^\\s*${escapeRegExp(name)}\\s*$`) }).first().click();
    await expect(this.whereInput).toHaveValue(name);
  }

  /** 点击 ルームを探す,等待跳转到搜索结果页 */
  async submit(): Promise<void> {
    await this.submitButton.click();
    await this.page.waitForURL(/\/booking\/rooms\?/, { timeout: AboBasePage.TIMEOUT });
  }
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
