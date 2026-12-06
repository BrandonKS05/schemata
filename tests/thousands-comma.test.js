// A comma followed by exactly three digits that end the number is a thousands separator: "10,000" is 10000 ohms, not 10 (#325). Read from the
// exported SPICE line (the value the solver uses) and from solve().assumptions.
// Assumed: the thousands rule is head of 1-3 digits not starting with 0, then ",ddd" at the end of the number (a unit or prefix after a space
// may follow: "10,000 Ω"); decimal commas ("4,7", "0,47", "1,5k", "0,470") and two-group forms ("1,000,000") read as today; the note starts with
// the part id and quotes the value as written plus the word "thousands", e.g. R1: “10,000” read as 10000 Ω (comma as thousands).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const SUFFIX = { meg: 1e6, g: 1e9, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 };
const num = (s) => { const x = /^([0-9.]+(?:e[+-]?\d+)?)(meg|g|k|m|u|n|p)?$/i.exec(s); return x ? Number(x[1]) * (SUFFIX[(x[2] || '').toLowerCase()] || 1) : NaN; };
const PREFIX = { resistor: 'R', capacitor: 'C', inductor: 'L' };
function read(type, value) {
  const id = PREFIX[type] + '1';
  const d = render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c(id, type, 30, 10, value), c('G', 'ground', 10, 50)], wires: [w('V1.1', id + '.1'), w(id + '.2', 'G.1'), w('V1.2', 'G.1')] });
  const line = toSpice(d).split('\n').find((l) => new RegExp('^' + id + '\\s').test(l));
  return { v: num(line.trim().split(/\s+/).pop()), notes: solve(d).assumptions.filter((a) => a.startsWith(id + ':')), id };
}
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);
const thousandsNote = (r, written) => r.notes.some((n) => n.includes(written) && /thousands/i.test(n));

test('a resistor "1,000", "4,700", "10,000", "100,000" reads as 1000, 4700, 10000, 100000 ohms, with a note (#325)', () => {
  for (const [v, want] of [['1,000', 1000], ['4,700', 4700], ['10,000', 10000], ['100,000', 100000], ['999,999', 999999]]) {
    const r = read('resistor', v);
    assert.ok(close(r.v, want), `${v} read as ${r.v}`);
    assert.ok(thousandsNote(r, v), `${v}: ${JSON.stringify(r.notes)}`);
  }
});

test('the repro: 5 V across a "10,000" resistor draws 0.5 mA, not 500 mA (#325)', () => {
  const d = render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c('R1', 'resistor', 30, 10, '10,000'), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] });
  assert.ok(Math.abs(Math.abs(solve(d).parts.R1.i) - 5e-4) < 1e-9);
});

test('a unit after the number does not hide the separator: "10,000 Ω", "1,000 ohm" (#325)', () => {
  assert.ok(close(read('resistor', '10,000 Ω').v, 10000));
  assert.ok(close(read('resistor', '1,000 ohm').v, 1000));
});

test('the same rule applies to capacitors and inductors (#325)', () => {
  for (const [type, v, want] of [['capacitor', '10,000 µF', 10e-3], ['capacitor', '4,700uF', 4.7e-3], ['capacitor', '1,000 pF', 1e-9], ['inductor', '1,000 mH', 1], ['inductor', '4,700uH', 4.7e-3], ['inductor', '10,000 H', 10000]]) {
    const r = read(type, v);
    assert.ok(close(r.v, want), `${type} ${v} read as ${r.v}`);
    assert.ok(r.notes.some((n) => /thousands/i.test(n)), `${type} ${v}: ${JSON.stringify(r.notes)}`);
  }
});

test('decimal commas are unchanged and get no thousands note (#325 guard)', () => {
  for (const [v, want] of [['4,7', 4.7], ['0,47', 0.47], ['2,2', 2.2], ['1,5k', 1500], ['4,7k', 4700], ['0,470', 0.47], ['1,5', 1.5]]) {
    const r = read('resistor', v);
    assert.ok(close(r.v, want), `${v} read as ${r.v}`);
    assert.ok(!r.notes.some((n) => /thousands/i.test(n)), `${v}: ${JSON.stringify(r.notes)}`);
  }
});

test('two-group forms and plain values are unchanged (#325 guard)', () => {
  assert.ok(close(read('resistor', '1,000,000').v, 1e6));
  assert.ok(close(read('resistor', '1000').v, 1000));
  assert.ok(close(read('resistor', '4.7k').v, 4700));
  assert.ok(close(read('capacitor', '4,7 uF').v, 4.7e-6));
  assert.ok(close(read('inductor', '2,2 mH').v, 2.2e-3));
});
