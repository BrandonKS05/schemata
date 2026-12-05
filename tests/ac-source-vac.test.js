'use strict';

// Review of #300 (#279; core's tests, test-writer's are in tests/ac-source-spice.test.js): "VAC" is a mains rating,
// conventionally rms, so "120VAC" and "230 VAC" are converted to their peak (x sqrt 2) with the same note as "Vrms".
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const SUFFIX = { meg: 1e6, k: 1e3, m: 1e-3, u: 1e-6 };
const num = (s) => { const x = /^([0-9.]+(?:e[+-]?\d+)?)(meg|k|m|u)?$/i.exec(s); return x ? Number(x[1]) * (SUFFIX[(x[2] || '').toLowerCase()] || 1) : NaN; };
function source(value) {
  const d = render({ components: [{ id: 'V1', type: 'ac_source', x: 20, y: 40, rotation: 0, value, notes: '' }, { id: 'G', type: 'ground', x: 20, y: 70, rotation: 0, value: '', notes: '' }], wires: [{ from: 'V1.2', to: 'G.1', via: [] }] });
  const m = /AC\s+(\S+)\s+SIN\(\s*0\s+(\S+)\s+(\S+)\s*\)/.exec(toSpice(d).split('\n').find((l) => /^V1\s/.test(l)));
  return { ac: num(m[1]), sin: num(m[2]), freq: num(m[3]), notes: solve(d).assumptions.filter((a) => /^V1:/.test(a)) };
}
const rel = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-4 * b, `${msg}: ${a} vs ${b}`);

test('"120VAC", "230 VAC", "12 V AC" and "6.3 Vac" are rms: the peak is x sqrt 2, with the rms note', () => {
  for (const [v, rms] of [['120VAC', 120], ['230 VAC 50Hz', 230], ['12 V AC', 12], ['6.3 Vac', 6.3], ['50 Hz 230VAC', 230]]) {
    const r = source(v);
    rel(r.ac, rms * Math.SQRT2, v + ' AC'); rel(r.sin, rms * Math.SQRT2, v + ' SIN');
    assert.ok(r.notes.some((n) => /rms is a .* peak/.test(n)), v + ': ' + JSON.stringify(r.notes));
  }
  rel(source('230 VAC 50Hz').freq, 50, 'frequency still read');
});

test('a plain volts figure is still the amplitude as written, with no rms note (guard)', () => {
  const r = source('5 V');
  rel(r.ac, 5, 'AC');
  assert.ok(!r.notes.some((n) => /rms/.test(n)), JSON.stringify(r.notes));
});
