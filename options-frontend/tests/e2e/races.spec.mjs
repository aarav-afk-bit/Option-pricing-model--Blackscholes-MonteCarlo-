// Out-of-order responses: an older, slower request must never overwrite a newer one.
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const CHART_JS = fileURLToPath(new URL('./node_modules/chart.js/dist/chart.umd.js', import.meta.url));
const SLOW_MS = 2500;

test.use({ serviceWorkers: 'block' });   // keep page.route in charge of every request

test.beforeEach(async ({ page }) => {
  await page.route('**/js/config.js', (route) => route.fulfill({
    contentType: 'application/javascript', body: 'window.OPTIONS_API_BASE = "http://localhost:5000";',
  }));
  await page.route('**/cdnjs.cloudflare.com/ajax/libs/Chart.js/**', (route) => route.fulfill({
    contentType: 'application/javascript', path: CHART_JS,
  }));
  await page.route('**/fonts.googleapis.com/**', (route) => route.abort());
  page.errors = [];
  page.on('pageerror', (err) => page.errors.push(err.message));
  await page.goto('/');
  await expect(page.locator('#statusText')).toContainText('CONNECTED');
  await page.locator('.chip[data-symbol="NIFTY"]').click();
  await expect(page.locator('#statusText')).toContainText('LIVE CHAIN LOADED — NIFTY');
});

test.afterEach(async ({ page }) => {
  expect(page.errors, 'uncaught errors in the page').toEqual([]);
});

const pickStrike = (page, strike) => page.evaluate((k) => {
  const sel = document.getElementById('strikeSelect');
  sel.value = k;
  sel.dispatchEvent(new Event('change'));
}, String(strike));

test('a slow earlier analysis does not overwrite a newer one', async ({ page }) => {
  await page.route('http://localhost:5000/api/analyze/**', async (route) => {
    if(route.request().url().includes('strike=24000')) await new Promise((r) => setTimeout(r, SLOW_MS));
    await route.continue();
  });
  // Two analyses in flight, as when the scanner or a shared link starts one while another runs.
  await pickStrike(page, 24000);
  await page.evaluate(() => { fetchLiveAndAnalyze(); });
  await pickStrike(page, 24500);
  await page.evaluate(() => { fetchLiveAndAnalyze(); });
  await expect(page.locator('#statusText')).toContainText('LIVE — NIFTY 24500');
  await page.waitForTimeout(SLOW_MS + 500);                 // the slow one has answered by now
  await expect(page.locator('#statusText')).toContainText('LIVE — NIFTY 24500');
  await expect(page.locator('#ctStrike')).toHaveText(/24500|24,500/);
  await expect(page.locator('#fetchBtn')).not.toHaveClass(/loading/);
});

test('switching expiry twice leaves the strikes and days of the one selected', async ({ page }) => {
  const expiries = await page.locator('#expirySelect option').evaluateAll((o) => o.map((x) => x.value));
  const [first, second] = expiries;
  await page.route('http://localhost:5000/api/option-chain/**', async (route) => {
    if(route.request().url().includes(encodeURIComponent(second)) || route.request().url().includes(second)){
      await new Promise((r) => setTimeout(r, SLOW_MS));
    }
    await route.continue();
  });
  await page.locator('#expirySelect').selectOption(second);    // slow to load
  await page.locator('#expirySelect').selectOption(first);     // already loaded
  await expect(page.locator('#statusText')).toContainText('LIVE CHAIN LOADED');
  await page.waitForTimeout(SLOW_MS + 500);
  const expected = await page.evaluate((e) => String(daysToExpiry(e)), first);
  await expect(page.locator('#expirySelect')).toHaveValue(first);
  await expect(page.locator('#pDays')).toHaveValue(expected);
  await expect(page.locator('#statusText')).toContainText('LIVE CHAIN LOADED');
});
