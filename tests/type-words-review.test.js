// Review tests for #459 (core): what the new type words leave alone, and the 741 pinout on a part typed by its number.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
require('../public/simulate');
const { render, canonType } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const read = (components, wires = []) => normalize({ kind: 'schematic', circuit: { components, wires, labels: [] } });
const part = (type, value = '') => read([{ id: 'X1', type, value, x: 20, y: 20, rotation: 0 }]).circuit.components[0];

test('"cell" after a word that makes it a sensor or a panel is not a battery: load cell, solar cell, PV cell, fuel cell (review of #459)', () => {
  for (const t of ['load cell', 'solar cell', 'Solar Cell', 'PV cell', 'fuel cell', 'photo cell', 'photocell']) assert.equal(canonType(t), t, t);
  for (const t of ['coin cell', 'Li-ion cell', 'AA cell', 'cell']) assert.equal(canonType(t), 'battery', t);
});

test('a part typed "741" or "TL071" is wired by the 741 pinout: 2 inverting, 3 non-inverting, 6 out (review of #459)', () => {
  // a follower: out (6) to the inverting input (2), 2 V on the non-inverting input (3), rails on 7 and 4
  for (const t of ['741', 'TL071', 'uA741']) {
    const n = read([{ id: 'U1', type: t, value: '', x: 50, y: 30, rotation: 0 }, { id: 'V1', type: 'battery', value: '2V', x: 10, y: 40, rotation: 90 },
      { id: 'VP', type: 'battery', value: '12V', x: 70, y: 10, rotation: 90 }, { id: 'VN', type: 'battery', value: '12V', x: 70, y: 60, rotation: 90 },
      { id: 'RL', type: 'resistor', value: '10k', x: 80, y: 30, rotation: 90 }, { id: 'G', type: 'ground', value: '', x: 10, y: 70, rotation: 0 }],
    [{ from: 'V1.1', to: 'U1.3' }, { from: 'V1.2', to: 'G.1' }, { from: 'U1.6', to: 'U1.2' }, { from: 'U1.6', to: 'RL.1' }, { from: 'RL.2', to: 'G.1' },
      { from: 'VP.1', to: 'U1.7' }, { from: 'VP.2', to: 'G.1' }, { from: 'VN.2', to: 'U1.4' }, { from: 'VN.1', to: 'G.1' }]);
    assert.equal(n.circuit.components[0].type, 'opamp', t);
    const s = solve(render(n.circuit));
    assert.ok(Math.abs(s.nets[s.pinNet['U1.out']].v - 2) < 0.01, `${t}: out ${s.nets[s.pinNet['U1.out']].v}`);
  }
});

test('a family word in the type joins the value only when it has no part number: "1A" gets it, "1N4148", "BAT54", "1N34A" do not (review of #459)', () => {
  assert.equal(part('Schottky diode', '').value, 'Schottky');
  assert.equal(part('Schottky diode', '1A').value, '1A Schottky');
  assert.equal(part('germanium diode', '40V 1A').value, '40V 1A germanium');
  for (const v of ['1N4148', 'BAT54', '1N34A', 'MBR0520LT1G']) assert.equal(part('Schottky diode', v).value, v, v);
  assert.equal(part('Schottky diode', 'schottky 1A').value, 'schottky 1A', 'already named: unchanged');
  // a zener or LED is never given a diode family by its type words
  assert.equal(part('Schottky zener', '5V1').value, '5V1');
});

test('the new words map to a symbol only as the whole type (or after descriptor words): "coil spring", "cell phone", "choke valve" stay as written (review of #459)', () => {
  for (const t of ['coil spring', 'cell phone', 'choke valve']) assert.equal(canonType(t), t, t);
  assert.equal(canonType('relay coil'), 'inductor');
  assert.equal(canonType('tantalum capacitor'), 'capacitor_polarized');
});
