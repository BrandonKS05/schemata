// Values that still read silently wrong (#334, follow-up to #325/#333): a value that starts with the part's own id ("R1 10,000", "C2 100n"),
// a thousands comma with a decimal point ("1,000.5"), a thousands point with a decimal comma ("1.000,5"), and a value that cannot be read
// with confidence ("1.000.000,5,3"). Read from the exported SPICE value and solve().assumptions.
// Assumed: the id-ignored note starts with the part id and contains "ignored"; the separator note starts with the part id and quotes the value
// as written; an unreadable value gets the same "not a number, assumed" note and the same fallback value as any other unreadable text
// (the fallback is read from an "abc" part, not hard-coded). "10,000" itself (the #325 rule, PR #333) is only asserted where it is the
// number after an id: "R1 10,000" = 10000 ohm, as the issue states.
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
function read(type, value, id) {
  id = id || (type === 'resistor' ? 'R1' : 'C1');
  const d = render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c(id, type, 30, 10, value), c('G', 'ground', 10, 50)], wires: [w('V1.1', id + '.1'), w(id + '.2', 'G.1'), w('V1.2', 'G.1')] });
  const line = toSpice(d).split('\n').find((l) => new RegExp('^' + id + '\\s').test(l));
  return { v: num(line.trim().split(/\s+/).pop()), notes: solve(d).assumptions.filter((a) => a.startsWith(id + ':')) };
}
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);

test('a value starting with the part\'s own id is read without it, with a note that the id was ignored (#334)', () => {
  for (const [type, value, id, want] of [['resistor', 'R1 10,000', 'R1', 10000], ['resistor', 'R1 10k', 'R1', 10e3], ['resistor', 'R1 4.7k', 'R1', 4.7e3], ['capacitor', 'C2 100n', 'C2', 100e-9], ['resistor', 'R12 2.2k', 'R12', 2.2e3], ['capacitor', 'C1 10uF', 'C1', 10e-6]]) {
    const r = read(type, value, id);
    assert.ok(close(r.v, want), `${value} read as ${r.v}`);
    assert.ok(r.notes.some((n) => /ignored/i.test(n)), `${value}: ${JSON.stringify(r.notes)}`);
  }
});

test('"R1 10,000" no longer claims a thousands comma on a 1 ohm reading (#334)', () => {
  const r = read('resistor', 'R1 10,000', 'R1');
  assert.ok(close(r.v, 10000));
  assert.ok(!r.notes.some((n) => /1 Ω|1\.00 Ω/.test(n)), JSON.stringify(r.notes));
});

test('"1,000.5" and "1.000,5" are 1000.5, each with a note that names the value read (#334)', () => {
  for (const v of ['1,000.5', '1.000,5']) {
    const r = read('resistor', v);
    assert.ok(close(r.v, 1000.5), `${v} read as ${r.v}`);
    assert.ok(r.notes.some((n) => n.includes(v)), `${v}: ${JSON.stringify(r.notes)}`);
  }
  assert.ok(close(read('resistor', '12,345.6').v, 12345.6));
  assert.ok(close(read('resistor', '12.345,6').v, 12345.6));
  assert.ok(close(read('capacitor', '1,000.5 uF').v, 1000.5e-6));
});

test('a value that cannot be read with confidence is not taken as its first digits: it gets the "not a number" fallback (#334)', () => {
  const unreadable = read('resistor', 'abc');
  for (const v of ['1.000.000,5,3', '1,2,3,4,5', '1.2.3.4']) {
    const r = read('resistor', v);
    assert.ok(r.v !== 1 && r.v !== 1e6 && close(r.v, unreadable.v), `${v} read as ${r.v} (an unreadable value reads as ${unreadable.v})`);
    assert.ok(r.notes.some((n) => /not a number, assumed/.test(n)), `${v}: ${JSON.stringify(r.notes)}`);
  }
});

test('older readings are unchanged: "10k", "2,2", "1,000,000", "1.000.000", "4,7k", "abc", "" (#334 guard)', () => {
  for (const [v, want] of [['10k', 10e3], ['2,2', 2.2], ['1,000,000', 1e6], ['1.000.000', 1e6], ['4,7k', 4.7e3], ['4.7k', 4.7e3], ['100', 100]]) {
    const r = read('resistor', v);
    assert.ok(close(r.v, want), `${v} read as ${r.v}`);
    assert.ok(!r.notes.some((n) => /ignored/i.test(n)), v);
  }
  assert.ok(read('resistor', 'abc').notes.some((n) => /not a number, assumed/.test(n)));
  assert.ok(read('resistor', '').notes.some((n) => /no value/i.test(n)));
});

test('a value that merely contains digits of another id is not stripped (#334 guard)', () => {
  assert.ok(close(read('resistor', '10k', 'R10').v, 10e3));
});
