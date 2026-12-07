// Review tests for #438 (core): what a part number and a written threshold leave alone, and the SPICE models.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
// two nmos side by side: gate at 5 V, each with its own 10 ohm drain resistor from 5 V
function pair(v1, v2) {
  const d = render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c('R1', 'resistor', 40, 10, '10', 90), c('R2', 'resistor', 70, 10, '10', 90), c('M1', 'nmos', 40, 30, v1), c('M2', 'nmos', 70, 30, v2), c('G', 'ground', 10, 60)],
    wires: [w('V1.1', 'R1.1'), w('V1.1', 'R2.1'), w('R1.2', 'M1.d'), w('R2.2', 'M2.d'), w('V1.1', 'M1.g'), w('V1.1', 'M2.g'), w('M1.s', 'G.1'), w('M2.s', 'G.1'), w('V1.2', 'G.1')] });
  return { d, r: solve(d), deck: toSpice(d) };
}

test('two parts with different thresholds get two models; two of the same part share one (review of #438)', () => {
  const diff = pair('IRLZ44N', '2N7000').deck.match(/^\.model \S+ NMOS\(.*$/gm);
  assert.equal(diff.length, 2, diff.join('\n'));
  assert.ok(diff.some((m) => /Vto=1\.5 /.test(m)) && diff.some((m) => /Vto=2\.1 /.test(m)), diff.join('\n'));
  const same = pair('IRLZ44N', 'IRLZ44N').deck.match(/^\.model \S+ NMOS\(.*$/gm);
  assert.equal(same.length, 1, same.join('\n'));
});

test('an IRLZ44N switches a 10 ohm load at a 5 V gate: drain about 11 mV, about 0.5 A (review of #438)', () => {
  const { r } = pair('IRLZ44N', '');
  const vd = r.nets[r.pinNet['M1.d']].v;
  assert.ok(vd > 0.005 && vd < 0.03, String(vd));
  assert.ok(Math.abs(Math.abs(r.parts.R1.i) - 0.5) < 0.01, String(r.parts.R1.i));
  // the generic part beside it: a few hundred mA, the drain far from 0
  assert.ok(r.nets[r.pinNet['M2.d']].v > 1, String(r.nets[r.pinNet['M2.d']].v));
});

test('a written threshold alone gets no part note and no disagreement; "Vth" inside a word is not one (review of #438)', () => {
  const { r } = pair('Vth=2V', 'NVth=3V');
  assert.deepEqual(r.assumptions.filter((a) => /^M1:/.test(a)), []);
  const m2 = r.parts.M2;
  // NVth=3V is not a threshold: the generic 1 V, so M2 carries 0.5 x 2 mA/V2 x (5 - 1)^2 = 16 mA (4 mA if it read 3 V)
  assert.ok(Math.abs(Math.abs(m2.i) - 0.016) < 1e-4, String(m2.i));
});

// ---- round 2: the V as the decimal point
test('a threshold in R-notation: "Vt=3V3" is 3.3 V, "Vth=1V5" 1.5 V, "VGS(th) 2V1" 2.1 V; "3.3V3" and "3mV3" are no threshold (review of #443)', () => {
  // the drain current at V_GS = 5 V, generic k = 2 mA/V2: 0.5 x 2m x (5 - V_t)^2
  const at5 = (v) => Math.abs(pair(v, '').r.parts.M1.i);
  const want = (vt) => 0.5 * 2e-3 * (5 - vt) ** 2;
  for (const [text, vt] of [['Vt=3V3', 3.3], ['Vth=1V5', 1.5], ['VGS(th) 2V1', 2.1], ['vth = 2v5', 2.5], ['Vt=3V', 3], ['Vth=3.3V', 3.3]]) {
    assert.ok(Math.abs(at5(text) - want(vt)) < 1e-6, `${text}: ${at5(text)} A, want ${want(vt)} (V_t ${vt})`);
  }
  for (const text of ['Vt=3.3V3', 'Vt=3mV3']) assert.ok(Math.abs(at5(text) - want(1)) < 1e-6, `${text} is no threshold: the generic 1 V`);
  // a part number with an R-notation threshold that agrees: no disagreement
  const notes = pair('2N7000 Vth=2V1', '').r.assumptions.filter((a) => /^M1:/.test(a));
  assert.ok(!notes.some((n) => /disagree/.test(n)), JSON.stringify(notes));
});

test('the pmos warning names the drawn symbol and the part, and the part is still simulated as drawn (review of #438)', () => {
  const { r } = pair('IRF9540', '');
  const q = r.warnings.find((x) => /^M1 /.test(x));
  assert.match(q, /drawn as an nmos \(n-channel\), but IRF9540 is a pmos \(p-channel\): simulated as drawn/);
  assert.ok(Math.abs(r.parts.M1.i) > 0, 'M1 still conducts as an nmos at a 5 V gate');
});
