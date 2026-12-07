'use strict';

// Review of #381 (#376; core's tests, test-writer's are in tests/designator-ratings.test.js): a rating or tolerance written with a space
// before its unit ("0.25 W", "5 %", "16 V") is passed over like "0.25W", not read as the value.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const SUFFIX = { g: 1e9, meg: 1e6, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 };
const num = (s) => { const x = /^([0-9.]+(?:e[+-]?\d+)?)(meg|g|k|m|u|n|p)?$/i.exec(s); return x ? Number(x[1]) * (SUFFIX[(x[2] || '').toLowerCase()] || 1) : NaN; };
function read(value) {
  const d = render({ components: [{ id: 'V1', type: 'battery', x: 10, y: 30, rotation: 90, value: '5V' }, { id: 'R1', type: 'resistor', x: 30, y: 10, value }, { id: 'G', type: 'ground', x: 10, y: 50 }],
    wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'G.1' }, { from: 'V1.2', to: 'G.1' }] });
  const line = toSpice(d).split('\n').find((l) => /^R1\s/.test(l));
  return { v: num(line.trim().split(/\s+/).pop()), notes: solve(d).assumptions.filter((a) => a.startsWith('R1:')) };
}
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);

test('a rating with a space before its unit is passed over: "R10 0.25 W 4.7k", "R10 0.5 W 10k", "R10 5 % 10k", "R10 16 V 1k"', () => {
  for (const [value, want] of [['R10 0.25 W 4.7k', 4.7e3], ['R10 0.5 W 10k', 10e3], ['R10 5 % 10k', 10e3], ['R10 16 V 1k', 1e3], ['R10 10 k', 10e3]]) {
    const r = read(value);
    assert.ok(close(r.v, want), `${value} read as ${r.v}`);
    assert.ok(r.notes.some((n) => /R10/.test(n) && /ignored/.test(n)), `${value}: ${JSON.stringify(r.notes)}`);
  }
});

test('with only a spaced rating after it, the token is still RKM: "R47 5 %", "R10 1/4 W"', () => {
  for (const [value, want] of [['R47 5 %', 0.47], ['R10 1/4 W', 0.1]]) {
    const r = read(value);
    assert.ok(close(r.v, want), `${value} read as ${r.v}`);
    assert.ok(r.notes.some((n) => /RKM/.test(n)), `${value}: ${JSON.stringify(r.notes)}`);
  }
});

test('round 3: a value with a space before any unit or multiplier the reader knows is one word (review of #381)', () => {
  for (const [value, want] of [['R10 10 M', 10e6], ['R10 10 kohm', 10e3], ['R10 1 m', 1e-3], ['R10 10 mΩ', 10e-3], ['R10 4.7 kΩ', 4.7e3], ['R10 2.2 Mohm', 2.2e6], ['R10 10 Ω', 10], ['R10 0.25 W 4.7 k', 4.7e3]]) {
    const r = read(value);
    assert.ok(close(r.v, want), `${value} read as ${r.v}`);
    assert.ok(r.notes.some((n) => /R10/.test(n) && /ignored/.test(n)), `${value}: ${r.notes}`);
  }
});

test('round 4: the join takes whatever parseValue reads as a value ("1 mega", "10 kilo", "1 Giga", "2.2 Mohm", "4.7 kΩ", "10 ohms") (review of #381)', () => {
  for (const [value, want] of [['R10 1 mega', 1e6], ['R10 10 kilo', 10e3], ['R10 1 Giga', 1e9], ['R10 2.2 Mohm', 2.2e6], ['R10 4.7 kΩ', 4.7e3], ['R10 10 ohms', 10], ['R10 0.25 W 1 mega', 1e6]]) {
    const r = read(value);
    assert.ok(close(r.v, want), `${value} read as ${r.v}`);
    assert.ok(r.notes.some((n) => /R10/.test(n) && /ignored/.test(n)), `${value}: ${r.notes}`);
  }
});
