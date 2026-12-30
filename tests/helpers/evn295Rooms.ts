import { test, expect, APIRequestContext, Browser, BrowserContext, BrowserContextOptions, Page } from '@playwright/test';
import * as fs from 'fs';
import { ADMIN_AUTH_FILE } from '../../utils/adminAuth';
import { ngcomLoginAndNavigate } from '../../utils/ngcomLogin';
import { AboBasePage } from '../pages/AboBasePage';
import { FacilityApi } from './facilityApi';
import { API_HEADERS } from './roomRate';
import { API_BASE, API_HEADERS as ADMIN_API_HEADERS, CreatedData, RoomRef, createRoomViaUi, createCombinedRoomViaUi } from './room.helpers';
import { EVN295_DATA } from '../data/evn295.data';

/**
 * Test rooms of EVN-295 (Room Details Page), resolved once per worker. No room / facility ID is hard-coded.
 *
 * 1. ABO discovery (read-only, ABO session of the EVN-295 account): every active facility -> every active room
 *    (GET /facilities/{id}/resources). For each room GET /resources/{id} (+ /venues for description / remarks) must be 200.
 *    - Base Room: the single room with the most features (amenities), so TC1 / TC4 have the richest page.
 *    - Combined Room: the combined room with the most features.
 *    EVN295_BASE_ROOM_ID / EVN295_COMBINED_ROOM_ID force one room.
 * 2. Missing room type: Admin Portal with the session saved by admin.setup.ts (playwright/.auth/admin.json):
 *    - Base Room: created through the Add Room page (createRoomViaUi, same flow as Admin-Room-Management) in the
 *      first active facility, with a description, a permanent equipment (amenity) and an add-on (upgrade);
 *    - Combined Room: two base rooms of the same facility are created, then combined (createCombinedRoomViaUi,
 *      same flow as Admin-Combine-Room-Management).
 *    Created rooms are kept (they are reused by later runs, like the other fixtures) and the tests wait until ABO
 *    returns them.
 * 3. Admin session expired (needs Azure AD MFA): throws EVN295_DATA.mfaExpiredMessage.
 */

const TAG = 'EVN-295';

/** Room data read from the same APIs the Room Details page uses */
export interface Evn295Room {
  roomId: string;
  type: 'single-room' | 'combined-room';
  name: string;
  facilityId: string;
  facilityName: string;
  maximumCapacity: number;
  floorArea: number;
  roomTypeId: string;
  features: string[];
  /** add-ons shown under アップグレード・オプション */
  equipment: { equipmentId: string; name: string; price: number }[];
  images: string[];
  /** one entry per venue (a combined room has one venue per component room) */
  venues: { name: string; description: string; remark: string }[];
  /** how the room was found: existing ABO room / created by the Admin fallback */
  source: string;
}

export interface Evn295Rooms {
  base: Evn295Room;
  combined: Evn295Room;
}

interface ApiResource {
  resourceId: string;
  type: 'single-room' | 'combined-room';
  facilityId: string;
  roomTypeId?: string;
  facility?: { name: string };
  name: string;
  status: string;
  maximumCapacity: number;
  floorArea: number;
  features?: { name: string }[];
  equipment?: { equipmentId: string; name: string; price: number; status?: string }[];
  images?: { imageUrl: string }[];
}

async function getData<T>(request: APIRequestContext, origin: string, path: string): Promise<T> {
  const res = await request.get(`${origin}/api/combookingas/v1${path}`, { headers: API_HEADERS });
  if (!res.ok()) throw new Error(`GET ${path} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`);
  return (await res.json()).data as T;
}

/** Read one room the way the Room Details page does (GET /resources/{id} + /resources/{id}/venues) */
export async function readRoom(request: APIRequestContext, origin: string, roomId: string, source: string): Promise<Evn295Room> {
  const r = await getData<ApiResource>(request, origin, `/resources/${roomId}`);
  const v = await getData<{ venues: { name: string; description?: string; remark?: string }[] }>(request, origin, `/resources/${roomId}/venues`);
  return {
    roomId: r.resourceId,
    type: r.type,
    name: r.name,
    facilityId: r.facilityId,
    facilityName: r.facility?.name ?? '',
    maximumCapacity: r.maximumCapacity,
    floorArea: r.floorArea,
    roomTypeId: r.roomTypeId ?? '',
    features: (r.features ?? []).map((f) => f.name),
    equipment: (r.equipment ?? []).filter((e) => !e.status || e.status === 'active').map(({ equipmentId, name, price }) => ({ equipmentId, name, price })),
    images: (r.images ?? []).map((i) => i.imageUrl),
    venues: (v.venues ?? []).map((x) => ({ name: x.name, description: x.description ?? '', remark: x.remark ?? '' })),
    source,
  };
}

/** Name of a room type (GET /room-types, the list the page uses for the badge) */
export async function roomTypeName(request: APIRequestContext, origin: string, roomTypeId: string): Promise<string> {
  if (!roomTypeId) return '';
  const data = await getData<{ roomTypes: { roomTypeId: string; name: string }[] }>(request, origin, '/room-types');
  return data.roomTypes.find((t) => t.roomTypeId === roomTypeId)?.name ?? '';
}

/** Active rooms of one facility, the query the Related Rooms section sends (GET /resources?facilityId=) */
export async function facilityRoomNames(request: APIRequestContext, origin: string, facilityId: string): Promise<string[]> {
  const data = await getData<{ resources: { name: string }[] }>(request, origin, `/resources?facilityId=${facilityId}&status=active`);
  return (data.resources ?? []).map((r) => r.name);
}

/** ABO discovery: the readable room of the type with the most features (amenities); undefined when there is none */
async function discover(
  request: APIRequestContext,
  origin: string,
  type: Evn295Room['type'],
  log: Record<string, unknown>
): Promise<Evn295Room | undefined> {
  const forced = type === 'single-room' ? EVN295_DATA.baseRoomId : EVN295_DATA.combinedRoomId;
  if (forced) {
    const room = await readRoom(request, origin, forced, 'configured room (env)');
    if (room.type !== type) throw new Error(`Configured room ${forced} is a ${room.type}, expected ${type}`);
    return room;
  }
  const candidates: Evn295Room[] = [];
  const unreadable: string[] = [];
  for (const f of await new FacilityApi(request, origin).activeFacilities()) {
    const rooms = await getData<{ resources: ApiResource[] }>(request, origin, `/facilities/${f.facilityId}/resources?status=active&limit=50`)
      .then((d) => d.resources ?? [])
      .catch(() => [] as ApiResource[]);
    for (const r of rooms.filter((x) => x.type === type)) {
      const room = await readRoom(request, origin, r.resourceId, 'existing ABO room').catch((e: Error) => {
        unreadable.push(`${f.name} / ${r.name}: ${String(e).split('\n')[0].slice(0, 120)}`);
        return undefined;
      });
      if (room) candidates.push(room);
    }
  }
  log[`${type} candidates`] = candidates.map((c) => `${c.facilityName} / ${c.name}: ${c.features.length} features, ${c.equipment.length} add-ons`);
  if (unreadable.length) log[`${type} unreadable`] = unreadable;
  return candidates.sort((a, b) => b.features.length - a.features.length || b.equipment.length - a.equipment.length)[0];
}

function mfaExpired(detail: string): Error {
  return new Error(`${EVN295_DATA.mfaExpiredMessage} (${detail})`);
}

/** Admin page with the saved session; usable when GET /facilities returns JSON 200 without a redirect to the login page */
async function openAdmin(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  if (!fs.existsSync(ADMIN_AUTH_FILE)) throw mfaExpired(`no Admin session file ${ADMIN_AUTH_FILE}`);
  const context = await browser.newContext({ storageState: ADMIN_AUTH_FILE, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const res = await page.request.get(`${API_BASE}/facilities?limit=1`, { headers: ADMIN_API_HEADERS, maxRedirects: 0 }).catch((e) => e as Error);
  const text = res instanceof Error ? '' : await res.text().catch(() => '');
  if (res instanceof Error || !res.ok() || /<html|login\.microsoftonline/i.test(text)) {
    await context.close().catch(() => {});
    throw mfaExpired(res instanceof Error ? String(res).split('\n')[0] : `GET /facilities -> HTTP ${res.status()}`);
  }
  return { context, page };
}

/** One base room in the facility through the Admin Add Room page (amenity + upgrade included) */
function createBaseRoom(admin: Page, created: CreatedData, facilityName: string): Promise<RoomRef> {
  return createRoomViaUi(admin, created, {
    facilityName,
    nameLabel: EVN295_DATA.roomLabel,
    permanentEquipment: EVN295_DATA.fallbackAmenity,
    addOn: true,
    roomType: '', // first option: the Room Type list changes with the QA data
  });
}

/** Wait until ABO can read a room created in Admin (Admin changes reach ABO with a delay) */
async function waitForAbo(request: APIRequestContext, origin: string, roomId: string): Promise<Evn295Room> {
  let room: Evn295Room | undefined;
  await expect
    .poll(async () => !!(room = await readRoom(request, origin, roomId, 'created by the Admin fallback').catch(() => undefined)), {
      message: `ABO should return the room ${roomId} created in Admin`,
      timeout: EVN295_DATA.aboSyncTimeoutMs,
      intervals: [5000, 10000],
    })
    .toBe(true);
  return room!;
}


/** Resolve the Base Room and the Combined Room (see the file header) */
export async function resolveEvn295Rooms(browser: Browser, aboUse: BrowserContextOptions, bookingUrl: string): Promise<Evn295Rooms> {
  const origin = new URL(bookingUrl).origin;
  const log: Record<string, unknown> = {};
  const context = await browser.newContext(aboUse);
  let admin: { context: BrowserContext; page: Page } | undefined;
  try {
    const page = await context.newPage();
    await AboBasePage.dismissConsentOverlay(page);
    await ngcomLoginAndNavigate(page, bookingUrl, { credentials: { username: EVN295_DATA.username, password: EVN295_DATA.password } });

    // ---- 1. ABO discovery (read-only) ----
    let base = await discover(page.request, origin, 'single-room', log);
    let combined = await discover(page.request, origin, 'combined-room', log);

    // ---- 2. fallback: create the missing room type through Admin ----
    if (!base || !combined) {
      admin = await openAdmin(browser);
      const facilities = await new FacilityApi(page.request, origin).activeFacilities();
      if (!facilities.length) throw new Error('No active facility on ABO: the Admin fallback cannot create a room');
      const facilityName = facilities[0].name;
      const created: CreatedData = { roomIds: [], combinedIds: [] };
      if (!base) {
        const room = await createBaseRoom(admin.page, created, facilityName);
        log.baseCreated = `${room.name} (${room.id}) in ${facilityName}`;
        base = await waitForAbo(page.request, origin, room.id);
      }
      if (!combined) {
        // two base rooms of the same facility, then the combined room
        const first = await createBaseRoom(admin.page, created, facilityName);
        const second = await createBaseRoom(admin.page, created, facilityName);
        const room = await createCombinedRoomViaUi(admin.page, created, first, second);
        log.combinedCreated = `${room.name} (${room.id}) in ${facilityName}`;
        combined = await waitForAbo(page.request, origin, room.id);
      }
    }
    log.base = `${base.source}: ${base.facilityName} / ${base.name} (${base.roomId})`;
    log.combined = `${combined.source}: ${combined.facilityName} / ${combined.name} (${combined.roomId})`;
    return { base, combined };
  } finally {
    await test.info().attach('EVN-295 test rooms', { body: JSON.stringify(log, null, 2), contentType: 'text/plain' }).catch(() => {});
    console.log(`[${TAG}] test rooms: ${JSON.stringify({ base: log.base, combined: log.combined })}`);
    await admin?.context.close().catch(() => {});
    await context.close().catch(() => {});
  }
}

