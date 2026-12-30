import { Locator } from '@playwright/test';

/** Information shown on one room card of the results grid */
export interface RoomCardInfo {
  name: string;
  facility: string;
  /** Capacity (first tag, e.g. "12") */
  capacity: number;
  /** Room type (second tag, e.g. "Meeting"); '' when the room has no Room Type */
  roomType: string;
  imageSrc: string;
}

/**
 * One room card of the search results (confirmed testids):
 *   book-room-card / -image / -room-name / -location / -book-now(予約する)
 *   tag-testid x2: [0] capacity (people icon) [1] room type (door icon)
 */
export class RoomCard {
  constructor(readonly root: Locator) {}

  get image(): Locator {
    return this.root.getByTestId('book-room-card-image');
  }

  get name(): Locator {
    return this.root.getByTestId('book-room-card-room-name');
  }

  get facility(): Locator {
    return this.root.getByTestId('book-room-card-location');
  }

  get tags(): Locator {
    return this.root.getByTestId('tag-testid');
  }

  get capacityTag(): Locator {
    return this.tags.nth(0);
  }

  get roomTypeTag(): Locator {
    return this.tags.nth(1);
  }

  get bookNowButton(): Locator {
    return this.root.getByTestId('book-room-card-book-now');
  }

  /** Room type tag text; '' when the card has no second tag (a room without a Room Type in Admin shows only its capacity) */
  private async readRoomType(): Promise<string> {
    return (await this.tags.count()) >= 2 ? this.roomTypeTag.innerText() : '';
  }

  /** Read every value of the card at once (for assertions and the report) */
  async read(): Promise<RoomCardInfo> {
    const [name, facility, capacity, roomType, imageSrc] = await Promise.all([
      this.name.innerText(),
      this.facility.innerText(),
      this.capacityTag.innerText(),
      this.readRoomType(),
      this.image.getAttribute('src'),
    ]);
    return {
      name: name.trim(),
      facility: facility.trim(),
      capacity: Number(capacity.trim()),
      roomType: roomType.trim(),
      imageSrc: imageSrc ?? '',
    };
  }
}
