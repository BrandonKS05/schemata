// A phasor solve for linear circuits driven by an AC source (#329): the amplitude and phase of every node at the source frequency, beside the
// DC result. Expected values are the closed forms, computed here: with w = 2*pi*f,
//   RC low-pass (V across C):  |H| = 1/sqrt(1+(wRC)^2),  phase = -atan(wRC)            (5 V, 1 kHz, 1 k / 100 nF: 4.234 V, -32.14 deg)
//   CR high-pass (V across R): |H| = wRC/sqrt(1+(wRC)^2), phase = 90 - atan(wRC)        (2.660 V, +57.86 deg)
//   RL (V across L / across R): across L 90 - atan(wL/R), across R -atan(wL/R)
// The issue fixes the behaviour but not the field names, so this file ASSUMES (tell me what you pick and I will adapt it):
//   - result.ac = { freq } in Hz, present only when an AC source drives a linear circuit;
//   - every entry of result.nets gets ac = { amp, phase } (peak volts, degrees, source at 0 deg) in that case, and no `ac` key otherwise;
//   - the Simulate table row of a part (public/simrows.js) shows its "V_peak / phase" in its text: the number of volts and the phase in degrees;
//   - with AC sources at different frequencies the first source (in part order) sets the frequency, and ONE note (assumption or warning)
//     says so (it mentions "first" and "frequency"); the first source's own network is still solved at its frequency.
// Tolerances from the issue: amplitude +/-0.01 V, phase +/-0.2 deg.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const SimRows = require('../public/simrows.js');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);
const deg = (r) => r * 180 / Math.PI;
const acAt = (r, pin) => { const n = r.nets[r.pinNet[pin]]; assert.ok(n && n.ac, `no ac result on the net of ${pin}: ${JSON.stringify(n)}`); return n.ac; };

const rc = (source = '5V 1kHz', cap = '100n') => ({ components: [c('V1', 'ac_source', 10, 30, source, 90), c('R1', 'resistor', 30, 10, '1k'), c('C1', 'capacitor', 50, 30, cap, 90), c('G', 'ground', 10, 50)],
  wires: [w('V1.1', 'R1.1'), w('R1.2', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')] });
const cr = (source = '5V 1kHz') => ({ components: [c('V1', 'ac_source', 10, 30, source, 90), c('C1', 'capacitor', 30, 10, '100n'), c('R1', 'resistor', 50, 30, '1k', 90), c('G', 'ground', 10, 50)],
  wires: [w('V1.1', 'C1.1'), w('C1.2', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] });
const rl = () => ({ components: [c('V1', 'ac_source', 10, 30, '5V 1kHz', 90), c('R1', 'resistor', 30, 10, '100'), c('L1', 'inductor', 50, 30, '10mH', 90), c('G', 'ground', 10, 50)],
  wires: [w('V1.1', 'R1.1'), w('R1.2', 'L1.1'), w('L1.2', 'G.1'), w('V1.2', 'G.1')] });

test('RC low-pass, 5 V, 1 kHz, 1 k / 100 nF: |V_C| = 4.23 V and -32.1 degrees (#329)', () => {
  const r = solve(render(rc()));
  assert.ok(r.ok, r.error);
  const wrc = 2 * Math.PI * 1000 * 1e3 * 100e-9;
  const a = acAt(r, 'C1.1');
  near(a.amp, 5 / Math.sqrt(1 + wrc * wrc), 0.01, 'amplitude');
  near(a.amp, 4.23, 0.01, 'amplitude against the issue\'s number');
  near(a.phase, -deg(Math.atan(wrc)), 0.2, 'phase');
  near(a.phase, -32.1, 0.2, 'phase against the issue\'s number');
  assert.equal(r.ac.freq, 1000);
});

test('the source node is the reference: 5 V at 0 degrees; ground is 0 V (#329)', () => {
  const r = solve(render(rc()));
  near(acAt(r, 'V1.1').amp, 5, 1e-6, 'source amplitude'); near(acAt(r, 'V1.1').phase, 0, 1e-6, 'source phase');
  near(acAt(r, 'G.1').amp, 0, 1e-9, 'ground');
});

test('another frequency: 10 kHz gives 0.786 V at -81.0 degrees (#329)', () => {
  const wrc = 2 * Math.PI * 10000 * 1e3 * 100e-9;
  const a = acAt(solve(render(rc('5V 10kHz'))), 'C1.1');
  near(a.amp, 5 / Math.sqrt(1 + wrc * wrc), 0.01, 'amplitude'); near(a.phase, -deg(Math.atan(wrc)), 0.2, 'phase');
});

test('CR high-pass (output across R): 2.66 V at +57.9 degrees (#329)', () => {
  const wrc = 2 * Math.PI * 1000 * 1e3 * 100e-9;
  const a = acAt(solve(render(cr())), 'R1.1');
  near(a.amp, 5 * wrc / Math.sqrt(1 + wrc * wrc), 0.01, 'amplitude'); near(a.phase, 90 - deg(Math.atan(wrc)), 0.2, 'phase');
});

test('RL: across L 2.66 V at +57.9 degrees, across R 4.23 V at -32.1 degrees (#329)', () => {
  const r = solve(render(rl()));
  const x = 2 * Math.PI * 1000 * 10e-3 / 100;   // wL / R
  const l = acAt(r, 'L1.1');
  near(l.amp, 5 * x / Math.sqrt(1 + x * x), 0.01, 'V_L'); near(l.phase, 90 - deg(Math.atan(x)), 0.2, 'V_L phase');
  // the voltage across R is the source minus the node: the node between them carries V_L, so |V_R| = |V_source - V_L|
  const vr = { re: 5 - l.amp * Math.cos(l.phase * Math.PI / 180), im: -l.amp * Math.sin(l.phase * Math.PI / 180) };
  near(Math.hypot(vr.re, vr.im), 5 / Math.sqrt(1 + x * x), 0.01, '|V_R|');
  near(deg(Math.atan2(vr.im, vr.re)), -deg(Math.atan(x)), 0.2, 'V_R phase');
});

test('an op-amp in its linear region: an inverting amplifier of gain -10 turns 0.1 V into 1.0 V at 180 degrees (#329)', () => {
  const r = solve(render({ components: [c('V1', 'ac_source', 10, 40, '0.1V 1kHz', 90), c('R1', 'resistor', 30, 20, '1k'), c('R2', 'resistor', 60, 10, '10k'), c('U1', 'opamp', 60, 40), c('G', 'ground', 10, 70)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'U1.inn'), w('R2.1', 'U1.inn'), w('R2.2', 'U1.out'), w('U1.inp', 'G.1'), w('V1.2', 'G.1')] }));
  assert.ok(r.ok, r.error);
  const a = acAt(r, 'U1.out');
  near(a.amp, 1.0, 0.01, 'amplitude');
  near(Math.abs(((a.phase % 360) + 360) % 360 - 180), 0, 0.2, 'phase (180 degrees)');
});

test('the Simulate table shows the capacitor\'s V_peak / phase (#329)', () => {
  const circuit = rc();
  const r = solve(render(circuit));
  const row = SimRows.rows(circuit.components, r).find((x) => x.id === 'C1');
  const text = JSON.stringify(row);
  assert.match(text, /4\.2[34]/, text);
  assert.match(text, /[-−]32\.[0-3]/, text);
});

test('a circuit with a DC source and an AC source keeps its DC result and adds the AC result beside it (#329)', () => {
  // 5 V battery in series with a 1 V (peak) 1 kHz source, then 1 k and 100 nF to ground: DC at the capacitor is 5 V
  const r = solve(render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c('V2', 'ac_source', 10, 10, '1V 1kHz', 0), c('R1', 'resistor', 40, 10, '1k'), c('C1', 'capacitor', 60, 30, '100n', 90), c('G', 'ground', 10, 55)],
    wires: [w('V1.1', 'V2.1'), w('V2.2', 'R1.1'), w('R1.2', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')] }));
  assert.ok(r.ok, r.error);
  near(r.nets[r.pinNet['C1.1']].v, 5, 1e-6, 'DC at the capacitor');
  const wrc = 2 * Math.PI * 1000 * 1e3 * 100e-9;
  near(acAt(r, 'C1.1').amp, 1 / Math.sqrt(1 + wrc * wrc), 0.01, 'AC amplitude'); near(acAt(r, 'C1.1').phase, -deg(Math.atan(wrc)), 0.2, 'AC phase');
});

test('DC-only circuits are unchanged: no ac on the result or its nets (#329 guard)', () => {
  const r = solve(render({ components: [c('V1', 'battery', 10, 30, '9V', 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] }));
  assert.ok(r.ok);
  assert.equal(r.ac, undefined);
  assert.ok(r.nets.every((n) => !('ac' in n)));
  near(Math.abs(r.parts.R1.i), 9e-3, 1e-9, 'current');
});

test('the AC circuit\'s DC numbers are unchanged: everything 0 V, with the "0 V at DC" assumption (#329 guard)', () => {
  const r = solve(render(rc()));
  assert.ok(r.nets.every((n) => Math.abs(n.v) < 1e-9), JSON.stringify(r.nets.map((n) => n.v)));
  assert.ok(r.assumptions.some((a) => /V1: an AC source is 0 V at DC/.test(a)));
});

test('AC sources at different frequencies: the first source sets the frequency and one note says so (#329)', () => {
  // V1 (5 V, 1 kHz) feeds an RC; V2 (3 V, 10 kHz) feeds a separate resistor
  const r = solve(render({ components: [c('V1', 'ac_source', 10, 30, '5V 1kHz', 90), c('R1', 'resistor', 30, 10, '1k'), c('C1', 'capacitor', 50, 30, '100n', 90), c('V2', 'ac_source', 10, 80, '3V 10kHz', 90), c('R2', 'resistor', 30, 60, '1k'), c('G', 'ground', 10, 100)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1'), w('V2.1', 'R2.1'), w('R2.2', 'G.1'), w('V2.2', 'G.1')] }));
  assert.ok(r.ok, r.error);
  assert.equal(r.ac.freq, 1000);
  const wrc = 2 * Math.PI * 1000 * 1e3 * 100e-9;
  near(acAt(r, 'C1.1').amp, 5 / Math.sqrt(1 + wrc * wrc), 0.01, 'the first source\'s network');
  const notes = r.assumptions.concat(r.warnings).filter((x) => /first/i.test(x) && /frequen/i.test(x));
  assert.equal(notes.length, 1, JSON.stringify(r.assumptions.concat(r.warnings)));
});

test('two AC sources at the same frequency give no such note (#329 guard)', () => {
  const r = solve(render({ components: [c('V1', 'ac_source', 10, 30, '5V 1kHz', 90), c('V2', 'ac_source', 10, 80, '3V 1kHz', 90), c('R1', 'resistor', 30, 10, '1k'), c('R2', 'resistor', 30, 60, '1k'), c('G', 'ground', 10, 100)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1'), w('V2.1', 'R2.1'), w('R2.2', 'G.1'), w('V2.2', 'G.1')] }));
  assert.deepEqual(r.assumptions.concat(r.warnings).filter((x) => /first/i.test(x) && /frequen/i.test(x)), []);
});
