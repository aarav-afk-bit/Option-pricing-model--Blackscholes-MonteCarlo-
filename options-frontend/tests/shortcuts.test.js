/* Tests for the key mapping in js/shortcuts.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'shortcuts.js'), 'utf8');
const S = vm.runInNewContext(`${source}\n;Shortcuts`, { Map, Math });
const key = (k, extra = {}) => S.actionFor({ key: k, target: { tagName: 'BODY' }, ...extra });

test('keys map to actions, letters regardless of case', () => {
  assert.equal(key('f'), 'fetch');
  assert.equal(key('F'), 'fetch');
  assert.equal(key('r'), 'recalc');
  assert.equal(key('p'), 'put');
  assert.equal(key('['), 'strikeDown');
  assert.equal(key('}'), 'expiryNext');
  assert.equal(key('?'), 'help');
  assert.equal(key('Escape'), 'close');
  assert.equal(key('x'), null);
});

test('typing in a field or holding a modifier never triggers a shortcut', () => {
  for(const tagName of ['INPUT', 'SELECT', 'TEXTAREA']) assert.equal(key('f', { target: { tagName } }), null);
  assert.equal(key('f', { target: { tagName: 'DIV', isContentEditable: true } }), null);
  assert.equal(key('r', { ctrlKey: true }), null);     // Ctrl+R reloads, untouched
  assert.equal(key('f', { metaKey: true }), null);
  assert.equal(key('p', { altKey: true }), null);
});

test('stepping through a list is clamped to its ends', () => {
  assert.equal(S.step(3, 1, 10), 4);
  assert.equal(S.step(0, -1, 10), 0);
  assert.equal(S.step(9, 1, 10), 9);
  assert.equal(S.step(0, 1, 0), -1);
});

test('every listed shortcut has a label', () => {
  assert.ok(S.LIST.every((s) => s.label && s.keys.length));
});
