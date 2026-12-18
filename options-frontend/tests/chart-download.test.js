/* Tests for js/chart-download.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'chart-download.js'), 'utf8');
const C = vm.runInNewContext(`${source}\n;ChartDownload`, { String });
const day = new Date('2026-12-18T10:00:00Z');

test('file names: symbol, chart title and date, safe characters only', () => {
  assert.equal(C.filename('NIFTY', 'Implied Volatility Smile', day), 'nifty-implied-volatility-smile-2026-12-18.png');
  assert.equal(C.filename('M&M', 'Delta & Gamma vs. Spot', day), 'mandm-delta-and-gamma-vs-spot-2026-12-18.png');
  assert.equal(C.filename('', '', day), 'chart-2026-12-18.png');
  assert.ok(C.filename('X', 'a'.repeat(300), day).length <= 124);
});
