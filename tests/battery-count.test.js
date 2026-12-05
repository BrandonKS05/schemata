'use strict';

// #241: a battery written as a count, whitespace, then a known cell ("2 AA") multiplies like "2xAA"; a count of 0 is no
// battery and falls back with a note; written volts still win.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
// the battery's volts across 1 k, read from the current; and its notes
const volts = (label, type = 'battery') => {
  const r = solve(render({
    components: [c('V1', type, 10, 30, label, 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 30, 60)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  }));
  assert.ok(r.ok, label + ': ' + r.error);
  return { v: r.parts.R1.i * 1000, notes: r.assumptions.filter(a => /^V1:/.test(a)) };
};
const near = (got, want, what) => assert.ok(Math.abs(got - want) < 1e-6, `${what}: ${got} V, not ${want} V`);

test('a count, whitespace, then a known cell multiplies like 2xAA', () => {
  for (const [label, want] of [['2 AA', 3], ['4 AAA', 6], ['3 LR44', 4.5], ['2  aa', 3], ['6\tAA', 9], ['2 PP3', 18], ['2 CR2032', 6]]) {
    const { v, notes } = volts(label);
    near(v, want, JSON.stringify(label));
    assert.ok(notes.some(n => /cell/.test(n)), label + ': a note says it was read as cells');
  }
  near(volts('2 AA', 'voltage_source').v, 3, 'on a voltage source');
});

test('a count of 0 is ignored: the fallback with a note, never 0 V', () => {
  for (const label of ['0xAA', '0 AA', '0×AAA', '00 AA']) {
    const { v, notes } = volts(label);
    near(v, 9, label + ' falls back to the 9 V default');
    assert.equal(notes.length, 1, label + ': one note');
  }
});

test('written volts still win, and the earlier forms are unchanged (guard)', () => {
  for (const [label, want] of [['9 V', 9], ['1.5 V', 1.5], ['9V', 9], ['3.3V', 3.3], ['1.5', 1.5], ['2xAA', 3], ['4×AA', 6], ['AA', 1.5], ['18650', 3.7], ['CR2032', 3]]) {
    near(volts(label).v, want, JSON.stringify(label));
  }
  for (const label of ['9 V', '1.5 V', '9V']) assert.deepEqual(volts(label).notes, [], label + ': no note');
});
