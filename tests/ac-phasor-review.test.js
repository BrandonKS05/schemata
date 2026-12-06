'use strict';

// Review of #344 (#329; core's tests, test-writer's are in tests/ac-phasor.test.js): an op-amp whose AC swing passes its rails is not
// shown as linear, and phases read in (−180°, 180°] with no −0.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const SimRows = require('../public/simrows.js');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
// an inverting amplifier of gain −10 with ±supplies (null: none drawn)
function inverting(vin, supply) {
  const comps = [c('V1', 'ac_source', 10, 40, vin, 90), c('R1', 'resistor', 30, 20, '1k'), c('R2', 'resistor', 60, 10, '10k'), c('U1', 'opamp', 60, 40), c('G', 'ground', 10, 70)];
  const wires = [w('V1.1', 'R1.1'), w('R1.2', 'U1.inn'), w('R2.1', 'U1.inn'), w('R2.2', 'U1.out'), w('U1.inp', 'G.1'), w('V1.2', 'G.1')];
  if (supply) {
    comps.push(c('VP', 'supply', 60, 20, '+' + supply + 'V'), c('VN', 'supply', 60, 60, '-' + supply + 'V'));
    wires.push(w('U1.vp', 'VP.1'), w('U1.vn', 'VN.1'));
  }
  const circuit = { components: comps, wires };
  const r = solve(render(circuit));
  assert.ok(r.ok, r.error);
  return { r, row: SimRows.rows(comps, r).find((x) => x.id === 'U1') };
}

test('gain −10, ±5 V supplies, 1 V peak in: the output clips, with a warning, and the AC result is marked not valid', () => {
  const { r, row } = inverting('1V 1kHz', 5);
  const clips = r.warnings.filter((x) => /^U1 clips/.test(x));
  assert.equal(clips.length, 1, JSON.stringify(r.warnings));
  assert.match(clips[0], /±5\.00 V/);
  assert.match(clips[0], /not valid/);
  assert.equal(r.ac.valid, false);
  assert.deepEqual(r.ac.clipped, ['U1']);
  assert.equal(r.parts.U1.ac.clipped, true);
  assert.notEqual(r.parts.U1.region, 'linear');
  assert.match(row.note, /clips/);
  assert.doesNotMatch(row.note, /\blinear\b/);
});

test('the same amplifier inside its rails (0.1 V in, ±5 V) is linear and valid, with no clip warning', () => {
  const { r } = inverting('0.1V 1kHz', 5);
  assert.deepEqual(r.warnings.filter((x) => /clips/.test(x)), []);
  assert.equal(r.ac.valid, undefined);
  assert.equal(r.parts.U1.region, 'linear');
  assert.ok(Math.abs(r.parts.U1.ac.amp - 1) < 0.01);
});

test('with no supply pins drawn, a swing past ±15 V clips; within it does not', () => {
  assert.ok(inverting('2V 1kHz', null).r.warnings.some((x) => /^U1 clips/.test(x) && /15 V/.test(x)));
  assert.deepEqual(inverting('1V 1kHz', null).r.warnings.filter((x) => /clips/.test(x)), []);
});

test('an inverted output reads 180°, never −180°, and the table never shows −0.0°', () => {
  const { r, row } = inverting('0.1V 1kHz', 5);
  assert.equal(r.parts.U1.ac.phase, 180);
  assert.equal(r.nets[r.pinNet['U1.out']].ac.phase, 180);
  assert.match(row.note, /\/ 180\.0°/);
  for (const n of r.nets) if (n.ac) assert.ok(n.ac.phase > -180 && n.ac.phase <= 180 && !Object.is(n.ac.phase, -0), JSON.stringify(n.ac));
  const src = SimRows.rows([c('V1', 'ac_source', 0, 0)], r)[0];
  assert.doesNotMatch(src.note, /−0\.0°/);
  assert.match(src.note, /\/ 0\.0°/);
});
