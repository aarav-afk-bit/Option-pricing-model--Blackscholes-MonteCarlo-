/* Tests for js/attribution.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
const ctx = vm.createContext({ Math, Float64Array, Date });
vm.runInContext(read('pricing.js'), ctx);
const A = vm.runInContext(`${read('attribution.js')}\n;Attribution`, ctx);
const bs = vm.runInContext('blackScholes', ctx), greeks = vm.runInContext('bsGreeks', ctx);
const close = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

/* A fake /api/analyze response where the market prices exactly at Black-Scholes. */
function analysis(S, iv, days){
  const T = days / 365, g = greeks(S, 24500, T, 0.065, iv, 0);
  return { symbol:'NIFTY', expiry:'30-Dec-2026', strike:24500, optionType:'call', spot:S, daysToExpiry:days,
           impliedVolatility:{ solved:iv }, greeks:g, suggestion:{ marketPrice:bs(S, 24500, T, 0.065, iv, 0).call } };
}

test('a small move is explained almost entirely by the Greeks', () => {
  const t0 = new Date('2026-12-18T04:00:00Z'), t1 = new Date('2026-12-18T10:00:00Z');   // 6 hours later
  const before = A.snapshot(analysis(24500, 0.14, 20), t0);
  const after = A.snapshot(analysis(24560, 0.145, 20 - 0.25), t1);
  const x = A.explain(before, after);
  close(x.dS, 60, 1e-9); close(x.days, 0.25, 1e-9); close(x.dIv, 0.005, 1e-12);
  assert.ok(x.parts.price > 0 && x.parts.vol > 0 && x.parts.time < 0);
  close(x.parts.price + x.parts.vol + x.parts.time + x.parts.other, x.total, 1e-9);
  assert.ok(Math.abs(x.parts.other) < 0.1 * Math.abs(x.total), `other ${x.parts.other} of ${x.total}`);
});

test('pure time decay shows up as theta', () => {
  const before = A.snapshot(analysis(24500, 0.14, 20), new Date('2026-12-18T00:00:00Z'));
  const after = A.snapshot(analysis(24500, 0.14, 19), new Date('2026-12-19T00:00:00Z'));
  const x = A.explain(before, after);
  close(x.parts.price, 0, 1e-12); close(x.parts.vol, 0, 1e-12);
  close(x.parts.time, x.total, Math.abs(x.total) * 0.03);
});

test('different contracts or missing prices are not compared', () => {
  const a = A.snapshot(analysis(24500, 0.14, 20));
  assert.equal(A.explain(null, a), null);
  assert.equal(A.explain({ ...a, key:'other' }, a), null);
  assert.equal(A.explain({ ...a, price:null }, a), null);
});
