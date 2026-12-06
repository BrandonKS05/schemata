'use strict';

// Review of #374 (#356; core's tests, test-writer's are in tests/type-names-table.test.js): a reference designator beside the type
// names the part and is not its value; real value forms are kept.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
const { canonType } = globalThis.Schematic;

const read = (type, value = '') => normalize({ kind: 'schematic', circuit: { components: [{ id: 'X1', type, value }], wires: [] } }).circuit.components[0];

test('a designator beside the type is dropped, not read as the value', () => {
  for (const [written, type] of [['Resistor R1', 'resistor'], ['LED D1', 'led'], ['Q1 NPN', 'npn'], ['LED (D1)', 'led']]) {
    assert.equal(canonType(written), type, written);
    const c = read(written);
    assert.equal(c.type, type, written);
    assert.equal(c.value, '', written + ' -> value');
  }
});

test('real value forms after the type are kept: "Resistor 4R7" (RKM) and "resistor 10k"', () => {
  assert.equal(read('Resistor 4R7').value, '4R7');
  assert.equal(read('resistor 10k').value, '10k');
  assert.equal(read('Resistor 4R7').type, 'resistor');
});

test('a number that is not a designator still stops the search: "555 timer" and "U3 555" stay boxes', () => {
  for (const t of ['555 timer', 'U3 555']) assert.equal(canonType(t), t);
});
