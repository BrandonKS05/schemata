// MOSFET W/L as written (#276): "W/L = a/b" is a/b, "W = ... L = ..." is W/L, exponent forms read, and a value that mentions W or L but cannot be
// read says so instead of silently using 10. The solver's k and the SPICE W=/L= must agree.
// Hand-computed: saturated NMOS, Vgs = 3 V, Vt = 1 V, k'n = 200 uA/V^2: Id = 0.5 * 2e-4 * (W/L) * (3-1)^2 = 4e-4 * (W/L) amps
// (W/L 10 -> 4 mA, 15 -> 6 mA, 6 -> 2.4 mA, 12 -> 4.8 mA). Drain at 5 V, so the device is saturated (Vds 5 > Vov 2).
// Assumed: the unreadable-value note is an assumption line starting with the part id ("M1:"); the SPICE line keeps its "W=<n>u L=<n>u" form.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const SUFFIX = { meg: 1e6, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 };
const num = (s) => { const x = /^([0-9.]+(?:e[+-]?\d+)?)(meg|k|m|u|n|p)?$/i.exec(s); return x ? Number(x[1]) * (SUFFIX[(x[2] || '').toLowerCase()] || 1) : NaN; };
function bench(value, type = 'nmos') {
  const d = render({ components: [c('V1', 'battery', 10, 60, '3V', 90), c('V2', 'battery', 90, 10, '5V', 90), c('M1', type, 50, 40, value), c('G', 'ground', 10, 90)], wires: [w('V1.1', 'M1.g'), w('V1.2', 'G.1'), w('V2.1', 'M1.d'), w('V2.2', 'G.1'), w('M1.s', 'G.1')] });
  const s = solve(d);
  assert.ok(s.ok, s.error);
  const line = toSpice(d).split('\n').find((l) => /^M1\s/.test(l));
  const W = num(/\bW=(\S+)/.exec(line)[1]), L = num(/\bL=(\S+)/.exec(line)[1]);
  return { mA: Math.abs(s.parts.V2.i) * 1e3, ratio: W / L, assumptions: s.assumptions, line };
}
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);

const CASES = [   // [as written, W/L]
  ['W/L = 20/2', 10], ['W/L=3/0.5', 6], ['W/L = 1.2e1', 12], ['W/L = 20 / 2', 10], ['W/L = 7.5/2.5', 3],
  ['W=30u L=2u', 15], ['W = 30 µ, L = 2 µ', 15], ['L=2u W=30u', 15], ['W=20µ L=2µ', 10], ['W = 3u  L = 0.5u', 6],
];

test('the drain current follows the W/L as written (#276)', () => {
  for (const [v, ratio] of CASES) near(bench(v).mA, 4e-4 * ratio * 1e3, 1e-6, JSON.stringify(v));
});

test('the SPICE W= and L= give the same ratio as the app\'s k (#276)', () => {
  for (const [v, ratio] of CASES) near(bench(v).ratio, ratio, 1e-9 * ratio, `${v}: ${bench(v).line}`);
});

test('a PMOS reads W/L the same way (#276)', () => {
  const d = render({ components: [c('V1', 'battery', 10, 60, '3V', 270), c('V2', 'battery', 90, 10, '5V', 270), c('M1', 'pmos', 50, 40, 'W/L = 20/2'), c('G', 'ground', 10, 90)], wires: [] });
  const line = toSpice(d).split('\n').find((l) => /^M1\s/.test(l));
  near(num(/\bW=(\S+)/.exec(line)[1]) / num(/\bL=(\S+)/.exec(line)[1]), 10, 1e-9, line);
});

test('a value that mentions W or L but cannot be read adds an M1 note and falls back to 10 (#276)', () => {
  for (const v of ['W=wide', 'W/L = ?', 'L = long W = ?']) {
    const r = bench(v);
    near(r.mA, 4, 1e-6, v + ' falls back to W/L = 10');
    assert.ok(r.assumptions.some((a) => /^M1:/.test(a)), `${v}: ${JSON.stringify(r.assumptions)}`);
  }
});

test('plain W/L values, nothing written, and a part number are unchanged (#276 guard)', () => {
  near(bench('').mA, 4, 1e-6, 'nothing written is 10');
  near(bench('W/L = 10').mA, 4, 1e-6, 'W/L = 10');
  near(bench('W/L = 5').mA, 2, 1e-6, 'W/L = 5');
  near(bench('W/L=2.5').mA, 1, 1e-6, 'W/L=2.5');
  near(bench('FQP30N06L').mA, 4, 1e-6, 'a part number is not a W/L (an unlisted one: listed parts set their own k since #438)');
  assert.ok(bench('').assumptions.some((a) => /^MOSFETs/.test(a)), 'the general MOSFET assumption stays');
  assert.deepEqual(bench('W/L = 5').assumptions.filter((a) => /^M1:/.test(a)), [], 'a readable value gets no note');
});

test('the SPICE line of a plain W/L is unchanged (#276 guard)', () => {
  near(bench('W/L = 5').ratio, 5, 1e-9, 'ratio');
  assert.match(bench('W/L = 5').line, /NMOS_SQ W=5u L=1u$/);
});
