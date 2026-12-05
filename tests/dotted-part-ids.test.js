// A part id with a dot ("R1.5") or an inner space ("R 1") keeps its wires (#281). Either the renderer resolves "R1.5.1" by the longest known
// id plus a pin, or normalize renames such ids and rewrites the wires: both are allowed, so these tests run what the app runs, normalize() and
// then render() and solve(), and look at the result, never at a particular id.
// Assumed: a part's current is looked up by its (possibly renamed) value; a wire to an id that does not exist is still named in problems.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const pipeline = (components, wires) => {
  const circuit = normalize({ kind: 'schematic', circuit: { components, wires, labels: [] } }).circuit;
  const d = render(circuit);
  return { circuit, d, s: solve(d) };
};
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);

test('a resistor with a dotted id is drawn and wired, and carries current (#281)', () => {
  const { d, s, circuit } = pipeline(
    [c('V1', 'battery', 10, 30, '5V'), c('R1.5', 'resistor', 30, 30, '1k'), c('G1', 'ground', 10, 50)],
    [w('V1.1', 'R1.5.1'), w('R1.5.2', 'G1.1'), w('V1.2', 'G1.1')]);
  assert.equal(circuit.components.length, 3, 'no part dropped');
  assert.equal(d.wireCount, 3, JSON.stringify(d.problems));
  assert.deepEqual(d.problems, []);
  assert.ok(s.ok, s.error);
  near(Math.abs(s.parts.V1.i), 5e-3, 1e-9, 'the 5 V battery drives 1 k');
});

test('a dotted id next to a part whose id is its prefix: "R1.5.1" is R1.5 pin 1, not R1 (#281)', () => {
  const { d, s } = pipeline(
    [c('V1', 'battery', 10, 30, '5V'), c('R1', 'resistor', 30, 30, '1k'), c('R1.5', 'resistor', 50, 30, '2k'), c('G1', 'ground', 10, 50)],
    [w('V1.1', 'R1.5.1'), w('R1.5.2', 'G1.1'), w('V1.2', 'G1.1'), w('R1.1', 'V1.1'), w('R1.2', 'G1.1')]);
  assert.equal(d.wireCount, 5, JSON.stringify(d.problems));
  assert.ok(s.ok, s.error);
  near(Math.abs(s.parts.V1.i), 5e-3 + 2.5e-3, 1e-9, '1 k and 2 k in parallel across 5 V');
});

test('an id with an inner space, wired without it, keeps its wires (#281)', () => {
  const { d, s } = pipeline(
    [c('V1', 'battery', 10, 30, '5V'), c('R 1', 'resistor', 30, 30, '1k'), c('G1', 'ground', 10, 50)],
    [w('V1.1', 'R1.1'), w('R1.2', 'G1.1'), w('V1.2', 'G1.1')]);
  assert.equal(d.wireCount, 3, JSON.stringify(d.problems));
  assert.deepEqual(d.problems, []);
  near(Math.abs(s.parts.V1.i), 5e-3, 1e-9, 'current');
});

test('an id with an inner space, wired with it, still works (#281 guard)', () => {
  const { d, s } = pipeline(
    [c('V1', 'battery', 10, 30, '5V'), c('R 1', 'resistor', 30, 30, '1k'), c('G1', 'ground', 10, 50)],
    [w('V1.1', 'R 1.1'), w('R 1.2', 'G1.1'), w('V1.2', 'G1.1')]);
  assert.equal(d.wireCount, 3);
  near(Math.abs(s.parts.V1.i), 5e-3, 1e-9, 'current');
});

test('ordinary ids are untouched (#281 guard)', () => {
  const { circuit, d } = pipeline(
    [c('V1', 'battery', 10, 30, '5V'), c('R1', 'resistor', 30, 30, '1k'), c('G1', 'ground', 10, 50)],
    [w('V1.1', 'R1.1'), w('R1.2', 'G1.1'), w('V1.2', 'G1.1')]);
  assert.deepEqual(circuit.components.map((x) => x.id), ['V1', 'R1', 'G1']);
  assert.equal(d.wireCount, 3);
  assert.deepEqual(d.problems, []);
});

test('a wire to a part that does not exist is still named in problems (#281 guard)', () => {
  const { d } = pipeline([c('V1', 'battery', 10, 30, '5V'), c('R1', 'resistor', 30, 30, '1k')], [w('V1.1', 'R1.1'), w('R1.2', 'Z9.1')]);
  assert.ok(d.problems.some((p) => /Z9\.1/.test(p)), JSON.stringify(d.problems));
});
