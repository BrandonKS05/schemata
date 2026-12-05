// A capacitor written "1 F" is one farad, not one femtofarad (#277). Read from the exported SPICE line, which carries the value the solver uses.
// Assumed: a bare F straight after a number with nothing after it is farads; every prefixed form reads as before.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const SUFFIX = { meg: 1e6, g: 1e9, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };
const spiceVal = (s) => { const x = /^([+-]?[0-9.]+(?:e[+-]?\d+)?)(meg|g|k|m|u|n|p|f)?$/i.exec(s.trim()); return x ? Number(x[1]) * (SUFFIX[(x[2] || '').toLowerCase()] || 1) : NaN; };
const capFarads = (value, type = 'capacitor') => {
  const deck = toSpice(render({ components: [c('V1', 'battery', 20, 40, '5V'), c('R1', 'resistor', 40, 20, '1k'), c('C1', type, 60, 40, value, 90), c('G', 'ground', 20, 60)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')] }));
  const line = deck.split('\n').find((l) => /^C1\s/.test(l));
  return spiceVal(line.trim().split(/\s+/).pop());
};
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);

test('a bare F after a number is farads: "1F", "2.2 F", "0.47 F", "10 F" (#277)', () => {
  for (const [v, want] of [['1 F', 1], ['1F', 1], ['2.2 F', 2.2], ['2.2F', 2.2], ['0.47 F', 0.47], ['10 F', 10]]) assert.ok(close(capFarads(v), want), `${v} -> ${capFarads(v)}`);
});

test('the SPICE line for "1 F" reads 1 (#277)', () => {
  const deck = toSpice(render({ components: [c('V1', 'battery', 20, 40, '5V'), c('R1', 'resistor', 40, 20, '1k'), c('C1', 'capacitor', 60, 40, '1 F', 90), c('G', 'ground', 20, 60)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')] }));
  assert.match(deck, /^C1\s+\S+\s+\S+\s+1(\.0+)?\s*$/m, deck);
});

test('a polarized capacitor reads the same way (#277)', () => {
  assert.ok(close(capFarads('1 F', 'capacitor_polarized'), 1));
});

test('prefixed values parse as before: fF, pF, nF, uF, µF, mF (#277 guard)', () => {
  for (const [v, want] of [['1 fF', 1e-15], ['10 pF', 10e-12], ['100nF', 100e-9], ['4.7uF', 4.7e-6], ['100 µF', 100e-6], ['1mF', 1e-3], ['1000 uF', 1e-3], ['1 farad', 1], ['22 nF', 22e-9], ['1.5uF', 1.5e-6], ['470n', 470e-9], ['100p', 100e-12]]) assert.ok(close(capFarads(v), want), `${v} -> ${capFarads(v)}`);
});

test('no value and unreadable values keep the 1 µF default (#277 guard)', () => {
  assert.ok(close(capFarads(''), 1e-6));
  assert.ok(close(capFarads('abc'), 1e-6));
});
