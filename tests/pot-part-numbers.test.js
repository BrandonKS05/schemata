// A potentiometer's value is the marking anywhere in its text, not the first number, which is often the part number (#415).
// Read the way the other pot tests do: the total resistance is the two SPICE resistors RP1_a + RP1_b of the wiper at 0.5 (exported netlist), and the
// notes are the P1 entries of solve().assumptions.
// Assumed: a taper letter (A, B, C, W) before the value is noted with a note starting "P1:" containing "taper" and the letter; a 3-digit EIA code gets a
// note starting "P1:" containing the code as written and "EIA"; text with no readable value keeps today's fallback ("P1: no value, assumed 10.0 kΩ" /
// "P1: “abc” is not a number, assumed 10.0 kΩ", read as "assumed 10.0 kΩ"). "100" is 10 ohm only with "trim" or a 3296 / 3362 / 3386 series in the text;
// otherwise a plain 100 ohm with no EIA note.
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
function pot(value) {
  const d = render({ components: [c('V1', 'battery', 10, 30, '10V', 90), c('P1', 'potentiometer', 30, 10, value), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'P1.1'), w('P1.2', 'G.1'), w('V1.2', 'G.1')] });
  const lines = toSpice(d).split('\n').filter((l) => /^RP1_[ab]\s/.test(l));
  assert.equal(lines.length, 2, 'both halves are exported');
  return { total: lines.reduce((s, l) => s + num(l.trim().split(/\s+/).pop()), 0), notes: solve(d).assumptions.filter((a) => a.startsWith('P1:')) };
}
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);
const FALLBACK = /assumed 10\.0 kΩ/;

test('the marked value is read, not the part number: every example of the issue (#415)', () => {
  for (const [text, want] of [['WH148 B10K', 10e3], ['RK09 B10K', 10e3], ['3296 103', 10e3], ['3296W-1-103', 10e3], ['trim 104', 100e3], ['R0904N B50K', 50e3]]) {
    const r = pot(text);
    assert.ok(close(r.total, want), `${text} read as ${r.total}, want ${want}`);
  }
});

test('a taper letter before the value is read as the taper and noted, not as part of the value (#415)', () => {
  for (const [text, want, letter] of [['B10K', 10e3, 'B'], ['A 100K', 100e3, 'A'], ['C50K', 50e3, 'C'], ['W1K', 1e3, 'W'], ['WH148 B10K', 10e3, 'B'], ['a100k', 100e3, 'A']]) {
    const r = pot(text);
    assert.ok(close(r.total, want), `${text} read as ${r.total}`);
    assert.ok(r.notes.some((n) => /taper/i.test(n) && n.toUpperCase().includes(letter)), `${text}: a taper note naming ${letter}, got ${JSON.stringify(r.notes)}`);
  }
});

test('a bare 3-digit EIA code on a pot or trimmer reads as EIA, with a note (#415)', () => {
  for (const [text, want, code] of [['103', 10e3, '103'], ['104', 100e3, '104'], ['502', 5e3, '502'], ['trim 104', 100e3, '104'], ['3296 103', 10e3, '103'], ['203', 20e3, '203']]) {
    const r = pot(text);
    assert.ok(close(r.total, want), `${text} read as ${r.total}`);
    assert.ok(r.notes.some((n) => n.includes(code) && /EIA/.test(n)), `${text}: an EIA note, got ${JSON.stringify(r.notes)}`);
  }
});

test('"100" is 10 ohm only with "trim" or a 3296 / 3362 / 3386 series, otherwise a plain 100 ohm (#415)', () => {
  for (const text of ['trim 100', '3296 100', '3362 100', '3386 100', '3296W-1-100']) assert.ok(close(pot(text).total, 10), `${text} read as ${pot(text).total}`);
  const plain = pot('100');
  assert.ok(close(plain.total, 100), 'plain 100 read as ' + plain.total);
  assert.ok(!plain.notes.some((n) => /EIA/.test(n)), JSON.stringify(plain.notes));
});

test('guards: "10K pot", "POT 10K", "B10K WH148" still give 10k (#415)', () => {
  for (const text of ['10K pot', 'POT 10K', 'B10K WH148', '10k', '10 kΩ']) assert.ok(close(pot(text).total, 10e3), `${text} read as ${pot(text).total}`);
});

test('text with no readable value keeps today\'s fallback note, and a part number alone is never the value (#415)', () => {
  for (const text of ['', 'abc', 'WH148', 'RK09', 'R0904N', '3296W', 'B', 'trim', 'PTV09']) {
    const r = pot(text);
    assert.ok(close(r.total, 10e3), `${JSON.stringify(text)} read as ${r.total}, want the 10k fallback`);
    assert.ok(r.notes.some((n) => FALLBACK.test(n)), `${JSON.stringify(text)}: the fallback note, got ${JSON.stringify(r.notes)}`);
  }
});

test('sweep: series x taper x value x order never reads a number from the part number (#415)', () => {
  const SERIES = ['WH148', 'RK09', 'RK097', 'R0904N', '3296', '3362', '3386', 'PTV09', '3296W-1', 'WH148-1A'];
  const VALUES = [['1K', 1e3], ['5K', 5e3], ['10K', 10e3], ['50K', 50e3], ['100K', 100e3], ['1M', 1e6]];
  for (const series of SERIES) for (const taper of ['', 'A', 'B', 'C', 'W']) for (const [val, want] of VALUES) for (const order of ['series first', 'value first']) {
    const mark = taper + val;
    const text = order === 'series first' ? series + ' ' + mark : mark + ' ' + series;
    const r = pot(text);
    assert.ok(close(r.total, want), `${JSON.stringify(text)} read as ${r.total}, want ${want}`);
  }
  for (const series of SERIES) for (const code of ['103', '104', '502', '203', '503']) for (const order of ['series first', 'value first']) {
    const text = order === 'series first' ? series + ' ' + code : code + ' ' + series;
    const want = num(code.slice(0, 2)) * 10 ** Number(code[2]);
    const r = pot(text);
    assert.ok(close(r.total, want), `${JSON.stringify(text)} read as ${r.total}, want ${want}`);
    assert.ok(r.notes.some((n) => /EIA/.test(n)), `${JSON.stringify(text)}: an EIA note, got ${JSON.stringify(r.notes)}`);
  }
});
