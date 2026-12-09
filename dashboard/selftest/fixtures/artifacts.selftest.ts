import { test, expect } from '@playwright/test';

/**
 * Local fixture used only to verify Dashboard artifacts and log redaction.
 * - Uses a local headless browser; EVERY network request is aborted, the page is built with setContent.
 * - The "secrets" below are fake values that only exist in this file; they must appear as
 *   [REDACTED] in the Dashboard log / error / text artifact.
 * - Fails on purpose so that the failure screenshot, video and trace are produced.
 */
test.use({ screenshot: 'on', video: 'on', trace: 'on' });

const FAKE = {
  password: 'FakePassw0rd-SelfTest',
  token: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789',
  email: 'selftest.user@example.invalid',
  card: '4111 1111 1111 1111',
  mfa: '42',
};

test.describe('Dashboard self-test: artifacts and redaction', () => {
  test('produces a screenshot, video, trace and text attachment, then fails on purpose', async ({ page }, testInfo) => {
    await page.route('**/*', (route) => route.abort());
    await page.setContent(
      '<main style="font:24px sans-serif;padding:40px"><h1>Dashboard self-test</h1><p>Local page, no network.</p></main>',
    );
    await expect(page.getByRole('heading', { name: 'Dashboard self-test' })).toBeVisible();

    console.log(`selftest: login as ${FAKE.email} with PASSWORD=${FAKE.password}`);
    console.log(`selftest: Authorization: ${FAKE.token}`);
    console.log(`selftest: card ${FAKE.card}`);
    console.log(`[admin-setup] Enter this number in the Authenticator app: ${FAKE.mfa}`);
    console.error('selftest: this line goes to stderr');

    await testInfo.attach('self-test notes', {
      body: `password=${FAKE.password}\ntoken: ${FAKE.token}\nThis text attachment is served redacted.\n`,
      contentType: 'text/plain',
    });
    const shot = testInfo.outputPath('manual-screenshot.png');
    await page.screenshot({ path: shot });
    await testInfo.attach('manual screenshot', { path: shot, contentType: 'image/png' });

    expect(`password=${FAKE.password}`, 'intentional failure; the message must be redacted').toBe('something else');
  });
});
