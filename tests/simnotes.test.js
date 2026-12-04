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
  assert.deepEqual(simNotes(parts.filter((c) => !c.unclear), []), { blocked: '', unsure: '' });
});

test('names the parts still to check that the simulation uses, in order', () => {
  const used = (id) => id !== 'N1';   // a net label is not a part the simulator solves
  assert.equal(simNotes(parts, [], used).unsure, 'Uses parts still to check: R2, RE');
  assert.equal(simNotes(parts, []).unsure, 'Uses parts still to check: R2, RE, N1');
});

test('a floating base, an open gate or an open op-amp input blocks the simulation, in plain words', () => {
  assert.equal(simNotes(parts, [{ id: 'Q1', pins: ['b'] }]).blocked, 'Can’t simulate: Q1’s base is not connected.');
  assert.equal(simNotes(parts, [{ id: 'Q1', pins: ['b', 'e'] }]).blocked, 'Can’t simulate: Q1’s base and emitter are not connected.');
  assert.equal(simNotes(parts, [{ id: 'M1', pins: ['g'] }, { id: 'U1', pins: ['inp'] }]).blocked, 'Can’t simulate: M1’s gate and U1’s + input are not connected.');
});

test('open pins that leave the simulation meaningful do not block it', () => {
  // an op-amp's output with nothing on it, a capacitor's free input lead, a resistor end
  assert.equal(simNotes(parts, [{ id: 'U1', pins: ['out'] }, { id: 'C1', pins: ['1'] }, { id: 'R1', pins: ['2'] }]).blocked, '');
});
