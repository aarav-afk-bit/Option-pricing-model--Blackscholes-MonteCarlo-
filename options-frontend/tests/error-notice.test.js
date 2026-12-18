/* Tests for js/error-notice.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'error-notice.js'), 'utf8');
const E = vm.runInNewContext(`${source}\n;ErrorNotice`, { String });
const ORIGIN = 'https://options.example.app';

test('our own script errors are shown', () => {
  assert.equal(E.worthShowing('TypeError: x is undefined', `${ORIGIN}/js/app.js`, ORIGIN), true);
  assert.equal(E.worthShowing('Chart is not defined', '', ORIGIN), true);                 // unhandled rejection
  assert.equal(E.worthShowing('boom', 'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.4/chart.umd.min.js', ORIGIN), true);
});

test('extensions, other sites and harmless warnings are ignored', () => {
  assert.equal(E.worthShowing('boom', 'chrome-extension://abc/content.js', ORIGIN), false);
  assert.equal(E.worthShowing('boom', 'https://ads.example.com/x.js', ORIGIN), false);
  assert.equal(E.worthShowing('ResizeObserver loop completed with undelivered notifications.', '', ORIGIN), false);
  assert.equal(E.worthShowing('Script error.', '', ORIGIN), false);
  assert.equal(E.worthShowing('', '', ORIGIN), false);
});

test('the notice text is short and says what to do', () => {
  const t = E.text('Uncaught TypeError: ' + 'x'.repeat(500));
  assert.match(t, /^Part of the page hit an error \(TypeError: x+\)\. .*reloading the page usually fixes it\.$/);
  assert.ok(t.length < 260);
});
