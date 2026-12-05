// #222 round 1: wires have a screen-reader name, and selecting or deleting one is announced through the role=status hint.
// Assumed: WireKeys.wireName(w) -> "Wire R1 pin 2 to C1 pin 1" from { from: 'R1.2', to: 'C1.1' } (a pin name may be a word:
// "Q1 pin b"); anything unreadable gives "Wire". Static: app.js names the selected wire in the drawing's label and on the wire
// lines, keeps #inspHint in the accessibility tree while a selection shows (visually hidden, not [hidden]), and says
// "Selected: …" after { or } and "Wire deleted" after Delete. Not covered: what a screen reader reads (checked headless in the PR).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const WireKeys = require('../public/wirekeys.js');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

test('wireName: both ends, part and pin', () => {
  assert.equal(WireKeys.wireName({ from: 'R1.2', to: 'C1.1' }), 'Wire R1 pin 2 to C1 pin 1');
  assert.equal(WireKeys.wireName({ from: 'Q1.b', to: 'GND1.1' }), 'Wire Q1 pin b to GND1 pin 1');
});

test('wireName: an end with no pin, or nothing readable', () => {
  assert.equal(WireKeys.wireName({ from: 'N1', to: 'R1.1' }), 'Wire N1 to R1 pin 1');
  assert.equal(WireKeys.wireName(null), 'Wire');
  assert.equal(WireKeys.wireName({}), 'Wire');
});

test('app.js names wires: the drawing label for the selected one, and the wire lines', () => {
  assert.ok((app.match(/WireKeys\.wireName\(/g) || []).length >= 2);
  const i = app.indexOf('function paperLabel');
  assert.ok(/wireName/.test(app.slice(i, app.indexOf('\n  }', i))), 'paperLabel names a selected wire');
});

test('the hint stays a live region while something is selected, and says what changed', () => {
  assert.ok(/inspHint\.classList\.toggle\('vh'/.test(app), 'visually hidden, still read');
  assert.ok(/'Selected: '/.test(app));
  assert.ok(/Wire deleted/.test(app));
});
