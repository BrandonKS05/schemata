// Long names for common parts map to the symbols that exist (#248, follow-up to #193): "NPN transistor" is npn, "GND" is ground, and a part
// with no symbol (JFET, transformer) stays `other`, keeps its text as the value and is reported as unsupported.
// Assumed: the problem line is "unsupported part: <type as written>" in render().problems; "p-channel mosfet" and "pmos" mirror the nmos
// entries; a bare "MOSFET" (no channel written) is ambiguous and is not tested.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
const { render, canonType, PINS } = globalThis.Schematic;

const comp = (id, type, value = '') => ({ id, type, value, x: 20, y: 20, rotation: 0, notes: '' });
const R1 = { id: 'R1', type: 'resistor', value: '1k', x: 50, y: 20, rotation: 0, notes: '' };
const wire = (from, to) => ({ from, to, via: [] });

// [as written, type it means, a pin of that type]
const TABLE = [
  ['npn transistor', 'npn', 'b'], ['NPN Transistor', 'npn', 'c'], ['NPN-transistor', 'npn', 'e'],
  ['pnp transistor', 'pnp', 'b'], ['PNP Transistor', 'pnp', 'c'],
  ['gnd', 'ground', '1'], ['GND', 'ground', '1'], ['Gnd ', 'ground', '1'], ['earth', 'ground', '1'], ['Earth', 'ground', '1'],
  ['variable resistor', 'potentiometer', 'w'], ['Variable Resistor', 'potentiometer', '2'], ['variable-resistor', 'potentiometer', '1'],
  ['pot', 'potentiometer', 'w'], ['POT', 'potentiometer', 'w'],
  ['schottky diode', 'diode', '1'], ['Schottky Diode', 'diode', '2'], ['schottky', 'diode', '1'],
  ['push button', 'switch', '1'], ['Push Button', 'switch', '2'], ['pushbutton', 'switch', '1'], ['push-button', 'switch', '2'],
  ['n-channel mosfet', 'nmos', 'g'], ['N-Channel MOSFET', 'nmos', 'd'], ['nmos', 'nmos', 's'], ['NMOS', 'nmos', 'g'],
  ['p-channel mosfet', 'pmos', 'g'], ['P-Channel MOSFET', 'pmos', 'd'], ['pmos', 'pmos', 's'],
  ['electrolytic capacitor', 'capacitor_polarized', '1'], ['Electrolytic Capacitor', 'capacitor_polarized', '2'],
];

test('every synonym maps to a type that exists in PINS, and to the one the table says (#248)', () => {
  for (const [spelling, type] of TABLE) {
    assert.equal(canonType(spelling), type, JSON.stringify(spelling));
    assert.ok(Object.prototype.hasOwnProperty.call(PINS, canonType(spelling)), spelling + ' -> a type with no pins');
  }
});

test('normalize writes the canonical type for each synonym (#248)', () => {
  for (const [spelling, type] of TABLE) {
    const out = normalize({ circuit: { components: [comp('X1', spelling)], wires: [], labels: [] } }).circuit.components[0];
    assert.equal(out.type, type, JSON.stringify(spelling));
  }
});

test('render draws the real part, so a wire to its pin is kept, not skipped (#248)', () => {
  for (const [spelling, type, pin] of TABLE) {
    const r = render({ components: [comp('X1', spelling), R1], wires: [wire('X1.' + pin, 'R1.1')], labels: [] });
    assert.equal(r.parts.find(p => p.id === 'X1').type, type, spelling);
    assert.equal(r.wireCount, 1, `${spelling}: wire to .${pin} was skipped: ${JSON.stringify(r.problems)}`);
    assert.deepEqual(r.problems, [], spelling);
  }
});

test('a part with no symbol stays "other", keeps its text as the value, and is reported as unsupported (#248)', () => {
  for (const [spelling, label] of [['JFET', 'JFET'], ['Transformer', 'Transformer'], ['transformer', 'transformer'], ['Relay', 'Relay']]) {
    const r = render({ components: [comp('X1', spelling), R1], wires: [], labels: [] });
    const p = r.parts.find(x => x.id === 'X1');
    assert.equal(p.type, 'other', spelling);
    assert.equal(p.value, label, 'the text is kept as the value');
    assert.ok(r.problems.includes('unsupported part: ' + label), `${spelling}: ${JSON.stringify(r.problems)}`);
  }
});

test('an unsupported part with its own value keeps that value, and is still reported once (#248)', () => {
  const r = render({ components: [comp('Q1', 'JFET', '2N5457'), R1], wires: [], labels: [] });
  assert.equal(r.parts.find(p => p.id === 'Q1').value, '2N5457');
  assert.equal(r.problems.filter(x => /unsupported part: JFET/.test(x)).length, 1, JSON.stringify(r.problems));
});

test('known parts and a part really typed "other" get no unsupported-part line (#248 guard)', () => {
  const r = render({ components: [comp('A', 'resistor', '1k'), comp('B', 'NPN'), comp('C', 'Op-Amp'), comp('D', 'other', 'thing'), comp('E', 'GND'), comp('F', '')], wires: [], labels: [] });
  assert.deepEqual(r.problems.filter(x => /unsupported/.test(x)), [], JSON.stringify(r.problems));
});

test('the spellings already handled still are (#248 guard)', () => {
  for (const [s, t] of [['NPN', 'npn'], ['Op-Amp', 'opamp'], ['LED ', 'led'], ['Capacitor Polarized', 'capacitor_polarized'], ['pot', 'potentiometer'], ['bulb', 'lamp'], ['resistor', 'resistor'], ['ground', 'ground']]) assert.equal(canonType(s), t, s);
  assert.equal(canonType('constructor'), 'constructor');
  assert.equal(canonType(7), 7);
});
