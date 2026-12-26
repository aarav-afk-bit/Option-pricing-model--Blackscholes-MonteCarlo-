/* Tests for js/summary-copy.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'summary-copy.js'), 'utf8');
const S = vm.runInContext(`${src}\n;SummaryCopy`, vm.createContext({}));

test('builds title, bullets, disclaimer and link', () => {
  const out = S.text({
    title: 'NIFTY 24,500 CALL · expires 30-Dec-2026 · 12 days left',
    points: ["You'd pay ₹210.50 per unit.", 'The model values it at ₹205.10.'],
    foot: 'Educational only — not investment advice.',
    url: 'https://example.test/#NIFTY',
  });
  assert.equal(out, [
    'NIFTY 24,500 CALL · expires 30-Dec-2026 · 12 days left',
    '',
    "• You'd pay ₹210.50 per unit.",
    '• The model values it at ₹205.10.',
    '',
    'Educational only — not investment advice.',
    'https://example.test/#NIFTY',
  ].join('\n'));
});

test('collapses the whitespace left by HTML formatting', () => {
  assert.equal(S.clean('  To make money,\n   NIFTY must   finish above\t24,710 '), 'To make money, NIFTY must finish above 24,710');
  assert.equal(S.text({ points: ['  a \n b '] }), '• a b');
});

test('skips missing and empty parts', () => {
  assert.equal(S.text({}), '');
  assert.equal(S.text({ title: ' ', points: ['', null, 'only point'], foot: '' }), '• only point');
});
