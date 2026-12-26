/* Tests for the helpers in js/a11y.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'a11y.js'), 'utf8');
const A = vm.runInNewContext(`${source}\n;A11y`, { String, Math });

test('chart labels come from the card title and tag', () => {
  assert.equal(A.chartLabel(' Implied Volatility\n Smile ', 'NSE IV by strike'), 'Implied Volatility Smile chart (NSE IV by strike)');
  assert.equal(A.chartLabel('Payoff Diagram at Expiry'), 'Payoff Diagram at Expiry chart');
  assert.equal(A.chartLabel(''), 'Chart');
  assert.equal(A.chartLabel("Fit to today's market · "), "Fit to today's market chart");
});

test('arrow, page and home/end keys move through the chain rows', () => {
  assert.equal(A.moveRow('ArrowDown', 3, 10), 4);
  assert.equal(A.moveRow('ArrowUp', 0, 10), 0);
  assert.equal(A.moveRow('PageDown', 5, 10), 9);
  assert.equal(A.moveRow('Home', 5, 10), 0);
  assert.equal(A.moveRow('End', 5, 10), 9);
  assert.equal(A.moveRow('x', 5, 10), null);
});
