// Where focus goes after Export, a switch toggle and Recent actions (#226). Pure helpers in public/recent.js plus static checks on app.js; no DOM.
// Assumed interface (Recent is a global, loaded with require('../public/recent'), like tests/recent.test.js):
//   Recent.openLabel(item) -> "Open <title>" using the same title the list shows (summary(item).title, so an untitled drawing is "Open Schematic").
//   Recent.focusAfterRemove(count, index) -> what takes focus after row `index` of `count` rows is removed:
//     { to: 'remove', index: i }  the Remove button of the row now at i (the next row; the previous one if the last was removed)
//     { to: 'close' }             the dialog's close button when no row is left.
// Not covered (needs a browser, so the issue's headless document.activeElement checks stay for the PR): that focus really lands on #exportBtn after a
// pick, that the same switch button keeps focus after renderSimControls rebuilds, and that Open puts focus on the paper.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
require('../public/recent');
const R = globalThis.Recent;
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

test('openLabel: "Open" plus the title the row shows', () => {
  assert.equal(R.openLabel({ title: 'Voltage divider', circuit: { components: [] } }), 'Open Voltage divider');
  assert.equal(R.openLabel({ title: '', circuit: { components: [] } }), 'Open ' + R.summary({ title: '', circuit: { components: [] } }).title);
  assert.equal(R.openLabel({ circuit: { components: [] } }), 'Open Schematic');
});

test('openLabel: two different drawings get two different names', () => {
  assert.notEqual(R.openLabel({ title: 'A', circuit: {} }), R.openLabel({ title: 'B', circuit: {} }));
});

test('focusAfterRemove: the next row\'s Remove button, the previous one after the last, the close button when empty', () => {
  assert.deepEqual(R.focusAfterRemove(4, 0), { to: 'remove', index: 0 });
  assert.deepEqual(R.focusAfterRemove(4, 2), { to: 'remove', index: 2 });
  assert.deepEqual(R.focusAfterRemove(4, 3), { to: 'remove', index: 2 });
  assert.deepEqual(R.focusAfterRemove(2, 1), { to: 'remove', index: 0 });
  assert.deepEqual(R.focusAfterRemove(1, 0), { to: 'close' });
});

test('focusAfterRemove: odd input does not throw and falls back to the close button', () => {
  assert.deepEqual(R.focusAfterRemove(0, 0), { to: 'close' });
  assert.equal(R.focusAfterRemove(3, 9).to, 'remove');
  assert.ok(R.focusAfterRemove(3, 9).index <= 1);
});

test('app.js names the Open buttons with Recent.openLabel and uses focusAfterRemove', () => {
  assert.ok(/Recent\.openLabel\(/.test(app));
  assert.ok(/Recent\.focusAfterRemove\(/.test(app));
});

test('an Export menu pick returns focus to #exportBtn', () => {
  const m = /list\.addEventListener\('click'[^\n]*/.exec(app);
  assert.ok(m, 'the menu click handler exists');
  assert.ok(/close\(true\)/.test(m[0]), m[0]);
});

test('closing the LaTeX dialog returns focus to #exportBtn', () => {
  const i = app.indexOf("latexDialog.addEventListener('close'");
  assert.ok(i >= 0, 'a close listener on the LaTeX dialog');
  assert.ok(/exportBtn|btn\.focus|returnFocus/.test(app.slice(i, i + 400)));
});

test('the switch toggle has aria-pressed and keeps focus across the rebuild', () => {
  const i = app.indexOf('function renderSimControls');
  const body = app.slice(i, app.indexOf('function initSim', i));
  assert.ok(/aria-pressed/.test(body), 'aria-pressed on the switch button');
  assert.ok(/\.focus\(/.test(body), 'focus is put back on the rebuilt toggle');
});

test('after Open from Recent, focus goes to the paper', () => {
  const i = app.indexOf('Recent.openLabel(');
  assert.ok(i >= 0);
  assert.ok(/paper\.focus\(/.test(app.slice(i, i + 2500)), 'els.paper.focus() near the Open handler');
});
