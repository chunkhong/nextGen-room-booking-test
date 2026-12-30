import { test, expect, Locator, Page } from '@playwright/test';
import { ngcomLoginAndNavigate } from '../utils/ngcomLogin';
import { AboBasePage } from './pages/AboBasePage';
import { RoomDetailPage } from './pages/RoomDetailPage';
import { BookingPage } from './pages/BookingPage';
import { SearchResultsPage } from './pages/SearchResultsPage';
import { Evn295Room, Evn295Rooms, resolveEvn295Rooms, roomTypeName, facilityRoomNames } from './helpers/evn295Rooms';
import { EVN295_DATA, EVN295_TEXT, EVN295_NOT_READY } from './data/evn295.data';

/**
 * EVN-295: Desktop - [ABO] Room Details Page
 *
 * Login: the EVN-295 ABO account (.env EVN295_ABO_USERNAME / EVN295_ABO_PASSWORD, falls back to NGCOM_USERNAME /
 *   NGCOM_PASSWORD). It is not the account saved by ngcom-setup, so every test starts with an empty storageState and
 *   logs in with ngcomLoginAndNavigate. No credentials in this file.
 * Test data (beforeAll, tests/helpers/evn295Rooms.ts): no hard-coded room. The Base Room and the Combined Room are
 *   discovered on ABO (the room of each type with the most amenities). If a type is missing, it is created through the
 *   Admin Portal (Add Room / Combine Room flows of the Admin Room Management specs) and the tests wait until ABO
 *   returns it. Expected values are read from the same APIs the page uses (GET /resources/{id}, /venues, /room-types).
 * Safety: after login every non-GET /api/ request is aborted (TC6 only opens Step 1 of the booking modal; nothing is
 *   booked or paid). Only the Admin fallback writes data, and only when a room type is missing on QA.
 * Not Ready on QA: Scenario 3 (Terms and Conditions), Scenario 5 (share on social media). They are NOT skipped: the
 *   tests try the real feature and fail with the Not Ready reason while it is missing.
 */

const NGCOM_BOOKING_URL = process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';
const NGCOM_ORIGIN = new URL(NGCOM_BOOKING_URL).origin;

// the EVN-295 account logs in itself (the saved ngcom-setup session belongs to another account)
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ timeout: 5 * 60 * 1000 });

let rooms: Evn295Rooms;

async function attach(name: string, body: unknown): Promise<void> {
  await test.info().attach(name, {
    body: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
    contentType: 'text/plain',
  });
}

/** Text of a description / remark as the page renders it: HTML tags removed, whitespace collapsed */
function plainText(text: string): string {
  return text.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Log in with the EVN-295 account, then abort every write request (read-only page checks) */
async function startPage(page: Page): Promise<void> {
  await AboBasePage.dismissConsentOverlay(page);
  await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL, {
    credentials: { username: EVN295_DATA.username, password: EVN295_DATA.password },
  });
  await page.route(/\/api\//, (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
}

async function openRoom(page: Page, room: Evn295Room): Promise<RoomDetailPage> {
  const detail = new RoomDetailPage(page);
  await detail.goto(NGCOM_BOOKING_URL, room.roomId);
  await expect(detail.roomName, 'room name of the Room Details page').toHaveText(room.name);
  return detail;
}


/** Basic room information: breadcrumb, title, capacity, room type badge, facility, floor area, share, Book Room */
async function expectBasicInfo(detail: RoomDetailPage, room: Evn295Room, typeName: string): Promise<void> {
  await expect(detail.breadcrumbParent, 'breadcrumb: Room Booking').toHaveText(EVN295_TEXT.breadcrumbParent);
  await expect(detail.breadcrumbCurrent, 'breadcrumb: Room Details').toHaveText(EVN295_TEXT.breadcrumbCurrent);
  await expect(detail.roomName, 'room title').toHaveText(room.name);
  await expect(detail.capacityTag, 'capacity tag').toHaveText(String(room.maximumCapacity));
  if (typeName) await expect(detail.roomTypeBadge, 'room type badge').toHaveText(typeName);
  else await expect(detail.roomTypeBadge, 'a room without a room type has no badge').toHaveCount(0);
  await expect(detail.facility, 'facility').toHaveText(room.facilityName);
  await expect(detail.floorArea, 'floor area').toHaveText(`${room.floorArea} ${EVN295_TEXT.floorAreaUnit}`);
  // Known bug: share button is in the design but not implemented yet
  await expect.soft(detail.shareButton, 'share button').toBeVisible();
  await expect(detail.bookButton, 'Book Room button').toHaveText(EVN295_TEXT.bookRoom);
}

/** Gallery: a main image, and one thumbnail per room image */
async function expectGallery(detail: RoomDetailPage, room: Evn295Room): Promise<void> {
  await expect(detail.mainImage, 'main image of the gallery').toBeVisible();
  if (!room.images.length) return;
  await expect(detail.thumbnails, 'one thumbnail per room image').toHaveCount(room.images.length);
  await expect(detail.mainImage, 'the main image is the first room image').toHaveAttribute('src', room.images[0]);
}

/** A text section (description / remarks): rendered with its content, or not rendered at all when there is no data */
async function expectTextSection(section: Locator, text: string, what: string, title?: string): Promise<void> {
  const expected = plainText(text);
  if (!expected) {
    await expect(section, `${what}: not rendered when there is no data`).toHaveCount(0);
    return;
  }
  await expect(section, what).toBeVisible();
  if (title) await expect(section.getByRole('heading', { level: 2 }), `${what} title`).toHaveText(title);
  // compare word by word: the page keeps line breaks and links of the rich text, the API returns raw text / HTML
  for (const word of expected.split(' ').filter((w) => w.length > 2).slice(0, 6)) {
    await expect(section, `${what} contains "${word}"`).toContainText(word);
  }
}

/** Amenities (含まれる設備): the first N features, then 「もっと見る」 when there are more; no section without features */
async function expectAmenities(detail: RoomDetailPage, room: Evn295Room): Promise<void> {
  if (!room.features.length) {
    await expect(detail.amenities, 'amenities: not rendered when the room has none').toHaveCount(0);
    return;
  }
  await expect(detail.amenities.getByRole('heading', { level: 2 }), 'amenities title').toHaveText(EVN295_TEXT.amenitiesTitle);
  const shown = room.features.slice(0, EVN295_DATA.amenityDisplayLimit);
  await expect(detail.amenityItems, 'amenities shown by default').toHaveText(shown);
}

/** Upgrades & Extras (アップグレード・オプション): every active add-on with its price; no section without add-ons */
async function expectUpgrades(detail: RoomDetailPage, room: Evn295Room): Promise<void> {
  if (!room.equipment.length) {
    await expect(detail.upgrades, 'upgrades: not rendered when the room has no add-on').toHaveCount(0);
    return;
  }
  await expect(detail.upgrades.getByRole('heading', { level: 2 }), 'upgrades title').toHaveText(EVN295_TEXT.upgradesTitle);
  for (const e of room.equipment) {
    await expect(detail.upgrades, `upgrade ${e.name}`).toContainText(e.name);
    await expect(detail.upgradePrice(e.equipmentId), `price of ${e.name}`).toContainText(e.price.toLocaleString('en-US'));
  }
}

test.beforeAll(async ({ browser }, info) => {
  // finding the rooms is quick; creating them through Admin (Add Room / Combine Room + ABO sync) takes minutes
  test.setTimeout(15 * 60 * 1000);
  rooms = await resolveEvn295Rooms(browser, { ...info.project.use, storageState: { cookies: [], origins: [] } }, NGCOM_BOOKING_URL);
});

test.beforeEach(async ({ page }) => {
  await attach('EVN-295 rooms', {
    base: `${rooms.base.source}: ${rooms.base.facilityName} / ${rooms.base.name} (${rooms.base.roomId})`,
    combined: `${rooms.combined.source}: ${rooms.combined.facilityName} / ${rooms.combined.name} (${rooms.combined.roomId})`,
  });
  await startPage(page);
});

test.describe('EVN-295 [ABO] Room Details Page', () => {
  test('Test Case 1: View Room Details Page Content For A Base Room', async ({ page }) => {
    const room = rooms.base;
    const typeName = await roomTypeName(page.request, NGCOM_ORIGIN, room.roomTypeId);
    const detail = await openRoom(page, room);

    await expectBasicInfo(detail, room, typeName);
    await expectGallery(detail, room);
    await expectTextSection(detail.description, room.venues[0]?.description ?? '', 'description');
    await expectAmenities(detail, room);
    await expectUpgrades(detail, room);
    await expectTextSection(detail.remarks, room.venues[0]?.remark ?? '', 'special remarks', EVN295_TEXT.remarksTitle);
    await attach('TC1 base room (API)', { ...room, roomTypeName: typeName });
  });

  test('Test Case 2: View Room Details Page Content For A Combined Room', async ({ page }) => {
    const room = rooms.combined;
    const typeName = await roomTypeName(page.request, NGCOM_ORIGIN, room.roomTypeId);
    const detail = await openRoom(page, room);

    await expectBasicInfo(detail, room, typeName);
    // imagery: the combined room's own images
    await expectGallery(detail, room);
    // a combined room has one venue per component room; the page shows the text of the first venue (confirmed on QA)
    const first = room.venues[0];
    await attach('TC2 combined room venues (API)', room.venues);
    await expectTextSection(detail.description, first?.description ?? '', 'description');
    await expectTextSection(detail.remarks, first?.remark ?? '', 'special remarks', EVN295_TEXT.remarksTitle);
    await expectAmenities(detail, room);
    await expectUpgrades(detail, room);
    await attach('TC2 combined room (API)', { ...room, roomTypeName: typeName });
  });

  test('Test Case 3: Open The Terms And Conditions From Room Details', async ({ page }) => {
    // Not Ready on QA: not skipped, fails with the reason while the feature is missing
    test.info().annotations.push({ type: 'Not Ready', description: EVN295_NOT_READY.tc3 });
    const room = rooms.base;
    const detail = await openRoom(page, room);

    await expect(detail.termsLink, `Terms & Conditions link on the Room Details page - ${EVN295_NOT_READY.tc3}`).toBeVisible({
      timeout: 15000,
    });
    await expect(detail.termsLink).toHaveText(EVN295_TEXT.termsLink);

    // the terms open either in a dialog on the same page or on another page (new tab or same tab)
    const popup = page.waitForEvent('popup', { timeout: 10000 }).catch(() => null);
    await detail.termsLink.click();
    const newTab = await popup;
    if (newTab) {
      await newTab.waitForLoadState('domcontentloaded');
      await expect(newTab.locator('body'), `Terms & Conditions content - ${EVN295_NOT_READY.tc3}`).toHaveText(/\S{20,}/, { timeout: 30000 });
      await newTab.close();
    } else if (await page.getByRole('dialog').first().isVisible({ timeout: 5000 }).catch(() => false)) {
      const dialog = page.getByRole('dialog').first();
      await expect(dialog, `Terms & Conditions content - ${EVN295_NOT_READY.tc3}`).toHaveText(/\S{20,}/);
      await dialog.getByRole('button', { name: /閉じる|close/i }).first().click();
      await expect(dialog).toBeHidden();
    } else {
      await expect(page, `Terms & Conditions page - ${EVN295_NOT_READY.tc3}`).not.toHaveURL(new RegExp(`/booking/rooms/${room.roomId}$`), {
        timeout: 15000,
      });
      await expect(page.locator('main'), `Terms & Conditions content - ${EVN295_NOT_READY.tc3}`).toHaveText(/\S{20,}/, { timeout: 30000 });
      await page.goBack();
    }

    // back on the Room Details page
    await expect(page).toHaveURL(new RegExp(`/booking/rooms/${room.roomId}`));
    await expect(detail.roomName, 'returned to the Room Details page').toHaveText(room.name);
  });

  test('Test Case 4: Expand The Amenity List Beyond The Default Display Limit', async ({ page }) => {
    const room = rooms.base;
    const limit = EVN295_DATA.amenityDisplayLimit;
    const detail = await openRoom(page, room);
    await attach('TC4 amenities (API)', { features: room.features, limit });

    if (room.features.length <= limit) {
      // not more than the limit (or none): everything is shown and there is no expand option
      await expect(detail.showMore, `${room.features.length} amenities (limit ${limit}): no expand option`).toHaveCount(0);
      if (room.features.length) await expect(detail.amenityItems).toHaveText(room.features);
      return;
    }
    await expect(detail.amenityItems, `only the first ${limit} amenities are shown by default`).toHaveCount(limit);
    await expect(detail.showMore, 'expand option').toHaveText(EVN295_TEXT.showMore);
    await detail.showMore.click();
    await expect(detail.amenityItems, 'every amenity is shown after expanding').toHaveText(room.features);
    await expect(detail.showMore, 'the expand option is gone after expanding').toHaveCount(0);
    await expect(page, 'expanding stays on the Room Details page').toHaveURL(new RegExp(`/booking/rooms/${room.roomId}`));
  });

  test('Test Case 5: Share Room Details on any social media platform', async ({ page }) => {
    // Not Ready on QA: not skipped, fails with the reason while the feature is missing
    test.info().annotations.push({ type: 'Not Ready', description: EVN295_NOT_READY.tc5 });
    // record a native share sheet (navigator.share) instead of opening it
    await page.addInitScript(() => {
      (window as unknown as { __shared: unknown[] }).__shared = [];
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: (data: unknown) => {
          (window as unknown as { __shared: unknown[] }).__shared.push(data);
          return Promise.resolve();
        },
      });
    });
    const room = rooms.base;
    const detail = await openRoom(page, room);

    await expect(detail.shareButton, 'share button').toBeVisible();
    await detail.shareButton.click();

    // expected: share options for social media (a menu / dialog with platform links) or the native share sheet
    const socialOption = page
      .getByRole('dialog')
      .or(page.getByRole('menu'))
      .getByRole('link')
      .or(page.getByRole('dialog').or(page.getByRole('menu')).getByRole('button', { name: /facebook|line|x|twitter|instagram|コピー|copy/i }))
      .first();
    const shared = () => page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared.length);
    await expect
      .poll(async () => (await shared()) > 0 || (await socialOption.isVisible().catch(() => false)), {
        message: `share options after clicking 「${EVN295_TEXT.shareLabel}」 - ${EVN295_NOT_READY.tc5}`,
        timeout: 10000,
      })
      .toBe(true);
    await attach('TC5 share', { nativeShare: await page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared) });
  });


  test('Test Case 6: Book Room Button Navigation', async ({ page }) => {
    const room = rooms.base;
    const detail = await openRoom(page, room);
    await expect(detail.bookButton).toHaveText(EVN295_TEXT.bookRoom);
    await detail.bookButton.click();

    // the booking flow starts: the modal opens on Step 1 (date & time) for this room; nothing is booked
    const booking = new BookingPage(page);
    await booking.expectStep1();
    await expect(booking.stepTitle, 'booking flow Step 1').toContainText(EVN295_TEXT.bookingStep1);
    await expect(booking.dialog, 'the booking modal shows the facility of the room').toContainText(room.facilityName);
    await expect(booking.nextButton, 'next step button').toBeVisible();
    await booking.closeButton.click();
    await expect(booking.dialog).toBeHidden();
  });

  test('Test Case 7: Related Rooms Display', async ({ page }) => {
    const room = rooms.base;
    const facilityRooms = await facilityRoomNames(page.request, NGCOM_ORIGIN, room.facilityId);
    const detail = await openRoom(page, room);

    await detail.relatedRooms.scrollIntoViewIfNeeded();
    await expect(detail.relatedRoomsTitle, 'Related Rooms title').toHaveText(EVN295_TEXT.relatedRoomsTitle);
    await expect(detail.relatedRoomCards.first(), 'at least one related room').toBeVisible({ timeout: 30000 });
    const n = await detail.relatedRoomCards.count();
    const names: string[] = [];
    for (let i = 0; i < n; i++) {
      const card = detail.relatedRoomCards.nth(i);
      names.push((await card.getByTestId('book-room-card-room-name').innerText()).trim());
      await expect(card.getByTestId('book-room-card-location'), `related room ${i + 1} belongs to ${room.facilityName}`).toHaveText(
        room.facilityName
      );
    }
    await attach('TC7 related rooms', { shown: names, activeRoomsOfFacility: facilityRooms });
    for (const name of names) expect(facilityRooms, `related room "${name}" is an active room of ${room.facilityName}`).toContain(name);
  });

  test('Test Case 8: Related Rooms View All Navigation', async ({ page }) => {
    const room = rooms.base;
    const detail = await openRoom(page, room);
    await detail.relatedRooms.scrollIntoViewIfNeeded();
    await expect(detail.relatedRoomsViewAll).toHaveText(EVN295_TEXT.viewAll);

    const results = new SearchResultsPage(page);
    await detail.relatedRoomsViewAll.click();
    await page.waitForURL(/\/booking\/rooms\?/, { timeout: 30000 });
    await results.waitForResults();
    await expect(results.title, 'Search Results page').toHaveText(EVN295_TEXT.searchResultsTitle);
    // EVN-645: the facility filter must be pre-selected with the facility of the related rooms (URL and radio)
    expect(results.params().facilityId, 'facilityId of the search URL').toBe(room.facilityId);
    await expect(results.facilityRadio(room.facilityName), `facility filter ${room.facilityName} is selected`).toBeChecked();
    const names = await results.cardNames();
    await attach('TC8 search results', { url: page.url(), rooms: names });
    expect(names.length, 'the search results list rooms of the facility').toBeGreaterThan(0);
  });
});

