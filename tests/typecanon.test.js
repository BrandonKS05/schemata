'use strict';

// A part's type is trimmed, lower-cased, and "-" and spaces become "_" before it is looked up, in normalize() and in
// Schematic.render (#193). "NPN", "Op-Amp", "Capacitor Polarized" and "LED " are the real parts, not grey "other" boxes.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
const { render } = globalThis.Schematic;

const comp = (id, type, value = '') => ({ id, type, value, x: 20, y: 20, rotation: 0, notes: '' });
const R1 = { id: 'R1', type: 'resistor', value: '1k', x: 50, y: 20, rotation: 0, notes: '' };
const wire = (from, to) => ({ from, to, via: [] });
// a part of the given spelling with one wire from `pin` to R1
const drawing = (type, pin) => ({ components: [comp('X1', type), R1], wires: [wire('X1.' + pin, 'R1.1')], labels: [] });
const partOf = (r, id) => r.parts.find(p => p.id === id);

const CASES = [
  // [spelling, canonical type, a pin it has]
  ['NPN', 'npn', 'b'], ['Npn', 'npn', 'c'], ['PNP', 'pnp', 'e'],
  ['Op-Amp', 'opamp', 'inp'], ['op-amp', 'opamp', 'out'], ['op_amp', 'opamp', 'inn'], ['OPAMP', 'opamp', 'inp'], ['opamp ', 'opamp', 'out'], ['Op Amp', 'opamp', 'inp'],
  ['Capacitor Polarized', 'capacitor_polarized', '1'], ['capacitor polarized', 'capacitor_polarized', '2'], ['Capacitor-Polarized', 'capacitor_polarized', '1'],
  ['LED ', 'led', '1'], [' led', 'led', '2'], ['Led', 'led', '1'],
  ['Resistor', 'resistor', '1'], ['Capacitor ', 'capacitor', '2'], ['Voltage Source', 'voltage_source', '1'], ['Current-Source', 'current_source', '2'], ['NMOS', 'nmos', 'g'], ['Potentiometer', 'potentiometer', 'w'],
];

test('normalize writes the canonical type', () => {
  for (const [spelling, type] of CASES) assert.equal(normalize({ circuit: drawing(spelling, '1') }).circuit.components[0].type, type, JSON.stringify(spelling));
});

test('render alone resolves the spelling to the real symbol and its pins', () => {
  for (const [spelling, type, pin] of CASES) {
    const r = render(drawing(spelling, pin));
    assert.equal(partOf(r, 'X1').type, type, JSON.stringify(spelling));
    assert.deepEqual(r.problems, [], JSON.stringify(spelling) + ': ' + r.problems);
  }
});

test('with Q1 typed "NPN" the wire to Q1.b survives, after normalize and render', () => {
  const circuit = { components: [comp('Q1', 'NPN'), R1], wires: [wire('Q1.b', 'R1.1')], labels: [] };
  for (const c of [circuit, normalize({ circuit }).circuit]) {
    const r = render(c);
    assert.deepEqual(r.problems, []);
    assert.equal(r.wireCount, 1);
    assert.equal(partOf(r, 'Q1').type, 'npn');
  }
});

test('a normalized drawing with canonical types is unchanged (guard)', () => {
  const circuit = { components: [comp('Q1', 'npn', '2N3904'), comp('U1', 'opamp'), comp('C1', 'capacitor_polarized', '10µ'), comp('D1', 'led', 'red'), R1], wires: [wire('Q1.b', 'R1.1')], labels: [] };
  const n = normalize({ circuit }).circuit;
  assert.deepEqual(n.components.map(c => c.type), ['npn', 'opamp', 'capacitor_polarized', 'led', 'resistor']);
  assert.deepEqual(n.components.map(c => c.value), ['2N3904', '', '10µ', 'red', '1k']);
  assert.equal(render(n).problems.length, 0);
});

test('a truly unknown type is still "other", with the type text kept as the value', () => {
  const r = render({ components: [comp('X1', 'Flux Capacitor X')], wires: [], labels: [] });
  assert.equal(partOf(r, 'X1').type, 'other');
  assert.match(partOf(r, 'X1').value, /flux capacitor x/i);
  const withValue = render({ components: [comp('X1', 'gizmo', 'my value')], wires: [], labels: [] });
  assert.equal(partOf(withValue, 'X1').type, 'other');
  assert.equal(partOf(withValue, 'X1').value, 'my value');
});

// superseded by #328: an unknown type is a box that takes any pin name its wires use, so the wire is kept (it used to be skipped as an unknown pin)
test('wires to an unknown type are kept on a box part, which is reported as unsupported once (#328)', () => {
  const r = render(drawing('widget', 'b'));
  assert.equal(r.wireCount, 1, JSON.stringify(r.problems));
  assert.ok(!r.problems.some(p => /unknown pin/.test(p)), JSON.stringify(r.problems));
  assert.equal(r.problems.filter(p => p === 'unsupported part: widget').length, 1, JSON.stringify(r.problems));
  assert.equal(partOf(r, 'X1').type, 'other');
});
