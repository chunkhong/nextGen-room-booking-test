# ABO Payment Module - Automation Report (TC1–TC31, without TC7)

- Environment: Amway Japan QA - ABO Portal `https://ngcom.qa.amway.co.jp/business/events/booking` (Production was not accessed)
- Run dates: 2026-11-03 ~ 2026-11-04
- Automation script: `tests/NGCOM-EVN-PAYMENT.spec.ts` (project `chromium-ngcom`, reuses the `ngcom-setup` login state)
- Test room: Jaya Meeting Room (Pinnacle), ¥1,100 / 30 minutes
- Test cards (only stored in `.env`): Low Risk = saved card of the account VISA `**11`; Medium Risk 1 / 2 = entered with 「Use Another Card」
- Bug details: `bug-reports/ABO-Payment-bugs.md`

## 1. Overall figures

| Item | Count |
|---|---|
| Original test cases | 30 (TC7 is not in the manual test table and was deleted; numbers are kept, not renumbered) |
| Playwright tests created | 30 (confirmed with `--list`, nothing missing or duplicated) |
| Passed | 15 |
| Failed | 12 (TC14 / TC18 are agreed Fail results; TC24 special characters are not blocked; the other 9 are product issues, 7 of them PAY-BUG-1) |
| Skipped / Blocked | 3 (TC15 / TC16 / TC19) |

> The three stages separately: **all 30 TCs are written**; **25 are actually run on QA** (TC14 / TC15 / TC16 / TC18 / TC19 are not run); **15 Passed**.
> Playwright has no Blocked status: the 3 Blocked tests show as skipped in the report, with a `BLOCKED` annotation giving the reason. TC14 / TC18 show as failed in the report, with a `Final result: Fail` annotation.
> Adjusted to the manual test table on 2026-12-08: TC7 deleted; TC18 changed to Fail (Unable to test); TC24 changed to Fail (special characters are not blocked).

## 2. Result of each test case

| TC | Test Case | Type | Status | Remark |
|---|---|---|---|---|
| TC1 | View Available Payment Methods | Positive | **Passed** | The API returns CREDIT_DEBIT_CARD, JP_AJ_GUARANTEE (not available, ERR_ACTIVE_ORDER); the page matches the API |
| TC2 | Select Payment Method And Display Form | Positive | **Passed** | Both card options switch correctly and show their notice and 設定する |
| TC3 | Retain Selected Payment Method | Positive | **Passed** | After leaving and coming back, 「新しいカードで支払う」 is kept |
| TC4 | Prevent Proceeding Without Payment Method | Positive | **Passed** | Without a method 「確認して支払う」 is disabled, no place-order request |
| TC5 | Payment Gateway Unavailable | Positive | **Failed** | No error message within 60 seconds when the gateway fails (PAY-BUG-2); nothing charged, another method can be chosen |
| TC6 | Payment Method Loading Failure | Positive | **Passed** | When the API returns 500, an error state and Retry are shown and payment is not possible |
| TC8 | Switch Method Before Confirming | Positive | **Passed** | No state of the previous method is left |
| TC9 | Switch Method After Gateway Redirect | Negative | **Failed** | Goes to the cart `/checkout` (PAY-BUG-1). EVN-569 |
| TC10 | Retry With New Method After Failure | Not specified | **Failed** | Paying again goes to `/checkout` (PAY-BUG-1) |
| TC11 | Complete Payment With Valid Card | Positive | **Passed** | payStatus = paid (cancelled and refunded afterwards) |
| TC12 | Reject Invalid Card Number | Negative | **Passed** | 「Invalid card number」 is shown, the confirmation page cannot be reached |
| TC13 | Reject Expired Card | Negative | **Failed** | 01/20 is not blocked, the confirmation page can be reached; it fails in the end, nothing charged (PAY-BUG-4). EVN-569 |
| TC14 | Block An Unsupported Card Type | Negative | **Fail** | Mark as fail as current QA environment did not process if expired, only payment did not pass. Need to confirm in UAT (not run on QA, the script records Fail directly) |
| TC15 | Handle A Card Decline Caused By An Incorrect CVV | Negative | **Blocked** | Not able to verify in QA, as we are using test data, any CVV will pass. A test card declined for a wrong CVV is needed |
| TC16 | Insufficient Funds Failure | Negative | **Blocked** | No insufficient-funds test card |
| TC17 | Card Blocked / Flagged By Bank | Negative | **Passed** | Generic message, no card data exposed, nothing charged |
| TC18 | Missing / Expired Verification | Not specified | **Fail** | Unable to test: a missing / expired verification code cannot be produced on QA (the 3-D Secure page is a dummy page with only an OK button). Not run on QA, the script records Fail directly |
| TC19 | Session About To Expire | Not specified | **Blocked** | A session about to expire cannot be produced on QA |
| TC20 | Prevent Duplicate Submission | Positive | **Passed** | 3 quick clicks: 1 gateway request, 1 successful transaction |
| TC21 | Same Order In Two Sessions | Positive | **Passed** | The second session shows 「支払い処理を実行中です」, 1 successful transaction |
| TC22 | Required Fields Empty | Positive | **Passed** | With any field empty the confirmation page cannot be reached |
| TC23 | Invalid Characters In Numeric Fields | Negative | **Passed** | Letters and symbols typed into card number / expiry / CVV one at a time and submitted: all three are blocked; the card number shows 「Invalid card number」, expiry / CVV are shown in red (no text); the confirmation page is not reached, no payment |
| TC24 | Cardholder Name Validation | Negative | **Fail** | The length limit works (maxlength 45, 60 characters typed, 45 kept); but the special characters `<>!@#$%` are accepted as typed with no error message and are not blocked (controlled by the Payment Team) |
| TC25 | Order Already Settled Elsewhere | Negative | **Passed** | Paying again: place-order returns 500 and is rejected, still 1 successful transaction |
| TC26 | Cancelled / Voided Order | Not specified | **Passed** | After paying and cancelling in another session, paying again on the original page: place-order returns 500 and is rejected, no new successful transaction (the payment was cancelled and refunded) |
| TC27 | Failure Reason On Retry Page | Negative | **Failed** | After the failure, 「支払いを再試行」 → 「確認して支払う」 goes to the cart `/checkout` instead of the retry payment page (PAY-BUG-1); the original failure reason is not shown; the API `latestTxnFailureReason` is empty. EVN-569 |
| TC28 | Retry With Same Method | Positive | **Failed** | Goes to `/checkout` (PAY-BUG-1). EVN-569 |
| TC29 | Retry With Different Method | Positive | **Failed** | Goes to `/checkout` (PAY-BUG-1). EVN-569 |
| TC30 | Retry Of Order Paid Elsewhere | Negative | **Failed** | The precondition goes to `/checkout` (PAY-BUG-1), the scenario cannot be reached. EVN-569 |
| TC31 | No Duplicate Records After Retries | Not specified | **Failed** | The second payment already goes to `/checkout` (PAY-BUG-1) |


## 3. File change report

| File | New / changed | Reason |
|---|---|---|
| `tests/NGCOM-EVN-PAYMENT.spec.ts` | New | 31 independent Playwright tests |
| `tests/data/payment.data.ts` | New | original TC metadata, page texts, Blocked reasons; card data is only read from `.env` |
| `tests/pages/VeritransPopPage.ts` | New (POM) | Veritrans payment popup |
| `tests/helpers/paymentFlow.ts` | New | payment flow / payment record API / cleanup. Reuses CheckoutPage, BookingPage, RoomDetailPage, RoomRateApi, BookingDetailApi, cancelOwnBooking, findOwnBookingId |
| `bug-reports/ABO-Payment-bugs.md` | New | bug report |
| `bug-reports/ABO-Payment-test-summary.md` | New | this report |
| `utils/ngcomLogin.ts` | **Changed (shared helper)** | The button of the QA not-logged-in page changed to the Japanese 「ログイン」 and the old code could not log in. Only one more button name is matched; other modules were not regression-tested |
| `.env` / `.env.example` | Changed | added the `NGCOM_CARD_*` variables (`.env` is not committed) |
| `README.md` | Changed | one row for this module added to the table of section 3.5 |
| `playwright.config.ts` | Not changed | `NGCOM-*.spec.ts` is already matched by `chromium-ngcom` |

## 4. Test feasibility report

- **Run on QA**: TC1–TC6, TC8–TC13, TC17, TC20–TC31 (25)
- **Blocked by a product bug (run again after the fix)**: TC9, TC10, TC27–TC31 (PAY-BUG-1)
- **Need special QA data**: TC16 (`NGCOM_CARD_INSUFFICIENT_FUNDS`)
- **To be confirmed in UAT**: TC14 (recorded as Fail: Mark as fail as current QA environment did not process if expired, only payment did not pass. Need to confirm in UAT)
- **Unable to test (recorded as Fail)**: TC18 (a missing / expired verification code cannot be produced on QA)
- **Need Payment Team support**: TC15 (a test card declined for a wrong CVV), TC16, TC24 (special character check of the cardholder name), confirmation that Medium Risk card 2 pays successfully on QA
- **Cannot be run on QA at the moment (Blocked)**: TC15 (Not able to verify in QA, as we are using test data, any CVV will pass), TC16, TC19 (needs a configurable short session timeout)
- **Simulation**: TC5 (page.route aborts Veritrans), TC6 (payment methods API returns 500)

## 5. QA data

- Every successful payment (including the investigation) was cancelled by the ABO with a full refund (transaction `VOID`, payStatus `cancelled`), each confirmed by a maintenance script
- About 35 unpaid pending bookings (Booking Purpose `AUTO-PAYMENT ...`) remain; the ABO cannot cancel them and the report marks them `CLEANUP NEEDED`

## 6. Commands (PowerShell)

```powershell
npx playwright test tests/NGCOM-EVN-PAYMENT.spec.ts --project=chromium-ngcom --list

# no payment
npx playwright test tests/NGCOM-EVN-PAYMENT.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case (1|2|3|4|6|8|12|14|16|18|19|22|23|24):"
# failed payments (Medium Risk, nothing charged)
npx playwright test tests/NGCOM-EVN-PAYMENT.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case (5|13|15|17|27):"
# real payments (Low Risk, cancelled and refunded in afterEach)
npx playwright test tests/NGCOM-EVN-PAYMENT.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case (9|10|11|20|21|25|26|28|29|30|31):"
```

`--workers=1` is required (all tests share the same ABO account); `--retries=0` avoids repeated payments.
