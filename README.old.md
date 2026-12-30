# Playwright Automated Test Project

This project uses [Playwright](https://playwright.dev/) + TypeScript to write end-to-end (E2E) automated tests.

## Folder structure

```
playwright-tests/
├── package.json
├── tsconfig.json
├── playwright.config.ts   # Playwright global config (baseURL, timeouts, reports and so on)
├── .env                   # environment variables (accounts, passwords, URLs; not committed)
├── .env.example           # sample .env file, shared with the team
├── .gitignore
├── utils/
│   ├── login.ts           # Azure AD SSO login helper (used by EVN-T205)
│   └── ngcomLogin.ts      # helper for the NGCOM site's own login form (used by NGCOM-MyBookings)
├── tests/
│   ├── EVN-T205.spec.ts          # test: server 500 on save, the form data is kept
│   └── NGCOM-MyBookings.spec.ts  # test: Room Booking - My Bookings (予約一覧)
└── README.md
```

## Setup

### 1. Install the dependencies

```bash
cd playwright-tests
npm install
```

### 2. Install the Playwright browsers

```bash
npx playwright install
```

### 3. Configure the environment variables

Copy `.env.example` to `.env` (the project already contains a `.env`; edit it directly to change the accounts, passwords or URLs):

```bash
copy .env.example .env   # Windows
# or
cp .env.example .env     # macOS / Linux
```

`.env` contents:

| Variable | Description |
| --- | --- |
| `BASE_URL` | base address of the target system |
| `LOGIN_URL` | login page address (optional, the login logic detects the login page by itself) |
| `FACILITY_BOOKING_URL` | full address of the Facility Booking page (the page under test) |
| `TEST_USERNAME` | login account |
| `TEST_PASSWORD` | login password |

> ⚠️ **Note**: `.env` contains real accounts, passwords and other sensitive data. It is excluded in `.gitignore`; never commit it.

## Running the tests

```bash
# run all tests headless
npm test

# headed mode (watch the browser actions)
npm run test:headed

# debug mode (step by step, Playwright Inspector)
npm run test:debug

# UI mode (visual test runner, recommended for daily debugging)
npm run test:ui

# run one test file only
npx playwright test tests/EVN-T205.spec.ts

# open the HTML report of the last run
npm run report
```

### Live demo in the terminal (EVN-141 Equipment as an example)

```powershell
cd C:\Users\User\test\playwright-tests
$env:Path = "C:\Users\User\nodejs;$env:Path"   # needed when Node.js is not on the PATH of this machine
$env:SLOWMO = "500"                            # slow every action down by 500 ms, easier to watch (optional)
npm run demo:equipment                         # opens the browser and runs all Equipment tests live

# demo only one test
npm run demo:equipment -- -g "3. Add New Equipment"
```

After the demo, run `Remove-Item Env:SLOWMO -ErrorAction SilentlyContinue` to restore the normal speed
(an environment variable only applies to the terminal where it was set; it is gone after closing the terminal or in a new one).

## Test cases

### EVN-T205 (ADM-FACILITYMGMT-610) — Preserve Data On Server Error During Save

**Scenario**: when a new Facility is added on the Facility Booking page and the save API returns a 500 server error, the page must:
1. show an error message (Toast / Error Notice);
2. keep every value the user entered in the form, without clearing it.

**Steps**:
1. log in automatically (when the login page is detected) and open the `Facility Booking` page;
2. click `Add New Facility` to open the form;
3. fill in Facility Name, Description, Status, Contact Phone, Address 1, City, State/Province, ZIP and the other fields;
4. intercept the save request with `page.route('**/api/**', ...)` and return a simulated 500;
5. click `Save` to trigger the save;
6. assert that the page shows the 500 error message;
7. assert that every form field still keeps its value.

## Troubleshooting

- **Locator not found / assertion timeout**: this test was written from the requirement description, so the real page DOM (especially the implementation of the dropdowns and the Toast message) may differ slightly. When it fails:
  1. step through it with `npm run test:debug` or `npm run test:ui` and look at the real page elements;
  2. adjust the selectors in `tests/EVN-T205.spec.ts` to the real DOM (e.g. the name parameter of `getByLabel`, `getByRole`).
- **Login fails**: check that the account and password in `.env` are correct, or whether the login page structure matches the detection logic in `utils/login.ts`; adjust the locators in `performLogin` if needed.
- **The 500 interception is too broad**: `**/api/**` intercepts every request under `/api/`. If the save API of the target system has a more specific path (e.g. `**/api/facility/save`), use a more precise pattern so other required requests of the page (such as reading the user information after login) are not affected.

### NGCOM-MyBookings (ngcom.qa.amway.co.jp) — Room Booking / My Bookings (予約一覧)

**Scenario**: verifies the core features of the My Bookings (予約一覧) page of the NGCOM Room Booking module,
including login, tab switching, the data of the 今後の予約 / 過去の予約 sections, and the Booking Details page
and Cancel Booking flow written in advance from the design.

**Login**: the site uses its own login form (not Azure AD SSO). A business page opened without login shows the
"Unauthorized access" page; click "Log in" to go to the login page, enter the email (メールアドレス)
and password (パスワード) and submit with "ログイン". The login logic is in [`utils/ngcomLogin.ts`](utils/ngcomLogin.ts:1).

**Login state reuse**: the `ngcom-setup` project of `playwright.config.ts` ([`tests/ngcom.setup.ts`](tests/ngcom.setup.ts:1))
logs in only once before the NGCOM tests and saves the login state to `playwright/.auth/ngcom.json` (added to `.gitignore`);
the `chromium-ngcom` project reuses it through `storageState`. When the login state has expired or the page goes back to the blocking page after login,
`ngcomLoginAndNavigate()` runs the full login again (with several retries).

**Test list** (12 tests in [`tests/NGCOM-MyBookings.spec.ts`](tests/NGCOM-MyBookings.spec.ts:1)):

| # | Test | Status |
| --- | --- | --- |
| 1 | After login the My Bookings page opens | runs normally |
| 2 | The "今後の予約" section and its count are shown correctly | runs normally |
| 3 | The "過去の予約" section and its count are shown correctly | runs normally |
| 4 | "今後の予約" cards show room name / location / date | runs normally |
| 5 | "過去の予約" cards show room name / location / date | runs normally |
| 6 | The state is correct after switching to the "部屋を予約" tab | runs normally |
| 7 | The state is correct after switching to the "施設" tab | runs normally |
| 8 | The data stays the same after switching tabs and back | runs normally |
| 9 | Clicking a booking card opens the Booking Details page | ⚠️ written in advance from the design; when the feature is not developed / enabled on the environment, it runs `test.skip()` automatically |
| 10 | The details page shows the Share Booking / Add to Calendar entries | ⚠️ same as above, depends on the navigation of test 9 |
| 11 | The details page opens the cancellation dialog and the cancellation policy | ⚠️ same as above, depends on the navigation of test 9 |
| 12 | After confirming the cancellation the cancelled status is shown | ⚠️ off by default (to avoid polluting the shared QA data); only runs with `NGCOM_RUN_DESTRUCTIVE_TESTS=true` |

> Tests 9~11 were written **in advance** from the design given by the requester (screenshots of the Booking Details / Cancel Booking flow).
> It was confirmed that on the current QA environment clicking a booking card does not yet open a details page or a details panel
> (the feature may still be in development). The tests have built-in navigation detection (see the `openBookingDetails()` helper):
> once the feature is released, these tests change from "skipped" to really running their assertions, **without any change to the test code**.

**How to run**:

```bash
npx playwright test tests/NGCOM-MyBookings.spec.ts
```

**Environment variables** (see `.env` / `.env.example`):

| Variable | Description |
| --- | --- |
| `NGCOM_BOOKING_URL` | address of the Room Booking page |
| `NGCOM_USERNAME` | login email |
| `NGCOM_PASSWORD` | login password |
| `NGCOM_RUN_DESTRUCTIVE_TESTS` | whether to run the destructive test that really cancels a booking, default `false` |
