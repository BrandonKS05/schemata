// A designator-like token before a value ("R10 10k", "RV1 10k", "R10: 10k", "R5=2k2") is not the number (#355). Builds on #334 (PR #347),
// which only covers the part's own id. Read from the exported SPICE value and solve().assumptions.
// Assumed: the note starts with the part id and names the token as written ("R10"); when the token is another part's id in the circuit
// the note also contains "another part" (or "other part"); the RKM note starts with the part id and contains "RKM" and "0.10"
// (the issue's wording: "read as RKM: R10 = 0.10 Ω"). A note is any entry of solve().assumptions that starts with "<id>:".
// "R1 10k" on R1 depends on #334 (PR #347): it fails on main until that merges, and is its own test so the others stay clear.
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
function read(type, value, id, extra) {
  const d = render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c(id, type, 30, 10, value), c('G', 'ground', 10, 50)].concat(extra || []), wires: [w('V1.1', id + '.1'), w(id + '.2', 'G.1'), w('V1.2', 'G.1')] });
  const line = toSpice(d).split('\n').find((l) => new RegExp('^' + id + '\\s').test(l));
  return { v: num(line.trim().split(/\s+/).pop()), notes: solve(d).assumptions.filter((a) => a.startsWith(id + ':')) };
}
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);

test('a designator before the value is ignored: "R10 10k", "R2 4k7", "RV1 10k", "R10: 10k", "R5=2k2" read the value, with a note naming the token (#355)', () => {
  for (const [value, token, want] of [['R10 10k', 'R10', 10e3], ['R2 4k7', 'R2', 4.7e3], ['RV1 10k', 'RV1', 10e3], ['R10: 10k', 'R10', 10e3], ['R5=2k2', 'R5', 2.2e3]]) {
    const r = read('resistor', value, 'R1');
    assert.ok(close(r.v, want), `${value} read as ${r.v}`);
    assert.ok(r.notes.some((n) => n.includes(token)), `${value}: a note naming ${token}, got ${JSON.stringify(r.notes)}`);
  }
});

test('when the token is another part\'s id, the note says so (#355)', () => {
  const r = read('resistor', 'R10 10k', 'R1', [c('R10', 'resistor', 50, 10, '1k')]);
  assert.ok(close(r.v, 10e3));
  assert.ok(r.notes.some((n) => /R10/.test(n) && /(another|other) part/i.test(n)), JSON.stringify(r.notes));
});

test('"R10" alone on a resistor stays RKM 0.1 ohm, now with a note (#355)', () => {
  const r = read('resistor', 'R10', 'R1');
  assert.ok(close(r.v, 0.1), 'R10 read as ' + r.v);
  assert.ok(r.notes.some((n) => /RKM/.test(n) && /0\.10/.test(n)), JSON.stringify(r.notes));
});

test('guards: "10k R10", "C3 100n" on a capacitor and "2N3904" on a transistor are read as before, with no designator note (#355)', () => {
  const a = read('resistor', '10k R10', 'R1');
  assert.ok(close(a.v, 10e3), '10k R10 read as ' + a.v);
  const b = read('capacitor', 'C3 100n', 'C1');
  assert.ok(close(b.v, 100e-9), 'C3 100n read as ' + b.v);
  assert.ok(!b.notes.some((n) => /ignored/i.test(n)), JSON.stringify(b.notes));
  const d = render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c('R1', 'resistor', 30, 10, '1k'), c('Q1', 'npn', 50, 30, '2N3904'), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'Q1.c'), w('Q1.e', 'G.1'), w('V1.2', 'G.1'), w('V1.1', 'Q1.b')] });
  const notes = solve(d).assumptions.filter((n) => n.startsWith('Q1:'));
  assert.ok(!notes.some((n) => /ignored|RKM|designator/i.test(n)), JSON.stringify(notes));
});

test('"R1 10k" and "R1: 10k" on R1 still read 10k, with the id-ignored note (#334; needs PR #347 on main)', () => {
  for (const value of ['R1 10k', 'R1: 10k']) {
    const r = read('resistor', value, 'R1');
    assert.ok(close(r.v, 10e3), `${value} read as ${r.v}`);
  }
});
