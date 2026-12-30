# Admin Room Management - Bug Report (1.1 Admin Room Management)

- Environment: QA - Admin Portal `https://admin-qa.jp-preprod.amway.net/en-us/affiliate/booking?tab=rooms`
- API: `https://admin-qa.jp-preprod.amway.net/api/combookingas/v1`
- Found on: 2026-10-02
- Found by: Playwright automation `tests/Admin-Room-Management.spec.ts`, reproduced manually
- Browser: Chromium (automation) / manual steps

| # | Title | Test case | Severity (suggested) |
|---|---|---|---|
| BUG-1 | Photos uploaded when creating a Room are not saved | Test 3 | High |
| BUG-2 | The Room Layout chosen when creating a Room is not saved; the details page shows Theater | Test 10 | Medium |
| BUG-3 | Creating a Room fails: POST /resources returns 400 combookingas-validation-failed (every Facility) | every test that creates a Room | High (blocking) |

---

## BUG-3: A new Room cannot be saved (HTTP 400 combookingas-validation-failed)

**Title**: Add Room cannot be saved — POST /resources returns 400 "combookingas-validation-failed" for every facility

**Found on**: 2026-10-07 (from about 15:30; before about 15:20 on the same day the same steps still returned 201)

**Severity (suggested)**: High / blocking. Admin cannot create any Room, and every automated test that creates a Room is blocked.

### Steps to reproduce
1. Open Room Booking → Rooms → **Add New Room**
2. Fill in the required fields (Room Name, Description, Facility, Room Status, Room Type, Maximum Capacity, Square Footage, Room Layout, Cleaning & Maintenance Duration)
3. Add one Room Rate
4. Click **Save**

### Expected result
The Room is created (`POST /resources` returns 201) and appears in the Rooms list.

### Actual result
- `POST /resources` returns **400** and the page cannot save:
  ```json
  {"code":"combookingas-validation-failed","detail":"Request validation failed.","title":"Bad Request"}
  ```
- The response has **no** `subDetails`, so it is not known which field fails
- Same for the Facilities `PJ8 Tower` and `Amway PJ HQ`; the user could not save under several Facilities manually either

### Evidence (captured by the automation, 2026-10-07)
Request body sent by the page (same structure as the request that returned 201 on 10/2):
```json
{"type":"single-room","facilityId":"01a0efc2-f37f-73e1-9b17-8f537f09dd20","status":"active",
 "venue":{"name":{"en":"AUTO-ROOM-CMB-1791358529206-1"},"description":{"en":"Created by Playwright Room Management"},
          "remark":{"en":""},"floorArea":100,"images":[],"roomType":"meeting-room","layout":["Conference"]},
 "maximumCapacity":10,"features":[],"equipment":[],
 "ratePlans":[{"name":{"en":"Weekday"},"applies":{"type":"weekdays","days":["Mon","Tue","Wed","Thu","Fri"]},
               "startTime":"10:00","endTime":"21:00",
               "pricing":{"type":"base-plus-increment","baseDurationMinutes":0,"basePrice":0,"incrementMinutes":30,"incrementPrice":1000}}],
 "maintenanceWindowMinutes":30}
```
The request was replayed in the browser with the same headers, changing one field at a time (all still 400 validation-failed):
- replayed as is; ratePlans removed / emptied; ratePlans changed to baseDuration 30 / basePrice 1000
- layout removed, changed to `["Theater"]`; remark removed, remark not empty; images removed
- status removed, changed to `inactive`; maintenanceWindowMinutes changed to 60; roomType changed to other values; `ja` added to name / description

Only removing a required field returns a specific error (`combookingas-missing-required-field`, e.g. `venue.description is required`),
which shows that every required field is in the body, but the backend check of one of the **values** fails without a reason.

### Notes
- Earlier the same afternoon (while Admin-Combine-Room-Management Test 14 / 17 ran) the same UI steps still created Rooms,
  so a QA deployment or a validation rule change is suspected (not confirmed; Dev should check the deployments / backend logs around 15:20–15:30).
- Timestamps to find the backend logs: `2026-10-07T07:35:39.110Z`, `2026-10-07T08:04:27.564Z`.

---

## BUG-1: Photos uploaded when creating a Room are not saved

**Title**: Room photos uploaded on Add Room are not saved; images is empty after creation

**Test case**: 1.1 Admin Room Management - 3. Upload Room Photos Within Size Format And Count Limits

**Severity (suggested)**: High. Every photo of a new Room is lost without any error; the user has to upload them again on the Edit page.

### Preconditions
- Logged in to the Admin Portal with an Admin account
- 1~4 JPG / PNG images ready (under 5MB; the automation uses the size suggested by the page, 1002 x 400)

### Steps to reproduce
1. Open Room Booking → Rooms → **Add New Room**
2. Fill in the required fields: Room Name, Facility (e.g. `PJ8 Tower`), Room Type, Maximum Capacity, Square Footage, Room Layout, Cleaning & Maintenance Duration
3. Upload 1~4 photos in Room Thumbnail(s) and check that "Uploaded N/4 photos" and the thumbnails are shown
4. Add one Room Rate
5. Click **Save**
6. Open the details page of the Room, or check its thumbnail in the Rooms list

### Expected result
- The Room Thumbnail(s) of the details page show the uploaded photos, in upload order
- The thumbnail of the Room in the Rooms list is the first photo
- The `images` returned by `GET /resources/{id}` contain every uploaded photo

### Actual result
- The details page and the list only show the default "no image" placeholder
- `GET /resources/{id}` returns `"images": []`
- The save succeeds, with no error message on the page

### Comparison (the Edit page works)
- For **the same Room**, photos uploaded on the Edit page and saved are kept and shown on the details page
- The manually created Room `ji` behaves the same (confirmed by the user): the photos uploaded on creation were not saved; it only has images after uploading again through Edit
  - Backend data: `createdAt 2026-10-02T08:49:48Z`; the photos only appear with the update at `updatedAt 2026-10-02T09:09:47Z`

### Evidence (captured by the automation, 2026-10-02)
All Rooms below are automation test data and were cleaned up after the tests; the IDs are only for the developers to match the logs.

1. The frontend requests an upload address: `POST /public-uploads` → **201**, returns `uploadId = 01a0fce0-e911-778a-b788-8acdea76f632`
2. The browser uploads the photo to S3: `PUT https://combookingds-jpn-qa-booking.s3.ap-northeast-1.amazonaws.com/assets/combookingds/resource/01a0fce0-....jpg` → **200**
3. Save clicked: `POST /resources` → **201**; the request body **already contains** the photo:
   ```json
   "venue": {
     "name": { "en": "AUTO-ROOM-RM-1790948987022-1" },
     "floorArea": 100,
     "images": [{ "uploadId": "01a0fce0-e911-778a-b788-8acdea76f632" }],
     "roomType": "meeting-room",
     "layout": ["Conference"]
   }
   ```
4. Query after saving: `GET /resources/{id}` → `"images": []`
5. Comparison: after uploading a photo on the Edit page of the same Room and saving, `GET /resources/{id}` returns:
   ```json
   "images": [{ "uploadId": "01a0fce3-dd1a-7afc-b428-cd8922ad07f4",
                "imageUrl": "https://ngcom.qa.amway.co.jp/assets/combookingds/resource/01a0fce3-dd1a-7afc-b428-cd8922ad07f4.png" }]
   ```

Script causes ruled out: real-size images (1002 x 400), uploading one by one and confirming each S3 PUT returns 200, waiting for the uploads before saving; the result is the same each time.

### First analysis (to be confirmed by the developers)
- The photos reach S3 and the frontend submits the uploadId in `venue.images` of `POST /resources`, but after returning 201 the backend does not save the photos.
- Suspected: the backend create API does not handle `venue.images`; or frontend and backend disagree on the field position, i.e. images are put in different places for create and update.

### How the automation handles it
`Test 3` keeps failing and does not work around it; the failure message is `[system bug] 4 photos were uploaded when creating the Room (submitted to the backend), but 0 images are saved`. The HTML report attachment `create-room-images` compares "images submitted by the frontend" with "images saved by the backend".

---

## BUG-2: The Room Layout chosen when creating a Room is not saved; the details page shows Theater

**Title**: Room Layout selected on Add Room is not saved; Room Detail always shows "Theater"

**Test case**: 1.1 Admin Room Management - 10. View Existing Room Details (the same appears in the screenshots of Test 5)

**Severity (suggested)**: Medium. The Room Layout is wrong and misleads people booking about the layout of the room.

### Preconditions
- Logged in to the Admin Portal with an Admin account

### Steps to reproduce
1. Open Room Booking → Rooms → **Add New Room**
2. Fill in the required fields, with **Room Layout `Conference`**, and check that the dropdown shows Conference
3. Add one Room Rate and click **Save**
4. Click the Room in the Rooms list to open its details page

### Expected result
Room Details of the details page shows `Room Layout: Conference`

### Actual result
The details page shows `Room Layout: Theater` (same result on every run)

### Evidence (captured by the automation, 2026-10-02)
1. Before saving, the value of the Room Layout dropdown was confirmed as `Conference`
2. The `POST /resources` request body has `"venue": { ..., "layout": ["Conference"] }`, so the frontend submits the right value
3. Details page text after saving: `... Room Layout Theater Cleaning & Maintenance Duration 30 mins ...`
4. Additional observation: neither `GET /resources/{id}` nor `GET /resources/{id}/venues` returns a **layout field**. Suspected (to be confirmed): the backend does not save layout and the details page shows the default Theater.

### First analysis (to be confirmed by the developers)
The frontend submits the right value; the problem is in the backend save or read: the backend may not save `venue.layout`, or the read API does not return the field, so the frontend shows the default Theater.

### How the automation handles it
`Test 10` keeps failing and does not work around it. After the layout check fails, the other checks continue (room name, Facility, Room Type, description, equipment, Room Rate and read-only mode all pass); the failure message is `[system bug] the Room Layout chosen on creation is Conference, the details page shows a different Layout`.

---

## Appendix: commands to reproduce with the automation
```powershell
& C:\Users\User\nodejs\node.exe node_modules\@playwright\test\cli.js test tests/Admin-Room-Management.spec.ts --project=chromium-admin --no-deps --workers=1 --retries=0 --reporter=list,html -g "3. Upload Room Photos|10. View Existing"
```
After the run, open the screenshots, videos and attachments with `npx playwright show-report`.
