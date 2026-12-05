'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice, parseValue } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);

// 12 V across one resistor drawn with the given text.
const oneResistor = (value) => ({
  components: [c('V1', 'battery', 10, 30, '12 V', 90), c('R1', 'resistor', 30, 10, value), c('G', 'ground', 30, 50)],
  wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
});

test('a fraction followed by the requested unit is the value', () => {
  assert.equal(parseValue('1/2 W', 'W'), 0.5);
  assert.equal(parseValue('1/4W', 'W'), 0.25);
});

test('a power rating with no unit requested is skipped for the real value', () => {
  assert.equal(parseValue('1/4W 10k'), 10000);
  assert.equal(parseValue('10k 1/4W'), 10000);
});

test('a fraction only counts when the requested unit follows it', () => {
  assert.equal(parseValue('1/4 W', 'V'), null);
});

test('scientific notation is read whole', () => {
  assert.equal(parseValue('1e3'), 1000);
});

test('a resistor drawn as "1/4W 10k" is written to SPICE as 10 kΩ', () => {
  const deck = toSpice(render(oneResistor('1/4W 10k')));
  const line = deck.split('\n').find(l => /^R1\b/.test(l));
  assert.ok(line, 'R1 line present');
  assert.equal(parseValue(line.trim().split(/\s+/)[3]), 10000, line);
});

test('a resistor drawn as "1/4W 10k" solves as 10 kΩ', () => {
  assert.ok(solve(render(oneResistor('10k'))).ok, 'the plain 10k circuit solves');
  const r = solve(render(oneResistor('1/4W 10k')));
  assert.ok(r.ok);
  near(r.parts.R1.i, 1.2e-3, 1e-9, 'R1 current at 12 V / 10 kΩ');
});
