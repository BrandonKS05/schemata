'use strict';

// Review of #369 (#330; core's tests, test-writer's are in tests/ac-peak.test.js): what goes wrong only at the positive peak is
// shown in the visible warnings, marked "At the positive peak:", and the part's row is hot; result.peak.warnings is kept.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const SimRows = require('../public/simrows.js');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });

test('an LED on AC with no limiting resistor: a visible peak warning and a hot row', () => {
  const circuit = { components: [c('V1', 'ac_source', 10, 30, '12V 50Hz', 90), c('D1', 'led', 30, 10, 'red'), c('G', 'ground', 10, 50)],
    wires: [w('V1.1', 'D1.1'), w('D1.2', 'G.1'), w('V1.2', 'G.1')] };
  const r = solve(render(circuit));
  assert.ok(r.peak, 'a peak result');
  assert.ok(r.peak.warnings.some((x) => x.startsWith('D1 ')), 'kept in peak.warnings: ' + JSON.stringify(r.peak.warnings));
  assert.ok(r.warnings.some((x) => x.startsWith('At the positive peak: ') && x.includes('D1')), JSON.stringify(r.warnings));
  const row = SimRows.rows(circuit.components, r).find((x) => x.id === 'D1');
  assert.equal(row.hot, true);
});

test('a warning the DC solve already gives is not repeated for the peak', () => {
  const circuit = { components: [c('V1', 'ac_source', 10, 30, '5V 1kHz', 90), c('D1', 'diode', 30, 10), c('R1', 'resistor', 50, 30, '1k', 90), c('X1', 'flux_capacitor', 80, 80), c('G', 'ground', 10, 50)],
    wires: [w('V1.1', 'D1.1'), w('D1.2', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] };
  const r = solve(render(circuit));
  for (const x of r.warnings) assert.ok(!x.startsWith('At the positive peak: ') || !r.warnings.includes(x.slice('At the positive peak: '.length)), JSON.stringify(r.warnings));
  assert.equal(new Set(r.warnings).size, r.warnings.length, JSON.stringify(r.warnings));
});
