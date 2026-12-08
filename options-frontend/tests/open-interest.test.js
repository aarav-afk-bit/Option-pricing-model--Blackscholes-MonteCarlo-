/* Tests for the pure open-interest maths in js/open-interest.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'open-interest.js'), 'utf8');
const OI = vm.runInNewContext(`${source}\n;OIMath`, {});

const legs = {
  '24000': { CE:{ openInterest:100, changeInOpenInterest:10 }, PE:{ openInterest:900, changeInOpenInterest:300 } },
  '24500': { CE:{ openInterest:500, changeInOpenInterest:50 }, PE:{ openInterest:600, changeInOpenInterest:-20 } },
  '25000': { CE:{ openInterest:1000, changeInOpenInterest:400 }, PE:{ openInterest:50, changeInOpenInterest:5 } },
  '23500': { CE:{ openInterest:20 }, PE:{ openInterest:300, changeInOpenInterest:30 } },
};

test('rows are sorted by strike with missing fields as zero', () => {
  const rows = OI.rowsFrom(legs);
  assert.deepEqual(Array.from(rows, r => r.strike), [23500, 24000, 24500, 25000]);
  assert.equal(rows[0].callChg, 0);
  assert.equal(OI.rowsFrom(undefined).length, 0);
});

test('max pain is where holders collect least', () => {
  const rows = OI.rowsFrom(legs);
  const curve = OI.payoutCurve(rows);
  // Settling at 24,500: calls 23,500 & 24,000 pay 1000*20 + 500*100; puts 25,000 pays 500*50.
  const at = curve.find(p => p.settle === 24500);
  assert.equal(at.calls, 20 * 1000 + 100 * 500);
  assert.equal(at.puts, 50 * 500);
  const best = curve.reduce((a, b) => b.total < a.total ? b : a);
  assert.equal(OI.maxPain(rows), best.settle);
  assert.equal(OI.maxPain(OI.rowsFrom({ '100': { CE:{}, PE:{} } })), null);
});

test('support, resistance and build-ups', () => {
  const lv = OI.levels(OI.rowsFrom(legs), 24600);
  assert.equal(lv.support, 24000);       // biggest put OI at or below 24,600
  assert.equal(lv.resistance, 25000);    // biggest call OI at or above it
  assert.equal(lv.putBuildUp, 24000);
  assert.equal(lv.callBuildUp, 25000);
});

test('put-call ratios', () => {
  const t = OI.totals(OI.rowsFrom(legs));
  assert.equal(t.callOI, 1620);
  assert.equal(t.putOI, 1850);
  assert.ok(Math.abs(t.pcr - 1850 / 1620) < 1e-12);
  assert.ok(Math.abs(t.pcrChange - 315 / 460) < 1e-12);
});

test('window keeps the strikes nearest the price', () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({ strike: 20000 + 100 * i }));
  const w = OI.window(rows, 22050, 11);
  assert.equal(w.length, 11);
  assert.equal(w[0].strike, 21600);
  assert.equal(OI.window(rows, 99999, 11).at(-1).strike, 24900);
});

test('reading mentions the bracket, PCR tone and max pain', () => {
  const text = OI.reading({ pcr: 1.5 }, { support: 24000, resistance: 25000 }, 24500, 24400);
  assert.match(text, /24,000–25,000/);
  assert.match(text, /put-heavy/);
  assert.match(text, /0\.4% above/);
});
