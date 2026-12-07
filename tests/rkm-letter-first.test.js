// Letter-first RKM codes on capacitors and inductors (#403): "n47" = 0.47 nF, "p68" = 0.68 pF, "u1" = 0.1 uF, "u47" = 0.47 uH ... the multiplier
// letter (p, n, u, µ, μ, m) stands where the decimal point is, with an optional unit (F, H) after. Read from the exported SPICE value and
// solve().assumptions, as the other capacitor value tests do.
// Assumed: the note starts with the part id, quotes the value as written and contains "RKM" ("C1: “n47” read as RKM: n47 = 0.47 nF").
// Guards are read as main reads them today (measured on main 8304536).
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
function read(type, value) {
  const id = type === 'capacitor' ? 'C1' : type === 'inductor' ? 'L1' : 'R1';
  const d = render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c(id, type, 30, 10, value), c('G', 'ground', 10, 50)], wires: [w('V1.1', id + '.1'), w(id + '.2', 'G.1'), w('V1.2', 'G.1')] });
  const line = toSpice(d).split('\n').find((l) => new RegExp('^' + id + '\\s').test(l));
  return { v: num(line.trim().split(/\s+/).pop()), notes: solve(d).assumptions.filter((a) => a.startsWith(id + ':')) };
}
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);

const CAPS = [['n47', 0.47e-9], ['p68', 0.68e-12], ['u1', 0.1e-6], ['µ47', 0.47e-6], ['μ47', 0.47e-6], ['u1F', 0.1e-6], ['n22F', 0.22e-9], ['m1', 0.1e-3]];
const INDS = [['u47', 0.47e-6], ['n1', 0.1e-9], ['m22', 0.22e-3], ['u47H', 0.47e-6]];

test('capacitors: a letter-first RKM code reads the letter as the decimal point, with an RKM note (#403)', () => {
  for (const [v, want] of CAPS) {
    const r = read('capacitor', v);
    assert.ok(close(r.v, want), `${v} read as ${r.v}, want ${want}`);
    assert.ok(r.notes.some((n) => n.includes(v) && /RKM/.test(n)), `${v}: an RKM note, got ${JSON.stringify(r.notes)}`);
    assert.ok(!r.notes.some((n) => /would read as|no capacitor on a drawing/.test(n)), `${v}: no wrong-reading note, got ${JSON.stringify(r.notes)}`);
  }
});

test('inductors: a letter-first RKM code reads the letter as the decimal point, with an RKM note (#403)', () => {
  for (const [v, want] of INDS) {
    const r = read('inductor', v);
    assert.ok(close(r.v, want), `${v} read as ${r.v}, want ${want}`);
    assert.ok(r.notes.some((n) => n.includes(v) && /RKM/.test(n)), `${v}: an RKM note, got ${JSON.stringify(r.notes)}`);
  }
});

test('no letter-first capacitor or inductor value reads as 1 F / 1 H or more without a note (#403)', () => {
  for (const type of ['capacitor', 'inductor']) for (const letter of ['p', 'n', 'u', 'µ', 'μ', 'm']) for (const digits of ['1', '5', '22', '47', '68', '100', '470']) for (const unit of ['', type === 'capacitor' ? 'F' : 'H']) {
    const v = letter + digits + unit, r = read(type, v);
    assert.ok(r.v < 1 || r.notes.length > 0, `${type} ${v} reads ${r.v} with no note`);
  }
});

test('guards: the forms that already read right are unchanged (#403)', () => {
  for (const [v, want, note] of [['4n7', 4.7e-9], ['2u2', 2.2e-6], ['100n', 100e-9], ['100nF', 100e-9], ['0.1 µF', 0.1e-6], ['104', 100e-9], ['1F', 1], ['10mF', 0.01], ['47µ', 47e-6], ['0.47', 0.47e-6, /has no unit, read as 0\.47 µF/]]) {
    const r = read('capacitor', v);
    assert.ok(close(r.v, want), `${v} read as ${r.v}`);
    if (note) assert.ok(r.notes.some((n) => note.test(n)), `${v}: ${JSON.stringify(r.notes)}`);
    else assert.ok(!r.notes.some((n) => /RKM/.test(n)), `${v}: no RKM note, got ${JSON.stringify(r.notes)}`);
  }
  for (const [v, want] of [['10 µH', 10e-6], ['1H', 1], ['10m', 0.01], ['100u', 100e-6]]) assert.ok(close(read('inductor', v).v, want), v);
});

test('guards: every resistor form still reads as today, "R47" with its RKM note (#403)', () => {
  const r = read('resistor', 'R47');
  assert.ok(close(r.v, 0.47) && r.notes.some((n) => /RKM/.test(n)), JSON.stringify(r));
  assert.ok(close(read('resistor', '4R7').v, 4.7));
  assert.ok(close(read('resistor', '470E').v, 470));
  assert.ok(close(read('resistor', '47k').v, 47e3));
});
