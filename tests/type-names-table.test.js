// Ordinary type names map to their types instead of falling back to a box (#356). Table test.
// canonType maps the TYPE; a value written in brackets or after the type word moves into `value` when the part's value is empty, which is
// done where parts are read, normalize() (lib/normalize.js): normalize({circuit:{components:[{id,type,value:''}]}}).
// Assumed: an existing non-empty value is never overwritten; "other" parts (transformer, speaker, 555) keep their type text unchanged.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
const { canonType, PINS } = globalThis.Schematic;

// [as written, type, value the text carries]
const TABLE = [
  ['res', 'resistor', ''], ['R', 'resistor', ''], ['cap', 'capacitor', ''], ['LED (red)', 'led', 'red'],
  ['battery 9V', 'battery', '9V'], ['potentiometer (10k)', 'potentiometer', '10k'], ['SPST switch', 'switch', ''], ['sine source', 'ac_source', ''],
];
const read = (type, value = '') => normalize({ kind: 'schematic', circuit: { components: [{ id: 'X1', type, value }], wires: [] } }).circuit.components[0];

test('each ordinary name maps to its type, which has pins (#356)', () => {
  for (const [written, type] of TABLE) {
    assert.equal(canonType(written), type, written);
    assert.ok(PINS[type], type + ' has pins');
  }
});

test('a value in brackets or after the type word goes into value when it is empty (#356)', () => {
  for (const [written, type, value] of TABLE) {
    const c = read(written);
    assert.equal(c.type, type, written);
    assert.equal(c.value, value, written + ' -> value');
  }
});

test('an existing value is kept, and the text value is not appended (#356)', () => {
  const c = read('LED (red)', 'green');
  assert.equal(c.type, 'led');
  assert.equal(c.value, 'green');
  assert.equal(read('battery 9V', '12V').value, '12V');
});

test('real unknowns stay "other": transformer, speaker, 555 (#356)', () => {
  for (const t of ['transformer', 'speaker', '555']) {
    const type = canonType(t);
    assert.ok(type === 'other' || !PINS[type], t + ' -> ' + type + ' must not be a real part type');
    assert.equal(read(t).type === 'other' || !PINS[read(t).type], true, t + ' stays a box through normalize');
  }
});

test('guards: names that already work are unchanged (#356)', () => {
  for (const [written, type] of [['Resistor', 'resistor'], ['electrolytic capacitor', 'capacitor_polarized'], ['NPN transistor', 'npn'], ['push button', 'switch'], ['bulb', 'lamp'], ['led', 'led'], ['battery', 'battery']]) assert.equal(canonType(written), type, written);
  assert.equal(read('resistor', '1k').value, '1k');
});
