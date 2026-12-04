'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { simNotes } = require('../public/scanmath');

const parts = [
  { id: 'R1', type: 'resistor' }, { id: 'R2', type: 'resistor', unclear: '10kk? doubled prefix' }, { id: 'Q1', type: 'npn' },
  { id: 'RE', type: 'resistor', unclear: 'smudged: 1k or 7k?' }, { id: 'U1', type: 'opamp' }, { id: 'M1', type: 'nmos' },
  { id: 'N1', type: 'node', unclear: 'unlabelled input wire' }, { id: 'C1', type: 'capacitor' },
];

test('nothing to say when every part is sure and wired', () => {
  assert.deepEqual(simNotes(parts.filter((c) => !c.unclear), []), { blocked: '', loose: '', unsure: '' });
});

test('names the parts still to check that the simulation uses, in order', () => {
  const used = (id) => id !== 'N1';   // a net label is not a part the simulator solves
  assert.equal(simNotes(parts, [], used).unsure, 'Uses parts still to check: R2, RE');
  assert.equal(simNotes(parts, []).unsure, 'Uses parts still to check: R2, RE, N1');
});

test('a floating base, an open gate or an open op-amp input blocks the simulation, in plain words', () => {
  assert.equal(simNotes(parts, [{ id: 'Q1', pins: ['b'] }]).blocked, 'Can’t simulate: Q1’s base is not connected.');
  assert.equal(simNotes(parts, [{ id: 'Q1', pins: ['b', 'e'] }]).blocked, 'Can’t simulate: Q1’s base is not connected.');   // the emitter alone would only warn
  assert.equal(simNotes(parts, [{ id: 'M1', pins: ['g'] }, { id: 'U1', pins: ['inp'] }]).blocked, 'Can’t simulate: M1’s gate and U1’s + input are not connected.');
});

test('open pins that leave the simulation meaningful do not block it', () => {
  // an op-amp's output with nothing on it, a capacitor's free input lead, a resistor end
  assert.equal(simNotes(parts, [{ id: 'U1', pins: ['out'] }, { id: 'C1', pins: ['1'] }, { id: 'R1', pins: ['2'] }]).blocked, '');
});

test('an open collector, emitter, drain or source warns but does not block (review #16)', () => {
  const r = simNotes(parts, [{ id: 'Q1', pins: ['c'] }]);
  assert.equal(r.blocked, '');
  assert.equal(r.loose, 'Q1’s collector is not connected');
  assert.equal(simNotes(parts, [{ id: 'Q1', pins: ['c', 'e'] }, { id: 'M1', pins: ['d'] }]).loose, 'Q1’s collector and emitter and M1’s drain are not connected');
  const both = simNotes(parts, [{ id: 'Q1', pins: ['b', 'c'] }]);
  assert.equal(both.blocked, 'Can’t simulate: Q1’s base is not connected.');
});

test('the reviewer\'s open-collector circuit: the solver gives meaningful numbers, so Simulate shows them', () => {
  require('../public/schematic');
  const { Schematic } = globalThis; require('../public/simulate'); const { Simulate } = globalThis;
  const { openPins } = require('../public/scanmath');
  const at = (id, type, x, y, value) => ({ id, type, x, y, value: value || '', rotation: 0 });
  const c = { components: [at('V', 'supply', 10, 0, '+5 V'), at('RB', 'resistor', 20, 20, '10k'), at('Q1', 'npn', 40, 20), at('G', 'ground', 45, 40)],
    wires: [{ from: 'V', to: 'RB.1' }, { from: 'RB.2', to: 'Q1.b' }, { from: 'Q1.e', to: 'G' }], labels: [] };
  const d = Schematic.render(c), notes = simNotes(c.components, openPins(d.parts, d.connections, Schematic.PINS));
  assert.equal(notes.blocked, '');
  assert.equal(notes.loose, 'Q1’s collector is not connected');
  assert.equal(Simulate.solve(d, {}).ok, true);
});
