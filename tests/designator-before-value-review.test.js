'use strict';

// Review of #365 (#355; core's tests, test-writer's are in tests/designator-before-value.test.js): a leading token is skipped as a
// designator only when a value follows it. With only a tolerance or rating after it, it is the RKM value.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const SUFFIX = { meg: 1e6, k: 1e3, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 };
const num = (s) => { const x = /^([0-9.]+(?:e[+-]?\d+)?)(meg|k|m|u|n|p)?$/i.exec(s); return x ? Number(x[1]) * (SUFFIX[(x[2] || '').toLowerCase()] || 1) : NaN; };
function read(value) {
  const d = render({ components: [{ id: 'V1', type: 'battery', x: 10, y: 30, rotation: 90, value: '5V' }, { id: 'R1', type: 'resistor', x: 30, y: 10, value }, { id: 'G', type: 'ground', x: 10, y: 50 }],
    wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'G.1' }, { from: 'V1.2', to: 'G.1' }] });
  const line = toSpice(d).split('\n').find((l) => /^R1\s/.test(l));
  return { v: num(line.trim().split(/\s+/).pop()), notes: solve(d).assumptions.filter((a) => a.startsWith('R1:')) };
}
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);

test('an RKM code followed by a tolerance or rating is the RKM value, not a designator', () => {
  for (const [value, want] of [['R47 5%', 0.47], ['R10 1%', 0.1], ['R10 1/4W', 0.1], ['R10 0.25W', 0.1]]) {
    const r = read(value);
    assert.ok(close(r.v, want), `${value} read as ${r.v}`);
    assert.ok(r.notes.some((n) => /RKM/.test(n)), `${value}: ${JSON.stringify(r.notes)}`);
    assert.ok(!r.notes.some((n) => /ignored/.test(n)), `${value}: ${JSON.stringify(r.notes)}`);
  }
});

test('a designator, a value and a tolerance: the designator is skipped and the value read', () => {
  const r = read('R10 10k 5%');
  assert.ok(close(r.v, 10e3), 'read as ' + r.v);
  assert.ok(r.notes.some((n) => /R10/.test(n) && /ignored/.test(n)), JSON.stringify(r.notes));
});
