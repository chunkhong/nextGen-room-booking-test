np// Temporary READ-ONLY check (delete after use): GET only - order / payment state of the cancelled TC11 booking.
const { chromium } = require('@playwright/test');
const H = { 'x-amway-channel': 'WEB', 'x-amway-tenant': '070', 'x-amway-country': 'jp', 'x-amway-vertical': 'DEFAULT', 'accept-language': 'en-us' };
(async () => {
  const api = 'https://admin-qa.jp-preprod.ngcom.amway.net/api/combookingas/v1';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ storageState: __dirname + '/playwright/.auth/admin.json' });
  const get = async (p) => { const r = await ctx.request.get(api + p, { headers: H }); return { status: r.status(), text: await r.text() }; };
  const id = '01a1e8ec-2624-7b87-96d5-cdd714651dda';
  const s = JSON.parse((await get('/booking-sessions?limit=50&searchTerm=V1794909152804')).text).data?.bookingSessions?.[0];
  console.log('session:', JSON.stringify({ status: s?.status, order: s?.order }));
  for (const p of [`/bookings/${id}`, `/bookings/${id}/orders`, `/bookings/${id}/cancellation`]) {
    const r = await get(p);
    console.log(p, `HTTP ${r.status}`, r.text.slice(0, 900));
  }
  await browser.close();
})();
