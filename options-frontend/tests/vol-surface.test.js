/* Tests for js/vol-surface.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'vol-surface.js'), 'utf8');
const V = vm.runInNewContext(`${source}\n;VolSurface`, { Math, isFinite });
const M = [0.9, 0.925, 0.95, 0.975, 1, 1.025, 1.05, 1.075, 1.1];

test('colours run from blue (low) to red (high)', () => {
  assert.equal(V.colour(10, 10, 20), 'rgba(127,212,255,0.35)');
  assert.equal(V.colour(20, 10, 20), 'rgba(255,92,92,0.35)');
  assert.equal(V.colour(15, 10, 20), 'rgba(255,176,32,0.35)');
  assert.equal(V.colour(null, 10, 20), 'transparent');
});

test('range ignores gaps', () => {
  const r = V.range([{ ivs:[null, 14, 18] }, { ivs:[12, null] }]);
  assert.equal(r.lo, 12); assert.equal(r.hi, 18);
  assert.equal(V.range([{ ivs:[null] }]), null);
});

test('reading describes the skew and the term slope', () => {
  const text = V.reading({ moneyness:M, rows:[
    { expiry:'30-Dec-2026', ivs:[20, 19, 17, 16, 15, 14.5, 14, 14, 14.5] },
    { expiry:'27-Jan-2027', ivs:[19, 18, 17, 16.5, 16.5, 16, 15.5, 15.5, 16] },
  ] });
  assert.match(text, /5% below .* 3\.0 vol points more/);
  assert.match(text, /later expiries carry more volatility \(\+1\.5 pts\)/);
  assert.equal(V.reading({ moneyness:M, rows:[] }), '');
});
