# EVN-337 Desktop - [ABO] Checkout Page - Bug Report

## Summary

| # | Title | Test case | Severity (suggested) | Status |
|---|---|---|---|---|
| BUG-1 | The back arrow on the checkout page leaves at once, with no leave confirmation | TC3 | Low | Open |
| BUG-2 | The room hold is released about 5 minutes after reaching the checkout page (requirement: 30 minutes) | TC2 / TC3 | **High** | Open |
| BUG-3 | ~~「利用規約に同意します」 is unchecked by default, unlike the design~~ | TC4 | - | **Withdrawn** (unchecked by default is correct) |
| BUG-4 | Clicking 「利用規約。」 does not open the terms; it only toggles the consent checkbox | TC4 | Medium | Open |
| BUG-5 | The Thank You page has no 「View Booking」 button | TC7 | Medium | Open |
| BUG-6 | No booking confirmation email after a successful payment (the test account email looks like `...@example.com`) | TC8 | Medium | Open |

- Environment: QA - ABO Portal `https://ngcom.qa.amway.co.jp/business/events/booking`
- API: `https://ngcom.qa.amway.co.jp/api/combookingas/v1`
- Found on: 2026-10-20
- Test room: Jaya Meeting Room (Pinnacle) / Pinnacle Petaling Jaya (`019ff98a-0dc1-74cc-bfcd-069e746d1f10`)
- Found by: Playwright automation `tests/NGCOM-EVN-337.spec.ts`, and the step 2 probe of the checkout page

---

## BUG-1: The back arrow on the checkout page leaves at once, with no leave confirmation

**Title**: Back arrow on the Checkout page leaves immediately without a leave confirmation

### Steps to reproduce
1. Room detail page → **部屋を予約** → choose a slot → fill in Step 2 → **チェックアウト**
2. On the checkout page, click the back arrow at the top left of the header (`back-button-test-id`)

### Expected result
- A leave confirmation dialog appears, and the checkout page is only left after the ABO confirms (requirement TC3: "clicks the Back Arrow on the Checkout page and **confirms leaving**")

### Actual result
- It navigates to `/business/events/booking` at once, with no confirmation
- The browser back button also leaves directly, with no confirmation

### Evidence
- Automation assertion (TC3):
  ```
  Error: A leave confirmation should appear after the back arrow (QA leaves at once)
  Expected: true
  Received: false
  ```
- Screenshot / video: `test-results/NGCOM-EVN-337-EVN-337-ABO--a4ee6-k-arrow-keeps-the-room-held-chromium-ngcom/`

---

## BUG-2: The room hold is released about 5 minutes after reaching the checkout page (requirement: 30 minutes)

**Title**: The room hold is released about 5 minutes after reaching the Checkout page (requirement: 30 minutes)

### Steps to reproduce
1. Room detail page → **部屋を予約** → choose 2026-12-19 14:00–15:00 → fill in Step 2 → **チェックアウト**
2. On the checkout page, check the status of both slots with `GET /resources/{id}/slots?date=2026-12-19`
3. Do not pay; check again after about 5 minutes

### Expected result
- After reaching the checkout page the slot is held for 30 minutes (requirement TC2); after leaving the checkout page it is still held for 30 minutes (requirement TC3)

### Actual result
| Time (JST) | Action | Status of the 14:00 / 14:30 slots |
|---|---|---|
| 22:05:38 | checkout page reached (`POST /bookings` 201, booking `pending`) | `booked / bookable:false` |
| about 22:06 | still on the checkout page | `booked / bookable:false` |
| about 22:09–22:10 | checkout page left (browser back, back arrow) | — |
| **22:10:52** | checked again | **`free / bookable:true`** |

- The booking itself is still `bookStatus: "pending"`, but the slot can already be booked by others
- During the probe the script blocked every non-GET request, so the release was **not** triggered by a write from the test browser

### Notes
- It is not clear yet whether the hold itself is shorter than 30 minutes or whether leaving the checkout page releases it.
- In automation TC2 / TC3 the slots are `booked` when checked **right after** reaching and leaving the checkout page (assertions pass). So the problem is the **duration** of the hold.
- As agreed (option B), the automation **does not wait 30 minutes**. The final result of TC2 / TC3 is **Fail**, based on the probe above.
- The API returns no hold expiry field (neither `GET /bookings/{id}` nor `/booking-sessions`), so the script cannot assert "30 minutes".
- Booking involved: 予約ID V1792501538976 / 注文ID 990027185 (step 2 probe)

---

## BUG-3 (withdrawn, 2026-10-20)

Original title: 「利用規約に同意します」 is unchecked by default, unlike the design

### Reason for withdrawal
- Confirmed: 「利用規約に同意します」 **unchecked by default is the correct** behaviour; the checked state in the design screenshot is not the expectation.
- The number is kept and not reused, to avoid confusion where BUG-4 ~ BUG-6 are already referenced.

### How the automation handles it
- TC4 now asserts it is **unchecked** by default and that 「確認して支払う」 is disabled before consent (normal assertions, no `expect.soft` any more).
- TC4 still fails because of BUG-4.

---

## BUG-4: Clicking 「利用規約。」 does not open the terms; it only toggles the consent checkbox

**Title**: Clicking "利用規約。" does not open the terms and conditions; it only toggles the agree checkbox

### Steps to reproduce
1. Reach the checkout page from the dialog and check 「利用規約に同意します」
2. Click the text 「利用規約。」 (`checkout-terms-link`)

### Expected result
- The terms open (new tab, same page or dialog); the ABO reads them and comes back, and no checkout information is lost (requirement TC4)

### Actual result
- No terms open: no new tab, no dialog, the URL does not change
- 「利用規約。」 is a `<span>` inside the checkbox `<label>` (pointer cursor, but no `href`); clicking it only toggles the checkbox
- Result: the checked consent is **cleared** (true → false). The payment method (new card) and the marketing email checkbox stay the same

### Evidence
- Page structure (probe):
  ```html
  <label for="checkbox-checkout-terms-..."><span class="label_oLALe">
    <span class="booking-checkout-page__terms-link_ZGJx8" data-testid="checkout-terms-link">利用規約。</span>に同意します
  </span></label>
  ```
- Automation assertion (TC4):
  ```
  Error: Clicking 利用規約 should open the terms (QA: it only toggles the checkbox)
  Expected: true
  Received: false

  Error: expect(received).toEqual(expected)
  - "terms": true,
  + "terms": false,
  ```
- Screenshot / video: `test-results/NGCOM-EVN-337-EVN-337-ABO--9fa99-e-checkout-entries-are-kept-chromium-ngcom/`

### Suggested fix
- Make 「利用規約。」 a real link (outside the label, or stop the event from reaching the checkbox) that opens the terms in a new tab or a dialog

---

## BUG-5: The Thank You page has no 「View Booking」 button

**Title**: The Thank You page has no "View Booking" button

### Steps to reproduce
1. Complete the checkout and pay successfully (Veritrans test card)
2. The page goes to the Thank You page `/business/events/booking/checkout/{orderId}/success`

### Expected result
- The Thank You page has a 「View Booking」 button that opens the details page of the booking (requirement TC7)

### Actual result
- `<main>` of the Thank You page only has: the title 「ありがとうございます！」, the confirmation email notice, 予約概要 and 注文概要; **no button or link at all**

### Evidence
- Thank You page structure (automation snapshot, excerpt):
  ```yaml
  - main:
    - heading "ありがとうございます！" [level=1]
    - paragraph: ご予約の確認メールをお客様のメールアドレスに送信しました。
    - heading "予約概要" [level=2]
    - text: "予約ID: V1792507004946"
    - heading "Jaya Meeting Room (Pinnacle)" [level=3]
    - heading "注文概要" [level=2]
    - text: "注文ID: 990027195"
    - text: ... 合計 ￥2,500
    - img "Plaza"            # the common helpdesk / footer of the page follows
  ```
- Automation assertion (TC7):
  ```
  Error: Thank You page should have a View Booking button
  Expected: visible
  Error: element(s) not found
  ```
- Screenshot: `test-results/NGCOM-EVN-337-EVN-337-ABO--02762-g-opens-the-booking-details-chromium-ngcom/test-failed-1.png`
- Booking involved: 予約ID V1792507004946 / 注文ID 990027195 (paid)

---

## BUG-6: No booking confirmation email after a successful payment

**Title**: No booking confirmation e-mail is received after a successful payment

### Steps to reproduce
1. Complete the checkout and pay successfully (予約ID V1792507004946 / 注文ID 990027195, around 2026-10-20 22:36)
2. The Thank You page shows 「ご予約の確認メールをお客様のメールアドレスに送信しました。」
3. Check the mailbox of the test account

### Expected result
- A booking confirmation email arrives (requirement TC8)

### Actual result
- No booking confirmation email arrived (confirmed manually)

### Clues
- In the body of the `POST /compaymentas/v1/applicable-payment-method-providers` request sent when the checkout page loads, the test account email is an address like **`...@example.com`** (the full address is omitted in this report).
- `example.com` is a reserved domain and mail cannot be delivered to it. If the confirmation email is sent to this address too, it can never arrive.
- Suggestion: confirm where the recipient address of the confirmation email comes from; on QA, set a mailbox that can receive mail for the test account and verify again. If mail arrives with a real address, it is a test data problem, not a product bug.

### How the automation handles it
- The script cannot read the mailbox: TC8 uses `test.skip` in the script, with the annotation "Final result: Fail (manual)". The final result is **Fail**, from the manual check.

---

## Not bugs

| Item | Explanation |
|---|---|
| TC1 free equipment | No room in use on QA has equipment with price 0 (15 facilities checked on 2026-10-20). TC1 only checked paid equipment; the free part is **Blocked** (no test data) |
| TC9 payment failure | Cannot be simulated: the payment is done in the third-party Veritrans iframe; when a failure is simulated on our `payment-details` API, the real charge has already happened; and there is no test card that is declined. The result is **Skip** |
