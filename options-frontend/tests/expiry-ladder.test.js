/* Tests for js/expiry-ladder.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
const ctx = vm.createContext({ Math, Float64Array });
vm.runInContext(read('pricing.js'), ctx);
const L = vm.runInContext(`${read('expiry-ladder.js')}\n;ExpiryLadder`, ctx);
const close = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('price: mid when quoted, else last', () => {
  assert.equal(L.price({ bid:10, ask:12, lastPrice:50 }), 11);
  assert.equal(L.price({ bid:0, ask:0, lastPrice:50 }), 50);
  assert.equal(L.price({}), null);
  assert.equal(L.price(null), null);
});

test('a row has greeks from its own IV and time value per day', () => {
  const r = L.row('30-Dec-2026', 14, { bid:300, ask:302, impliedVolatility:14 }, 24600, 24500, 'call', 0.065, 0);
  assert.equal(r.premium, 301);
  close(r.timeValue, 201, 1e-9);                   // 301 - 100 intrinsic
  close(r.timeValuePerDay, 201 / 14, 1e-9);
  assert.ok(r.delta > 0.5 && r.delta < 1 && r.thetaDay < 0);
  const put = L.row('x', 30, { lastPrice:80, impliedVolatility:16 }, 24600, 24000, 'put', 0.065, 0);
  assert.ok(put.delta < 0);
});

test('extra premium per extra day versus the nearest expiry', () => {
  const rows = [{ days:7, premium:100 }, { days:35, premium:240 }, { days:63, premium:null }, { days:91, premium:380 }];
  const x = L.extraPerDay(rows);
  assert.equal(x[0], null);
  close(x[1], 5, 1e-12);
  assert.equal(x[2], null);
  close(x[3], 280 / 84, 1e-12);
});
