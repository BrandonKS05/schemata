// Review tests for #419 (core): written voltages in their other spellings, the MMSZ52xx twins, and what is left alone.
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
  const m = /BV=([0-9.]+)/.exec(toSpice(d));
  return { bv: Number(m[1]), notes: solve(d).assumptions.filter((a) => a.startsWith('D1:')) };
}
const same = (a, b) => Math.abs(a - b) < 1e-9;

test('written voltages in their other spellings: "12 V", "4.7 volts", "zener 6V2", "9V1 0.5W", a decimal comma "5,1V" / "5,1 V" (review of #419)', () => {
  for (const [text, v] of [['12 V', 12], ['4.7 volts', 4.7], ['zener 6V2', 6.2], ['9V1 0.5W', 9.1], ['5,1V', 5.1], ['5,1 V', 5.1], ['5.6 V', 5.6], ['DZ1 6V2', 6.2]]) {
    const r = zener(text);
    assert.ok(same(r.bv, v), `${text} read as ${r.bv}, want ${v}`);
    assert.deepEqual(r.notes, [], `${text}: ${JSON.stringify(r.notes)}`);
  }
});

test('the MMSZ52xx surface-mount twins read the 1N52xx table, reel suffix and all (review of #419)', () => {
  for (const [text, v] of [['MMSZ5231B', 5.1], ['MMSZ5242BT1', 12], ['MMSZ5221B', 2.4]]) {
    const r = zener(text);
    assert.ok(same(r.bv, v), `${text} read as ${r.bv}`);
    assert.ok(r.notes.some((n) => n.includes(text) && /datasheet/.test(n)), JSON.stringify(r.notes));
  }
});

test('a part number and a written voltage that agree add no note; a comma between them is no decimal (review of #419)', () => {
  const r = zener('1N4742 12V');
  assert.ok(same(r.bv, 12));
  assert.deepEqual(r.notes, []);
  assert.ok(same(zener('1N4742, 1W').bv, 12));
});

// ---- round 2: a designator is never a voltage code
test('designators keep the fallback: "D1", "D2", "C1", "ZD1", "D12", "Z2" (review of #421)', () => {
  for (const text of ['D1', 'D2', 'C1', 'ZD1', 'D12', 'Z2', 'C1 zener', 'A1']) {
    const r = zener(text);
    assert.ok(same(r.bv, 5.1), `${text} read as ${r.bv}`);
    assert.ok(r.notes.some((n) => /taken as 5\.1 V/.test(n)), `${text}: ${JSON.stringify(r.notes)}`);
  }
});

test('a series code anywhere wins over a designator or a bare code: "D3 BZX55C5V1", "C5V1 BZX79-C12", "C1 1N4742" (review of #421)', () => {
  for (const [text, v] of [['D3 BZX55C5V1', 5.1], ['C5V1 BZX79-C12', 12], ['C1 1N4742', 12], ['B12 1N4733A', 5.1]]) assert.ok(same(zener(text).bv, v), `${text} read as ${zener(text).bv}, want ${v}`);
});

test('BZX85 is a series: "BZX85C15" = 15 V, "BZX85-C3V3" = 3.3 V (review of #421)', () => {
  assert.ok(same(zener('BZX85C15').bv, 15));
  assert.ok(same(zener('BZX85-C3V3').bv, 3.3));
  assert.ok(zener('BZX85C15').notes.some((n) => n.includes('BZX85C15')));
});

test('bare codes that are read: the V-decimal form ("B4V7", "C5V1", "D3V3"), after a dash ("-C12"), and B or C with two digits ("B12"; "C12 zener" is 12 V, documented) (review of #421)', () => {
  for (const [text, v] of [['B4V7', 4.7], ['C5V1', 5.1], ['D3V3', 3.3], ['-C12', 12], ['B12', 12], ['C12 zener', 12], ['C15', 15]]) {
    const r = zener(text);
    assert.ok(same(r.bv, v), `${text} read as ${r.bv}, want ${v}`);
    assert.ok(r.notes.some((n) => /code/.test(n)), `${text}: ${JSON.stringify(r.notes)}`);
  }
});

test('a lone letter, a bare number and a power alone keep the fallback, as on main (review of #419)', () => {
  for (const text of ['B', 'C', '3.3', '1W', '500mW']) {
    const r = zener(text);
    assert.ok(same(r.bv, 5.1), `${text} read as ${r.bv}`);
    assert.ok(r.notes.some((n) => /taken as 5\.1 V/.test(n)), JSON.stringify(r.notes));
  }
});
