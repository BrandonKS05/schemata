'use strict';

// Review of #403 (core's tests; test-writer's are in tests/rkm-letter-first.test.js): the RKM note states the value as the code
// means it, including below a picofarad, where format() has no prefix; a polarized capacitor reads the same way.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const { toSpice } = globalThis.Simulate;
const SUFFIX = { meg: 1e6, g: 1e9, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 };
const num = (x) => { const m = /^([0-9.]+(?:e[+-]?\d+)?)(meg|g|k|m|u|n|p)?$/i.exec(x); return m ? Number(m[1]) * (SUFFIX[(m[2] || '').toLowerCase()] || 1) : NaN; };
const doc = (type, value) => {
  const id = type === 'inductor' ? 'L1' : 'C1';
  return { id, d: render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c(id, type, 30, 10, value), c('G', 'ground', 10, 50)], wires: [w('V1.1', id + '.1'), w(id + '.2', 'G.1'), w('V1.2', 'G.1')] }) };
};
const notes = (type, value) => { const { id, d } = doc(type, value); return solve(d).assumptions.filter((a) => a.startsWith(id + ':')); };
const read = (type, value) => {
  const { id, d } = doc(type, value), line = toSpice(d).split('\n').find((l) => new RegExp('^' + id + '\\s').test(l));
  return { v: num(line.trim().split(/\s+/).pop()), notes: notes(type, value) };
};

test('the RKM note says what the code means: "p5 = 0.5 pF", "u1 = 0.1 µF", "μ47 = 0.47 µF", "u47H = 0.47 µH" (review of #403)', () => {
  for (const [type, v, said] of [['capacitor', 'p5', '0.5 pF'], ['capacitor', 'p68', '0.68 pF'], ['capacitor', 'u1', '0.1 µF'], ['capacitor', 'μ47', '0.47 µF'], ['capacitor', 'm1', '0.1 mF'], ['inductor', 'u47H', '0.47 µH'], ['inductor', 'n1', '0.1 nH']]) {
    const n = notes(type, v);
    assert.equal(n.length, 1, `${v}: ${JSON.stringify(n)}`);
    assert.ok(n[0].includes(v + ' = ' + said), `${v}: ${n[0]}`);
  }
});

test('a polarized capacitor reads a letter-first code the same way (review of #403)', () => {
  const n = notes('capacitor_polarized', 'u47');
  assert.equal(n.length, 1); assert.ok(n[0].includes('u47 = 0.47 µF'), n[0]);
});

// ---- round 2: the reviewer's cases, and criterion 3 over a sweep
test('a tolerance or rating after the code, upper-case N/U/P and "n 47" read as RKM (review of #405, round 2)', () => {
  for (const [type, v, want] of [['capacitor', 'n47 10%', 0.47e-9], ['capacitor', 'u47 10%', 0.47e-6], ['capacitor', 'n47 5%', 0.47e-9], ['capacitor', 'u47 ±5%', 0.47e-6], ['capacitor', 'u1 50V', 0.1e-6], ['capacitor', 'u1/50V', 0.1e-6],
    ['inductor', 'n47 10%', 0.47e-9], ['inductor', 'u1 50V', 0.1e-6], ['inductor', 'n 47', 0.47e-9], ['inductor', 'N47', 0.47e-9], ['inductor', 'U1', 0.1e-6], ['capacitor', 'P68', 0.68e-12]]) {
    const r = read(type, v);
    assert.ok(Math.abs(r.v - want) <= 1e-9 * want, `${type} ${v} read as ${r.v}, want ${want}`);
    assert.ok(r.notes.some((n) => /RKM/.test(n)), `${type} ${v}: ${JSON.stringify(r.notes)}`);
  }
});

test('"n4.7" is no RKM form and an upper-case M stays mega: each reads as a value with a note, never silently 1 F / 1 H or more (review of #405, round 2)', () => {
  for (const [type, v] of [['inductor', 'n4.7'], ['capacitor', 'n4.7'], ['inductor', 'M47'], ['inductor', '47'], ['capacitor', '1F'], ['inductor', '1H']]) {
    const r = read(type, v);
    assert.ok(!r.notes.some((n) => /RKM/.test(n)), `${type} ${v}: not RKM: ${JSON.stringify(r.notes)}`);
    if (r.v >= 1) assert.ok(r.notes.some((n) => /unusually large|would read as|no capacitor on a drawing|not a usable|is not a number/.test(n)), `${type} ${v} = ${r.v}: ${JSON.stringify(r.notes)}`);
  }
});

test('criterion 3 over short strings: no capacitor or inductor value reads as 1 F / 1 H or more without a note (review of #405, round 2)', () => {
  const letters = ['p', 'n', 'u', 'µ', 'm', 'P', 'N', 'U', 'M', 'k', 'R', ''], digits = ['1', '47', '4.7', '100'], tails = ['', 'F', 'H', ' 10%', ' ±5%', ' 50V', '/16V'];
  let n = 0;
  for (const type of ['capacitor', 'inductor']) for (const l of letters) for (const sp of ['', ' ']) for (const d of digits) for (const t of tails) {
    const v = l + (l ? sp : '') + d + t, r = read(type, v);
    n++;
    assert.ok(!(r.v >= 1) || r.notes.length > 0, `${type} "${v}" reads ${r.v} with no note`);
  }
  assert.ok(n > 1000, n + ' values');
});
