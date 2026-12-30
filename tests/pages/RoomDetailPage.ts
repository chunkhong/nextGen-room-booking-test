import { expect, Locator } from '@playwright/test';
import { AboBasePage } from './AboBasePage';

/**
 * ABO Portal - room detail page /business/events/booking/rooms/{resourceId}.
 * testids confirmed on QA (EVN-295 probe, 2026-12-16):
 *   page:        room-detail-page / room-detail-page-content
 *   breadcrumb:  room-detail-page-breadcrumb (nav) / -parent (button ルーム予約) / -current (部屋の詳細)
 *   gallery:     room-detail-page-gallery / -main-image / -thumbnail-{i} / -thumbnail-image-{i}
 *   information: room-information, tag-testid x2 ([0] capacity with fa-users icon, [1] room type badge with class
 *                room-type-badge-tag; a room without a room type has only the capacity tag),
 *                room-information-share (icon inside span role=button aria-label この部屋を共有),
 *                room-information-room-name (h1) / -facility / -floor-area ("10000 平方フィート") / -description (p),
 *                room-information-terms (a 利用規約; only when the room has terms),
 *                room-information-amenities (h2 含まれる設備 + ul > li; at most 5 items, then
 *                  li room-information-show-more-item > a room-information-show-more もっと見る),
 *                room-information-upgrades (h2 アップグレード・オプション; room-information-upgrade-{equipmentId}-price),
 *                room-information-remarks (h2 特記事項 + p / rich text),
 *                room-book-cta-button (部屋を予約, opens the booking modal 日時の選択 (1/2) on the same URL)
 *   related:     related-rooms (h2 related-rooms-title 関連する部屋, a related-rooms-action すべて表示 -> 検索結果
 *                ?facilityId=..&durationId=any&tab=all), related-rooms-carousel > carousel-item-{i} > book-room-card
 * Sections without data (no amenities / upgrades / remarks / terms) are not rendered at all.
 */
export class RoomDetailPage extends AboBasePage {
  get root(): Locator {
    return this.tid('room-detail-page');
  }

  get breadcrumb(): Locator {
    return this.tid('room-detail-page-breadcrumb');
  }

  get breadcrumbParent(): Locator {
    return this.tid('room-detail-page-breadcrumb-parent');
  }

  get breadcrumbCurrent(): Locator {
    return this.tid('room-detail-page-breadcrumb-current');
  }

  // ---------- gallery ----------
  get gallery(): Locator {
    return this.tid('room-detail-page-gallery');
  }

  get mainImage(): Locator {
    return this.tid('room-detail-page-gallery-main-image');
  }

  get thumbnails(): Locator {
    return this.gallery.locator('[data-testid^="room-detail-page-gallery-thumbnail-image-"]');
  }

  // ---------- room information ----------
  get information(): Locator {
    return this.tid('room-information');
  }

  /** Tags of the room information block: [0] capacity, [1] room type badge (when the room has a room type) */
  get tags(): Locator {
    return this.tid('tag-testid', this.information);
  }

  get capacityTag(): Locator {
    return this.tags.filter({ has: this.page.locator('.fa-users') }).first();
  }

  get roomTypeBadge(): Locator {
    return this.information.locator('[data-testid="tag-testid"][class*="room-type-badge-tag"]').first();
  }

  get shareButton(): Locator {
    return this.information.getByRole('button', { name: 'この部屋を共有' });
  }

  get roomName(): Locator {
    return this.tid('room-information-room-name');
  }

  get facility(): Locator {
    return this.tid('room-information-facility');
  }

  get floorArea(): Locator {
    return this.tid('room-information-floor-area');
  }

  get description(): Locator {
    return this.tid('room-information-description');
  }

  get termsLink(): Locator {
    return this.tid('room-information-terms');
  }

  get amenities(): Locator {
    return this.tid('room-information-amenities');
  }

  /** Amenity rows (the 「もっと見る」 row is excluded) */
  get amenityItems(): Locator {
    return this.amenities.locator('li:not([data-testid="room-information-show-more-item"])');
  }

  get showMore(): Locator {
    return this.tid('room-information-show-more');
  }

  get upgrades(): Locator {
    return this.tid('room-information-upgrades');
  }

  upgradePrice(equipmentId: string): Locator {
    return this.tid(`room-information-upgrade-${equipmentId}-price`);
  }

  get remarks(): Locator {
    return this.tid('room-information-remarks');
  }

  get bookButton(): Locator {
    return this.tid('room-book-cta-button');
  }

  // ---------- related rooms ----------
  get relatedRooms(): Locator {
    return this.tid('related-rooms');
  }

  get relatedRoomsTitle(): Locator {
    return this.tid('related-rooms-title');
  }

  get relatedRoomsViewAll(): Locator {
    return this.tid('related-rooms-action');
  }

  get relatedRoomCards(): Locator {
    return this.tid('book-room-card', this.relatedRooms);
  }

  /** resourceId from the URL */
  resourceId(): string {
    const m = /\/booking\/rooms\/([^/?#]+)/.exec(new URL(this.page.url()).pathname);
    if (!m) throw new Error(`Not on a room detail page: ${this.page.url()}`);
    return m[1];
  }

  /** Open the detail page of a room directly by its resourceId and wait until the room name is shown */
  async goto(bookingUrl: string, resourceId: string): Promise<void> {
    await this.page.goto(`${bookingUrl}/rooms/${resourceId}`, { waitUntil: 'domcontentloaded' });
    await this.expectVisible(this.root, 60000);
    await expect(this.roomName).toHaveText(/\S/, { timeout: 60000 });
  }

  /** Wait until the detail page is loaded and check the room name / facility */
  async expectLoaded(roomName: string, facility: string): Promise<void> {
    await this.expectVisible(this.root);
    await expect(this.roomName).toHaveText(roomName, { timeout: AboBasePage.TIMEOUT });
    await expect(this.facility).toHaveText(facility);
    await expect(this.bookButton).toBeVisible();
  }
}

