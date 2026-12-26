/* Tests for js/strategy-risk.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'strategy-risk.js'), 'utf8');
const R = vm.runInNewContext(`${source}\n;StrategyRisk`, { Math, Float64Array, Array });
function lcg(seed){ return () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296; }

test('stats: VaR and expected shortfall of a known sample', () => {
  const pnls = Array.from({ length:100 }, (_, i) => i - 20);   // -20 .. 79
  const s = R.stats(pnls);
  assert.equal(s.var95, 16);                 // 5th worst of 100 is -16
  assert.equal(s.es95, 18);                  // mean of -20..-16
  assert.equal(s.worst, -20);
  assert.equal(s.pProfit, 0.79);
  assert.equal(s.mean, 29.5);
});

test('simulated prices have the risk-neutral mean and the requested volatility', () => {
  const S = 100, T = 0.25, r = 0.05, sigma = 0.2;
  for(const tails of ['normal', 'fat']){
    const p = R.prices(S, T, r, 0, sigma, 60000, tails, lcg(11));
    const logs = Array.from(p, (x) => Math.log(x / S));
    const m = logs.reduce((a, b) => a + b, 0) / logs.length;
    const sd = Math.sqrt(logs.reduce((a, b) => a + (b - m) ** 2, 0) / logs.length);
    assert.ok(Math.abs(sd - sigma * Math.sqrt(T)) < 0.004, `${tails} sd ${sd}`);
    const mean = Array.from(p).reduce((a, b) => a + b, 0) / p.length;
    assert.ok(Math.abs(mean - S * Math.exp(r * T)) < 0.6, `${tails} mean ${mean}`);
  }
});

test('fat tails put more weight beyond 3 standard deviations', () => {
  const rand = lcg(5), n = 100000;
  let normalTail = 0, fatTail = 0;
  for(let i = 0; i < n; i++){
    if(Math.abs(R.normal(rand)) > 3) normalTail++;
    if(Math.abs(R.fatTail(rand)) > 3) fatTail++;
  }
  assert.ok(fatTail > 2 * normalTail, `${fatTail} vs ${normalTail}`);
});

test('histogram covers every value', () => {
  const h = R.histogram([1, 2, 2, 3, 10], 3);
  assert.equal(h.counts.reduce((a, b) => a + b, 0), 5);
  assert.equal(h.edges.length, 4);
  assert.equal(R.histogram([5, 5], 2).counts.reduce((a, b) => a + b, 0), 2);
});
