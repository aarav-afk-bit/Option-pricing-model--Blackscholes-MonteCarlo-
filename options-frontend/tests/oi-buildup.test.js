/* Tests for js/oi-buildup.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'oi-buildup.js'), 'utf8');
const B = vm.runInNewContext(`${source}\n;OIBuildUp`, { Math, Number, Object, isFinite });

test('the four build-up types', () => {
  assert.equal(B.classify(5, 1000), 'longBuildUp');
  assert.equal(B.classify(-5, 1000), 'shortBuildUp');
  assert.equal(B.classify(5, -1000), 'shortCovering');
  assert.equal(B.classify(-5, -1000), 'longUnwinding');
  assert.equal(B.classify(0, 1000), null);
  assert.equal(B.classify(null, 1000), null);
});

const legs = {
  24000: { CE:{ change:3, changeInOpenInterest:100 }, PE:{ change:-12, changeInOpenInterest:90000 } },
  24500: { CE:{ change:-8, changeInOpenInterest:20000 }, PE:{ change:-2, changeInOpenInterest:-500 } },
  25000: { CE:{ change:-15, changeInOpenInterest:70000 }, PE:{ change:4, changeInOpenInterest:300 } },
  25500: { CE:{ change:6, changeInOpenInterest:-40000 }, PE:null },
};

test('largest changes first, per side', () => {
  const r = B.rows(legs);
  assert.deepEqual(Array.from(r.calls, (x) => x.strike), [25000, 25500, 24500, 24000]);
  assert.equal(r.calls[0].kind, 'shortBuildUp');
  assert.equal(r.calls[1].kind, 'shortCovering');
  assert.equal(r.puts[0].strike, 24000);
  assert.equal(B.rows(legs, 2).calls.length, 2);
});

test('reading names support, resistance and covering', () => {
  const text = B.reading(B.rows(legs), 24600);
  assert.match(text, /put writing at 24,000.*support/);
  assert.match(text, /call writing at 25,000.*resistance/);
  assert.match(text, /covering at 25,500/);
  assert.match(B.reading({ calls:[], puts:[] }, 24600), /No strong/);
});
