/* Tests for js/position-size.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'position-size.js'), 'utf8');
const P = vm.runInNewContext(`${source}\n;PositionSize`, { Math });

test('lots = risk budget / risk per lot, rounded down', () => {
  // ₹5,00,000 at 2% = ₹10,000 budget; premium 150 x 25 = ₹3,750 a lot, all of it at risk.
  const p = P.plan(500000, 2, 150, 25);
  assert.equal(p.costPerLot, 3750);
  assert.equal(p.lots, 2);
  assert.equal(p.risk, 7500);
  assert.ok(Math.abs(p.costPct - 1.5) < 1e-12);
});

test('a stop-loss lowers the risk per lot, so more lots fit', () => {
  const p = P.plan(500000, 2, 150, 25, 40);      // exit after losing 40% of the premium
  assert.equal(p.riskPerLot, 1500);
  assert.equal(p.lots, 6);
});

test('never more lots than the cash buys', () => {
  const p = P.plan(10000, 50, 150, 25, 10);        // risk would allow 13 lots, cash only 2
  assert.equal(p.lots, 2);
  assert.equal(p.limitedByCash, true);
});

test('zero lots when one lot breaks the budget; bad inputs give null', () => {
  assert.equal(P.plan(100000, 1, 300, 75).lots, 0);
  assert.equal(P.plan(0, 2, 150, 25), null);
  assert.equal(P.plan(500000, 2, 0, 25), null);
  assert.equal(P.plan(500000, 2, 150, 25, 0), null);
});
