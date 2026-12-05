'use strict';

// Follow-up nits from the review of #300 (#279); core's tests. "5 VDC" on an AC source is read as 5 V with a note,
// "mhz" is MHz (a millihertz source is not plausible), and the .ac sweep reaches 10x the highest source frequency.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const SUFFIX = { g: 1e9, meg: 1e6, k: 1e3, m: 1e-3 };
const num = (s) => { const x = /^([0-9.]+(?:e[+-]?\d+)?)(meg|g|k|m)?$/i.exec(s); return x ? Number(x[1]) * (SUFFIX[(x[2] || '').toLowerCase()] || 1) : NaN; };
const part = (id, value) => ({ id, type: 'ac_source', x: 20, y: 40, rotation: 0, value, notes: '' });
function deck(...values) {
  const comps = values.map((v, i) => Object.assign(part('V' + (i + 1), v), { x: 20 + 30 * i }));
  const d = render({ components: comps.concat([{ id: 'G', type: 'ground', x: 20, y: 70, rotation: 0, value: '', notes: '' }]), wires: comps.map((c) => ({ from: c.id + '.2', to: 'G.1', via: [] })) });
  const lines = toSpice(d).split('\n');
  const v1 = /AC\s+(\S+)\s+SIN\(\s*0\s+(\S+)\s+(\S+)\s*\)/.exec(lines.find((l) => /^V1\s/.test(l)));
  const sweep = /^\.ac\s+dec\s+\d+\s+(\S+)\s+(\S+)/m.exec(lines.join('\n'));
  return { amp: num(v1[1]), freq: num(v1[3]), from: num(sweep[1]), to: num(sweep[2]), notes: solve(d).assumptions.filter((a) => /^V1:/.test(a)) };
}

test('"5 VDC" and "5V DC 60Hz" read 5 V as the amplitude, with a note that DC is ignored', () => {
  for (const [v, f] of [['5 VDC', 1e3], ['5V DC 60Hz', 60], ['12 Vdc', 1e3]]) {
    const r = deck(v);
    assert.equal(r.amp, parseFloat(v), v);
    assert.equal(r.freq, f, v);
    assert.ok(r.notes.some((n) => /DC.*ignored/.test(n)), v + ': ' + JSON.stringify(r.notes));
  }
});

test('"mhz" in any case is MHz, never millihertz', () => {
  for (const v of ['2 mhz 3V', '2 MHz 3V', '2mHz 3V', '2 Mhz 3V']) assert.equal(deck(v).freq, 2e6, v);
});

test('the .ac sweep reaches 10x the highest source frequency, and never ends below 1 MHz', () => {
  assert.equal(deck('1V 100 MHz').to, 1e9);
  assert.equal(deck('1V 60Hz', '1V 2 MHz').to, 2e7, 'the highest of two sources');
  assert.equal(deck('5 V').to, 1e6, 'a 1 kHz source keeps the 1 MHz end');
  assert.equal(deck('1V 50 kHz').from, 10, 'the sweep still starts at 10 Hz');
});

test('guards: the other forms read as before, with no DC note', () => {
  for (const [v, amp] of [['5 V', 5], ['10 Vpp', 5], ['1V 50 kHz', 1]]) {
    const r = deck(v);
    assert.equal(r.amp, amp, v);
    assert.ok(!r.notes.some((n) => /DC.*ignored/.test(n)), v);
  }
  assert.equal(deck('1V 1.5 kHz').freq, 1500);
});
