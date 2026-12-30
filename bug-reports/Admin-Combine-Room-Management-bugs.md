# Admin Combine Room Management - Bug Report (EVN-281 / EVN-279)

## Summary

| # | Title | Test case | Severity (suggested) | Status |
|---|---|---|---|---|
| BUG-4 | Creating a Combined Room with Inactive returns 201, but it is saved as Active | Test 16 (original precondition) | Medium | Open |
| BUG-3 | A Combined Room cannot be saved after editing (HTTP 409 type-mismatch) | Test 12 | - | Withdrawn (script problem) |

> Numbering: BUG-3 is used by the withdrawn entry below. To avoid two BUG-3 entries in one file, the new issue is BUG-4.

BUG-1 (photos not saved) / BUG-2 (Room Layout not saved), both about creating a Room, are described in `bug-reports/Admin-Room-Management-bugs.md`.
They also appear in Test 8 / Test 1 of this module.

---

## BUG-4: Creating a Combined Room with Inactive returns 201, but it is saved as Active

**Title**: Creating a Combined Room with Room Status "Inactive" returns 201, but the room is stored as "active"

- Environment: QA - Admin Portal `https://admin-qa.jp-preprod.ngcom.amway.net/en-us/affiliate/booking?tab=rooms`
- API: `https://admin-qa.jp-preprod.ngcom.amway.net/api/combookingas/v1`
- Found on: 2026-10-19
- Found by: Playwright automation `tests/Admin-Combine-Room-Management.spec.ts` Test 16 (the original precondition, which chose Inactive on creation)

### Steps to reproduce
1. Open Room Booking → Rooms, click "..." on a single Room row → **Combine Room**
2. Click **+ Add Adjacent Room** and choose an adjacent room of the same Facility
3. In **Summary of Combined Rooms**, set **Room Status \*** to **Inactive** (the dropdown shows Inactive)
4. Add one Room Rate and click **Save**
5. Search the Combined Room in the Rooms list, or call `GET /resources/{id}` to check the status

### Expected result
- The Combined Room is saved as Inactive
- `GET /resources/{id}` returns `"status":"inactive"`, and the list shows Inactive

### Actual result
- `POST /resources` returns **HTTP 201**, with `"status":"inactive"` in the request body
- `GET /resources/{id}` right after saving returns **`"status":"active"`**
- So the frontend submits Inactive correctly and the API reports success, but the backend saves Active (the chosen status is ignored)

### Evidence (captured by the automation, 2026-10-19)
Create request sent by the page (excerpt):
```json
{"type":"combined-room","facilityId":"01a0efc2-f37f-73e1-9b17-8f537f09dd20",
 "name":{"en":"AUTO-ROOM-CMB-1792403007373-7 + AUTO-ROOM-CMB-1792403022068-8"},
 "status":"inactive",
 "venueIds":["01a1538b-9ed3-7a39-9089-cb481ba48d51","01a1538b-ca1a-7922-ad11-ff4efedd4376"], ...}
```
- Response: HTTP 201
- Following `GET /resources/{id}`: `"status":"active"`
- Automation assertion:
  ```
  Expected: "inactive"
  Received: "active"
  ```

### Notes
- Deactivating an existing Combined Room through the list "..." → **Deactivate** works (Test 17 passes); the problem only happens when the status is set **on creation**.
- Similar to BUG-2 (Room Layout not saved when creating a Room): in both cases "a value submitted on creation is ignored and the default is saved". It may be the same kind of backend problem; checking both together is recommended.

### How the automation handles it
Test 16 verifies **Activate**. So that it is not blocked by this bug, its precondition now creates the Combined Room with the defaults (Active),
deactivates it through the list "..." → Deactivate, and then tests Activate.
No test currently covers "choose Inactive on creation"; once this bug is fixed, adding a test that checks the status chosen on creation is saved is recommended.

---

## BUG-3 (withdrawn, 2026-10-07)

Original title: A Combined Room cannot be saved after editing (HTTP 409 type-mismatch)

**Reason for withdrawal: not a system bug, a problem of the automation script.**

- Automation Test 12 did not click Edit on the details page; it opened the single-Room edit page `/rooms/edit/{id}` directly.
  Saving a Combined Room there makes the frontend submit it as `single-room`, and the backend 409 is the expected type check.
- The user verified it manually on QA (with an existing Combined Room): clicking Edit (top right) on the details page "Combined Room Management"
  opens the combined room edit page `/rooms/combine/edit/{id}`, and changing and saving works without a 409.
- Test 12 was fixed: it now clicks Edit on the details page, opens `/rooms/combine/edit/{id}`, then removes the equipment and saves.
