'use strict';

// Review of #225 (#212; core's tests, test-writer's are in tests/simulate.test.js): a GND, COM or VSS rail is a ground
// drawn, so there is no "No ground drawn" note, its "not connected" check applies, and a GND rail on a battery's + side is
// the reference (not a failed solve).
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const run = (components, wires) => solve(render({ components, wires, labels: [] }));
const netV = (r, key) => r.nets[r.pinNet[key]].v;
const loop = (railValue, railOn, extra = [], extraWires = []) => run(
  [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('S1', 'supply', 60, 40, railValue)].concat(extra),
  [w('V1.1', 'R1.1'), w('R1.2', 'V1.2'), w(railOn, 'S1.1')].concat(extraWires));

test('a circuit whose only ground is a GND, COM or VSS rail has no "No ground drawn" note', () => {
  for (const name of ['GND', 'COM', 'VSS', 'agnd', 'Ground']) {
    const r = loop(name, 'V1.2');
    assert.ok(r.ok, name + ': ' + r.error);
    assert.ok(!r.assumptions.some(a => /No ground drawn/.test(a)), name + ': ' + JSON.stringify(r.assumptions));
    assert.equal(r.hasGround, true, name);
  }
});

test('a terminal named GND is a ground too', () => {
  const r = run([c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('T1', 'terminal', 60, 40, 'GND')],
    [w('V1.1', 'R1.1'), w('R1.2', 'V1.2'), w('V1.2', 'T1.1')]);
  assert.ok(r.ok, r.error);
  assert.ok(!r.assumptions.some(a => /No ground drawn/.test(a)), JSON.stringify(r.assumptions));
  assert.ok(Math.abs(netV(r, 'V1.1') - 9) < 1e-6);
});

test('a GND rail wired to nothing gets the "not connected" warning, as a ground symbol does', () => {
  const r = run([c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('S1', 'supply', 60, 40, 'GND')],
    [w('V1.1', 'R1.1'), w('R1.2', 'V1.2')]);
  assert.ok(r.ok, r.error);
  assert.ok(r.warnings.some(x => /^S1 is not connected to the circuit/.test(x)), JSON.stringify(r.warnings));
  assert.ok(Math.abs(Math.abs(r.parts.R1.i) - 9e-3) < 1e-6);
});

test('a GND rail on the battery\'s + side is the reference: the - side is at -9 V, 9 mA, and SPICE agrees', () => {
  const r = loop('GND', 'V1.1');
  assert.ok(r.ok, r.error);
  assert.ok(Math.abs(netV(r, 'V1.1')) < 1e-6, '+ is the reference');
  assert.ok(Math.abs(netV(r, 'V1.2') + 9) < 1e-6, '- is at -9 V');
  assert.ok(Math.abs(Math.abs(r.parts.R1.i) - 9e-3) < 1e-6);
  assert.match(toSpice(render({ components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('S1', 'supply', 60, 40, 'GND')],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'V1.2'), w('V1.1', 'S1.1')] }), 'T'), /^V1 0 \S+ DC 9$/m);
});

test('a GND rail on + and a ground symbol on - short the battery, and the message says so', () => {
  const r = loop('GND', 'V1.1', [c('G', 'ground', 60, 50)], [w('V1.2', 'G.1')]);
  assert.equal(r.ok, false);
  assert.match(r.error, /^V1 is shorted/);
});
