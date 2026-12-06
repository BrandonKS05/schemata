// Battery labels with the count after the cell, or in front of a cell without an "x", or in front of a written voltage (#327): the count is
// multiplied, never read as the voltage. Follows #241 ("2xAA", "2 AA"). Observed as the current through 1 k (volts / 1000) and in
// solve().assumptions.
// Assumed: a cell label's note starts with the part id and mentions "cell" (the existing wording: V1: “2xAA” read as 2 × AA cells at 1.50 V
// each: 3.00 V); a count-times-voltage note starts with the part id and mentions "multipl" or "×"/"x" and the count; a bare count is never the
// voltage (2 V or 3 V from "2"/"3" alone).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
function volts(label, type = 'battery') {
  const r = solve(render({ components: [c('V1', type, 10, 30, label, 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] }));
  assert.ok(r.ok, label + ': ' + r.error);
  return { v: Math.abs(r.parts.R1.i) * 1000, notes: r.assumptions.filter((a) => a.startsWith('V1:')) };
}
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);

test('the count after the cell: "AA x2", "AA ×2", "AAx2", "AA*2", "AA × 2" are 3 V with the cell note; "AAA x4" is 6 V (#327)', () => {
  for (const [label, want] of [['AA x2', 3], ['AA ×2', 3], ['AAx2', 3], ['AA*2', 3], ['AA × 2', 3], ['AAA x4', 6], ['AA X2', 3], ['AAA×4', 6]]) {
    const r = volts(label);
    near(r.v, want, 1e-6, label);
    assert.ok(r.notes.some((n) => /cell/i.test(n)), `${label}: ${JSON.stringify(r.notes)}`);
  }
});

test('the count in front of the cell: "2AA", "2 AA batteries", "2 x AA cells" are 3 V with the cell note (#327)', () => {
  for (const [label, want] of [['2AA', 3], ['2 AA batteries', 3], ['2 x AA cells', 3], ['4AAA', 6], ['2 AA cells', 3]]) {
    const r = volts(label);
    near(r.v, want, 1e-6, label);
    assert.ok(r.notes.some((n) => /cell/i.test(n)), `${label}: ${JSON.stringify(r.notes)}`);
  }
});

test('a count times a written voltage: "3 x 1.5V" 4.5 V, "4×1.2 V" 4.8 V, "2 * 3.7V" 7.4 V, with a multiplied-count note (#327)', () => {
  for (const [label, want] of [['3 x 1.5V', 4.5], ['4×1.2 V', 4.8], ['2 * 3.7V', 7.4], ['3x1.5V', 4.5]]) {
    const r = volts(label);
    near(r.v, want, 1e-6, label);
    assert.ok(r.notes.some((n) => /multipl|×/i.test(n)), `${label}: ${JSON.stringify(r.notes)}`);
  }
});

test('a bare count is never the voltage (#327)', () => {
  for (const label of ['AA x2', 'AA ×2', 'AAx2', 'AA*2', 'AA × 2', '2AA', '2 AA batteries', '2 x AA cells']) {
    const v = volts(label).v;
    assert.ok(Math.abs(v - 2) > 0.01 && Math.abs(v - 9) > 0.01, `${label} read as ${v} V`);
  }
  assert.ok(Math.abs(volts('3 x 1.5V').v - 3) > 0.01 && Math.abs(volts('3 x 1.5V').v - 1.5) > 0.01);
});

test('the same labels work on a voltage_source symbol (#327)', () => {
  near(volts('AA x2', 'voltage_source').v, 3, 1e-6, 'AA x2');
  near(volts('3 x 1.5V', 'voltage_source').v, 4.5, 1e-6, '3 x 1.5V');
});

test('guards unchanged: "9V", "4.5V (3xAA)", "2xAA", "2 AA", "18650", "CR2032" (#327 guard)', () => {
  const nine = volts('9V'); near(nine.v, 9, 1e-6, '9V'); assert.deepEqual(nine.notes, []);
  const pack = volts('4.5V (3xAA)'); near(pack.v, 4.5, 1e-6, '4.5V (3xAA)'); assert.deepEqual(pack.notes, []);
  for (const [label, want] of [['2xAA', 3], ['2 AA', 3], ['18650', 3.7], ['CR2032', 3]]) {
    const r = volts(label);
    near(r.v, want, 1e-6, label);
    assert.ok(r.notes.length >= 1, label + ' keeps its note');
  }
});

test('a label that is neither keeps the 9 V fallback with a note (#327 guard)', () => {
  for (const label of ['hello', 'XY44']) {
    const r = volts(label);
    near(r.v, 9, 1e-6, label);
    assert.ok(r.notes.length >= 1, label);
  }
});
