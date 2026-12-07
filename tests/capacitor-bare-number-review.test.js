'use strict';

// Review of #336 (#326; core's tests, test-writer's are in tests/capacitor-bare-number.test.js): no bare number on a
// capacitor is read as 1 F or more, in exponent form, with a thousands comma, or beside a voltage rating; a rating
// alone is no capacitance; a bare 0 is said once.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { measure } = require('./helpers/perf');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '') => ({ id, type, x, y, rotation: 0, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const SUFFIX = { meg: 1e6, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 };
const num = (s) => { const x = /^([0-9.]+(?:e[+-]?\d+)?)(meg|k|m|u|n|p)?$/i.exec(s); return x ? Number(x[1]) * (SUFFIX[(x[2] || '').toLowerCase()] || 1) : NaN; };
function cap(value) {
  const d = render({ components: [c('V1', 'battery', 10, 30, '5V'), c('C1', 'capacitor', 30, 10, value), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')] });
  const line = toSpice(d).split('\n').find((l) => /^C1\s/.test(l));
  return { v: num(line.trim().split(/\s+/).pop()), notes: solve(d).assumptions.filter((a) => a.startsWith('C1:')) };
}
const close = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.abs(b), `${msg}: ${a} vs ${b}`);

test('a bare number in exponent form is microfarads, with the no-unit note', () => {
  for (const [v, want] of [['1E3', 1e-3], ['1e3', 1e-3], ['4.7E1', 47e-6], ['2.2e0', 2.2e-6]]) {
    const r = cap(v);
    close(r.v, want, v);
    assert.ok(r.notes.some((n) => /no unit/.test(n) && /µF/.test(n)), v + ': ' + JSON.stringify(r.notes));
  }
});

test('a tiny value in exponent form is farads as written, as SPICE writes it: "4.7e-9" is 4.7 nF (#215 guard)', () => {
  for (const [v, want] of [['4.7e-9', 4.7e-9], ['1E-6', 1e-6], ['2.2e-12', 2.2e-12]]) close(cap(v).v, want, v);
});

test('a voltage rating beside a bare number is not the value: "0.1 50V" is 0.1 µF', () => {
  for (const [v, want] of [['0.1 50V', 0.1e-6], ['1000 / 16V', 1e-3], ['2200 16VDC', 2.2e-3], ['4.7 25 WV', 4.7e-6], ['50V 0.1', 0.1e-6]]) {
    const r = cap(v);
    close(r.v, want, v);
    assert.ok(r.notes.some((n) => /no unit/.test(n)), v + ': ' + JSON.stringify(r.notes));
  }
  close(cap('100uF 25V').v, 100e-6, 'a value with its unit keeps it, with no no-unit note');
  assert.ok(!cap('100uF 25V').notes.some((n) => /no unit/.test(n)));
});

test('a bare number with a thousands comma is microfarads, and the note says both', () => {
  const r = cap('10,000');
  close(r.v, 10e-3, '10,000');
  assert.equal(r.notes.length, 1, JSON.stringify(r.notes));
  assert.match(r.notes[0], /no unit/); assert.match(r.notes[0], /10000 µF/); assert.match(r.notes[0], /thousands/);
});

test('a voltage rating alone is no capacitance: the 1 µF default with one note, never 5 F', () => {
  for (const v of ['5V', '16 WV', '25VDC']) {
    const r = cap(v);
    close(r.v, 1e-6, v);
    assert.equal(r.notes.length, 1, v + ': ' + JSON.stringify(r.notes));
    assert.match(r.notes[0], /voltage rating/);
  }
});

test('a bare 0 is said once: the usual "not a usable value" note, not a no-unit note as well', () => {
  for (const v of ['0', '0.0']) {
    const r = cap(v);
    close(r.v, 1e-6, v);
    assert.equal(r.notes.length, 1, v + ': ' + JSON.stringify(r.notes));
    assert.match(r.notes[0], /not a usable value/);
  }
});

// ---- round 2 of the review (#336): every way a rating is written, and a last guard against a farad nobody wrote
test('ratings in AC, DC, WV, WVDC and words are not the value: "22 16VAC" is 22 µF, never 22 F', () => {
  for (const [v, want] of [['22 16VAC', 22e-6], ['10 250VAC', 10e-6], ['0.47 250VAC', 0.47e-6], ['22 16Vac', 22e-6], ['47 16 V AC', 47e-6],
    ['47 @ 25V', 47e-6], ['4.7/50WVDC', 4.7e-6], ['10 63 WVDC', 10e-6], ['10 1 volt', 10e-6], ['33, 35Vdc', 33e-6], ['0.22 / 630 VDC', 0.22e-6]]) {
    const r = cap(v);
    close(r.v, want, v);
    assert.equal(r.notes.length, 1, v + ': ' + JSON.stringify(r.notes));
    assert.match(r.notes[0], /no unit/, v);
  }
});

test('"100" beside a rating is still the EIA code 100 = 10 pF, and the note says it is the code', () => {
  for (const v of ['100 16Vdc', '100 16 volts', '100 16 V AC', '16VDC 100']) {
    const r = cap(v);
    close(r.v, 10e-12, v);
    assert.ok(r.notes.some((n) => /code 100/.test(n) && /10\.0 pF/.test(n) && /100µF/.test(n)), v + ': ' + JSON.stringify(r.notes));
  }
  close(cap('104 50V').v, 100e-9, '104 50V');
});

test('a rating alone, in any of its forms, is no capacitance', () => {
  for (const v of ['250VAC', '16 volts', '50WVDC', '3 kV', '@ 25V']) {
    const r = cap(v);
    close(r.v, 1e-6, v);
    assert.ok(r.notes.some((n) => /voltage rating/.test(n)), v + ': ' + JSON.stringify(r.notes));
  }
});

test('the last guard: a value that would be a farad or more without saying farads becomes 1 µF, with a note', () => {
  for (const v of ['2k2', '1 meg', '10k 16V']) {
    const r = cap(v);
    assert.ok(r.v < 1, v + ' read as ' + r.v + ' F');
    assert.ok(r.notes.some((n) => /no capacitor on a drawing means/.test(n)), v + ': ' + JSON.stringify(r.notes));
  }
});

test('farads that are written stay: "1 F", "2.2mF", "0.5 farad", "100uF 25V", "2u2 400V"', () => {
  for (const [v, want] of [['1 F', 1], ['2.2mF', 2.2e-3], ['0.5 farad', 0.5], ['100uF 25V', 100e-6], ['2u2 400V', 2.2e-6], ['100n', 100e-9]]) {
    const r = cap(v);
    close(r.v, want, v);
    assert.deepEqual(r.notes.filter((n) => /no unit|no capacitor/.test(n)), [], v);
  }
});

test('no written form without the word or unit farad ever reads as 1 F or more', () => {
  const forms = ['22 16VAC', '10 250VAC', '0.47 250VAC', '100 16 volts', '100 16Vdc', '1E3', '1e6', '1e9', '10,000', '999,999,999', '2k2', '1 meg', '47 @ 25V',
    '4.7/50WVDC', '1000 / 16V', '16V 470', '5V', '0.1 50V', '22', '4700', '1G'];
  for (const v of forms) assert.ok(cap(v).v < 1, v + ' read as ' + cap(v).v + ' F');
});

// ---- round 3 (#336): long values. Each is read from its first 200 characters, with a note, and the rating regex is linear.
test('a 10,000-character value reads quickly, the same as its 200-character prefix, with a note that it was cut', () => {
  const timed = (v) => {
    const d = render({ components: [c('V1', 'battery', 10, 30, '5V'), c('C1', 'capacitor', 30, 10, v), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')] });
    // the median of 3 runs, on the reference machine's scale (tests/helpers/perf.js, #408)
    return measure(() => { toSpice(d); solve(d); }, { runs: 3, warm: 0 }).scaledMs;
  };
  for (const v of ['0'.repeat(10000) + 'uF', '1'.repeat(10000), ' '.repeat(10000) + '16V', '1'.repeat(9990) + ' 16VAC']) {
    const fast = timed(v) < 50;
    const same = cap(v).v === cap(v.slice(0, 200)).v;
    assert.ok(fast || same, `${v.length} characters: slow and not read as its 200-character prefix`);
    assert.ok(same, `${v.length} characters: read as ${cap(v).v}, its prefix as ${cap(v.slice(0, 200)).v}`);
    assert.ok(cap(v).notes.some((n) => /only the first 200 are read/.test(n)), JSON.stringify(cap(v).notes));
    assert.ok(cap(v).v < 1, `${v.length} characters read as ${cap(v).v} F`);
  }
  assert.ok(!cap('100n').notes.some((n) => /only the first/.test(n)), 'short values get no such note');
});

test('no bare form is ever 1 F or more', () => {
  for (const v of ['1E3', '1e6', '10,000', '999,999', '0.1 50V', '1000 / 16V', '5V', '22', '4700']) assert.ok(cap(v).v < 1, v + ' read as ' + cap(v).v + ' F');
});
