# ABO Payment Module (NGCOM-EVN-PAYMENT) - Bug Report

## Summary

| # | Title | Test case | Severity (suggested) | Status |
|---|---|---|---|---|
| PAY-BUG-1 | After a failed payment / leaving the gateway, 「支払いを再試行」 → 「確認して支払う」 goes to the product cart checkout `/checkout` (「お届け先・お支払方法の設定」) | TC9 / TC10 / TC27 / TC28 / TC29 / TC30 / TC31 | **High** | Open (probably related to EVN-569) |
| PAY-BUG-2 | When the payment gateway is unavailable, the checkout page shows no error message within 60 seconds | TC5 | Medium | Open |
| PAY-BUG-3 | ~~A payment method disabled on the server is not rejected when the client submits it~~ | TC7 | - | **Withdrawn** (the test method was not valid: 自動引き落とし is not disabled in the backend, it is an account eligibility restriction) |
| PAY-BUG-7 | ~~(Mock) after 確認して支払う is rejected by the backend (place-order 4xx), the frontend shows no error message~~ | TC7 | - | **Removed** (2026-12-08: TC7 is not in the manual test table, the test was deleted) |
| PAY-BUG-4 | An expired date (01/20) is not blocked by the payment form; the confirmation page can be reached | TC13 | Medium | Open (the payment page belongs to Veritrans; possibly owned by the Payment Team) |
| PAY-BUG-5 | ~~The card number and CVV inputs accept the special characters `!@#`~~ | TC23 | - | **Withdrawn** (TC23 now checks whether the submission is blocked: all three fields are blocked. Expiry / CVV are only shown in red without text, a possible UX improvement) |
| PAY-BUG-6 | Right after a successful payment the booking cannot be cancelled for a while (`cancellable:false`), then it can | cleanup step (TC11), TC26 precondition | Low | To be confirmed whether this is by design |
| Data | Medium Risk card 2 (2222…2224) pays **successfully** on QA and is not declined | TC27 (first run) | - | The Payment Team must confirm the test card description |

- Environment: QA - ABO Portal `https://ngcom.qa.amway.co.jp/business/events/booking`
- Found on: 2026-11-03
- Test room: Jaya Meeting Room (Pinnacle) (`019ff98a-0dc1-74cc-bfcd-069e746d1f10`)
- Found by: Playwright automation `tests/NGCOM-EVN-PAYMENT.spec.ts`
- Test cards: Low Risk = saved card of the account VISA `**11`; Medium Risk 1 / 2 = entered with 「Use Another Card」 (card numbers are only stored in `.env`)

---

## PAY-BUG-1: Paying again after a failed payment goes to the product cart checkout `/checkout`

**Title**: After a failed booking payment, 「支払いを再試行」 → 「確認して支払う」 navigates to the product cart checkout (/checkout) instead of opening the payment popup

### Steps to reproduce
1. Book a room → チェックアウト → お支払方法: 一般カード / 新しいクレジットカード → 設定する → 利用規約に同意します → **確認して支払う**
2. Veritrans popup: Use Another Card → enter Medium Risk card 1 → PROCEED TO CONFIRM → CONFIRM PAYMENT → OK on the 3-D Secure page
3. The checkout page shows the dialog 「カード認証に失敗しました」 → click **支払いを再試行** (the dialog closes, the checkout page stays)
4. (TC10) choose 登録済みのカード → 設定する, or (TC15) keep the method; check 利用規約 → click **確認して支払う**

### Expected result
- The Veritrans payment popup opens and **the same booking order** can be paid again

### Actual result
- No payment popup opens; the page goes to `https://ngcom.qa.amway.co.jp/checkout`
- The page title is 「お届け先・お支払方法の設定」, the checkout flow of the **product cart** (代引き 手数料 330 円, 製品の小計 25,500 円, 合計 22,000 円, クラブAポイント)
- It is unrelated to the booking orders (注文ID 990031437 / 990031439 / 990031432, ¥1,100)
- The automation **submitted nothing** on that page

### Impact
- The ABO cannot pay again after a failed payment. Every automated "pay again after a failure" test is blocked by this:
  TC10 (V1793696605300), TC27 (V1793778558792), TC28, TC29, TC30 (V1793699628569), TC31 (V1793699741556)
  (an early TC15 run, V1793696157706, also hit this; the final result of TC15 is Blocked (CVV cannot be verified on QA), so it is not listed)
- TC27: the retry payment page cannot be reached, so the original failure reason cannot be seen; `latestTxnFailureReason` of the payment record is empty too
- The result is the same after 「支払いを再試行」 with the **same** payment method (TC28 / TC31) or a **different** one (TC10 / TC29)
- After opening Veritrans and closing the popup (no card entered, no payment), the checkout page also shows 「カード認証に失敗しました」 and then also goes to `/checkout` (TC9: V1793697603801 / 990031448, V1793696779908 / 990031441)
- The ABO may place an order in the product cart by mistake

### Evidence
- `test-results/NGCOM-EVN-PAYMENT-ABO-Paym-6665c-thod-After-A-Failed-Payment-chromium-ngcom/test-failed-1.png` (TC10 screenshot, `/checkout`)
- Report attachment `placeOrder: Veritrans popup not shown`: `{ "url": "https://ngcom.qa.amway.co.jp/checkout" }`
- Related bookings: V1793696414796 / 990031437, V1793696605300 / 990031439 (TC10), V1793696157706 / 990031432 (TC15)

---

## PAY-BUG-2: No error message when the payment gateway is unavailable (TC5)

### Steps to reproduce
1. On the checkout page set 新しいクレジットカード → 確認して支払う, while every request to `*.veritrans.co.jp` fails (the automation aborts them with `page.route` to simulate a gateway failure)

### Expected result
- A clear error message; nothing is charged; another payment method can be chosen

### Actual result
- **No error message at all** on the page within 60 seconds (no popup, no message)
- Only after reopening the checkout page 「カード認証に失敗しました」 is shown (the text says "card authentication failed", which does not match a gateway failure)
- Nothing is charged (payStatus `unpaid`, 0 successful transactions); switching to 登録済みのカード works ✅

### Evidence
- TC5 booking V1793695147347 / 990031422

---

## ~~PAY-BUG-3: A payment method disabled on the server is not rejected on submission (TC7)~~ — withdrawn

Reason for withdrawal: the original test method cannot prove this conclusion.
- 「自動引き落とし」 (JP_AJ_GUARANTEE) is shown as unavailable because of `ERR_ACTIVE_ORDER` (前回のご注文の引き落とし確認中のため選択できません);
  this is an **account eligibility restriction**, not a payment method disabled in the backend
- The automation rewrote the API response with `page.route` to "simulate a client cache"; that is not a real cache scenario
- The `POST /checkouts/{id}/payments` and `/place-order` seen then returned 200, but **no JP_AJ_GUARANTEE transaction was created**, i.e. the payment did not succeed, so whether the server let it through cannot be decided
- TC7 was changed to **Blocked (Unable to test)**: it needs a QA setting that really disables a payment method in the backend (Payment Team)

### Record at the time (for reference only)
- Booking V1793695258154 / 990031423

---

## PAY-BUG-7 (Mock): after the payment submission is rejected by the backend, the frontend shows no error message (TC7)

> This is a **Playwright mock** result: it verifies how the frontend handles a backend rejection and does **not** mean the real disabling rule of the QA backend was verified.
> The business error code of the rejection is a **placeholder** (the project material has no real error code for "payment method disabled"); the frontend may behave differently with the real code.

### Steps to reproduce (mock)
1. Intercept `POST /api/compaymentas/v1/applicable-payment-method-providers` and change `JP_AJ_GUARANTEE` (自動引き落とし) to `invalid: false`
2. Choose 自動引き落とし → 設定する (real request, 200) → 利用規約 → 確認して支払う
3. Intercept `POST /api/combookingas/v1/checkouts/{id}/place-order` and return HTTP 409:
   `{ "code": "automation-mock-payment-method-disabled", "title": "Conflict", "type": "about:blank", "detail": "...", "subDetails": [...] }`
   (same structure as a real 409 that combookingas returned in EVN-141)

### Expected result
- An error message tells the ABO that the payment method cannot be used

### Actual result (same on both runs)
- No dialog, alert or error text on the page
- 「確認して支払う」 becomes disabled and the user does not know what happened
- The browser console logs `API Request error occurred NextgenApiError: Something...`
- The payment is blocked ✅: no success page, no payment popup, payStatus `unpaid`, 0 successful transactions, no request to Veritrans

### Evidence
- Bookings V1793867807227 / 990031796, V1793868200557 / 990031797 (the pending checkout shared by TC1/2/4/6)
- trace: `test-results/NGCOM-EVN-PAYMENT-ABO-Paym-4afd4-d-With-A-Stale-Client-Cache-chromium-ngcom/trace.zip`

---

## PAY-BUG-4: An expired date is not blocked (TC13)

- With Medium Risk card 1 + expiry `0120`, PROCEED TO CONFIRM opens the confirmation page (Expiry date 01/20); the form does not say it has expired
- The payment fails in the end (nothing charged), but it cannot be told whether because of the expiry or because the Medium Risk card itself is declined (EVN-569)
- TC13 booking V1793695364007 / 990031424

## ~~PAY-BUG-5: The card number / CVV accept special characters (TC23)~~ — withdrawn

- The test goal was changed to "is the payment blocked when submitting with letters / special characters" (it no longer checks whether the inputs filter characters while typing)
- Run again on 2026-11-04 (V1793777163245 / 990031620):
  - card number `55554444ab!@#55554442` → submission blocked, 「Invalid card number」 shown
  - expiry `12a!` (value `12`) → submission blocked, field in red, no text
  - CVV `1a!@` (value `1!@`) → submission blocked, field in red, no text
  - the confirmation page is not reached, payStatus `unpaid`, 0 successful transactions
- Improvement suggestion (not a bug): expiry / CVV errors are only shown in red; showing a text message is recommended

## PAY-BUG-6: Right after a successful payment the booking cannot be cancelled for a while

- Right after the TC11 payment succeeded (V1793696896039), `GET /bookings/{id}/cancellation` → `{"cancellable":false,"dayLeft":110}`
- A few minutes later → `cancellable: true`, and the cancellation succeeds (full refund ¥1,100)
- The automation cleanup now waits up to 5 minutes

## Data problem: Medium Risk card 2 pays successfully on QA

- On the first TC27 run, the payment with Medium Risk card 2 (`2222…2224`) **succeeded** (V1793695568990 / 990031429, payment `AUTHORIZED`)
- It was cancelled by a maintenance script, full refund ¥1,100
- Since then every "payment failure" scenario uses Medium Risk card 1. The Payment Team should confirm the expected behaviour of Medium Risk card 2

## Confirmed correct behaviour (for reference)

- **Repeated clicks (TC20)**: 「確認して支払う」 and 「CONFIRM PAYMENT」 each clicked 3 times quickly: the gateway receives only 1 payment request, there is only 1 successful transaction, and the Thank You page is shown
- **Two sessions (TC21)**: when the same order is paid in two sessions at once, the second session shows 「支払い処理を実行中です - 別のウィンドウですでに支払い処理を実行中です。このウィンドウは閉じてください。」 and there is only 1 successful transaction
- **3-D Secure not completed (TC18)**: leaving without completing the verification makes the transaction fail normally (`ABORTED`), nothing is charged
- **Declined by the issuer (TC17)**: a generic message 「カード認証に失敗しました」 is shown, with no card number / CVV / gateway error code
- **登録済みのカード**: after 「確認して支払う」 the card may be charged directly without the Veritrans CVV window (unlike 新しいクレジットカード). Please confirm whether this matches the design
