/* Tests for js/market-hours.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'market-hours.js'), 'utf8');
const M = vm.runInNewContext(`${source}\n;MarketHours`, { Date, String, Math });
// Instants given in IST (UTC+5:30); 2026-12-07 is a Monday.
const at = (iso) => new Date(iso + '+05:30');

test('open on weekdays from 09:15 to 15:30 IST', () => {
  assert.equal(M.state(at('2026-12-07T09:14:00')).open, false);
  const open = M.state(at('2026-12-07T09:15:00'));
  assert.equal(open.open, true);
  assert.equal(open.minutesToClose, 375);
  assert.equal(M.state(at('2026-12-07T15:29:00')).open, true);
  assert.equal(M.state(at('2026-12-07T15:30:00')).open, false);
});

test('next session: same morning, next day, or Monday after a weekend', () => {
  const early = M.state(at('2026-12-07T08:00:00'));
  assert.equal(early.nextOpenDay, 'today'); assert.equal(early.minutesToOpen, 75); assert.equal(early.session, 'before the open');
  const evening = M.state(at('2026-12-08T18:00:00'));
  assert.equal(evening.nextOpenDay, 'tomorrow'); assert.equal(evening.session, 'after the close');
  const friday = M.state(at('2026-12-11T16:00:00'));
  assert.equal(friday.nextOpenDay, 'Monday');
  assert.equal(friday.minutesToOpen, (3 * 24 - 16) * 60 + 9 * 60 + 15);
  assert.equal(M.state(at('2026-12-13T12:00:00')).session, 'weekend');
});

test('works from any time zone: the clock is converted to IST', () => {
  assert.equal(M.state(new Date('2026-12-07T04:00:00Z')).open, true);    // 09:30 IST
  assert.equal(M.state(new Date('2026-12-07T10:30:00Z')).open, false);   // 16:00 IST
});

test('share of legs with live quotes', () => {
  const legs = { '100': { CE: { bid: 1, ask: 2 }, PE: { bid: 0, ask: 0 } }, '200': { CE: { bid: 3, ask: 4 }, PE: null } };
  assert.ok(Math.abs(M.quotedShare(legs) - 2 / 3) < 1e-12);
  assert.equal(M.quotedShare({}), null);
});

test('notice: closed, holiday-like, or none', () => {
  assert.match(M.notice(at('2026-12-12T11:00:00'), 0.9).text, /closed \(weekend\).*opens Monday/);
  assert.equal(M.notice(at('2026-12-07T11:00:00'), 0.0).level, 'noquotes');
  assert.equal(M.notice(at('2026-12-07T11:00:00'), 0.8), null);
  assert.equal(M.notice(at('2026-12-07T11:00:00'), null), null);
  assert.equal(M.duration(75), '1h 15m');
  assert.equal(M.duration(9), '9 min');
});
