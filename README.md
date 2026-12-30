# Amway Room Booking - Playwright Automated Tests

An end-to-end (E2E) automated test project based on [Playwright](https://playwright.dev/) + TypeScript, covering both sides of Room Booking on the Amway Japan QA environment:

| Side | Address (QA) | Login |
|---|---|---|
| **ABO Portal** (members book rooms) | `https://ngcom.qa.amway.co.jp/business/events/booking` | the site's own login form |
| **Admin Portal** (facility / room / equipment management) | `https://admin-qa.jp-preprod.ngcom.amway.net` | Azure AD SSO + Microsoft Authenticator MFA |

## Contents

1. [Project Overview](#1-project-overview)
2. [Environment Setup](#2-environment-setup)
3. [How to Run Tests](#3-how-to-run-tests)
4. [Test Reports & Artifacts](#4-test-reports--artifacts)
5. [How to Maintain & Add Test Cases](#5-how-to-maintain--add-test-cases)
6. [Team Collaboration / Usage Guide](#6-team-collaboration--usage-guide)

---

## 1. Project Overview

- **Tech stack**: Node.js + TypeScript + `@playwright/test`; `dotenv` reads `.env`.
- **Size**: 15 spec files + 2 login setups, 166 tests in total (2 setups included). Figures from `npx playwright test --list` (2026-10-30).
- **Extra tool**: `dashboard/` is a separate local test Dashboard (React + Vite frontend, Express backend, listening on `127.0.0.1` only) with its own `package.json`. The test project does not depend on it.

### Test modules

**ABO Portal** (project `chromium-ngcom`)

The column "Writes QA data" is explained in detail (cleanup, whether it is verified) in [3.5](#35-tests-that-create-or-change-qa-data--make-payments).

| File | Requirement / module | Tests | Writes QA data |
|---|---|---|---|
| `tests/NGCOM-BookARoom.spec.ts` | 部屋を予約 tab: search panel, navigation to the search results | 11 | **Not confirmed**: the code does not block write requests, and read-only was not checked test by test |
| `tests/NGCOM-MyBookings.spec.ts` | 予約一覧: 今後の予約 / 過去の予約, cancel booking | 12 | **Yes**: "After confirming the cancellation…" creates 1 booking of its own, makes a **real payment**, then cancels it. The other tests read existing bookings and do not block write requests |
| `tests/NGCOM-EVN-292.spec.ts` | EVN-292 search results page: result count, grid, filters, すべてクリア | 12 | **Not confirmed**: the comments say read-only, but the code does not block write requests |
| `tests/NGCOM-booking-flow.spec.ts` | EVN-396 booking dialog: calendar, slots, total, Step 2 fields, equipment, ticket price warning | 14 | No (every non-GET combookingas request is blocked) |
| `tests/NGCOM-EVN-392.spec.ts` | EVN-392 facility detail page: images, information, share, search, room carousel | 6 | No (every non-GET combookingas request is blocked) |
| `tests/NGCOM-EVN-311.spec.ts` | EVN-311 booking details page | 13 | No (every non-GET `/api/` request is blocked; TC13 only opens the cancel dialog and clicks 「戻る」) |
| `tests/NGCOM-EVN-337.spec.ts` | EVN-337 checkout page: review, hold, leave, terms, payment, Thank You page | 9 | **Yes**: TC1–TC4 each create 1 unpaid booking (no cleanup code); TC5 makes a **real payment**, the `afterAll` of the payment group tries to cancel it |
| `tests/NGCOM-BookAndPay.spec.ts` | Full flow: book → credit card payment → check in 予約一覧 | 1 | **Yes: real payment, no cleanup** |

**Admin Portal** (project `chromium-admin`)

| File | Requirement / module | Tests | Writes QA data |
|---|---|---|---|
| `tests/EVN-64.spec.ts` | EVN-64 facility creation and management (the old TC13 was removed; numbers 1–12, 14, 15 are kept) | 14 | **Yes**: TC2 creates 1 Facility per run, which **the backend cannot delete, only deactivate**; the other tests change a fixed Fixture Facility and restore it |
| `tests/EVN-141.spec.ts` | EVN-141 equipment management | 11 | **Yes**: creates / edits / deletes `AUTO-EVN141-` Equipment / Rooms, deleted in `afterEach` (result not verified) |
| `tests/Admin-Room-Management.spec.ts` | Room management | 18 | **Yes**: creates / edits / deactivates / deletes `AUTO-ROOM-` Rooms, deleted in `afterEach` (errors ignored) |
| `tests/Admin-Combine-Room-Management.spec.ts` | EVN-281 / EVN-279 combined room management | 20 | **Yes**: creates Rooms / Combined Rooms; test 19 deletes its own Combined Room; cleanup errors are ignored |
| `tests/EVN-426.spec.ts` | EVN-426 Admin booking list (TC13 "Reopen Closed Status Room Slot" was removed) | 12 | **Yes**: TC8 / TC10 each create 1 free Internal Use booking, cancelled in `afterEach`; the other tests block write requests |
| `tests/EVN-479.spec.ts` | EVN-479 Closures | 8 | **Yes**: TC3–TC6 / TC8 each create 1 Closure (**TC4 closes a whole Facility for a day**), deleted in `afterEach`; the other tests block write requests |

**Other**

| File | Description | project |
|---|---|---|
| `tests/EVN-T205.spec.ts` | When the server returns 500 on saving a facility, the entered data is not lost (every `/api/` request is replaced with a 500, nothing reaches the server) | `chromium` |
| `tests/ngcom.setup.ts` | Logs in to the ABO Portal once and saves the login state | `ngcom-setup` |
| `tests/admin.setup.ts` | Logs in to Admin once (MFA must be approved by a person) and saves the login state | `admin-setup` |

### Folder structure

```
playwright-tests/
├── playwright.config.ts      # global config: timeouts, retries, reports, 5 projects
├── package.json              # npm scripts (test / test:ui / report / demo:*)
├── tsconfig.json
├── .env.example              # environment variable template (copy to .env)
├── tests/
│   ├── *.spec.ts             # test files
│   ├── ngcom.setup.ts        # ABO login setup
│   ├── admin.setup.ts        # Admin login setup
│   ├── pages/                # Page Objects (ABO pages)
│   ├── helpers/              # shared functions: API reads, dates, payment, rooms
│   └── data/                 # test data and fixed texts per module (can be overridden with environment variables)
├── utils/
│   ├── ngcomLogin.ts         # ABO login, tab switching, closing blocking dialogs
│   ├── adminAuth.ts          # path of the Admin login state file
│   └── login.ts              # Azure AD login (used by EVN-T205)
├── bug-reports/              # bug reports and test summaries (Markdown)
├── dashboard/                # local test Dashboard (separate project)
├── playwright/.auth/         # saved login states (generated, not committed)
├── playwright-report/        # HTML report (generated, not committed)
└── test-results/             # failure screenshots, videos, traces (generated, not committed)
```

---

## 2. Environment Setup

### 2.1 Prerequisites

| Item | Requirement | Notes |
|---|---|---|
| Node.js | **18 or later** (LTS) | the maintainer uses v24.19.0. The project does not pin a version (no `engines` / `.nvmrc`) |
| npm | installed with Node.js | 11.17.0 locally |
| Operating system | verified on Windows (PowerShell) | macOS / Linux also work; the commands must be written for bash |
| Network | access to the QA environment | `ngcom.qa.amway.co.jp`, `admin-qa.jp-preprod.ngcom.amway.net` |
| Phone | with Microsoft Authenticator | only needed for the Admin tests, on the first login |

### 2.2 Install the dependencies

```powershell
cd C:\Users\User\test\playwright-tests     # use your own path
npm install                                # installs @playwright/test, typescript, dotenv
npx playwright install chromium            # installs the browser (only Chromium is used)
```

> If Node.js is not on the PATH, run `$env:Path = "C:\Users\User\nodejs;$env:Path"` first (change it to the real install path).

After installing you can check:

```powershell
npx playwright --version   # should be 1.47 or later
npx tsc --noEmit           # type check; no output means it passed
```

### 2.3 Configure `.env`

```powershell
copy .env.example .env     # Windows
# cp .env.example .env     # macOS / Linux
```

Then edit `.env` and fill in the accounts and passwords. **`.env` is excluded in `.gitignore`: never commit it and never write accounts in the code.**

**Required**

| Variable | Used for |
|---|---|
| `NGCOM_USERNAME` / `NGCOM_PASSWORD` | ABO Portal login (all `NGCOM-*` tests) |
| `TEST_USERNAME` / `TEST_PASSWORD` | Admin Portal Azure AD login (Admin tests and EVN-T205) |

**Addresses (usually keep the defaults)**

| Variable | Default |
|---|---|
| `NGCOM_BOOKING_URL` | `https://ngcom.qa.amway.co.jp/business/events/booking` |
| `BASE_URL` | `https://admin-qa.jp-preprod.ngcom.amway.net` |
| `LOGIN_URL` | Admin login page (can be empty, the script detects it) |
| `FACILITY_BOOKING_URL` | Facility Booking page of Admin |

**Switches: none**

The `tests/` code has **no** environment variable switch that decides whether a test runs. The following variables were removed and setting them has no effect: `EVN337_ALLOW_PAYMENT`, `COMBINE_DELETE_ENABLED`, `NGCOM_RUN_DESTRUCTIVE_TESTS`, `EVN426_ALLOW_WRITE`, `EVN479_ALLOW_WRITE`, `ROOM_ACTIVE_BOOKING_ENABLED`, `EVN64_IMAGE_UPLOAD_ENABLED`. The matching tests now **run every time** (see [3.5](#35-tests-that-create-or-change-qa-data--make-payments)):

| Old switch | Now |
|---|---|
| `EVN479_ALLOW_WRITE` | EVN-479 TC3–TC6, TC8 create a Closure every time (TC4 closes a whole Facility for a day), deleted and verified in `afterEach` |
| `ROOM_ACTIVE_BOOKING_ENABLED` | Room Management tests 15 and 18 run every time. The feature they depend on is not released yet, so they are **expected to fail**; they create a booking for the test Room on the ABO Portal and **no code cancels that booking** |
| `EVN64_IMAGE_UPLOAD_ENABLED` | The EVN-64 "Facility Photo Upload" group (TC4 / TC5) runs every time. The feature does not work on QA yet, so they are **expected to fail**; TC4 creates a Facility that cannot be deleted (only deactivated) |

> Combine Room tests 18 and 20 are skipped in the code (`test.skip(true, ...)`), not by an environment variable; the code must be changed once the feature is released. The switches mentioned in `bug-reports/EVN-337-test-summary.md` and `README.old.md` are historical.

**Other**

| Variable | Description |
|---|---|
| `NGCOM_TEST_CARD_CVV` | CVV of the Veritrans saved card, default `123` when not set |
| `SLOWMO` | milliseconds to slow every browser action down, for demos, e.g. `500` |

> Each module also has variables to override test data (rooms, facilities, date offsets and so on), e.g. `EVN392_FACILITY_ID`, `EVN337_ROOM_ID`. The full list is in `tests/data/*.data.ts`, each with a description.

### 2.4 Login state (storageState)

So that each test does not log in again, the project uses Playwright **setup projects** to log in once and save the cookies to a file that later tests reuse:

| setup | Saved to | Reused by | Notes |
|---|---|---|---|
| `tests/ngcom.setup.ts` | `playwright/.auth/ngcom.json` | `chromium-ngcom` | fully automatic; retries the login on failure |
| `tests/admin.setup.ts` | `playwright/.auth/admin.json` | `chromium-admin` | **needs a person**, see below |

- Both setups **run automatically** before the matching tests; they do not need to be run separately.
- `playwright/.auth/` contains session credentials and is excluded in `.gitignore`.

**Admin login (MFA)**

The Admin account uses Microsoft Authenticator number matching, which the script cannot approve:

1. The first time Admin tests run, a **headed browser** opens and fills in the account and password.
2. The browser shows a number; enter it in Authenticator on the phone and approve (waits up to 5 minutes).
3. After a successful login the state is saved to `playwright/.auth/admin.json` and reused while the session is valid, without another approval.

> When the session expires, the next run opens the browser again and asks for approval. If the automatic fill fails, the login can also be completed manually in the opened browser.

---

## 3. How to Run Tests

### 3.1 The 5 projects

`playwright.config.ts` splits the tests into 5 projects by login method. **Always pass `--project` when running**, otherwise a file may be matched by several projects or use the wrong login.

| project | Files | Setup it depends on |
|---|---|---|
| `chromium-ngcom` | `tests/NGCOM-*.spec.ts` (ABO Portal, 8 files) | `ngcom-setup` |
| `chromium-admin` | `EVN-64`, `EVN-141`, `EVN-426`, `EVN-479`, `Admin-Room-Management`, `Admin-Combine-Room-Management` | `admin-setup` (needs MFA) |
| `chromium` | the remaining files, currently `EVN-T205.spec.ts` | none |
| `ngcom-setup` / `admin-setup` | login setups | called automatically by the two projects above |

> Without `--project` (including `npx playwright test` and `npm test`), **every file of every project** runs, including `NGCOM-BookAndPay`, EVN-337 TC5 and the My Bookings cancellation test, which make real payments, and the Admin tests that create Facilities / Closures. What each file creates is described in [3.5](#35-tests-that-create-or-change-qa-data--make-payments).

### 3.2 Recommended options

```powershell
--workers=1 --retries=0
```

- `--workers=1`: the local config **does not limit the number of workers**, so different files run in parallel. All tests use the same QA environment and account, and running in parallel makes them interfere (e.g. competing for the same slot, changing the same Fixture Facility at the same time).
- `--retries=0`: by default the config **retries failures**: once locally, twice on CI (when the `CI` environment variable is set). Turn retries off when debugging and for reports, so the result you see is the real one. **More importantly, a retry runs a data-writing test again from the start**: a payment test that retries **pays again**, and a creating test creates another copy of its data (EVN-64 leaves another Facility that cannot be deleted).

### 3.3 Common commands

**Run a whole project**

```powershell
# all ABO Portal tests (including real payments: NGCOM-BookAndPay, EVN-337 TC5, the My Bookings cancellation test, see 3.5)
npx playwright test --project=chromium-ngcom --workers=1 --retries=0

# all Admin Portal tests (create / change / delete data on QA; EVN-64 leaves a Facility that cannot be deleted; needs MFA)
npx playwright test --project=chromium-admin --workers=1 --retries=0
```

**Run a single file**

```powershell
npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --workers=1 --retries=0
npx playwright test tests/EVN-141.spec.ts --project=chromium-admin --workers=1 --retries=0
npx playwright test tests/EVN-T205.spec.ts --project=chromium
```

**Run one or a few tests by name** (`-g` accepts a regex)

```powershell
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case 2"
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case [1-4]"
```

**Watch the browser / debug**

```powershell
# open the browser
npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --headed

# UI mode: pick tests one by one, see the screenshot and DOM of each step (recommended for daily debugging)
npx playwright test --project=chromium-ngcom --ui

# debug mode: Playwright Inspector, step by step
npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --debug

# slow down actions for a demo (only for the current terminal)
$env:SLOWMO = "500"; npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --headed
Remove-Item Env:SLOWMO   # restore afterwards
```

**Only list the tests, do not run them**

```powershell
npx playwright test --list --project=chromium-ngcom --project=chromium-admin
```

### 3.4 npm scripts

| Command | Same as |
|---|---|
| `npm test` | `playwright test` (**runs every file of every project, including Admin and the real payment tests**, with the default retries and workers of the config; for daily use prefer the commands with `--project` above) |
| `npm run test:headed` | `playwright test --headed` |
| `npm run test:debug` | `playwright test --debug` |
| `npm run test:ui` | `playwright test --ui` |
| `npm run report` | `playwright show-report` |
| `npm run demo:equipment` | runs EVN-141 headed (Admin) |
| `npm run demo:facility` | runs EVN-64 headed (Admin) |
| `npm run demo:room` | runs Admin-Room-Management headed |
| `npm run demo:combine` | runs Admin-Combine-Room-Management headed |

`demo:*` already includes `--workers=1 --retries=0`; more options can be appended, e.g. `npm run demo:equipment -- -g "3. Add New Equipment"`.

### 3.5 Tests that create or change QA data / make payments

These tests **have no switch and are not skipped by default**; they run every time. Creating and changing test data on QA is allowed, but read the tables below before running to know what is left behind, whether a payment is made and whether others are affected.

**Legend**
- 💳 **Real payment**: completes one Veritrans payment on QA with a test card.
- ✅ **Cleanup is verified**: the result is confirmed through the API after the cleanup; on failure a `CLEANUP NEEDED` annotation is added to the report and printed to the console (**the test does not fail**).
- ⚠️ **Cleanup is only attempted**: a delete request is sent but the result is not checked; a failure gives **no message at all**.
- ❌ **Cannot be fully cleaned up**: the backend cannot delete it, or the code has no cleanup.
- 👥 **May affect other QA users**.

**ABO Portal (`chromium-ngcom`)**

| File / test | What it does | Data / payment | Cleanup | Cleanup verified | When the cleanup fails |
|---|---|---|---|---|---|
| `NGCOM-BookAndPay` (1 test) | books Jaya Meeting Room, pays with a test card, then checks it in 予約一覧 | 💳 creates 1 **paid** booking | ❌ **no cleanup code** | — | the booking stays on QA and must be cancelled manually in 「予約一覧」. The booking number is printed to the console |
| `NGCOM-EVN-337` TC1–TC4 | each goes to the checkout page (clicks 「チェックアウト」 once) | each creates 1 **unpaid** booking; TC2 / TC3 hold slots | ❌ no cleanup in the code. The comments say the system releases them automatically, **not verified** | — | the booking number is printed to the console and attached to the report |
| `NGCOM-EVN-337` TC5–TC7 | TC5 pays; TC6, TC7 check the Thank You page and the booking details on the same page (serial: when TC5 fails, the other two are skipped) | 💳 creates 1 **paid** booking | the `afterAll` of the payment group cancels it as the ABO on the booking details page (also tried when TC5 fails) | ✅ polls the booking status | `CLEANUP NEEDED`. **This cancel code has not run fully on QA yet** |
| `NGCOM-MyBookings` "After confirming the cancellation…" | creates and pays a booking → opens the details page → cancels → asserts it is cancelled | 💳 creates 1 **paid** booking, then cancels it | the test cancels it; when it fails half way, `afterEach` tries again | ✅ polls the booking status | `CLEANUP NEEDED`. **Not run fully on QA yet** |
| `NGCOM-MyBookings` the other 11 tests | read 「今後の予約」 / 「過去の予約」; the "cancel dialog" test opens the cancel entry of the first card and clicks Nevermind | should write no data, but **write requests are not blocked** | — | — | — |
| `NGCOM-BookARoom` / `NGCOM-EVN-292` | search, filter, navigation | **read-only not confirmed**: write requests are not blocked | — | — | — |
| `NGCOM-EVN-PAYMENT` (TC1–TC31, without TC7) | ABO Payment Module: payment methods, cards, sessions, data validation, retry payment. Card data is only read from `.env` (`NGCOM_CARD_*`) | each test (TC1/2/4/6 share 1) creates 1 **unpaid** booking (TC14/15/16/18/19 are not run on QA); TC9/10/11/20/21/25/26/28–31 💳 each **pay successfully once**; TC10/13/17/27–31 create **failed payment records** with the Medium Risk card | paid bookings: cancelled as the ABO in `afterEach` (full refund); unpaid bookings cannot be cancelled by the ABO | ✅ polls payStatus / booking status | `CLEANUP NEEDED` (unpaid bookings stay on QA) |

**Admin Portal (`chromium-admin`)**

| File / test | What it does | Data | Cleanup | Cleanup verified | When the cleanup fails |
|---|---|---|---|---|---|
| `EVN-141` (11 tests) | creates / edits / deactivates / deletes `AUTO-EVN141-` Equipment; tests 7, 9, 11 also create a Room that uses the Equipment | creates Equipment / Rooms | deleted through the API in `afterEach` (Room first, then Equipment) | ⚠️ the delete result is not checked | no message, data may be left |
| `Admin-Room-Management` (18 tests) | creates / edits / deactivates / deletes `AUTO-ROOM-` Rooms; tests 16 and 17 delete their own Rooms | creates Rooms / Combined Rooms | deleted through the API in `afterEach` | ⚠️ errors ignored with `.catch(() => {})` | no message |
| `Admin-Combine-Room-Management` (20 tests) | creates component Rooms and Combined Rooms; test 19 deletes its own Combined Room | creates Rooms / Combined Rooms | `beforeAll` deletes `AUTO-ROOM-CMB-` data left by earlier runs; `afterEach` deletes the data of this run | ⚠️ errors ignored | no message; the `beforeAll` of the next run tries to delete the leftovers again |
| `EVN-64` TC2 | creates an `AUTO-EVN64-` Facility on every run | creates a Facility | `afterEach` tries to **deactivate** it (the backend cannot delete Facilities) | ⚠️ deactivation errors ignored | ❌ **the Facility stays on QA forever** (deactivated) |
| `EVN-64` other tests | change a fixed Fixture Facility (opening hours, status and so on) and create it when needed. No Room is created any more (the old TC13 was removed) | changes the Fixture | `afterEach` restores the Fixture to Active; `beforeAll` still deletes `AUTO-EVN64-ROOM-` Rooms left by old runs | ⚠️ errors ignored | no message |
| `EVN-64` TC4 / TC5 | photo upload. The feature does not work on QA yet, **expected to fail** | TC4 creates a Facility | same as TC2 | ⚠️ | ❌ same as TC2 |
| `EVN-426` TC8 / TC10 | each create 1 free Internal Use booking (`AUTO-EVN426-`); TC10 cancels it during the test | creates / cancels bookings (no payment) | `afterEach` cancels bookings that are not cancelled yet through the Admin page | ✅ polls the status | `CLEANUP NEEDED`. The text of the cancel confirmation button is an **assumed value**, not confirmed on QA |
| `EVN-479` TC3–TC6 / TC8 | each create 1 Closure (`AUTO-EVN479-`) on a day 60 days ahead with no booking and no Closure | creates Closures | deleted through the API in `afterEach` | ✅ confirmed by searching the reason after deleting | `CLEANUP NEEDED` |
| `EVN-479` **TC4** 👥 | creates a one-day Closure for the **whole Facility** | same as above | same as above | ✅ | **until the cleanup is done, other QA users cannot book any room of that Facility on that day**. If the cleanup fails, the effect stays |
| `Admin-Room-Management` tests 15 and 18 | create a Room, create a booking for it on the ABO Portal (selectors assumed from the design), then try to deactivate / delete the Room. The feature is not released, **expected to fail** | creates a Room; creates an ABO booking | `afterEach` only deletes the Room | ❌ **no code cancels the booking** | the booking stays on QA |

**Files / tests that block write requests** (confirmed in the code)
- `NGCOM-EVN-311`: every non-GET `/api/` request is aborted, and the tests assert that no write request was sent.
- `NGCOM-booking-flow`, `NGCOM-EVN-392`: every non-GET combookingas request is aborted.
- `EVN-T205`: every `/api/` request is replaced with a 500 response.
- Read-only tests in `EVN-426` and `EVN-479`: `guardWrites` aborts write requests and the tests assert that none was sent.
- `NGCOM-EVN-337` TC1–TC4: only the requests needed by the checkout flow are let through (an unpaid booking is created); other write requests are aborted.

**Behaviour not verified yet**
- Whether the unpaid bookings created by EVN-337 TC1–TC4 are really released by the system automatically.
- Whether the automatic cancellation of the EVN-337 payment group and of My Bookings works on QA (after this code was written, the QA login kept returning 504, so it has not run fully).
- The real status value of a cancelled booking: the code checks `cancelled`, which is a guess and can be overridden with `EVN337_CANCELLED_STATUS`.
- Whether a cancellation is refunded in full: the code does not assert the refund amount.
- Whether `NGCOM-BookARoom` and `NGCOM-EVN-292` really write no data when they run.

#### Running / excluding specific tests

**Always add `--workers=1 --retries=0`** (see [3.2](#32-recommended-options) for why). Especially for the 💳 payment tests: the default single retry **pays again** after a failure. Whether each payment can be cancelled depends on whether the `afterAll` / `afterEach` of that attempt succeeds, which **has not been verified**.

```powershell
# only the EVN-337 checkout tests (create unpaid bookings, no payment)
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case [1-4]:"

# only the EVN-337 payment tests (💳 real payment, afterAll tries to cancel)
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case [5-7]:"

# My Bookings: exclude the cancellation test (no payment)
npx playwright test tests/NGCOM-MyBookings.spec.ts --project=chromium-ngcom --workers=1 --retries=0 --grep-invert "After confirming the cancellation"

# all ABO Portal tests except BookAndPay (its describe name is "NGCOM Room Booking - Book and Pay")
npx playwright test --project=chromium-ngcom --workers=1 --retries=0 --grep-invert "Book and Pay"

# without any payment: run file by file and exclude the payment tests of the payment files (each one confirmed with --list)
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case [1-4]:"
npx playwright test tests/NGCOM-MyBookings.spec.ts --project=chromium-ngcom --workers=1 --retries=0 --grep-invert "After confirming the cancellation"
# the other ABO files (without BookAndPay / EVN-337 / MyBookings)
npx playwright test tests/NGCOM-BookARoom.spec.ts tests/NGCOM-EVN-292.spec.ts tests/NGCOM-booking-flow.spec.ts tests/NGCOM-EVN-392.spec.ts tests/NGCOM-EVN-311.spec.ts --project=chromium-ngcom --workers=1 --retries=0

# EVN-479 without the tests that create Closures (only TC1 / TC2 / TC7)
npx playwright test tests/EVN-479.spec.ts --project=chromium-admin --workers=1 --retries=0 -g "Test Case [127]:"

# Room Management without tests 15 and 18 (feature not released)
npx playwright test tests/Admin-Room-Management.spec.ts --project=chromium-admin --workers=1 --retries=0 --grep-invert "1[58]\. Prevent Room"

# EVN-64 without TC2 (creates a Facility) and the photo upload group
npx playwright test tests/EVN-64.spec.ts --project=chromium-admin --workers=1 --retries=0 --grep-invert "2\. Create New Facility|Facility Photo Upload"
```

> `-g` / `--grep-invert` match the **full test title** (including the file name and the describe name), so write the regex carefully to avoid hitting other files. For example `"Test Case [5-7]:"` without a file also matches TC5–TC7 of `NGCOM-EVN-311` (those are read-only); `"^2\. "` matches no EVN-64 test because the titles do not start with the number. **Add `--list` first to check which tests remain before excluding.**

After the run, search the HTML report for `CLEANUP NEEDED` and check the 予約ID / 注文ID / Closure IDs printed to the console. Data marked ⚠️ and ❌ never appears in `CLEANUP NEEDED`; check it on QA by prefix (`AUTO-EVN141-`, `AUTO-ROOM-`, `AUTO-EVN64-`, `AUTO-EVN479-`, `AUTO-MYBOOKINGS-CANCEL`, `EVN-337`).

---

## 4. Test Reports & Artifacts

### 4.1 HTML report

Generated automatically after every run (the configured reporters are `html` + `list`; the browser is not opened automatically):

| Content | Location |
|---|---|
| HTML report | `playwright-report/index.html` |
| failure screenshots, videos, error context | `test-results/<test folder>/` (`test-failed-1.png`, `video.webm`, `error-context.md`) |

```powershell
npx playwright show-report        # or npm run report
```

- **Every run overwrites** `playwright-report/` and `test-results/`. To keep a result, copy both folders first.
- Each test in the report has attachments, such as the created booking IDs, the API statuses and before / after comparisons; look there first when investigating a failure.
- The **annotations** of a test are also shown in the report, e.g. `Final result: Fail` explains why the automation passed but the final result is a failure.

Screenshot and video rules (`playwright.config.ts`):

| Item | Setting | Meaning |
|---|---|---|
| `screenshot` | `only-on-failure` | screenshots only on failure |
| `video` | `retain-on-failure` | only the videos of failed tests are kept |
| `trace` | `on-first-retry` | traces are only recorded on the **first retry** |

### 4.2 Trace Viewer

Traces are only recorded on retries, so with the recommended `--retries=0` no trace is created. Add `--trace on` when a trace is needed:

```powershell
npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --workers=1 --retries=0 --trace on
npx playwright show-trace test-results\<test folder>\trace.zip
```

It can also be opened from the Trace of the test in the HTML report.

### 4.3 Bug reports (`bug-reports/`)

| File | Content |
|---|---|
| `EVN-337-bugs.md` | checkout page BUG-1 ~ BUG-6 (BUG-3 withdrawn) |
| `EVN-337-test-summary.md` | final results of the 9 EVN-337 tests, coverage, commands, booking IDs created on QA |
| `Admin-Room-Management-bugs.md` | room management BUG-1 ~ BUG-3 |
| `Admin-Combine-Room-Management-bugs.md` | combined room BUG-4 (BUG-3 withdrawn) |
| `ABO-Payment-bugs.md` | ABO payment module PAY-BUG-1 ~ PAY-BUG-7 |
| `ABO-Payment-test-summary.md` | final results of the ABO payment tests, feasibility, commands |

Each bug has: title, environment, steps to reproduce, expected result, actual result, evidence (assertion output, screenshot paths, requests and responses, related IDs).

> **Automation result ≠ final result**: some tests cannot be verified automatically (e.g. they need a 30-minute wait or a mailbox), so Playwright shows passed or skipped while the final result is Fail. `bug-reports/*-test-summary.md` and the `Final result` annotations of the tests are authoritative.

### 4.4 Console logs

To keep the full output, redirect it to a file:

```powershell
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 *> evn337-run.txt
```

EVN-337 prints every created booking to the console (`[EVN-337] TC1: 予約ID ... / 注文ID ...`), so it can be checked and cleaned up on QA later (the unpaid bookings of TC1–TC4 have no cleanup code, see [3.5](#35-tests-that-create-or-change-qa-data--make-payments)).

---

## 5. How to Maintain & Add Test Cases

### 5.1 Create a new spec file

**Step 1: put it in the right project with the naming rule**

Projects are assigned by **file name**, and the file name decides which login is used:

| Under test | File name | Project it goes to |
|---|---|---|
| ABO Portal | `tests/NGCOM-<requirement>.spec.ts`, e.g. `NGCOM-EVN-400.spec.ts` | `chromium-ngcom` (reuses the ABO login automatically) |
| Admin Portal | must be added to `chromium-admin.testMatch` in `playwright.config.ts` **and** to `chromium.testIgnore` | `chromium-admin` |
| Other | files that do not start with `NGCOM-` and are not excluded | `chromium` |

> If the config is not changed for a new Admin file, it falls into the `chromium` project, which has no login state, and the tests fail.

**Step 2: split the files like the existing structure**

```
tests/
├── NGCOM-EVN-400.spec.ts      # only tests and assertions
├── pages/XxxPage.ts           # page element locators and actions (extends AboBasePage)
├── data/evn400.data.ts        # test data, fixed texts, can be overridden with environment variables
└── helpers/xxx.ts             # reusable functions such as API reads and date calculations
```

**Step 3: minimal template (ABO Portal)**

```ts
import { test, expect } from '@playwright/test';
import { ngcomLoginAndNavigate } from '../utils/ngcomLogin';
import { AboBasePage } from './pages/AboBasePage';
import { EVN400_DATA } from './data/evn400.data';

const NGCOM_BOOKING_URL = process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';

test.describe('EVN-400 [ABO] Some Page', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });   // QA is slow: give enough time

  test.beforeEach(async ({ page }) => {
    await AboBasePage.dismissConsentOverlay(page);       // closes the GDPR dialog that blocks clicks
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL); // reuses the login; logs in again when it has expired
  });

  test('Test Case 1: <Test Scenario name from the requirement>', async ({ page }) => {
    // ...
  });
});
```

**Step 4: check it after writing**

```powershell
npx tsc --noEmit                                                     # type check
npx playwright test tests/NGCOM-EVN-400.spec.ts --project=chromium-ngcom --list    # the tests are found
npx playwright test tests/NGCOM-EVN-400.spec.ts --project=chromium-ngcom --workers=1 --retries=0
```

### 5.2 Writing rules

**Test names**
- Format: `Test Case <number>: <Test Scenario text from the requirement>`, one to one with the requirement table, so results are easy to compare and a test can be run alone with `-g`.

**Locators (highest priority first)**
1. `getByTestId('...')`: the pages almost always have `data-testid`; the most stable. Confirmed testids are written in the comments of the Page Objects.
2. `getByRole('button', { name: '...' })`: by accessible name, for buttons and links without a testid.
3. `getByText(..., { exact: true })`: only when the first two do not work, and always with an exact match.
4. **Do not** use CSS classes (with random suffixes such as `button_Gtrdj`) or XPath positions.

**Waiting**
- Use the auto-waiting of `expect(...).toBeVisible()` / `toHaveText()` / `expect.poll()`; **do not use** fixed `waitForTimeout` waits.
- When a page change depends on an API, wait with `page.waitForResponse(...)` first and assert afterwards, so old data is not asserted.

**Expected values**
- Expected values come from the **requirement** or the **API data**, never copied from what the page currently shows. For example, prices are read from `GET /resources/{id}`, dates are calculated as "today + N days".
- Do not loosen assertions to make a test pass. When something does not match the requirement, let the test fail, or record it with `expect.soft`, and write it in `bug-reports/`.

**Test data**
- Accounts and passwords only go in `.env`, never in the code.
- Rooms, facilities, dates and so on go in `tests/data/*.data.ts` and can be overridden with environment variables, e.g. `process.env.EVN400_ROOM_ID || 'default'`.
- Do not hard-code dates or slots: use "today + N days" plus an API query for bookable slots.

**No unexpected data**
- Read-only tests block every non-GET `/api/combookingas/**` request with `page.route` (see `NGCOM-booking-flow.spec.ts` and `NGCOM-EVN-392.spec.ts`) and assert that no write request was sent. Writing "read-only" in a comment does not count (e.g. `NGCOM-EVN-292` currently blocks nothing).
- Tests that must write data: state in the file header comment what they create, print the created IDs to the console and attach them to the report (`test.info().attach`).
- Data-writing tests **only touch their own data** and clean it up in `afterEach` / `afterAll`. Confirm the result through the API after the cleanup and add a `CLEANUP NEEDED` annotation on failure (see `EVN-426.spec.ts`, `EVN-479.spec.ts`). Do not swallow cleanup errors with `.catch(() => {})`.
- Data that cannot be cleaned up (e.g. Facilities can only be deactivated) and real payments must be stated in the file comment and in [3.5](#35-tests-that-create-or-change-qa-data--make-payments).
- Give new test data a name prefix, e.g. `AUTO-ROOM-RM-<timestamp>`, so it can be found and cleaned up.

### 5.3 When to use `test.skip()`

**A skip must always give a reason**; the reason is shown in the report. The project uses 4 cases:

| Case | How | Example |
|---|---|---|
| Writes real data | no switch: the test only touches its own data (with the `AUTO-` prefix), cleans it up in `afterEach` / `afterAll` and verifies it, and adds a `CLEANUP NEEDED` annotation on failure. To not run it, exclude it on the command line with `-g` / `--grep-invert` (see [3.5](#35-tests-that-create-or-change-qa-data--make-payments)) | EVN-426 TC8 / TC10, EVN-479 TC3–TC6 / TC8, My Bookings cancellation |
| Feature not released yet | now **no switch and no skip**: the test runs as usual and fails until the feature is released. Add an annotation with the reason in the report (see below), or exclude it on the command line | Room Management tests 15 and 18, EVN-64 TC4 / TC5 |
| Cannot be automated, needs a person | `test.skip(true, 'reason')` + an annotation with the final result | EVN-337 TC8 (email) |
| Only known at runtime whether it can be tested | decide inside the test, then `test.skip(true, 'reason')` | My Bookings when the details page is not available |

**When a person decides the result**, add an annotation with the final result so it is visible in the report:

```ts
test.info().annotations.push({ type: 'Final result: Fail (manual)', description: 'reason, bug number' });
test.skip(true, 'reason');
```

**Skipping a whole group** (only when it really cannot run, e.g. it depends on manual steps):

```ts
test.describe('... manual checks', () => {
  test.skip(true, 'reason');
  // ...
});
```

> Tell **Skip** and **Blocked** apart: Skip means not run by design (needs a person, cannot be simulated); Blocked means a precondition is missing (no test data, the feature it depends on is not ready). Both must be stated in `bug-reports/*-test-summary.md`.

### 5.4 Maintenance after a page redesign

1. When a test fails, first look at the page snapshot in `test-results/<test>/error-context.md` to see whether the page changed or there really is a bug.
2. The page changed → only change the matching Page Object in `tests/pages/`; the test files usually stay the same.
3. A text changed → change `*_TEXT` in `tests/data/*.data.ts`.
4. Test data is gone (e.g. a room was deleted) → point to new data with an environment variable, or update the default in the data file.

---

## 6. Team Collaboration / Usage Guide

### 6.1 Getting started (about 15 minutes)

```powershell
# 1. get the code and open the folder
git clone <repository address> playwright-tests
cd playwright-tests

# 2. install the dependencies and the browser
npm install
npx playwright install chromium

# 3. configure the accounts (ask the owner for the QA test accounts, do not use personal accounts)
copy .env.example .env
notepad .env          # fill in NGCOM_USERNAME / NGCOM_PASSWORD; for Admin also TEST_USERNAME / TEST_PASSWORD

# 4. check that it compiles and the tests are found
npx tsc --noEmit
npx playwright test --list --project=chromium-ngcom

# 5. run a small read-only suite first to check the login and the environment (creates no QA data)
npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --workers=1 --retries=0

# 6. look at the report
npx playwright show-report
```

Step 5 first runs the `ngcom-setup` login automatically, then the 6 tests. 3 of them currently fail as known issues (share does nothing, the map fails to load, the room type filter has no effect); these are QA environment bugs, not setup problems.

### 6.2 Team rules

| Rule | Why |
|---|---|
| **Do not commit** `.env`, `playwright/.auth/`, `playwright-report/`, `test-results/` | they contain accounts or session credentials; reports are regenerated on every run. They are already in `.gitignore` |
| Always run with `--project` and `--workers=1 --retries=0` | see [3.2](#32-recommended-options). The default retry makes payment tests pay again |
| Tell the group before running suites that write data | everyone shares the same QA environment and account; running at the same time competes for slots and changes each other's data. **EVN-479 TC4 closes a whole Facility for a day**, and nobody else can book it until the cleanup |
| Do not touch data created by the automation by hand | rooms / bookings / Closures with the `AUTO-` prefix are cleaned up by the tests; manual changes make the cleanup fail |
| Do not run `NGCOM-BookAndPay.spec.ts` unless a real payment is really needed | it has no switch and no cleanup; every run leaves a paid booking |
| After running suites that write data, check the report for `CLEANUP NEEDED` | only the EVN-337 payment group, the My Bookings cancellation test, EVN-426 and EVN-479 report cleanup failures. EVN-141, Room / Combine Room and EVN-64 **give no message** when the cleanup fails; check QA by the `AUTO-` prefixes; the Facility of EVN-64 TC2 cannot be deleted |
| Write bugs you find in `bug-reports/`, following the existing files | one place to record them, easy to hand over to the developers |
| After changing a shared Page Object in `tests/pages/`, run every suite that uses it | several suites share the same Page Object |

### 6.3 FAQ

| Problem | Cause / fix |
|---|---|
| `NGCOM username or password not found` | `NGCOM_USERNAME` / `NGCOM_PASSWORD` are not set in `.env`, or `.env` is not in the project root |
| After the ABO login the page goes back to "Unauthorized access" | an occasional QA problem; `ngcomLoginAndNavigate` retries automatically. If it still fails, delete `playwright/.auth/ngcom.json` and run again |
| The browser opened by the Admin tests just waits | it is waiting for you to approve Authenticator on the phone (up to 5 minutes) |
| Every Admin test fails at login | the session expired: delete `playwright/.auth/admin.json`, run again and approve the MFA again |
| A click is blocked / times out and the screenshot shows a cookie consent dialog | `AboBasePage.dismissConsentOverlay(page)` is missing in the `beforeEach` of the test |
| Occasional timeouts | the QA environment is slow. Run it once more alone with `--retries=0`; investigate only if it fails consistently |
| A test cannot find a bookable slot / room | someone changed the test data, or the slot is taken. Use the environment variables in `tests/data/*.data.ts` to choose another room or date |
| `npm test` opens the Admin browser | `npm test` runs every project (including the real payment tests); use the commands with `--project=chromium-ngcom` |
| PowerShell cannot find `npx` | Node.js is not on the PATH, see [2.2](#22-install-the-dependencies) |

### 6.4 Local Dashboard (optional)

`dashboard/` is a separate local web tool to browse the registered test modules and the run records. It is its own Node project and is installed separately:

```powershell
cd dashboard
npm install
npm run server      # Express backend, listens on 127.0.0.1 only (port 4000 by default, change with DASHBOARD_PORT)
npm run dev         # in another terminal: frontend dev server (Vite)
```

When the Dashboard is not used, this folder can be ignored; it does not affect the test runs.
