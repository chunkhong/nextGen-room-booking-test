# EVN-337 Desktop - [ABO] Checkout Page - Test Summary Report

- Environment: QA - ABO Portal `https://ngcom.qa.amway.co.jp/business/events/booking`
- Run date: 2026-10-20
- Automation script: `tests/NGCOM-EVN-337.spec.ts` (Playwright, project `chromium-ngcom`)
- Test room: Jaya Meeting Room (Pinnacle) / Pinnacle Petaling Jaya (paid equipment Monitor ¥200, Standing Mic ¥100; 30 minutes ¥1,100)
- Bug details: `bug-reports/EVN-337-bugs.md`

## 1. Result summary

**Pass 3 / Fail 5 / Skip 1 (9 in total)**

| # | Function | Test Scenario | Coverage | Result | Basis / related bug |
|---|---|---|---|---|---|
| 1 | Checkout Review | Review Booking And Order Details On Checkout Page | Positive | **Pass** | Automation passed. The free equipment part is Blocked (no free equipment data on QA); only paid equipment was checked |
| 2 | Hold Room | Reach Checkout Page And Hold Room | Positive | **Fail** | Automation (hold when the checkout page is reached) passed; the 30-minute hold was not waited for and is judged Fail from the probe (released after about 5 minutes). BUG-2 |
| 3 | Leave Checkout | Leave Checkout Page Will Not Release Room | Positive | **Fail** | Automation failed: no leave confirmation dialog. The hold right after leaving passed; the 30-minute hold was not waited for, judged Fail. BUG-1, BUG-2 |
| 4 | Terms And Condition | View Terms And Conditions From Checkout Page | Positive | **Fail** | Automation failed: clicking 「利用規約。」 does not open the terms and unchecks the consent. BUG-4 (unchecked by default is correct, BUG-3 was withdrawn) |
| 5 | Confirm and Pay | Place Order And Complete Payment Successfully | Positive | **Pass** | Automation passed (real payment) |
| 6 | Thank you page | Payment Success And Thank You Page | Positive | **Pass** | Automation passed. 予約ID / 注文ID match the checkout page |
| 7 | Thank you page | View Booking in Thank You Page | Positive | **Fail** | Automation failed: the Thank You page has no View Booking button. BUG-5 |
| 8 | Email | Email Received after success payment | Positive | **Fail** | Confirmed manually that no email arrived (skipped in the script). BUG-6 |
| 9 | Payment Failed | Place Order And Payment Failed | Positive | **Skip** | A failed payment cannot be simulated |

> TC2 shows as passed in the automation run, but the final result is Fail. The script has a "Final result: Fail" annotation with the reason (option B), also visible in the HTML report.

## 2. What each test covers

| # | Verified by the automation | Not covered / notes |
|---|---|---|
| 1 | room name, facility, image, capacity and layout tags; date and time, purpose, layout, notes, attendees, ticket prices, equipment names; payment method section and new card option; room amount, each equipment amount (API price), total = room + equipment | free equipment (no data on QA) |
| 2 | after the checkout page is reached: `GET /resources/{id}/slots` is `booked / bookable:false`; the slot cannot be selected when the dialog is opened again | the 30-minute hold (option B, not waited for) |
| 3 | whether a leave confirmation dialog appears after the back arrow; right after leaving: the slot is `booked` and cannot be selected in the dialog | the 30-minute hold (option B, not waited for) |
| 4 | 「利用規約」 unchecked by default, 「確認して支払う」 disabled before consent; whether clicking 「利用規約。」 opens the terms (new tab / same tab / dialog); whether the payment method, 利用規約 and marketing email checkbox are kept after coming back | — |
| 5 | choose a new card and click 設定する, accept the terms, check the marketing email, 確認して支払う; complete the payment on Veritrans; navigate to `/checkout/{id}/success` | — |
| 6 | Thank You page title, confirmation email notice, room name; 予約ID / 注文ID match the checkout page | — |
| 7 | the Thank You page has View Booking, clicking it opens the booking details with the same IDs | — |
| 8 | — (the script cannot read the mailbox) | manual check |
| 9 | — | cannot be simulated |

## 3. Commands and run results

| Run | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | no errors |
| No payment | `npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0` | TC1, TC2 passed; TC3, TC4 failed; TC5–9 skipped (1.8 minutes) |
| Payment (approved) | `$env:EVN337_ALLOW_PAYMENT = "1"; npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case [5-7]"` | TC5, TC6 passed; TC7 failed (1.3 minutes) |

- The payment tests are skipped by default and only run with `EVN337_ALLOW_PAYMENT=1` (each run creates 1 paid booking).
- After renaming, the test titles match the requirement Test Scenarios, so a single test can be run with e.g. `-g "Test Case 2"`.

## 4. Data created on QA

| Source | 予約ID | 注文ID | Date / slot | Status |
|---|---|---|---|---|
| Step 2 probe | V1792501538976 | 990027185 | 2026-12-19 14:00–15:00 | unpaid (released) |
| TC1 | V1792505839625 | 990027191 | 2026-12-19 14:00–15:00 | unpaid, released automatically |
| TC2 | V1792505859073 | 990027192 | 2026-12-21 14:00–15:00 | unpaid, released automatically |
| TC3 | V1792505875881 | 990027193 | 2026-12-23 14:00–15:00 | unpaid, released automatically |
| TC4 | V1792505898399 | 990027194 | 2026-12-25 14:00–15:00 | unpaid, released automatically |
| TC5–7 | **V1792507004946** | **990027195** | 2026-12-29 14:00–15:00 | **paid ¥2,500, kept on QA** |

All rooms are Jaya Meeting Room (Pinnacle). A paid booking is not released automatically; it can be cancelled in 「予約一覧」 if needed.

## 5. Manual checks / follow-ups

1. **BUG-2 (hold time)**: reproduce manually. Reach the checkout page, do nothing, and check at 10 minutes and at 30 minutes whether the slot still cannot be selected in the dialog.
2. ~~BUG-3 (default state of 利用規約)~~: unchecked by default was confirmed as correct; BUG-3 withdrawn.
3. **BUG-6 (email)**: set up a mailbox that can receive mail for the test account and verify TC8 again.
4. **TC1 free equipment**: after adding equipment with price 0 to the test room in Admin, the free part can be tested.
5. **TC9**: once a test card that is declined is available, it can be tested manually or automated.

## 6. Files

| File | Description |
|---|---|
| `tests/NGCOM-EVN-337.spec.ts` | 9 tests |
| `tests/pages/CheckoutPage.ts` | checkout page object |
| `tests/data/evn337.data.ts` | test data, texts, explanation of the final result of each test |
| `tests/helpers/checkoutPayment.ts` | payment steps (copied from `NGCOM-BookAndPay.spec.ts`, the original file is unchanged) |
| `bug-reports/EVN-337-bugs.md` | BUG-1 ~ BUG-6 (BUG-3 withdrawn) |
| `.env.example` | added `NGCOM_TEST_CARD_CVV`, `EVN337_ALLOW_PAYMENT` |
| `evn337-run.txt` / `evn337-pay-run.txt` | console logs of both runs |
| `test-results/NGCOM-EVN-337-*` | failure screenshots, videos and error context of TC3, TC4, TC7 |
