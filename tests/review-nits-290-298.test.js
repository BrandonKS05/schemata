'use strict';

// Follow-up nits from the reviews of #290 (#281) and #298 (#276); core's tests. The ambiguous wire-end problem is said
// once per text; "W 10 L 2" (no "=") is read; a lone "W 10" is noted; an absurd W/L is held to 1e-3…1e5 with a note.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });

test('#281: an ambiguous wire end used by several wires is reported once', () => {
  const d = render({
    components: [c('V1', 'battery', 10, 30, '5V'), c('R1', 'resistor', 30, 30, '1k'), c('R1.1', 'resistor', 50, 30, '2k'), c('R2', 'resistor', 70, 30, '1k'), c('G1', 'ground', 10, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.1', 'R2.1'), w('R2.2', 'G1.1'), w('R1.2', 'G1.1'), w('V1.2', 'G1.1')],
  });
  assert.equal(d.wireCount, 5);
  assert.deepEqual(d.problems, ['Wire end "R1.1" could be R1 pin 1 or part R1.1; read as R1 pin 1']);
});

// saturated NMOS at Vgs 3 V: Id = 4e-4 x (W/L) A, as in tests/mosfet-wl.test.js
function bench(value) {
  const d = render({ components: [c('V1', 'battery', 10, 60, '3V', 90), c('V2', 'battery', 90, 10, '5V', 90), c('M1', 'nmos', 50, 40, value), c('G', 'ground', 10, 90)], wires: [w('V1.1', 'M1.g'), w('V1.2', 'G.1'), w('V2.1', 'M1.d'), w('V2.2', 'G.1'), w('M1.s', 'G.1')] });
  const s = solve(d);
  assert.ok(s.ok, value + ': ' + s.error);
  return { mA: Math.abs(s.parts.V2.i) * 1e3, notes: s.assumptions.filter((a) => /^M1:/.test(a)), line: toSpice(d).split('\n').find((l) => /^M1\s/.test(l)) };
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${msg}: ${a} vs ${b}`);

test('#276: W and L written without "=" are read, in either order', () => {
  for (const [v, ratio] of [['W 10 L 2', 5], ['L 2u W 30u', 15], ['W: 20 L: 4', 5], ['W 3u, L 0.5u', 6]]) {
    const r = bench(v);
    near(r.mA, 0.4 * ratio, v);
    assert.deepEqual(r.notes, [], v);
  }
});

test('#276: a lone W or L, or one that cannot be read, is noted and falls back to 10', () => {
  for (const v of ['W 10', 'L 2u']) {
    const r = bench(v);
    near(r.mA, 4, v);
    assert.ok(r.notes.some((n) => /could not be read, assumed 10/.test(n)), v + ': ' + JSON.stringify(r.notes));
  }
});

test('#276: a W/L past 1e-3…1e5 is held there with a note, and the solver still finds an operating point', () => {
  const big = bench('W/L = 1e30');
  near(big.mA, 0.4 * 1e5, 'held at 1e5');
  assert.ok(big.notes.some((n) => /outside 0\.001…100000, held at 100000/.test(n)), JSON.stringify(big.notes));
  assert.match(big.line, /W=100000u L=1u$/);
  const small = bench('W/L = 1e-9');
  near(small.mA, 0.4 * 1e-3, 'held at 1e-3');
  assert.ok(small.notes.some((n) => /held at 0\.001/.test(n)), JSON.stringify(small.notes));
});

test('guards: a rating, a part number and the ordinary forms read as before', () => {
  for (const [v, ratio] of [['10W 2L', 10], ['FQP30N06L', 10], ['W/L = 20/2', 10], ['W=30u L=2u', 15], ['W/L = 1e5', 1e5], ['', 10]]) {
    const r = bench(v);
    near(r.mA, 0.4 * ratio, v);
    assert.deepEqual(r.notes, [], v);
  }
});
