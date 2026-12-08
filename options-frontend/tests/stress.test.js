/* Tests for the stress-grid maths in js/stress.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
const ctx = vm.createContext({ Math, Float64Array });
vm.runInContext(read('pricing.js'), ctx);
const M = vm.runInContext(`${read('stress.js')}\n;StressMath`, ctx);
const bs = vm.runInContext('blackScholes', ctx);

const p = { S: 24500, K: 24500, r: 0.065, q: 0, sigma: 0.14 };
const premium = bs(24500, 24500, 30 / 365, 0.065, 0.14, 0).call;

test('the centre cell is zero when bought at fair value right now', () => {
  const cells = M.grid(p, 'call', premium, 75, 1, 30);
  const i = M.SPOT_MOVES.indexOf(0), j = M.VOL_SHIFTS.indexOf(0);
  assert.ok(Math.abs(cells[i][j]) < 1e-9);
  assert.equal(cells.length, M.SPOT_MOVES.length);
  assert.equal(cells[0].length, M.VOL_SHIFTS.length);
});

test('a long call gains with price and volatility; a short is the mirror image', () => {
  const long = M.grid(p, 'call', premium, 1, 1, 30), short = M.grid(p, 'call', premium, 1, -1, 30);
  const i = M.SPOT_MOVES.indexOf(0), j = M.VOL_SHIFTS.indexOf(0);
  assert.ok(long[i + 1][j] > 0 && long[i - 1][j] < 0);
  assert.ok(long[i][j + 1] > 0 && long[i][j - 1] < 0);
  long.forEach((row, a) => row.forEach((v, b) => assert.ok(Math.abs(v + short[a][b]) < 1e-9)));
});

test('at expiry volatility no longer matters', () => {
  const cells = M.grid(p, 'put', 300, 1, 1, 0);
  cells.forEach((row) => row.forEach((v) => assert.ok(Math.abs(v - row[0]) < 1e-9)));
  const down10 = cells[0][0];
  assert.ok(Math.abs(down10 - (24500 - 24500 * 0.9 - 300)) < 1e-6);
});

test('extremes, days left and heat colours', () => {
  const cells = M.grid(p, 'call', premium, 1, 1, 30);
  const { worst, best } = M.extremes(cells);
  assert.equal(worst.move, -0.10); assert.equal(worst.shift, -0.10);
  assert.equal(best.move, 0.10); assert.equal(best.shift, 0.10);
  assert.equal(M.daysLeftAfter(30, '0'), 30);
  assert.equal(M.daysLeftAfter(30, '7'), 23);
  assert.equal(M.daysLeftAfter(5, '7'), 0);
  assert.equal(M.daysLeftAfter(31, 'half'), 16);
  assert.equal(M.daysLeftAfter(30, 'expiry'), 0);
  assert.match(M.heat(10, 100), /^rgba\(61,220,132,/);
  assert.match(M.heat(-10, 100), /^rgba\(255,92,92,/);
  assert.equal(M.heat(0, 100), 'transparent');
});
