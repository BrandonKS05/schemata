// #292 review round 1 (PR #323).
// 1. PartId.renameId keeps an end's pin from the splitter's own match, not from a text search: a space-less end "ABC.1"
//    naming the part "A B C" renamed to R9 is "R9.1" (it was "R91"). endSplitter returns that text as `tail`.
// 2. Edit and render agree on an end naming a known multi-pin part with no such pin ("U1.A" on an op-amp): render skips
//    it, and endSplitter now returns null for it (it used to name U1 with known: false), so a delete or a merge skips it too.
//    An end naming no known part still gives known: false (a part the live read has not sent yet).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
const S = globalThis.Schematic;
const PartId = require('../public/partid');

test('renaming "A B C" rewrites the space-less end "ABC.1" to "R9.1", and "A B C.2" to "R9.2"', () => {
  const c = { components: [{ id: 'A B C', type: 'resistor', x: 0, y: 0 }, { id: 'C1', type: 'capacitor', x: 20, y: 0 }],
    wires: [{ from: 'ABC.1', to: 'C1.1' }, { from: 'A B C.2', to: 'C1.2' }] };
  PartId.renameId(c, 'A B C', 'R9');
  assert.deepEqual(c.wires.map((w) => [w.from, w.to]), [['R9.1', 'C1.1'], ['R9.2', 'C1.2']]);
  assert.equal(c.components[0].id, 'R9');
});

test('a rename keeps the pin as written, keeps a whole-id end whole, and leaves R1.5 alone', () => {
  const c = { components: [{ id: 'D1', type: 'diode', x: 0, y: 0 }, { id: 'R1', type: 'resistor', x: 20, y: 0 }, { id: 'R1.5', type: 'resistor', x: 40, y: 0 }],
    wires: [{ from: 'D1.anode', to: 'R1.5.1' }, { from: 'D1', to: 'R1.2' }] };
  PartId.renameId(c, 'D1', 'D7');
  PartId.renameId(c, 'R1', 'R2');
  assert.deepEqual(c.wires.map((w) => [w.from, w.to]), [['D7.anode', 'R1.5.1'], ['D7', 'R2.2']]);
});

test('endSplitter gives the tail as written', () => {
  const sp = S.endSplitter([{ id: 'A B C', type: 'resistor' }, { id: 'R1', type: 'resistor' }, { id: 'R1.5', type: 'resistor' }]);
  assert.equal(sp('ABC.1').tail, '.1');
  assert.equal(sp('R1.5.1').tail, '.1');
  assert.equal(sp('R1.5').tail, '');
  assert.equal(sp('R1.2').tail, '.2');
  assert.equal(sp('Q7.b').tail, '.b');   // not known yet: the text after the first dot
});

test('"U1.A" on an op-amp: render skips the wire, and endSplitter returns null', () => {
  const circuit = { components: [{ id: 'U1', type: 'opamp', x: 0, y: 0, rotation: 0 }, { id: 'R1', type: 'resistor', x: 30, y: 0, rotation: 0 }],
    wires: [{ from: 'U1.A', to: 'R1.1' }, { from: 'U1.out', to: 'R1.2' }] };
  const r = S.render(circuit);
  const drawn = (r.svg.match(/class="wire"/g) || []).length;
  assert.equal(drawn, 1, 'render draws only the U1.out wire');
  const sp = S.endSplitter(circuit.components);
  assert.equal(sp('U1.A'), null);
  assert.equal(sp('U1.out').id, 'U1');
  const unknown = sp('Q7.b');
  assert.equal(unknown.known, false); assert.equal(unknown.id, 'Q7');
});

test('a delete of U1 keeps no stray "U1.A" link: the end names no part', () => {
  const sp = S.endSplitter([{ id: 'U1', type: 'opamp' }, { id: 'R1', type: 'resistor' }]);
  const touches = (w, id) => { const a = sp(w.from), b = sp(w.to); return !!(a && a.id === id) || !!(b && b.id === id); };
  assert.equal(touches({ from: 'U1.A', to: 'R9.1' }, 'U1'), false);
  assert.equal(touches({ from: 'U1.out', to: 'R1.1' }, 'U1'), true);
});
