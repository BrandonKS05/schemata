// Review tests for #415 (core): a pot's marking around the part number keeps everything the other readers need.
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
function pot(value, id = 'P1', volts = '10V') {
  const d = render({ components: [c('V1', 'battery', 10, 30, volts, 90), c(id, 'potentiometer', 30, 10, value), c('G', 'ground', 10, 50)], wires: [w('V1.1', id + '.1'), w(id + '.2', 'G.1'), w('V1.2', 'G.1')] });
  const lines = toSpice(d).split('\n').filter((l) => new RegExp('^R?' + id + '_[ab]\\s').test(l));
  const r = solve(d);
  return { total: lines.reduce((s, l) => s + num(l.trim().split(/\s+/).pop()), 0), notes: r.assumptions.filter((a) => a.startsWith(id + ':')), r };
}
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);

test('a rating written after the marking still limits the pot (review of #415)', () => {
  // 10 V across 100 ohm is 1 W: over a 1/4 W rating, not over a 2 W one
  const small = pot('WH148 B100 1/4W', 'P1', '10V'), big = pot('WH148 B100 2W', 'P1', '10V');
  assert.ok(close(small.total, 100) && close(big.total, 100), `${small.total} ${big.total}`);
  const over = (x) => (x.r.warnings || []).some((q) => /P1/.test(q) && /W\b|watt|rating/i.test(q));
  assert.ok(over(small), JSON.stringify(small.r.warnings));
  assert.ok(!over(big), JSON.stringify(big.r.warnings));
});

test('a designator before the marking is not a part number: "RV1 10k", "VR2 B10K", "POT1 10K" (review of #415)', () => {
  const own = pot('RV1 10k', 'RV1');
  assert.ok(close(own.total, 10e3), String(own.total));
  assert.ok(!own.notes.some((n) => /part number/.test(n)), JSON.stringify(own.notes));
  for (const text of ['VR2 B10K', 'POT1 10K']) {
    const r = pot(text);
    assert.ok(close(r.total, 10e3), `${text}: ${r.total}`);
    assert.ok(!r.notes.some((n) => /VR2|POT1/.test(n) && /part number/.test(n)), JSON.stringify(r.notes));
  }
});

test('plain values are unchanged and get no new note: 10k, 4k7, 1M, 220, 10 k, 10K log, 1k lin (review of #415)', () => {
  for (const [text, want] of [['10k', 10e3], ['4k7', 4.7e3], ['1M', 1e6], ['220', 220], ['10 k', 10e3], ['10K log', 10e3], ['1k lin', 1e3], ['470', 470]]) {
    const r = pot(text);
    assert.ok(close(r.total, want), `${text}: ${r.total}`);
    assert.deepEqual(r.notes, [], `${text}: ${JSON.stringify(r.notes)}`);
  }
});

test('the notes name the part number, the taper and the EIA reading (review of #415)', () => {
  const r = pot('3362P 502');
  assert.ok(close(r.total, 5e3), String(r.total));
  assert.ok(r.notes.some((n) => /3362P/.test(n) && /part number/.test(n)), JSON.stringify(r.notes));
  assert.ok(r.notes.some((n) => /502/.test(n) && /EIA/.test(n) && /5\.00 kΩ/.test(n)), JSON.stringify(r.notes));
  const t = pot('A 100K');
  assert.ok(t.notes.some((n) => /taper A/.test(n) && /log/.test(n)), JSON.stringify(t.notes));
  const only = pot('WH148');
  assert.ok(only.notes.some((n) => /WH148/.test(n) && /part number/.test(n) && /assumed 10\.0 kΩ/.test(n)), JSON.stringify(only.notes));
});

test('on a trimmer, a 3-digit code ending in 0 is EIA; elsewhere it is plain ohms (review of #415)', () => {
  assert.ok(close(pot('trim 220').total, 22));
  assert.ok(close(pot('3386 470').total, 47));
  assert.ok(close(pot('470 3296').total, 47));
  assert.ok(close(pot('B 470').total, 470));
});
