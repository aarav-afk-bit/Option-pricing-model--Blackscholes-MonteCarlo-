/* Tests for the pure helpers in js/validation.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'validation.js'), 'utf8');
// No `document` in the context, so only the pure helpers load.
const V = vm.runInNewContext(`${source}\n;ValidationFormat`, { Math, Number, String, isFinite });

const sample = {
  params: {
    blackScholes: { vol:0.142 },
    heston: { vol0:0.151, xi:0.7, rho:-0.68 },
    jumps: { vol:0.11, lam:3, jump_mean:-0.06, jump_vol:0.08 },
  },
  crossValidation: {
    preferred:'heston', bestInSample:'jumps',
    models: {
      jumps: { params:4, inSampleVolPts:0.10, outOfSampleVolPts:0.42, ratio:4.2, verdict:'overfits' },
      blackScholes: { params:1, inSampleVolPts:2.1, outOfSampleVolPts:2.2, ratio:1.05, verdict:'generalises' },
      heston: { params:3, inSampleVolPts:0.15, outOfSampleVolPts:0.20, ratio:1.33, verdict:'generalises' },
    },
  },
  criteria: { blackScholes:{ dBIC:60, evidence:'ruled out', weight:0 }, heston:{ dBIC:0, weight:0.8 }, jumps:{ dBIC:2.5, weight:0.2 } },
};

test('rows come in a fixed model order with criteria merged in', () => {
  const rows = V.modelRows(sample);
  assert.deepEqual(Array.from(rows, r => r.id), ['blackScholes', 'heston', 'jumps']);
  const h = rows[1];
  assert.equal(h.preferred, true);
  assert.equal(h.dBIC, 0);
  assert.equal(rows[2].bestInSample, true);
  assert.equal(rows[0].evidence, 'ruled out');
});

test('verdicts map to traffic-light classes', () => {
  assert.equal(V.verdictClass('generalises'), 'ok');
  assert.equal(V.verdictClass('mild overfit'), 'warn');
  assert.equal(V.verdictClass('overfits'), 'bad');
});

test('parameter summaries are readable', () => {
  assert.equal(V.paramsText('blackScholes', sample.params.blackScholes), 'σ 14.2%');
  assert.equal(V.paramsText('heston', sample.params.heston), 'vol 15.1% · ξ 0.70 · ρ -0.68');
  assert.equal(V.paramsText('jumps', sample.params.jumps), 'σ 11.0% · 3.0 jumps/yr of −6.0% ± 8.0%');
  assert.equal(V.paramsText('heston', undefined), '');
});

test('formatters handle missing values', () => {
  assert.equal(V.pts(0.1234), '0.12 pts');
  assert.equal(V.pts(null), '—');
  assert.equal(V.pct(NaN), '—');
  assert.equal(V.esc('<b>"x"&'), '&lt;b&gt;&quot;x&quot;&amp;');
});

test('bootstrap results become one row per parameter', () => {
  const rows = V.stabilityRows({ models: {
    heston: { status:'stable', params: { xi:{ label:'Vol of vol ξ', estimate:0.6, low:0.59, high:0.62, rangeShare:0.008, atBound:false, status:'stable' },
                                         vol0:{ label:'Volatility', estimate:0.15, low:0.149, high:0.151, rangeShare:0.001, atBound:false, status:'stable' } } },
    jumps: { status:'unidentified', params: { lam:{ label:'Jumps per year', estimate:1.4, low:0.1, high:12, rangeShare:0.99, atBound:false, status:'unidentified' } } },
  } });
  assert.equal(rows.length, 3);
  assert.deepEqual(Array.from(rows, r => r.key), ['vol0', 'xi', 'lam']);   // natural order, not alphabetical
  assert.equal(rows[0].estimate, '15.0%');
  assert.equal(rows[1].range, '0.59 – 0.62');
  assert.equal(rows[2].cls, 'bad');
  assert.equal(rows[2].modelName, 'Merton jumps');
});

test('next expiry is the earliest date after the current one', () => {
  const list = ['27-Jan-2027', '30-Dec-2026', '', '24-Feb-2027', '06-Jan-2027'];
  assert.equal(V.nextExpiry(list, '30-Dec-2026'), '06-Jan-2027');
  assert.equal(V.nextExpiry(list, '06-Jan-2027'), '27-Jan-2027');
  assert.equal(V.nextExpiry(list, '24-Feb-2027'), null);
});

test('tail probabilities are compared with Black-Scholes in words', () => {
  assert.equal(V.tailSentence({ move:-0.1, market:0.0207, blackScholes:0.0034, ratio:5.86 }),
    'A fall of 10% or more by expiry: 2.1% — 5.9× as likely as Black-Scholes assumes (0.3%).');
  assert.equal(V.tailSentence({ move:0.1, market:0.0048, blackScholes:0.013, ratio:0.37 }),
    'A rise of 10% or more by expiry: 0.5% — 2.7× less likely than Black-Scholes assumes (1.3%).');
  assert.match(V.tailSentence({ move:0.05, market:0.13, blackScholes:0.13, ratio:1.0 }), /about as likely as/);
});

test('bias-variance reading combines both checks', () => {
  assert.equal(V.fitReading('generalises', 'random').cls, 'ok');
  assert.match(V.fitReading('generalises', 'systematic').text, /underfits/);
  assert.match(V.fitReading('overfits', 'random').text, /overfits/);
  assert.equal(V.fitReading('overfits', 'random').cls, 'bad');
  assert.equal(V.fitReading('mild overfit', 'random').cls, 'warn');
  assert.match(V.fitReading('mild overfit', 'systematic').text, /shape and overfits/);
});

test('fitted parameters become replay query values in vector order', () => {
  const q = V.replayQuery({ blackScholes:{ vol:0.142 }, heston:{ vol0:0.151, xi:0.7, rho:-0.68, kappa:2 },
    jumps:{ vol:0.11, lam:3, jump_mean:-0.06, jump_vol:0.08 } });
  assert.equal(q.prevBlackScholes, '0.142');
  assert.equal(q.prevHeston, '0.151,0.7,-0.68');
  assert.equal(q.prevJumps, '0.11,3,-0.06,0.08');
  assert.equal(V.replayQuery({ heston:{ vol0:NaN, xi:1, rho:0 } }).prevHeston, undefined);
});

test('time since the last check reads naturally', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  assert.equal(V.ago(Date.parse('2026-12-06T11:35:00Z'), now), '25 min ago');
  assert.equal(V.ago(Date.parse('2026-12-06T02:00:00Z'), now), '10 h ago');
  assert.equal(V.ago(Date.parse('2026-12-01T12:00:00Z'), now), '5 days ago');
});
