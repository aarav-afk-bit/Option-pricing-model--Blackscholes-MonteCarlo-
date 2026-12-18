/* Tests for js/strategy-saves.js. Run: node --test 'options-frontend/tests/*.test.js' */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'strategy-saves.js'), 'utf8');
const S = vm.runInNewContext(`${source}\n;StrategySaves`, { Date, JSON, Math, Number, String, Set, Array });

const leg = (o = {}) => ({ side:'sell', type:'call', strike:25000, qty:1, premium:120.5, iv:0.14, ...o });

test('a valid position is saved with clean legs', () => {
  const e = S.entry('  Weekly condor ', 'NIFTY', '30-Dec-2026', [leg(), leg({ type:'put', strike:'24000', qty:'2' })], new Date('2026-12-18T10:00:00Z'));
  assert.equal(e.name, 'Weekly condor');
  assert.equal(e.legs[1].strike, 24000);
  assert.equal(e.legs[1].qty, 2);
  assert.equal(e.savedAt, '2026-12-18T10:00:00.000Z');
});

test('nothing to save, no name or a malformed leg gives null', () => {
  assert.equal(S.entry('x', 'NIFTY', '30-Dec-2026', []), null);
  assert.equal(S.entry('', 'NIFTY', '30-Dec-2026', [leg()]), null);
  assert.equal(S.entry('x', 'NIFTY', '30-Dec-2026', [leg({ side:'hold' })]), null);
  assert.equal(S.entry('x', 'NIFTY', '30-Dec-2026', [leg({ strike:-5 })]), null);
});

test('same name, symbol and expiry replaces; newest first; capped', () => {
  let list = [];
  list = S.upsert(list, S.entry('a', 'NIFTY', '30-Dec-2026', [leg()]));
  list = S.upsert(list, S.entry('b', 'NIFTY', '30-Dec-2026', [leg()]));
  list = S.upsert(list, S.entry('a', 'NIFTY', '30-Dec-2026', [leg({ premium:99 })]));
  assert.deepEqual(Array.from(list, (x) => x.name), ['a', 'b']);
  assert.equal(list[0].legs[0].premium, 99);
  for(let i = 0; i < 30; i++) list = S.upsert(list, S.entry('n' + i, 'NIFTY', '30-Dec-2026', [leg()]));
  assert.equal(list.length, S.MAX);
});

test('stored data is validated, never trusted', () => {
  const good = S.entry('a', 'NIFTY', '30-Dec-2026', [leg()]);
  const older = { ...S.entry('b', 'NIFTY', '30-Dec-2026', [leg()]), savedAt:'2026-11-01T09:00:00.000Z' };
  const raw = JSON.stringify([{ name:'<b>x', symbol:'NIFTY', expiry:'30-Dec-2026', legs:[{ side:'buy' }] }, 7, good, older]);
  const parsed = S.parse(raw);
  assert.deepEqual(Array.from(parsed, (x) => x.name), ['a', 'b']);
  assert.equal(parsed[0].savedAt, good.savedAt);
  assert.equal(parsed[1].savedAt, '2026-11-01T09:00:00.000Z');      // each keeps its own date
  assert.deepEqual(Array.from(S.parse('not json')), []);
  assert.deepEqual(Array.from(S.parse('{"a":1}')), []);
});
