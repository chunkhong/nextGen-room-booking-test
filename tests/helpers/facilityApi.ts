import { APIRequestContext } from '@playwright/test';
import { randomUUID } from 'crypto';
import { API_HEADERS } from './roomRate';
import { ApiError } from './apiError';

/**
 * Facility data for EVN-392 (Facility Detail Page).
 * Read endpoints confirmed from the requests the ABO Facility Detail page sends (2026-10):
 *   GET /facilities/{facilityId}
 *   GET /resources?facilityId={id}&status=active                    (rooms shown in the 部屋 section)
 *   GET /facilities?status=active&limit=100                         (facility list, ABO and Admin, 2026-11-19)
 * Write endpoints (AdminFacilityApi, Admin session only) were captured from the Admin Portal UI on 2026-11-19
 * with every request aborted (nothing was sent), see AdminFacilityApi.
 */

export interface ApiFacility {
  facilityId: string;
  name: string;
  description: string;
  contactNo: string;
  address: { line1: string; line2?: string; city: string; state: string; postalCode: string; country: string };
  /** e.g. [{ days: ['Mon', ...], startTime: '08:00', endTime: '23:00' }] */
  operationHours: { days: string[]; startTime: string; endTime: string }[];
  images: { uploadId: string; imageUrl: string }[];
  /** "lat,lng" or "" when no map is set */
  facilityMap: string;
  status: string;
}

export interface ApiFacilityRoom {
  resourceId: string;
  name: string;
  type: string;
  maximumCapacity: number;
  facility?: { name: string };
  /** Missing when the room has no Room Type in Admin */
  roomTypeId?: string;
}

/**
 * API day code -> label used in the 営業時間 rows (confirmed: 月 火 水 木 金 土 日, Monday first, then 祝 = public holiday).
 * The API code of "Holiday" in the Admin Operating Hours is "Hol" (QA 2026-12-22).
 */
export const DAY_LABEL: Readonly<Record<string, string>> = {
  Mon: '月',
  Tue: '火',
  Wed: '水',
  Thu: '木',
  Fri: '金',
  Sat: '土',
  Sun: '日',
  Hol: '祝',
};

export class FacilityApi {
  private readonly base: string;

  constructor(private readonly request: APIRequestContext, origin: string) {
    this.base = `${origin}/api/combookingas/v1`;
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await this.request.get(`${this.base}${path}`, { headers: API_HEADERS });
    if (!res.ok()) throw new ApiError(`GET ${path} failed: HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`, res.status());
    return (await res.json()).data as T;
  }

  async facility(facilityId: string): Promise<ApiFacility> {
    return this.getJson<ApiFacility>(`/facilities/${facilityId}`);
  }

  /** Active facilities, in the order the API returns them (ABO only shows active ones) */
  async activeFacilities(): Promise<ApiFacility[]> {
    const data = await this.getJson<{ facilities: ApiFacility[] }>('/facilities?status=active&limit=100');
    return (data.facilities ?? []).filter((f) => f.status === 'active');
  }

  /** HTTP status of GET /facilities/{id} (200 once ABO can see the facility) */
  async facilityStatus(facilityId: string): Promise<number> {
    return (await this.request.get(`${this.base}/facilities/${facilityId}`, { headers: API_HEADERS })).status();
  }

  /**
   * Active rooms of the facility, every type (same query the page uses). The page no longer sends type=single-room:
   * combined rooms are shown in the 部屋 section too (QA 2026-12-22).
   */
  async rooms(facilityId: string): Promise<ApiFacilityRoom[]> {
    const data = await this.getJson<{ resources: ApiFacilityRoom[] }>(`/resources?facilityId=${facilityId}&status=active`);
    return data.resources ?? [];
  }
}

/** Expected 営業時間 rows in display order, e.g. [{ day: '月', hours: '08:00 – 23:00' }] */
export function expectedHours(facility: ApiFacility): { day: string; hours: string }[] {
  const rows: { day: string; hours: string }[] = [];
  for (const code of Object.keys(DAY_LABEL)) {
    for (const h of facility.operationHours ?? []) {
      if (h.days.includes(code)) rows.push({ day: DAY_LABEL[code], hours: `${h.startTime} – ${h.endTime}` });
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Admin write access (test data only)
// ---------------------------------------------------------------------------

/** Business headers the Admin Portal frontend sends (not credentials; auth comes from the Admin storageState cookies) */
const ADMIN_HEADERS = { ...API_HEADERS, 'accept-language': 'en-us' };

/** Input of a test facility. Text fields are sent as { en: ... }, the shape the Admin Add Facility page sends. */
export interface NewFacility {
  name: string;
  description: string;
  /** e.g. "+81 312345678" */
  contactNo: string;
  address: { line1: string; city: string; state: string; postalCode: string; country: string };
  operationHours: { days: string[]; startTime: string; endTime: string }[];
  /** "lat, lng" */
  facilityMap: string;
}

export type CreateFacilityResult =
  | { ok: true; facilityId: string }
  /** noPermission: the session cannot create data (401 / 403, or redirected to a login page) */
  | { ok: false; noPermission: boolean; detail: string };

/**
 * Admin facility API, used only to create / retire EVN-392 test data.
 * Requests confirmed from the Admin Portal UI on 2026-11-19 (captured with every request aborted, nothing was sent):
 *   POST  /facilities        body = NewFacility with { en } text fields, header x-idempotency-key; 201 -> data.facilityId
 *   PATCH /facilities/{id}   body = { version, status }   (Activate / Deactivate in the listing "..." menu)
 *   DELETE /facilities/{id}  not supported by the QA backend (404, see tests/data/evn64.data.ts): tried, then deactivated
 */
export class AdminFacilityApi {
  private readonly base: string;

  constructor(private readonly request: APIRequestContext, adminOrigin: string) {
    this.base = `${adminOrigin}/api/combookingas/v1`;
  }

  async create(f: NewFacility): Promise<CreateFacilityResult> {
    const en = (text: string) => ({ en: text });
    const res = await this.request.post(`${this.base}/facilities`, {
      headers: { ...ADMIN_HEADERS, 'content-type': 'application/json', 'x-idempotency-key': randomUUID() },
      data: {
        name: en(f.name),
        description: en(f.description),
        contactNo: en(f.contactNo),
        address: {
          line1: en(f.address.line1),
          city: en(f.address.city),
          state: en(f.address.state),
          postalCode: f.address.postalCode,
          country: f.address.country,
        },
        status: 'active',
        images: [],
        operationHours: f.operationHours,
        facilityMap: f.facilityMap,
      },
      maxRedirects: 0,
    });
    const text = await res.text().catch(() => '');
    const detail = `POST /facilities -> HTTP ${res.status()} ${text.slice(0, 300)}`;
    const facilityId: string | undefined = /"facilityId"\s*:\s*"([^"]+)"/.exec(text)?.[1];
    if (res.ok() && facilityId) return { ok: true, facilityId };
    // 401 / 403, or a redirect / HTML page instead of JSON = the session has no Admin access
    const isLoginPage = (res.status() >= 300 && res.status() < 400) || /<html|login\.microsoftonline/i.test(text);
    return { ok: false, noPermission: res.status() === 401 || res.status() === 403 || isLoginPage, detail };
  }

  async status(facilityId: string): Promise<{ http: number; status?: string; version?: string }> {
    const res = await this.request.get(`${this.base}/facilities/${facilityId}`, { headers: ADMIN_HEADERS });
    if (!res.ok()) return { http: res.status() };
    const data = (await res.json()).data ?? {};
    return { http: res.status(), status: data.status, version: data.version };
  }

  /**
   * Facility with exactly this name (any status); undefined only when the list was read and does not contain it.
   * Throws when the list cannot be read (5xx, no access, not JSON), so a failed lookup never leads to a new facility.
   */
  async findByName(name: string): Promise<{ facilityId: string; status: string } | undefined> {
    const res = await this.request.get(`${this.base}/facilities?name=${encodeURIComponent(name)}&limit=100`, {
      headers: ADMIN_HEADERS,
      maxRedirects: 0,
    });
    if (!res.ok()) throw new ApiError(`Admin GET /facilities?name=${name} failed: HTTP ${res.status()} ${(await res.text().catch(() => '')).slice(0, 200)}`, res.status());
    const body = await res.json().catch(() => undefined);
    if (!body?.data) throw new Error(`Admin GET /facilities?name=${name}: HTTP ${res.status()} without facility data`);
    const list: { facilityId: string; name: string; status: string }[] = body.data.facilities ?? [];
    return list.find((f) => f.name === name);
  }

  /** PATCH { version, status } (same request as Activate / Deactivate in the Admin listing) */
  async setStatus(facilityId: string, status: 'active' | 'inactive'): Promise<{ ok: boolean; noPermission: boolean; detail: string }> {
    const current = await this.status(facilityId);
    const res = await this.request.patch(`${this.base}/facilities/${facilityId}`, {
      headers: { ...ADMIN_HEADERS, 'content-type': 'application/json', 'x-idempotency-key': randomUUID() },
      data: { version: current.version, status },
      maxRedirects: 0,
    });
    const text = await res.text().catch(() => '');
    const after = await this.status(facilityId);
    return {
      ok: after.status === status,
      noPermission: res.status() === 401 || res.status() === 403 || (res.status() >= 300 && res.status() < 400) || /<html/i.test(text),
      detail: `PATCH status=${status} -> HTTP ${res.status()} ${text.slice(0, 200)}; now "${after.status ?? after.http}"`,
    };
  }

  /**
   * Remove a facility created by the test: DELETE first (gone = GET 404), otherwise PATCH it to inactive so ABO no
   * longer shows it. Returns a readable outcome; never throws.
   */
  async retire(facilityId: string): Promise<{ ok: boolean; detail: string }> {
    try {
      const del = await this.request.delete(`${this.base}/facilities/${facilityId}`, {
        headers: { ...ADMIN_HEADERS, 'x-idempotency-key': randomUUID() },
      });
      const after = await this.status(facilityId);
      if (after.http === 404) return { ok: true, detail: `deleted (DELETE -> HTTP ${del.status()}, GET -> 404)` };
      if (after.status === 'inactive') return { ok: true, detail: `already inactive (DELETE -> HTTP ${del.status()})` };
      const patch = await this.request.patch(`${this.base}/facilities/${facilityId}`, {
        headers: { ...ADMIN_HEADERS, 'content-type': 'application/json', 'x-idempotency-key': randomUUID() },
        data: { version: after.version, status: 'inactive' },
      });
      const final = await this.status(facilityId);
      if (final.status === 'inactive') {
        return { ok: true, detail: `DELETE not supported (HTTP ${del.status()}), deactivated instead (PATCH -> HTTP ${patch.status()}); the record stays in QA` };
      }
      return {
        ok: false,
        detail: `DELETE -> HTTP ${del.status()}, PATCH inactive -> HTTP ${patch.status()} ${(await patch.text().catch(() => '')).slice(0, 200)}; status is "${final.status ?? final.http}"`,
      };
    } catch (e) {
      return { ok: false, detail: `cleanup threw: ${String(e).slice(0, 300)}` };
    }
  }
}
