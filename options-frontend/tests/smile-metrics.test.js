/* Tests for js/smile-metrics.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
const ctx = vm.createContext({ Math, Float64Array });
vm.runInContext(read('pricing.js'), ctx);
const M = vm.runInContext(`${read('smile-metrics.js')}\n;SmileMetrics`, ctx);
const close = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

const S = 24500, T = 30 / 365, r = 0.065, q = 0;
function chain(ivOf){
  const legs = {};
  for(let k = 21000; k <= 28000; k += 100) legs[k] = { CE:{ impliedVolatility:ivOf(k) * 100 }, PE:{ impliedVolatility:ivOf(k) * 100 } };
  return legs;
}

test('a flat smile has zero risk reversal and butterfly', () => {
  const m = M.metrics(chain(() => 0.15), S, T, r, q);
  close(m.atm, 0.15, 1e-12);
  close(m.d25.rr, 0, 1e-12); close(m.d25.bf, 0, 1e-12);
  close(m.d10.rr, 0, 1e-12);
  assert.match(M.reading(m), /little skew/);
});

test('a downward skew gives a negative risk reversal; a smile gives a positive butterfly', () => {
  const F = S * Math.exp(r * T);
  const skew = M.metrics(chain((k) => 0.15 - 0.4 * Math.log(k / F)), S, T, r, q);
  assert.ok(skew.d25.rr < -0.005 && skew.d10.rr < skew.d25.rr);    // steeper further out
  assert.match(M.reading(skew), /puts cost .* more/);
  const smile = M.metrics(chain((k) => 0.15 + 3 * Math.log(k / F) ** 2), S, T, r, q);
  assert.ok(smile.d25.bf > 0.001 && Math.abs(smile.d25.rr) < 0.003);
  assert.ok(smile.d10.bf > smile.d25.bf);
});

test('interpolates IV at an exact delta and reports gaps as null', () => {
  const pts = [{ side:'call', delta:0.2, iv:0.12 }, { side:'call', delta:0.3, iv:0.14 }];
  close(M.ivAtDelta(pts, 'call', 0.25), 0.13, 1e-12);
  assert.equal(M.ivAtDelta(pts, 'call', 0.5), null);
  assert.equal(M.ivAtDelta(pts, 'put', 0.25), null);
  const m = M.metrics({}, S, T, r, q);
  assert.equal(m.d25.rr, null);
  assert.match(M.reading(m), /Not enough/);
});
