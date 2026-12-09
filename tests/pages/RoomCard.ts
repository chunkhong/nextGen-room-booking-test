import { Locator } from '@playwright/test';

/** 结果网格中单张房间卡片上显示的信息 */
export interface RoomCardInfo {
  name: string;
  facility: string;
  /** 容量(第一个 tag,如 "12") */
  capacity: number;
  /** 房间类型(第二个 tag,如 "Meeting") */
  roomType: string;
  imageSrc: string;
}

/**
 * 搜索结果中的一张房间卡片(已确认的 testid):
 *   book-room-card / -image / -room-name / -location / -book-now(予約する)
 *   tag-testid x2: [0] 容量(人数图标) [1] 房间类型(门图标)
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

  /** 一次性读取卡片上的全部信息(用于断言与报告) */
  async read(): Promise<RoomCardInfo> {
    const [name, facility, capacity, roomType, imageSrc] = await Promise.all([
      this.name.innerText(),
      this.facility.innerText(),
      this.capacityTag.innerText(),
      this.roomTypeTag.innerText(),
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
