'use strict';

// Review of #198 (core's tests; test-writer's are in tests/simulate.test.js): digits after the k of a gain make it the
// decimal point, as in a resistor's 4k7, so "β=1k5" is 1500, not 1000. solve and the SPICE model agree.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
// 12 V, RB 20 M: I_B = (12 - 0.65) / 20 M, small enough that the transistor stays active at a gain of a few thousand
const amp = (label) => render({
  components: [c('V1', 'battery', 10, 30, '12 V', 90), c('RB', 'resistor', 30, 10, '20M'), c('RC', 'resistor', 60, 10, '2.2k', 90), c('Q1', 'npn', 50, 30, label), c('G', 'ground', 30, 50)],
  wires: [w('V1.1', 'RB.1'), w('RB.2', 'Q1.b'), w('V1.1', 'RC.1'), w('RC.2', 'Q1.c'), w('Q1.e', 'G.1'), w('V1.2', 'G.1')],
  labels: [],
});
const bf = (label) => { const m = /Bf=([\d.e+-]+)\)/.exec(toSpice(amp(label), 'T')); return m ? +m[1] : null; };
const ratio = (label) => { const r = solve(amp(label)); assert.ok(r.ok, label); return Math.abs(r.pinI['Q1.c'] / r.pinI['Q1.b']); };

test('digits after the k are the decimal part: 1k5 is 1500, 1k2 is 1200, 2K25 is 2250', () => {
  for (const [label, beta] of [['β=1k5', 1500], ['hfe=1k2', 1200], ['BC547 hFE=2K25', 2250], ['beta 0k8', 800]]) {
    assert.equal(bf(label), beta, label + ' in the SPICE model');
    assert.ok(Math.abs(ratio(label) - beta) < 0.02 * beta, label + ': I_C / I_B in solve is ' + ratio(label));
  }
});

test('a bare k is still thousands, and a plain number is unchanged (guard)', () => {
  for (const [label, beta] of [['hFE=1k', 1000], ['β=2k', 2000], ['hFE=300', 300], ['beta 1.5k', 1500], ['ZTX450', 100]]) {
    assert.equal(bf(label), beta, label);
  }
});

test('a number with a point and digits after the k is not a gain: the default stands', () => {
  assert.equal(bf('hFE=1.5k3'), 100);
});
