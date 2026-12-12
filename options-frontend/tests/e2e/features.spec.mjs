// End-to-end checks of the cards and tools added after the first browser tests:
// scanner, term structure, strategy builder, watchlist, shareable links,
// CSV export, print layout and the installable-app service worker.
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const CHART_JS = fileURLToPath(new URL('./node_modules/chart.js/dist/chart.umd.js', import.meta.url));

// Once the app's service worker controls the page (after a reload, or in a second tab), Playwright's
// request routing no longer sees its requests and the page would reach the real backend. Block it in
// every test except the one that checks it.
test.use({ serviceWorkers: 'block' });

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
});

test.afterEach(async ({ page }) => {
  expect(page.errors, 'uncaught errors in the page').toEqual([]);
});

const status = (page) => page.locator('#statusText');
const chartOn = (page, id) => page.waitForFunction((canvas) => !!(window.Chart && Chart.getChart(canvas)), id);

async function pickNifty(page, path = '/'){
  await page.goto(path);
  await expect(status(page)).toContainText('CONNECTED');
  await page.locator('.chip[data-symbol="NIFTY"]').click();
  await expect(status(page)).toContainText('LIVE CHAIN LOADED — NIFTY');
}

test('the mispricing scanner ranks options against the fitted smile', async ({ page }) => {
  await pickNifty(page);
  await expect(page.locator('#scanBody .scan-table').first()).toBeVisible();
  await expect(page.locator('#scanBody')).toContainText('Scanned');
  // Clicking a result loads that option into the dashboard and analyses it.
  const row = page.locator('#scanBody tr[data-strike]').first();
  const strike = await row.getAttribute('data-strike');
  await row.click();
  await expect(status(page)).toContainText(`LIVE — NIFTY ${strike}`);
});

test('the term structure charts ATM volatility across expiries', async ({ page }) => {
  await pickNifty(page);
  await expect(page.locator('#termTag')).not.toHaveText(/loading|unavailable/);
  await chartOn(page, 'chartTerm');
  await expect(page.locator('#termFoot')).not.toContainText('Pick a symbol');
});

test('the strategy builder prices a preset and shows its risk', async ({ page }) => {
  await pickNifty(page);
  await page.locator('#stratPresets [data-preset="ironCondor"]').click();
  await expect(page.locator('#stratLegs tr')).toHaveCount(4);
  const results = page.locator('#stratResults');
  await expect(results).toContainText('Max profit');
  await expect(results).toContainText('Max loss');
  await expect(results).toContainText('Breakevens');
  await expect(results).toContainText('Net credit');           // an iron condor collects premium
  await chartOn(page, 'stratChart');
});

test('the watchlist saves a symbol and survives a reload', async ({ page }) => {
  await pickNifty(page);
  await page.locator('#wlToggle').click();
  await expect(page.locator('#wlToggle')).toContainText('saved');
  // A fresh visit (no shared-link hash, which would reopen the contract by itself).
  await page.goto('/');
  await expect(status(page)).toContainText('CONNECTED');
  await expect(page.locator('#wlChips .wl-go[data-symbol="NIFTY"]')).toBeVisible();
  await page.locator('#wlChips .wl-go[data-symbol="NIFTY"]').click();
  await expect(status(page)).toContainText('LIVE CHAIN LOADED — NIFTY');
  await page.locator('#wlChips .wl-remove[data-symbol="NIFTY"]').click();
  await expect(page.locator('#wlChips')).toContainText('Pick a symbol');
});

test('a shared link reopens the same contract', async ({ page }) => {
  await pickNifty(page);
  await page.locator('#btnPut').click();
  await page.locator('#fetchBtn').click();
  await expect(status(page)).toContainText('LIVE — NIFTY 24500 PUT');
  const link = page.url();
  expect(link).toContain('NIFTY');
  const fresh = await page.context().newPage();
  fresh.errors = [];
  fresh.on('pageerror', (err) => fresh.errors.push(err.message));
  await fresh.route('**/js/config.js', (route) => route.fulfill({
    contentType: 'application/javascript', body: 'window.OPTIONS_API_BASE = "http://localhost:5000";',
  }));
  await fresh.route('**/cdnjs.cloudflare.com/ajax/libs/Chart.js/**', (route) => route.fulfill({ contentType: 'application/javascript', path: CHART_JS }));
  await fresh.goto(link);
  await expect(fresh.locator('#statusText')).toContainText('LIVE — NIFTY 24500 PUT');
  expect(fresh.errors).toEqual([]);
});

test('CSV export downloads the analysis', async ({ page }) => {
  await pickNifty(page);
  await page.locator('#fetchBtn').click();
  await expect(status(page)).toContainText('LIVE —');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#exportCsvBtn').click()]);
  expect(download.suggestedFilename()).toMatch(/NIFTY.*\.csv$/);
  const text = await (await download.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString('utf8'));
  expect(text).toContain('NIFTY');
  expect(text).toContain('24500');
  expect(text).toContain('monteCarlo');
});

test('the print layout adds a report header and hides the controls', async ({ page }) => {
  await pickNifty(page);
  await page.locator('#fetchBtn').click();
  await expect(status(page)).toContainText('LIVE —');
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
  await page.locator('#printReportBtn').click();
  expect(await page.evaluate(() => window.__printed)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.print-header')).toContainText('Options analysis — NIFTY 24,500 CALL');
  await expect(page.locator('#stratPresets')).toBeHidden();
  await expect(page.locator('#fetchBtn')).toBeHidden();
});

test.describe('installable app', () => {
  test.use({ serviceWorkers: 'allow' });

  test('manifest and service worker', async ({ page }) => {
    await page.goto('/');
    const manifest = await page.locator('link[rel="manifest"]').getAttribute('href');
    const body = await (await page.request.get(manifest)).json();
    expect(body.icons.length).toBeGreaterThan(0);
    expect(body.start_url).toBeTruthy();
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
    expect(scope).toContain('http://localhost:8080/');
  });
});
