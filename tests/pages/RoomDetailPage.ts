import { expect, Locator } from '@playwright/test';
import { AboBasePage } from './AboBasePage';

/**
 * ABO Portal - 房间详情页 /business/events/booking/rooms/{resourceId}(已确认的 testid):
 *   room-detail-page / room-information-room-name / room-information-facility / room-book-cta-button(部屋を予約)
 */
export class RoomDetailPage extends AboBasePage {
  get root(): Locator {
    return this.tid('room-detail-page');
  }

  get roomName(): Locator {
    return this.tid('room-information-room-name');
  }

  get facility(): Locator {
    return this.tid('room-information-facility');
  }

  get bookButton(): Locator {
    return this.tid('room-book-cta-button');
  }

  /** URL 中的 resourceId */
  resourceId(): string {
    const m = /\/booking\/rooms\/([^/?#]+)/.exec(new URL(this.page.url()).pathname);
    if (!m) throw new Error(`Not on a room detail page: ${this.page.url()}`);
    return m[1];
  }

  /** 等待详情页加载完成,并校验房间名 / 设施 */
  async expectLoaded(roomName: string, facility: string): Promise<void> {
    await this.expectVisible(this.root);
    await expect(this.roomName).toHaveText(roomName, { timeout: AboBasePage.TIMEOUT });
    await expect(this.facility).toHaveText(facility);
    await expect(this.bookButton).toBeVisible();
  }
}
