/* Tests for js/chain-range.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'chain-range.js'), 'utf8');
const R = vm.runInNewContext(`${source}\n;ChainRange`, { Set, Math });
const sorted = (set) => Array.from(set).sort((a, b) => a - b);

test('keeps n strikes either side of the money', () => {
  assert.deepEqual(sorted(R.visible(100, 50, 2)), [48, 49, 50, 51, 52]);
  assert.deepEqual(sorted(R.visible(10, 0, 2)), [0, 1, 2]);          // at the edge
});

test('always keeps the selected strike, and "all" or no ATM shows everything', () => {
  assert.deepEqual(sorted(R.visible(100, 50, 1, 80)), [49, 50, 51, 80]);
  assert.equal(R.visible(30, 15, 0).size, 30);
  assert.equal(R.visible(30, -1, 5).size, 30);
});
