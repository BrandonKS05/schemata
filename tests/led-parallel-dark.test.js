// LEDs of different colours directly in parallel on one resistor: the higher-Vf ones carry almost nothing, and the app should say so (#331).
// "Directly in parallel" = the same two nets. A warning is due when one LED carries under 1% of the others' current; it names that LED (or
// all the dark ones, together) and the LED they are in parallel with, and says they stay dark and that each needs its own resistor.
// Assumed: one warning per group of parallel LEDs, e.g. "D2 and D3 are in parallel with D1 but stay dark: LEDs in parallel need a resistor
// each"; the test matches ids, "in parallel", "dark" and "resistor", not the exact sentence. The 1% rule is judged against the currents the
// solver itself reports, so the test never hard-codes a colour's Vf.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
// 5 V -> one resistor -> all LEDs in parallel to ground
function parallel(colours, R = '220') {
  const comps = [c('V1', 'battery', 10, 30, '5V', 90), c('R1', 'resistor', 30, 10, R), c('G', 'ground', 10, 60)].concat(colours.map((v, i) => c('D' + (i + 1), 'led', 60, 10 + 15 * i, v, 90)));
  const wires = [w('V1.1', 'R1.1'), w('V1.2', 'G.1')].concat(colours.map((_, i) => w('R1.2', `D${i + 1}.1`)), colours.map((_, i) => w(`D${i + 1}.2`, 'G.1')));
  const r = solve(render({ components: comps, wires }));
  assert.ok(r.ok, r.error);
  const cur = colours.map((_, i) => Math.abs(r.parts['D' + (i + 1)].i));
  return { r, cur, dark: cur.map((x) => x < 0.01 * (cur.reduce((a, b) => a + b, 0) - x)), warnings: r.warnings.filter((x) => /parallel/i.test(x) && /dark/i.test(x)) };
}

test('red, green and blue on one 220 ohm: one warning names D2 and D3 as dark next to D1 (#331)', () => {
  const p = parallel(['red', 'green', 'blue']);
  assert.deepEqual(p.dark, [false, true, true], 'the physics: ' + p.cur);
  assert.equal(p.warnings.length, 1, JSON.stringify(p.r.warnings));
  const m = p.warnings[0];
  assert.match(m, /\bD2\b/); assert.match(m, /\bD3\b/); assert.match(m, /\bD1\b/);
  assert.match(m, /resistor/i);
});

test('two colours: red and green name the green one (#331)', () => {
  const p = parallel(['red', 'green']);
  assert.deepEqual(p.dark, [false, true]);
  assert.equal(p.warnings.length, 1, JSON.stringify(p.r.warnings));
  assert.match(p.warnings[0], /\bD2\b/); assert.match(p.warnings[0], /\bD1\b/);
});

test('the warning appears exactly when one LED carries under 1% of the others\' current (#331)', () => {
  for (const colours of [['red', 'green'], ['red', 'blue'], ['1.8V', '2.1V'], ['1.8V', '1.9V'], ['2V', '2V'], ['red', 'red'], ['green', 'blue'], ['1.8V', '2.4V', '3.0V']]) {
    const p = parallel(colours);
    assert.equal(p.warnings.length > 0, p.dark.some(Boolean), `${colours}: currents ${p.cur.map((x) => x.toExponential(2))}, warnings ${JSON.stringify(p.r.warnings)}`);
  }
});

test('same-colour LEDs sharing current within 2x get no warning (#331 guard)', () => {
  const p = parallel(['red', 'red']);
  assert.ok(Math.max(...p.cur) / Math.min(...p.cur) < 2);
  assert.deepEqual(p.warnings, []);
  assert.deepEqual(parallel(['green', 'green', 'green']).warnings, []);
});

test('a single LED gets no warning (#331 guard)', () => {
  assert.deepEqual(parallel(['red']).warnings, []);
});

test('series LED strings get no warning (#331 guard)', () => {
  const r = solve(render({ components: [c('V1', 'battery', 10, 30, '9V', 90), c('R1', 'resistor', 30, 10, '330'), c('D1', 'led', 50, 10, 'red'), c('D2', 'led', 70, 10, 'blue'), c('G', 'ground', 10, 60)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'D1.1'), w('D1.2', 'D2.1'), w('D2.2', 'G.1'), w('V1.2', 'G.1')] }));
  assert.ok(r.ok, r.error);
  assert.deepEqual(r.warnings.filter((x) => /parallel|dark/i.test(x)), []);
});

test('LEDs on separate resistors get no warning (#331 guard)', () => {
  const r = solve(render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c('R1', 'resistor', 30, 10, '220'), c('R2', 'resistor', 30, 25, '220'), c('D1', 'led', 60, 10, 'red', 90), c('D2', 'led', 60, 25, 'blue', 90), c('G', 'ground', 10, 60)],
    wires: [w('V1.1', 'R1.1'), w('V1.1', 'R2.1'), w('R1.2', 'D1.1'), w('R2.2', 'D2.1'), w('D1.2', 'G.1'), w('D2.2', 'G.1'), w('V1.2', 'G.1')] }));
  assert.ok(r.ok, r.error);
  assert.deepEqual(r.warnings.filter((x) => /parallel|dark/i.test(x)), []);
});
