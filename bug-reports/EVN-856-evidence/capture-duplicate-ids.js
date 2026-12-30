/**
 * EVN-856 evidence: catch a NATURAL duplicate radio id in the 施設 filter of the ABO search results page.
 *
 * Every page load gives each facility radio a random id "facility-NNNN". This script reloads the page until two radios
 * share an id, without changing the ids, then saves into captures/<timestamp>/:
 *   ids.json                    every radio (position, id, value, label) + duplicates + result of clicking the 2nd label
 *   filter-aria.yml             accessibility snapshot of the filter (merged / missing radio names)
 *   1-page.png / 2-filter.png   untouched page and filter
 *   3-filter-marked.png         duplicates outlined in red (style only, after the untouched screenshots)
 *   4-after-click.png           after clicking the label of the second duplicate
 *   trace.zip                   trace of that page load only. CONTAINS SESSION COOKIES: git-ignored, do not share publicly
 * attempts.jsonl gets one line per page load (all ids), also for loads without a duplicate.
 *
 * Read-only: every non-GET combookingas request is aborted; the script only opens the page and clicks a filter.
 * Run from the project root (needs a valid playwright/.auth/ngcom.json):
 *   node bug-reports/EVN-856-evidence/capture-duplicate-ids.js [maxAttempts, default 300]
 */
const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const AUTH = path.join(ROOT, 'playwright', '.auth', 'ngcom.json');
const URL_RESULTS = `${process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking'}/rooms`;
const MAX = Number(process.argv[2] || 300);
const MAX_FAILED_LOADS = 3;

const readRadios = (group) =>
  group.getByTestId('radio-test-id').evaluateAll((items) =>
    items.map((item, i) => {
      const input = item.querySelector('input[type="radio"]');
      const label = item.querySelector('label');
      return {
        position: i + 1, id: input?.id ?? '', value: input?.value ?? '', label: item.innerText.trim(),
        labelFor: label?.htmlFor ?? '', checked: !!input?.checked,
      };
    })
  );

/** Radios of the filter once the list has stopped changing */
async function stableRadios(page, group) {
  await group.getByTestId('radio-test-id').first().waitFor({ timeout: 45000 });
  let before = '';
  for (let i = 0; i < 20; i++) {
    const radios = await readRadios(group);
    const now = JSON.stringify(radios.map((r) => [r.id, r.value]));
    if (now === before) return radios;
    before = now;
    await page.waitForTimeout(400);
  }
  throw new Error('the facility filter did not become stable');
}

function duplicatesOf(radios) {
  const byId = new Map();
  for (const r of radios) if (r.id) byId.set(r.id, [...(byId.get(r.id) ?? []), r]);
  return [...byId.values()].filter((rs) => rs.length > 1);
}

async function saveEvidence(page, group, dir, attempt, radios, duplicates) {
  const file = path.join(dir, 'ids.json');
  const evidence = {
    issue: 'EVN-856', natural: true, capturedAt: new Date().toISOString(), attempt, url: page.url(), duplicates, radios,
  };
  fs.writeFileSync(file, JSON.stringify(evidence, null, 2)); // saved first, so a later error cannot lose it
  await page.screenshot({ path: path.join(dir, '1-page.png'), fullPage: true });
  await group.screenshot({ path: path.join(dir, '2-filter.png') });
  fs.writeFileSync(path.join(dir, 'filter-aria.yml'), await group.ariaSnapshot());

  const items = group.getByTestId('radio-test-id');
  const positions = duplicates.flat().map((r) => r.position - 1);
  const mark = (outline) =>
    items.evaluateAll((els, a) => { for (const p of a.positions) els[p].style.outline = a.outline; }, { positions, outline });
  await mark('3px solid red');
  await group.screenshot({ path: path.join(dir, '3-filter-marked.png') });
  await mark('');

  // what a user gets when clicking the label of the second radio that shares the id
  const second = duplicates[0][1];
  await items.nth(second.position - 1).locator('label').click();
  await page.waitForTimeout(4000);
  const after = await readRadios(group);
  const selected = new URL(page.url()).searchParams.get('facilityId');
  evidence.click = {
    clickedLabel: second.label,
    expectedFacilityId: second.value,
    selectedFacilityIdInUrl: selected,
    selectedNameInUrl: radios.find((r) => r.value === selected)?.label ?? null,
    checkedRadios: after.filter((r) => r.checked).map((r) => r.label),
    urlAfter: page.url(),
  };
  fs.writeFileSync(file, JSON.stringify(evidence, null, 2));
  await page.screenshot({ path: path.join(dir, '4-after-click.png'), fullPage: true });
  return evidence;
}

(async () => {
  if (!fs.existsSync(AUTH)) throw new Error(`${AUTH} is missing; run: npx playwright test --project=ngcom-setup`);
  const run = new Date().toISOString().replace(/[:.]/g, '-');
  const browser = await chromium.launch();
  const context = await browser.newContext({ storageState: AUTH, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 } });
  const blocked = [];
  await context.route('**/api/combookingas/**', (route) => {
    if (route.request().method() === 'GET') return route.continue();
    blocked.push(`${route.request().method()} ${route.request().url()}`);
    return route.abort();
  });
  await context.tracing.start({ screenshots: true, snapshots: true });
  let failedInARow = 0;
  let hit = false;
  try {
    for (let attempt = 1; attempt <= MAX && !hit; attempt++) {
      await context.tracing.startChunk({ title: `EVN-856 attempt ${attempt}` });
      const page = await context.newPage();
      let tracePath;
      try {
        await page.goto(URL_RESULTS, { waitUntil: 'domcontentloaded' });
        const group = page.getByTestId('search-filter-facility-group');
        const radios = await stableRadios(page, group);
        failedInARow = 0;
        const duplicates = duplicatesOf(radios);
        const line = { run, attempt, at: new Date().toISOString(), radios: radios.length, duplicates: duplicates.length, ids: radios.map((r) => r.id) };
        fs.appendFileSync(path.join(__dirname, 'attempts.jsonl'), `${JSON.stringify(line)}\n`);
        console.log(`#${attempt} radios=${radios.length} duplicates=${duplicates.length}`);
        if (duplicates.length) {
          hit = true;
          const dir = path.join(__dirname, 'captures', run);
          fs.mkdirSync(dir, { recursive: true });
          tracePath = path.join(dir, 'trace.zip');
          const e = await saveEvidence(page, group, dir, attempt, radios, duplicates);
          console.log(`HIT ${dir}\n${JSON.stringify({ duplicates: e.duplicates, click: e.click }, null, 2)}`);
        }
      } catch (e) {
        console.log(`#${attempt} ERROR ${page.url()} ${String(e).slice(0, 300)}`);
        if (!hit && ++failedInARow >= MAX_FAILED_LOADS) {
          throw new Error(`${MAX_FAILED_LOADS} page loads failed in a row: QA is down or the session expired (npx playwright test --project=ngcom-setup)`);
        }
      } finally {
        await context.tracing.stopChunk(tracePath ? { path: tracePath } : undefined);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`aborted non-GET requests: ${blocked.length}`);
  console.log(hit ? 'RESULT captured' : `RESULT no duplicate in ${MAX} page loads`);
})().catch((e) => {
  console.error(`RESULT error ${e}`);
  process.exitCode = 1;
});
