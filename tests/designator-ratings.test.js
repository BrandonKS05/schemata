// Resistor values after a leading designator, past ratings and tolerances (#376, left over from #355/PR #365). Read from the exported SPICE value
// and solve().assumptions.
// Assumed: the designator note is the existing one (starts with the part id, names the designator "R10", and contains "ignored"); the RKM
// note contains "RKM". A "k" after a space attaches to the number before it ("R10 k" is the value 10k, as "R10 k" after the designator).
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

test('a value found past a rating or tolerance is read, with the designator note (#376)', () => {
  for (const [value, want] of [['R10 0.5W 10k', 10e3], ['R10 5% 10k', 10e3], ['R10 k', 10e3], ['R10 10K/1%', 10e3], ['R10 1e3', 1e3]]) {
    const r = read('resistor', value, 'R1');
    assert.ok(close(r.v, want), `${value} read as ${r.v}`);
    assert.ok(r.notes.some((n) => /R10/.test(n) && /ignored/i.test(n)), `${value}: designator note, got ${JSON.stringify(r.notes)}`);
    assert.ok(!r.notes.some((n) => /RKM/.test(n)), `${value}: no RKM reading, got ${JSON.stringify(r.notes)}`);
  }
});

test('guards: "R47 5%" is 0.47 ohm RKM, "R10 1/4W" 0.10 ohm RKM, "R10 10k 5%" 10k, "4R7" 4.7 ohm (#355, #376)', () => {
  const a = read('resistor', 'R47 5%', 'R1');
  assert.ok(close(a.v, 0.47) && a.notes.some((n) => /RKM/.test(n)), JSON.stringify([a.v, a.notes]));
  const b = read('resistor', 'R10 1/4W', 'R1');
  assert.ok(close(b.v, 0.1) && b.notes.some((n) => /RKM/.test(n)), JSON.stringify([b.v, b.notes]));
  assert.ok(close(read('resistor', 'R10 10k 5%', 'R1').v, 10e3));
  assert.ok(close(read('resistor', '4R7', 'R1').v, 4.7));
  assert.ok(close(read('resistor', 'R10 10k', 'R1').v, 10e3));
});
