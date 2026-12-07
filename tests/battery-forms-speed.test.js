// Battery labels: a written voltage times a count in either order, "x 2 AA", a zero count, and value-reading speed on long input (#343).
// Builds on #327/#335. Observed as the current through 1 k (volts / 1000) and in solve().assumptions.
// Assumed: a count-times-voltage note starts with the part id and mentions "multipl" (existing wording "(count multiplied)"); a zero count's
// fallback note starts with the part id and mentions "0" or "no cells"; cell notes mention "cell".
// Speed is load-tolerant: either the 4n/n time ratio stays under 8 (linear is 4, quadratic 16), or a long value reads the same as its
// 200-character prefix (values cut to 200 before reading). No wall-clock limit.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { measure } = require('./helpers/perf');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const doc = (label) => render({ components: [c('V1', 'battery', 10, 30, label, 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] });
function volts(label) {
  const r = solve(doc(label));
  assert.ok(r.ok, label + ': ' + r.error);
  return { v: Math.abs(r.parts.R1.i) * 1000, notes: r.assumptions.filter((a) => a.startsWith('V1:')) };
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 0.01, `${msg}: ${a} is not ${b}`);

test('a written voltage times a count, count after: "12V x2", "1.5V x 3", "9V battery x 2" are the product, with the multiply note (#343)', () => {
  for (const [label, want] of [['12V x2', 24], ['1.5V x 3', 4.5], ['9V battery x 2', 18]]) {
    const r = volts(label);
    near(r.v, want, label);
    assert.ok(r.notes.some((n) => /multipl/i.test(n)), label + ': multiply note, got ' + JSON.stringify(r.notes));
  }
});

test('"x 2 AA" is 3 V with the cell note (#343)', () => {
  const r = volts('x 2 AA');
  near(r.v, 3, 'x 2 AA');
  assert.ok(r.notes.some((n) => /cell/i.test(n)), 'cell note, got ' + JSON.stringify(r.notes));
});

test('a count of 0 before a voltage is not a multiplier: "0 x 1.5V" is the plain 1.5 V read, with a note (#343)', () => {
  const r = volts('0 x 1.5V');
  near(r.v, 1.5, '0 x 1.5V');
  assert.ok(r.notes.some((n) => /\b0\b|no cells|count/i.test(n)), 'a note, got ' + JSON.stringify(r.notes));
});

test('guard: "2 x 9V", "3 x 1.5V", "AA x2", "2xAA", "9V", "4.5V (3xAA)", "AA x0" are unchanged (#241, #327)', () => {
  for (const [label, want] of [['2 x 9V', 18], ['3 x 1.5V', 4.5], ['AA x2', 3], ['2xAA', 3], ['9V', 9], ['4.5V (3xAA)', 4.5], ['AA x0', 9]]) near(volts(label).v, want, label);
});

test('long values: reading time scales no worse than ~linear, or values are cut to 200 characters (#343)', () => {
  const shapes = [(n) => '9V' + ' '.repeat(n) + 'x2', (n) => ' '.repeat(n) + 'x', (n) => 'x' + ' '.repeat(n) + '2 AA', (n) => '2' + ' '.repeat(n) + 'x'];
  // the median of 5 runs, on the reference machine's scale (tests/helpers/perf.js, #408), so a busy machine slows a and b alike
  const median = (label) => { const d = doc(label); return measure(() => solve(d), { runs: 5, warm: 0 }).scaledMs; };
  const n = 1000;
  // Cap check: "x" + spaces + "2 AA" reads 3 V uncapped; cut to its first 200 characters it reads the plain 9 V default.
  const long = shapes[2](5000);
  const capped = Math.abs(volts(long).v - volts(long.slice(0, 200)).v) < 1e-9;
  if (capped) return;
  for (const shape of shapes) {
    median(shape(n)); // warm up
    const a = Math.max(median(shape(n)), 1), b = median(shape(4 * n));
    assert.ok(b / a < 8, `${JSON.stringify(shape(3))}: time at 4n / time at n = ${(b / a).toFixed(1)} (n=${n}); quadratic would be ~16`);
  }
});
