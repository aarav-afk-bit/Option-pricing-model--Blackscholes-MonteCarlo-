/* Tests for the exact touch probability (js/pricing.js) and the calculator (js/prob-calc.js).
   Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
const ctx = vm.createContext({ Math, Float64Array });
vm.runInContext(read('pricing.js'), ctx);
const C = vm.runInContext(`${read('prob-calc.js')}\n;ProbCalc`, ctx);
const touch = vm.runInContext('probTouch', ctx);
const above = vm.runInContext('probAbove', ctx);
const close = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('with no drift, touching is exactly twice finishing beyond (reflection principle)', () => {
  // r = q + sigma^2/2 makes the log-price drift zero.
  const sigma = 0.2, q = 0, r = 0.02, T = 0.25;
  close(touch(100, 110, T, r, sigma, q), 2 * above(100, 110, T, r, sigma, q), 1e-6);
  close(touch(100, 90, T, r, sigma, q), 2 * (1 - above(100, 90, T, r, sigma, q)), 1e-6);
});

test('touch probability matches a fine simulation of the path', () => {
  // Deterministic LCG + Box-Muller, 4,000 paths of 2,000 steps: the discrete monitor slightly
  // undercounts touches, so allow a couple of points.
  let seed = 7;
  const rand = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const S = 100, H = 108, T = 0.25, r = 0.065, q = 0, sigma = 0.25, steps = 2000, n = 4000;
  const dt = T / steps, mu = (r - q - sigma * sigma / 2) * dt, sd = sigma * Math.sqrt(dt);
  let hits = 0;
  for(let i = 0; i < n; i++){
    let x = Math.log(S);
    for(let j = 0; j < steps; j++){
      const z = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
      x += mu + sd * z;
      if(x >= Math.log(H)){ hits++; break; }
    }
  }
  close(touch(S, H, T, r, sigma, q), hits / n, 0.03);
});

test('touch is at least the chance of finishing beyond, and certain at the level', () => {
  for(const H of [80, 95, 105, 130]){
    const t = touch(100, H, 0.1, 0.065, 0.3, 0.01);
    const beyond = H > 100 ? above(100, H, 0.1, 0.065, 0.3, 0.01) : 1 - above(100, H, 0.1, 0.065, 0.3, 0.01);
    assert.ok(t >= beyond - 1e-12 && t <= 1);
  }
  assert.equal(touch(100, 100, 0.1, 0.05, 0.2, 0), 1);
  assert.ok(Number.isNaN(touch(100, 110, 0, 0.05, 0.2, 0)));
});

test('calculator: above + below = 1, range brackets spot', () => {
  const c = C.chances(24500, 23275, 20, 0.065, 0, 0.14);
  close(c.above + c.below, 1, 1e-12);
  assert.ok(c.touch > c.below);
  assert.ok(c.low < 24500 && c.high > 24500);
});

test('smile vol: out-of-the-money side of the nearest strike', () => {
  const legs = { 23000: { CE:{ impliedVolatility:15 }, PE:{ impliedVolatility:19 } },
                 24500: { CE:{ impliedVolatility:13 }, PE:{ impliedVolatility:13.5 } },
                 26000: { CE:{ impliedVolatility:12 }, PE:{ impliedVolatility:0 } } };
  const down = C.smileVol(legs, 24500, 23100);
  assert.equal(down.strike, 23000); close(down.vol, 0.19, 1e-12);
  const up = C.smileVol(legs, 24500, 25900);
  assert.equal(up.strike, 26000); close(up.vol, 0.12, 1e-12);
  assert.equal(C.smileVol({}, 24500, 24000), null);
});
