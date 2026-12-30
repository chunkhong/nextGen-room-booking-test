import { test, APIRequestContext, Browser } from '@playwright/test';
import { ROOM_DATA } from '../data/room.data';
import { firstLine } from './apiError';
import { cleanupLeftoverRooms, cleanupResources, reportCleanupNeeded } from './cleanup';
import { AdminSession, deactivateFixtureFacility, openAdmin } from './fixtureFacility';
import { API_BASE, API_HEADERS, CreatedData, getAllPages } from './room.helpers';

/** Cleanup of the data created by fixtureFacility.ts / fixtureRoom.ts. Nothing here throws. */

/** Rollback of a failed creation: rooms first, then the equipment they use */
export async function rollbackCreated(request: APIRequestContext, tag: string, created: CreatedData): Promise<void> {
  const items = [
    ...created.roomIds.map((id) => ({ path: `/resources/${id}`, label: `test room ${id}` })),
    ...(created.equipmentIds ?? []).map((id) => ({ path: `/equipment/${id}`, label: `test equipment ${id}` })),
  ];
  if (items.length) await cleanupResources(`${tag} rollback`, request, API_BASE, API_HEADERS, items);
}

/** Room created by a fixture with this label (AUTO-ROOM-{label}-...), in this run or an earlier one */
export function isFixtureRoom(roomName: string, label: string): boolean {
  return roomName.startsWith(`${ROOM_DATA.prefix}-${label}-`);
}

/**
 * afterAll: true when the last test of this worker failed. Playwright then runs the remaining tests / the retry in a
 * new worker, which runs beforeAll again: created rooms are kept for it instead of being rebuilt after every failure.
 * When the very last test of the file fails, the rooms stay until the next run, which reuses and then deletes them.
 */
export function workerMayRestart(): boolean {
  const info = test.info();
  return info.status !== info.expectedStatus;
}

/** afterAll: delete every room / equipment with this label, then set the test facilities back to inactive */
export async function cleanupFixture(
  browser: Browser,
  o: { tag: string; deleteLabel?: string; facilities?: { id: string; name: string }[]; authFile?: string }
): Promise<void> {
  if (!o.deleteLabel && !o.facilities?.length) return;
  let admin: AdminSession | undefined;
  try {
    admin = await openAdmin(browser, o.tag, o.authFile);
    const request = admin.context.request;
    if (o.deleteLabel) {
      await cleanupLeftoverRooms(o.tag, request, API_BASE, API_HEADERS, `${ROOM_DATA.prefix}-${o.deleteLabel}-`);
      const prefix = `${ROOM_DATA.prefix}-EQ-${o.deleteLabel}-`;
      const all = await getAllPages<{ equipmentId: string; name: string }>(request, '/equipment', 'equipment').catch((e) => {
        reportCleanupNeeded(o.tag, `test equipment ${prefix}* not checked: ${firstLine(e)}`);
        return [];
      });
      const ours = all.filter((e) => e.name.startsWith(prefix));
      if (ours.length) {
        await cleanupResources(`${o.tag} equipment`, request, API_BASE, API_HEADERS,
          ours.map((e) => ({ path: `/equipment/${e.equipmentId}`, label: `test equipment ${e.name}` })));
      }
    }
    for (const f of o.facilities ?? []) await deactivateFixtureFacility(request, o.tag, f);
  } catch (e) {
    const what = [o.deleteLabel && `rooms ${o.deleteLabel}`, ...(o.facilities ?? []).map((f) => f.name)].filter(Boolean).join(', ');
    reportCleanupNeeded(o.tag, `cleanup of ${what} not done: ${firstLine(e)}`);
  } finally {
    await admin?.context.close().catch(() => {});
  }
}
