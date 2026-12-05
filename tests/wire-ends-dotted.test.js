// A wire end names its part by the longest known id (#292, after #290): app.js no longer cuts "R1.5.1" at the first dot.
// Assumed: Schematic.endSplitter(parts) -> function (ref) -> { id, pin, also, known, tail } (tail: round 1, wire-ends-dotted-r1.test.js): core's Schematic.splitEnd (#290: an explicit
// id.pin split first, then the whole text as an id) with the lookup built once, and for an end naming no known part the text
// before the first dot with known: false. app.js and PartId.renameId use it at every site that took split('.')[0].
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
require('../public/schematic');
const S = globalThis.Schematic;
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

const parts = [
  { id: 'R1', type: 'resistor', x: 10, y: 10, rotation: 0 },
  { id: 'R1.5', type: 'resistor', x: 30, y: 10, rotation: 0 },
  { id: 'C1', type: 'capacitor', x: 50, y: 10, rotation: 0 },
];
const wires = [
  { from: 'R1.2', to: 'R1.5.1' },
  { from: 'R1.5.2', to: 'C1.1' },
  { from: 'R1.1', to: 'C1.2' },
];

const end = (ref, ps = parts) => S.endSplitter(ps)(ref);
test('endSplitter: the longest known id wins, with its pin', () => {
  assert.deepEqual(end('R1.5.1'), { id: 'R1.5', pin: '1', also: null, known: true, tail: '.1' });
  assert.deepEqual(end('R1.2'), { id: 'R1', pin: '2', also: null, known: true, tail: '.2' });
  assert.deepEqual(end('C1.1'), { id: 'C1', pin: '1', also: null, known: true, tail: '.1' });
});

test('endSplitter: an id alone is pin 1, as render reads it; spaces and case as render matches them', () => {
  assert.equal(end('R1.5').id, 'R1.5');
  assert.equal(end(' r1.5.2 ').id, 'R1.5');
  assert.equal(end('R 1.5.2', [{ id: 'R 1.5', type: 'resistor' }]).id, 'R 1.5');
});

test('endSplitter: an unknown part falls back to the first dot, marked unknown', () => {
  assert.deepEqual(end('Q9.b'), { id: 'Q9', pin: 'b', also: null, known: false, tail: '.b' });
  assert.equal(end(''), null);
  assert.equal(end(null), null);
});

test('endSplitter agrees with splitEnd and with what render draws', () => {
  const f = S.endSplitter(parts);
  for (const w of wires) for (const e of [w.from, w.to]) { const g = S.splitEnd(e, parts); const { tail, ...rest } = f(e); assert.deepEqual(rest, { ...g, known: true }); assert.equal(typeof tail, 'string'); }
  const out = S.render({ components: parts, wires });
  assert.equal(out.problems.filter((p) => /skipped/.test(p)).length, 0, out.problems.join('; '));
});

// what deleting a part keeps, by the rule app.js's touches() now follows
const touches = (w, id, f) => f(w.from).id === id || f(w.to).id === id;
test('deleting R1 keeps R1.5\'s wires; deleting R1.5 removes only its own', () => {
  const f = S.endSplitter(parts);
  assert.deepEqual(wires.filter((w) => !touches(w, 'R1', f)), [wires[1]]);
  assert.deepEqual(wires.filter((w) => !touches(w, 'R1.5', f)), [wires[2]]);
});

test('a live merge keys R1.5\'s wire by R1.5, not R1', () => {
  const f = S.endSplitter(parts);
  const key = (w) => { const a = f(w.from).id, z = f(w.to).id; return a < z ? a + '|' + z : z + '|' + a; };
  assert.equal(key(wires[0]), 'R1|R1.5');
  assert.equal(key(wires[1]), 'C1|R1.5');
});

test('app.js: no wire end is cut at the first dot; the six sites use the shared helper', () => {
  assert.doesNotMatch(app, /split\('\.'\)\[0\]/);
  assert.match(app, /function touches\(w, id[^)]*\)[^\n]*(splitEnd|endSplitter|endOf)/);
  assert.match(app, /function wireEnd\([^)]*\)[^\n]*(splitEnd|endSplitter|endOf)/);
  assert.ok((app.match(/Schematic\.(splitEnd|endSplitter)\(/g) || []).length >= 4, 'the live merge, ink, mini and touches use it');
});

test('renaming R1 leaves R1.5\'s wire ends alone; renaming a read-in R1.5 moves its own (PartId.renameId)', () => {
  const PartId = require('../public/partid.js');
  const c1 = { components: parts.map((p) => ({ ...p })), wires: wires.map((w) => ({ ...w })) };
  PartId.renameId(c1, 'R1', 'R7');
  assert.deepEqual(c1.wires, [{ from: 'R7.2', to: 'R1.5.1' }, { from: 'R1.5.2', to: 'C1.1' }, { from: 'R7.1', to: 'C1.2' }]);
  const c2 = { components: parts.map((p) => ({ ...p })), wires: wires.map((w) => ({ ...w })) };
  PartId.renameId(c2, 'R1.5', 'R8');
  assert.deepEqual(c2.wires, [{ from: 'R1.2', to: 'R8.1' }, { from: 'R8.2', to: 'C1.1' }, { from: 'R1.1', to: 'C1.2' }]);
});
