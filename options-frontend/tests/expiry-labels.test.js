/* Tests for js/expiry-labels.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'expiry-labels.js'), 'utf8');
const E = vm.runInNewContext(`${source}\n;ExpiryLabels`, { Date, Set, Math, Number, Object });

test('the last expiry of each month is the monthly, the rest weekly', () => {
  const k = E.kinds(['02-Dec-2026', '09-Dec-2026', '16-Dec-2026', '30-Dec-2026', '06-Jan-2027', '27-Jan-2027', '24-Feb-2027']);
  assert.equal(k['30-Dec-2026'], 'monthly');
  assert.equal(k['16-Dec-2026'], 'weekly');
  assert.equal(k['06-Jan-2027'], 'weekly');
  assert.equal(k['27-Jan-2027'], 'monthly');
  assert.equal(k['24-Feb-2027'], 'monthly');       // a month's only listed expiry
  assert.equal(E.kinds(['bad', '']).bad, undefined);
});

test('days left count today, in India time', () => {
  // 20:00 UTC on 15 Dec is already 16 Dec in India.
  assert.equal(E.daysLeft('16-Dec-2026', new Date('2026-12-15T20:00:00Z')), 1);
  assert.equal(E.daysLeft('30-Dec-2026', new Date('2026-12-16T05:00:00Z')), 15);
  assert.equal(E.daysLeft('01-Dec-2026', new Date('2026-12-16T05:00:00Z')), 1);   // past: never below 1
  assert.equal(E.daysLeft('nope', new Date()), null);
});

test('labels keep the date first', () => {
  assert.equal(E.label('30-Dec-2026', 'monthly', 15), '30-Dec-2026 · 15d · monthly');
  assert.equal(E.label('x', undefined, null), 'x');
});
