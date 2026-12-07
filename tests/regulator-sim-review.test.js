'use strict';

// Review of #404 (core's tests; test-writer's are in tests/regulator-sim.test.js): edge cases of the 78xx / 79xx regulator model.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const SimRows = require('../public/simrows.js');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);
const doc = (src, srcType, wires, extra = []) => ({ components: [c('V1', srcType, 10, 30, src, 90), c('U1', 'ic', 40, 30, '7805'), c('R1', 'resistor', 70, 30, '1k', 90), c('G', 'ground', 10, 60)].concat(extra), wires });
const STD = [w('V1.1', 'U1.in'), w('U1.gnd', 'G.1'), w('U1.out', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')];

test('with no input (an AC source has 0 V DC) the regulator is off: out sits at gnd, never below it, with a warning (review of #404)', () => {
  const r = solve(render(doc('12V 1kHz', 'ac_source', STD)));
  assert.ok(r.ok, r.error);
  near(r.nets[r.pinNet['U1.out']].v, 0, 1e-9, 'out');
  assert.equal(r.parts.U1.region, 'off');
  assert.ok(r.warnings.some((x) => /U1/.test(x) && /\boff\b/.test(x)), JSON.stringify(r.warnings));
});

test('with its input open the regulator is off and the solve still succeeds (review of #404)', () => {
  const r = solve(render(doc('9V', 'battery', [w('U1.in', 'R2.1'), w('U1.gnd', 'G.1'), w('U1.out', 'R1.1'), w('R1.2', 'G.1'), w('V1.1', 'R3.1'), w('R3.2', 'G.1'), w('V1.2', 'G.1')],
    [c('R2', 'resistor', 40, 0, '1k'), c('R3', 'resistor', 10, 0, '1k')])));
  assert.ok(r.ok, r.error);
  near(r.nets[r.pinNet['U1.out']].v, 0, 1e-6, 'out');
});

test('with no load the output still sits at 5 V, and only the 5 mA quiescent current is drawn (review of #404)', () => {
  const r = solve(render(doc('9V', 'battery', [w('V1.1', 'U1.in'), w('U1.gnd', 'G.1'), w('V1.2', 'G.1'), w('U1.out', 'R1.1')])));
  assert.ok(r.ok, r.error);
  near(r.nets[r.pinNet['U1.out']].v, 5, 1e-6, 'out');
  near(Math.abs(r.parts.V1.i), 5e-3, 1e-6, 'battery current');
});

test('its row shows V_out, I_out and its power; the readout says it is regulating (review of #404)', () => {
  const d = doc('9V', 'battery', STD), r = solve(render(d));
  assert.equal(r.parts.U1.region, 'regulating');
  assert.deepEqual(r.parts.U1.lines, ['V_out 5.00 V', 'I_out 5.00 mA', 'P 20.0 mW']);
  const row = SimRows.rows(d.components, r).find((q) => q.id === 'U1');
  assert.match(row.p, /20/);
});

test('the SPICE line holds out against gnd with a behavioural source limited 2 V short of in (review of #404)', () => {
  const text = toSpice(render(doc('9V', 'battery', STD)));
  const b = text.split('\n').find((l) => /^B/.test(l));
  assert.match(b, /^B\w*U1 \S+ 0 V=min\(5,V\(\S+,0\)-2\)$/);
  const neg = toSpice(render({ components: [c('V1', 'battery', 10, 30, '9V', 90), c('U1', 'ic', 40, 30, '7905'), c('R1', 'resistor', 70, 30, '1k', 90), c('G', 'ground', 10, 60)],
    wires: [w('V1.1', 'G.1'), w('V1.2', 'U1.in'), w('U1.gnd', 'G.1'), w('U1.out', 'R1.1'), w('R1.2', 'G.1')] }));
  assert.match(neg.split('\n').find((l) => /^B/.test(l)), /V=max\(-5,V\(\S+,0\)\+2\)$/);
});

test('names that only look like a regulator are not one: "LM7800", "78xx", "1785" stay unsimulated boxes (review of #404)', () => {
  for (const v of ['LM7800', '78xx', '1785']) {
    const r = solve(render({ ...doc('9V', 'battery', STD), components: doc('9V', 'battery', STD).components.map((p) => (p.id === 'U1' ? { ...p, value: v } : p)) }));
    assert.equal(r.parts.U1, undefined, v);
  }
});
