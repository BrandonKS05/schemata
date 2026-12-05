'use strict';

// Part types and pin names that are also Object.prototype members (review of #203; core's tests, test-writer's are in
// tests/typecanon.test.js): they are unknown, never taken as a known part or pin, and nothing throws.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
require('../public/scanmath');
const { render, canonType } = globalThis.Schematic;
const ScanMath = globalThis.ScanMath || require('../public/scanmath');

const PROTO = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'isPrototypeOf'];
const comp = (id, type, value = '') => ({ id, type, value, x: 20, y: 20, rotation: 0, notes: '' });
const R1 = { id: 'R1', type: 'resistor', value: '1k', x: 50, y: 20, rotation: 0, notes: '' };

test('a type named like an Object.prototype member is "other", with its text as the value', () => {
  for (const t of PROTO) {
    assert.equal(canonType(t), t, t + ' is not turned into a known type');
    const r = render({ components: [comp('X1', t), R1], wires: [], labels: [] });
    const x = r.parts.find(p => p.id === 'X1');
    assert.equal(x.type, 'other', t);
    assert.equal(x.value, t, t);
  }
});

test('such a type goes through normalize and render without throwing, and its wires are reported', () => {
  for (const t of PROTO) {
    const n = normalize({ circuit: { components: [comp('X1', t), R1], wires: [{ from: 'X1.b', to: 'R1.1', via: [] }], labels: [] } }).circuit;
    const r = render(n);
    assert.ok(r.problems.some(p => /unknown pin "X1\.b"/.test(p)), t + ': ' + JSON.stringify(r.problems));
  }
});

test('a pin named like an Object.prototype member is unknown, not a pin', () => {
  for (const pin of PROTO) {
    const r = render({ components: [comp('Q1', 'npn'), R1], wires: [{ from: 'Q1.' + pin, to: 'R1.1', via: [] }], labels: [] });
    assert.equal(r.wireCount, 0, pin);
    assert.equal(r.problems.length, 1, pin + ': ' + JSON.stringify(r.problems));
  }
});

test('the value and open-pin checks do not trip on such a type', () => {
  for (const t of PROTO) {
    assert.equal(ScanMath.valueNote(t, '10k'), '', t);
    assert.deepEqual(ScanMath.openPins([comp('X1', t)], [], globalThis.Schematic.PINS), [], t + ': an unknown type has no pins to be open');
  }
});
