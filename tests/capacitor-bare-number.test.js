// A capacitor written as a bare number (".1", "22", "1000") is read in microfarads, with a note, never in farads (#326). Read from the
// exported SPICE C1 line and solve().assumptions.
// Assumed: "bare" = a number with no unit, prefix or EIA meaning; 3-digit values stay EIA codes ("104" = 100 nF, "470" = 47 pF) as today;
// the note starts with the part id, quotes the value as written and says "no unit" and "µF" (C1: “.1” has no unit, read as 0.1 µF); the same
// holds for capacitor_polarized.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const SUFFIX = { meg: 1e6, g: 1e9, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 };
const num = (s) => { const x = /^([0-9.]+(?:e[+-]?\d+)?)(meg|g|k|m|u|n|p)?$/i.exec(s); return x ? Number(x[1]) * (SUFFIX[(x[2] || '').toLowerCase()] || 1) : NaN; };
function cap(value, type = 'capacitor') {
  const d = render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c('C1', type, 30, 10, value), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')] });
  const line = toSpice(d).split('\n').find((l) => /^C1\s/.test(l));
  return { v: num(line.trim().split(/\s+/).pop()), notes: solve(d).assumptions.filter((a) => a.startsWith('C1:')) };
}
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);
const unitNote = (r, written) => r.notes.some((n) => n.includes(written) && /no unit/i.test(n) && /µF|uF/.test(n));

test('a bare number below 1 is microfarads, with a note: ".1", "0.01", "0.47" (#326)', () => {
  for (const [v, want] of [['.1', 0.1e-6], ['0.01', 0.01e-6], ['0.47', 0.47e-6], ['0.1', 0.1e-6], ['.022', 0.022e-6]]) {
    const r = cap(v);
    assert.ok(close(r.v, want), `${v} read as ${r.v}`);
    assert.ok(unitNote(r, v), `${v}: ${JSON.stringify(r.notes)}`);
  }
});

test('a bare number of 1 or more that is not a 3-digit code is microfarads, with a note: "1", "22", "1000", "2200" (#326)', () => {
  for (const [v, want] of [['1', 1e-6], ['22', 22e-6], ['1000', 1000e-6], ['2200', 2200e-6], ['10', 10e-6], ['47', 47e-6], ['4700', 4700e-6], ['3.3', 3.3e-6]]) {
    const r = cap(v);
    assert.ok(close(r.v, want), `${v} read as ${r.v}`);
    assert.ok(unitNote(r, v), `${v}: ${JSON.stringify(r.notes)}`);
  }
});

test('the polarized capacitor reads bare numbers the same way (#326)', () => {
  assert.ok(close(cap('1000', 'capacitor_polarized').v, 1e-3));
  assert.ok(close(cap('.1', 'capacitor_polarized').v, 0.1e-6));
  assert.ok(unitNote(cap('22', 'capacitor_polarized'), '22'));
});

test('no bare number on a capacitor is ever read as 1 F or more (#326)', () => {
  for (const v of ['.1', '0.5', '1', '2', '9', '10', '22', '47', '1000', '2200', '4700', '10000', '0.99', '1.5']) assert.ok(cap(v).v < 1, `${v} read as ${cap(v).v} F`);
});

test('EIA codes and anything with a prefix or unit read as today (#326 guard)', () => {
  for (const [v, want] of [['104', 100e-9], ['103', 10e-9], ['100n', 100e-9], ['10uF', 10e-6], ['4n7', 4.7e-9], ['1 F', 1], ['2.2mF', 2.2e-3], ['22p', 22e-12], ['0.1 uF', 0.1e-6], ['1000 µF', 1e-3], ['470', 47e-12]]) {
    const r = cap(v);
    assert.ok(close(r.v, want), `${v} read as ${r.v}`);
    assert.ok(!r.notes.some((n) => /no unit/i.test(n)), `${v} must not get the no-unit note: ${JSON.stringify(r.notes)}`);
  }
  assert.ok(cap('470').notes.some((n) => /code 470/.test(n)), 'the EIA note for 470 stays');
});

test('no value keeps the 1 µF default and its note (#326 guard)', () => {
  const r = cap('');
  assert.ok(close(r.v, 1e-6));
  assert.ok(r.notes.some((n) => /no value/i.test(n)));
});
