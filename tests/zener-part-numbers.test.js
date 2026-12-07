// Zener voltages are read from part numbers (#419): the 1N47xx and 1N52xx series from their datasheet tables, and the BZX/BZV/BZT codes from the
// letters-and-digits after the tolerance letter ("C5V1" = 5.1 V). Read the way the other zener tests do: the exported SPICE .model of the zener (BV=...)
// and solve().assumptions.
// Assumed: a part-number reading adds a note starting "D1:" that contains the part number as written; a part number that disagrees with a written voltage
// adds a note that contains the part number and "disagree" or "differ"; the fallback is today's "D1: zener voltage taken as 5.1 V".
// Tables are the datasheet values for 1N4728A..1N4764A (1 W series) and 1N5221B..1N5267B (500 mW series).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
function zener(value) {
  const d = render({ components: [c('V1', 'battery', 10, 30, '20V', 90), c('R1', 'resistor', 30, 10, '470'), c('D1', 'zener', 50, 30, value, 90), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'D1.2'), w('D1.1', 'G.1'), w('V1.2', 'G.1')] });
  const m = /^\.model\s+\S+\s+D\(.*\bBV=([0-9.]+)/m.exec(toSpice(d));
  assert.ok(m, 'a zener .model with BV');
  return { bv: Number(m[1]), notes: solve(d).assumptions.filter((a) => a.startsWith('D1:')) };
}
const same = (a, b) => Math.abs(a - b) < 1e-9;
const FALLBACK = /zener voltage taken as 5\.1 V/;

const N47 = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91, 100];   // 1N4728 ... 1N4764
const N52 = [2.4, 2.5, 2.7, 2.8, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.0, 6.2, 6.8, 7.5, 8.2, 8.7, 9.1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 25, 27, 28, 30, 33, 36, 39, 43, 47, 51, 56, 60, 62, 68, 75];   // 1N5221 ... 1N5267
const SERIES47 = N47.map((v, i) => ['1N' + (4728 + i), v]), SERIES52 = N52.map((v, i) => ['1N' + (5221 + i), v]);

test('the 1N47xx series reads its datasheet voltage, with a note naming the part: 1N4728 = 3.3, 1N4733A = 5.1, 1N4742 = 12, 1N4764 = 100 (#419)', () => {
  assert.equal(SERIES47.length, 37);
  for (const [pn, v] of SERIES47) {
    const r = zener(pn + 'A');
    assert.ok(same(r.bv, v), `${pn}A read as ${r.bv}, want ${v}`);
    assert.ok(r.notes.some((n) => n.includes(pn)), `${pn}A: a note naming the part, got ${JSON.stringify(r.notes)}`);
  }
  for (const [text, v] of [['1N4728', 3.3], ['1N4733A', 5.1], ['1N4742', 12], ['1N4764', 100], ['1N4742B', 12], ['1n4742', 12]]) assert.ok(same(zener(text).bv, v), `${text} read as ${zener(text).bv}`);
});

test('the 1N52xx series reads its datasheet voltage: 1N5221 = 2.4, 1N5231 = 5.1, 1N5242 = 12, 1N5267 = 75 (#419)', () => {
  assert.equal(SERIES52.length, 47);
  for (const [pn, v] of SERIES52) {
    const r = zener(pn + 'B');
    assert.ok(same(r.bv, v), `${pn}B read as ${r.bv}, want ${v}`);
    assert.ok(r.notes.some((n) => n.includes(pn)), `${pn}B: a note naming the part, got ${JSON.stringify(r.notes)}`);
  }
  for (const [text, v] of [['1N5221', 2.4], ['1N5231', 5.1], ['1N5242', 12], ['1N5267', 75], ['1N5231A', 5.1]]) assert.ok(same(zener(text).bv, v), `${text} read as ${zener(text).bv}`);
});

test('BZX / BZV / BZT codes read the voltage after the tolerance letter: C5V1, B12, C3V3, -C12, B4V7, and BZX55C5V1 is 5.1, never 5 (#419)', () => {
  for (const [text, v] of [['C5V1', 5.1], ['B12', 12], ['C3V3', 3.3], ['-C12', 12], ['B4V7', 4.7], ['BZX55C5V1', 5.1], ['BZX79-C12', 12], ['BZX84-B4V7', 4.7], ['BZV55-C3V3', 3.3], ['BZT52-B12', 12], ['BZV85-C12', 12], ['bzx55c5v1', 5.1], ['BZX55C5V1 500mW', 5.1]]) {
    const r = zener(text);
    assert.ok(same(r.bv, v), `${text} read as ${r.bv}, want ${v}`);
  }
  assert.ok(!same(zener('BZX55C5V1').bv, 5), 'never 5 V');
});

test('a written voltage wins: "5V1", "12V 1W", "1N4742 12V"; a part number that disagrees gets a note and the written voltage is used (#419)', () => {
  assert.ok(same(zener('5V1').bv, 5.1));
  assert.ok(same(zener('12V 1W').bv, 12));
  assert.ok(same(zener('1N4742 12V').bv, 12));
  for (const [text, v, pn] of [['1N4742 5V1', 5.1, '1N4742'], ['BZX55C5V1 12V', 12, 'BZX55C5V1'], ['1N5231 3V3', 3.3, '1N5231']]) {
    const r = zener(text);
    assert.ok(same(r.bv, v), `${text} read as ${r.bv}, want ${v}`);
    assert.ok(r.notes.some((n) => n.includes(pn) && /disagree|differ/i.test(n)), `${text}: a disagreement note, got ${JSON.stringify(r.notes)}`);
  }
});

test('unknown zener numbers keep the 5.1 V fallback with its note (#419)', () => {
  for (const text of ['', '1N9999', '1N4727', '1N4765', '1N5220', '1N5268', 'ZX85', 'BZX99', 'zener', 'MMSZ']) {
    const r = zener(text);
    assert.ok(same(r.bv, 5.1), `${JSON.stringify(text)} read as ${r.bv}`);
    assert.ok(r.notes.some((n) => FALLBACK.test(n)), `${JSON.stringify(text)}: the fallback note, got ${JSON.stringify(r.notes)}`);
  }
});

test('sweep: series x suffix x order never reads a voltage from the part number\'s own digits (#419)', () => {
  const extras = ['', '1W', '500mW'];
  // 1N series: the table voltage, whatever the suffix and wherever the extra text sits; 1N4742 is 12 V and never 4742 / 47 / 4.7
  for (const [pn, v] of SERIES47.filter((_, i) => i % 6 === 0).concat(SERIES52.filter((_, i) => i % 7 === 0))) for (const suffix of ['', 'A', 'B', 'C']) for (const extra of extras) for (const order of ['first', 'last']) {
    const text = order === 'first' ? [pn + suffix, extra].filter(Boolean).join(' ') : [extra, pn + suffix].filter(Boolean).join(' ');
    assert.ok(same(zener(text).bv, v), `${JSON.stringify(text)} read as ${zener(text).bv}, want ${v}`);
  }
  // BZ series: the code's voltage, never the 55 / 79 / 84 / 52 / 85 of the series
  for (const series of ['BZX55', 'BZX79', 'BZX84', 'BZV55', 'BZT52', 'BZV85']) for (const tol of ['B', 'C']) for (const sep of ['', '-']) for (const [code, v] of [['3V3', 3.3], ['5V1', 5.1], ['12', 12], ['4V7', 4.7], ['24', 24]]) for (const extra of extras) for (const order of ['first', 'last']) {
    const part = series + sep + tol + code, text = order === 'first' ? [part, extra].filter(Boolean).join(' ') : [extra, part].filter(Boolean).join(' ');
    assert.ok(same(zener(text).bv, v), `${JSON.stringify(text)} read as ${zener(text).bv}, want ${v}`);
  }
});
