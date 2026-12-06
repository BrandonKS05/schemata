// An operating point at the positive peak for AC circuits with diodes or transistors (#330, builds on #329's result.ac / nets[i].ac).
// The AC source is held at +amplitude and the circuit solved as a DC one. ASSUMED shape (ceo: choose and say so):
//   result.peak = { at: 'positive peak', nets, pinNet, parts }  -- the same shape as the DC result's nets/pinNet/parts, solved at the peak:
//   peak.nets[peak.pinNet['R1.1']].v is the node voltage in volts, peak.parts.R1.v / .i the part's voltage and current.
//   result.peak is present only for an AC source driving a non-linear circuit (diode, LED, transistor); linear AC circuits have result.ac
//   and no peak; DC-only circuits have neither.
//   The Simulate table (SimRows.rows(components, result)) puts "positive peak" in the row note of each part, so the figures are labelled.
// A source pin 1 is the + end (held at +amplitude relative to pin 2). Tolerances from the issue: +/-0.2 V.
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
const peakV = (r, pin) => { assert.ok(r.peak, 'no result.peak'); return r.peak.nets[r.peak.pinNet[pin]].v; };

const bridge = (src = '12V 50Hz') => ({ components: [c('V1', 'ac_source', 10, 30, src, 90), c('D1', 'diode', 30, 10), c('D2', 'diode', 30, 20), c('D3', 'diode', 30, 40), c('D4', 'diode', 30, 50), c('R1', 'resistor', 60, 30, '1k', 90), c('G', 'ground', 60, 60)],
  wires: [w('V1.1', 'D1.1'), w('V1.1', 'D3.2'), w('V1.2', 'D2.1'), w('V1.2', 'D4.2'), w('D1.2', 'R1.1'), w('D2.2', 'R1.1'), w('D3.1', 'R1.2'), w('D4.1', 'R1.2'), w('R1.2', 'G.1')] });
const half = (src = '12V 50Hz') => ({ components: [c('V1', 'ac_source', 10, 30, src, 90), c('D1', 'diode', 30, 10), c('R1', 'resistor', 50, 30, '1k', 90), c('G', 'ground', 10, 50)],
  wires: [w('V1.1', 'D1.1'), w('D1.2', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] });

test('a 12 V 50 Hz source into a 4-diode bridge with 1 k shows about 10.6 V across the resistor at the peak (#330)', () => {
  const r = solve(render(bridge()));
  assert.ok(r.ok, r.error);
  assert.equal(r.peak && r.peak.at, 'positive peak');
  near(peakV(r, 'R1.1') - peakV(r, 'R1.2'), 10.6, 0.2, 'bridge output');
  near(Math.abs(r.peak.parts.R1.v), 10.6, 0.2, 'R1 part voltage');
});

test('a half-wave rectifier at the peak shows the source minus about 0.7 V (#330)', () => {
  const r = solve(render(half()));
  assert.equal(r.peak && r.peak.at, 'positive peak');
  near(peakV(r, 'R1.1'), 12 - 0.7, 0.2, '12 V half-wave');
  near(peakV(solve(render(half('5V 1kHz'))), 'R1.1'), 5 - 0.7, 0.2, '5 V half-wave');
});

test('the Simulate table labels the figures as at the positive peak (#330)', () => {
  const circuit = half(), r = solve(render(circuit));
  const row = SimRows.rows(circuit.components, r).find((x) => x.id === 'R1');
  assert.ok(row && /positive peak/i.test(row.note || ''), JSON.stringify(row));
});

test('a transistor circuit with an AC source also gets a peak result (#330)', () => {
  const circuit = { components: [c('V1', 'ac_source', 10, 30, '5V 1kHz', 90), c('R1', 'resistor', 30, 10, '1k'), c('Q1', 'npn', 50, 30, '2N3904'), c('R2', 'resistor', 50, 10, '1k', 90), c('V2', 'battery', 70, 30, '9V', 90), c('G', 'ground', 10, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'Q1.b'), w('V2.1', 'R2.1'), w('R2.2', 'Q1.c'), w('Q1.e', 'G.1'), w('V1.2', 'G.1'), w('V2.2', 'G.1')] };
  const r = solve(render(circuit));
  assert.ok(r.ok, r.error);
  assert.equal(r.peak && r.peak.at, 'positive peak');
});

test('guards: linear AC circuits have result.ac and no peak; DC-only circuits have neither (#329, #330)', () => {
  const rc = { components: [c('V1', 'ac_source', 10, 30, '5V 1kHz', 90), c('R1', 'resistor', 30, 10, '1k'), c('C1', 'capacitor', 50, 30, '100n', 90), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')] };
  const a = solve(render(rc));
  assert.ok(a.ac, 'phasor result kept');
  assert.equal(a.peak, undefined);
  const dc = solve(render({ components: [c('V1', 'battery', 10, 30, '9V', 90), c('D1', 'diode', 30, 10), c('R1', 'resistor', 50, 30, '1k', 90), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'D1.1'), w('D1.2', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] }));
  assert.equal(dc.peak, undefined);
  assert.equal(dc.ac, undefined);
});
