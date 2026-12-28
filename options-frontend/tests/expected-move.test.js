/* Tests for the expected-move maths in js/expected-move.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'expected-move.js'), 'utf8');
const M = vm.runInNewContext(`${source}\n;MoveMath`, { Math });
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('forward volatility adds up total variance', () => {
  close(M.forwardVol(15, 10, 15, 40), 15);
  // 10 days at 20% then 30 days at sigma_f must give 40 days at 16%.
  const f = M.forwardVol(20, 10, 16, 40);
  close((20 * 20 * 10 + f * f * 30) / 40, 16 * 16);
  assert.equal(M.forwardVol(30, 10, 10, 40), null);   // implies negative variance
  assert.equal(M.forwardVol(15, 10, 15, 10), null);
});

test('enrich sorts by days and converts the straddle to a one-sigma move', () => {
  const rows = M.enrich([
    { expiry:'b', days:30, atmIv:14, expectedMovePct:2.5, straddleMovePct:2.0 },
    { expiry:'a', days:7, atmIv:16, expectedMovePct:1.2, straddleMovePct:null },
  ], 24000);
  assert.deepEqual(Array.from(rows, r => r.expiry), ['a', 'b']);
  close(rows[1].straddleSigmaPct, 2.0 * Math.sqrt(Math.PI / 2));
  assert.equal(rows[0].straddleSigmaPct, null);
  close(rows[1].low, 24000 * 0.975);
  close(rows[0].forwardVol, 16);
  close(rows[1].forwardVol, M.forwardVol(16, 7, 14, 30));
});

test('an expiry window with much higher forward vol is flagged as an event', () => {
  const pts = [
    { expiry:'w1', days:7, atmIv:12, expectedMovePct:1 }, { expiry:'w2', days:14, atmIv:18, expectedMovePct:1 },
    { expiry:'w3', days:21, atmIv:16, expectedMovePct:1 }, { expiry:'m1', days:30, atmIv:15, expectedMovePct:1 },
  ];
  const ev = M.eventWindow(M.enrich(pts, 100));
  assert.equal(ev.from, 'w1'); assert.equal(ev.to, 'w2');
  assert.equal(M.eventWindow(M.enrich(pts.map(p => ({ ...p, atmIv:14 })), 100)), null);
});
