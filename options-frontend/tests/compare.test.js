/* Tests for js/compare.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'compare.js'), 'utf8');
const C = vm.runInNewContext(`${source}\n;CompareMath`, { Date, URLSearchParams, String });

const analysis = (strike, type = 'put') => ({
  symbol:'NIFTY', expiry:'30-Dec-2026', strike, optionType:type, daysToExpiry:16, spot:24512.35,
  blackScholes:{ call:329.05, put:246.99 }, impliedVolatility:{ solved:0.1318, nseReported:0.14 },
  greeks:{ callDelta:0.54, putDelta:-0.46 },
  suggestion:{ marketPrice:230.37, mispricingPct:-6.73, thetaPerDay:-6.2, verdict:'ATTRACTIVE' },
});

test('an analysis becomes a compact row for its side', () => {
  const put = C.entry(analysis(24500), new Date('2026-12-15T10:00:00Z'));
  assert.equal(put.key, 'NIFTY|30-Dec-2026|24500|put');
  assert.equal(put.fair, 246.99);
  assert.equal(put.delta, -0.46);
  assert.equal(put.iv, 0.1318);
  assert.equal(put.verdict, 'ATTRACTIVE');
  assert.equal(put.at, '2026-12-15T10:00:00.000Z');
  const call = C.entry(analysis(24500, 'call'));
  assert.equal(call.fair, 329.05);
  assert.equal(call.delta, 0.54);
});

test('newest first, one row per contract, capped', () => {
  let list = [];
  for(const k of [24000, 24100, 24200]) list = C.add(list, C.entry(analysis(k)));
  list = C.add(list, C.entry(analysis(24000)));             // re-analysed: moves to the top
  assert.deepEqual(Array.from(list, (r) => r.strike), [24000, 24200, 24100]);
  for(let k = 0; k < 20; k++) list = C.add(list, C.entry(analysis(25000 + k)));
  assert.equal(list.length, C.MAX);
});

test('a row reopens through the shared-link hash', () => {
  assert.equal(C.hashFor(C.entry(analysis(24500))), '#s=NIFTY&e=30-Dec-2026&k=24500&t=put');
});
