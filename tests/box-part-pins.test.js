// A part drawn as a box (an unsupported type: "ne555", "ic", "555", "lm386") keeps the wires to every pin its wires name (#328), the solver
// still leaves it out, and one warning says which parts only connect through it. Supported parts still reject unknown pins.
// Assumed: "box part" = render() type 'other' from an unknown type; the problems line is "unsupported part: <type as written>" (already
// there), once; the solver note stays "U1: unknown part, left out"; the new warning contains the box id, each affected part id and
// "only through" (e.g. "R1 and R2 connect only through U1, which isn't simulated"); one such warning in total, naming every affected part.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const TYPES = ['ne555', 'ic', '555', 'lm386', 'NE555'];
// the repro: 9 V to U1.8 and U1.4, U1.1 to ground, U1.3 through 1 k to ground
const repro = (type) => ({ components: [c('V1', 'battery', 10, 30, '9V', 90), c('U1', type, 40, 30), c('R1', 'resistor', 70, 10, '1k'), c('G', 'ground', 10, 50)],
  wires: [w('V1.1', 'U1.8'), w('V1.1', 'U1.4'), w('U1.1', 'G.1'), w('V1.2', 'G.1'), w('U1.3', 'R1.1'), w('R1.2', 'G.1')] });

test('every wire to a box part is drawn and counted, whatever the pin number (#328)', () => {
  for (const t of TYPES) {
    const d = render(repro(t));
    assert.equal(d.wireCount, 6, `${t}: ${JSON.stringify(d.problems)}`);
    assert.deepEqual(d.problems.filter((p) => /unknown pin/.test(p)), [], t);
  }
});

test('pin names of any kind work on a box: "1"-"16", "vcc", "out", "trig", "GND" (#328)', () => {
  const pins = ['1', '2', '8', '14', '16', 'vcc', 'out', 'trig', 'GND', 'RESET'];
  const comps = [c('U1', 'ne555', 40, 30)].concat(pins.map((_, i) => c('R' + (i + 1), 'resistor', 80, 10 + 12 * i, '1k')));
  const d = render({ components: comps, wires: pins.map((p, i) => w('U1.' + p, 'R' + (i + 1) + '.1')) });
  assert.equal(d.wireCount, pins.length, JSON.stringify(d.problems));
  assert.deepEqual(d.problems.filter((p) => /unknown pin/.test(p)), []);
});

test('problems says "unsupported part: ne555" exactly once (#328)', () => {
  for (const t of ['ne555', 'lm386']) {
    const d = render(repro(t));
    assert.equal(d.problems.filter((p) => p === 'unsupported part: ' + t).length, 1, JSON.stringify(d.problems));
  }
});

test('the solver still leaves the box out, with its note (#328)', () => {
  const s = solve(render(repro('ne555')));
  assert.ok(s.assumptions.includes('U1: unknown part, left out'), JSON.stringify(s.assumptions));
});

test('one warning names the parts whose only connection is through the box (#328)', () => {
  // R1 and R2 each have both ends on the box; V1 / R3 have other connections
  const s = solve(render({ components: [c('V1', 'battery', 10, 30, '9V', 90), c('U1', 'ne555', 40, 30), c('R1', 'resistor', 70, 10, '1k'), c('R2', 'resistor', 70, 40, '2k'), c('R3', 'resistor', 20, 10, '3k'), c('G', 'ground', 10, 60)],
    wires: [w('V1.1', 'U1.8'), w('V1.1', 'R3.1'), w('R3.2', 'G.1'), w('U1.1', 'G.1'), w('V1.2', 'G.1'), w('U1.3', 'R1.1'), w('R1.2', 'U1.7'), w('U1.6', 'R2.1'), w('R2.2', 'U1.2')] }));
  const hits = s.warnings.filter((x) => /only through/i.test(x));
  assert.equal(hits.length, 1, JSON.stringify(s.warnings));
  assert.match(hits[0], /\bR1\b/); assert.match(hits[0], /\bR2\b/); assert.match(hits[0], /\bU1\b/);
  assert.doesNotMatch(hits[0], /\bV1\b|\bR3\b/, 'parts with other connections are not named');
});

test('a box with every part also connected elsewhere gives no such warning (#328 guard)', () => {
  const s = solve(render(repro('ne555')));
  assert.deepEqual(s.warnings.filter((x) => /only through/i.test(x) && /R1/.test(x)), [], 'R1 also has its own ground wire');
  const none = solve(render({ components: [c('V1', 'battery', 10, 30, '9V', 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 10, 50)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] }));
  assert.deepEqual(none.warnings.filter((x) => /only through/i.test(x)), []);
});

test('supported parts still reject unknown pins: "R1.7" is skipped and named (#328 guard)', () => {
  const d = render({ components: [c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 10, 50)], wires: [w('R1.7', 'G.1'), w('R1.1', 'G.1')] });
  assert.equal(d.wireCount, 1);
  assert.ok(d.problems.some((p) => /R1\.7/.test(p) && /unknown pin/.test(p)), JSON.stringify(d.problems));
  const t = render(repro('resistor'));   // U1 is a plain resistor here: its pins 8, 4 and 3 do not exist
  assert.equal(t.problems.filter((p) => /unknown pin/.test(p)).length, 3, JSON.stringify(t.problems));
});

test('a box part with no wires, and a box with only pins 1 and 2, draw as before (#328 guard)', () => {
  assert.deepEqual(render({ components: [c('U1', 'ne555', 40, 30)], wires: [] }).problems, ['unsupported part: ne555']);
  const d = render({ components: [c('U1', 'ic', 40, 30), c('R1', 'resistor', 70, 10, '1k')], wires: [w('U1.1', 'R1.1'), w('U1.2', 'R1.2')] });
  assert.equal(d.wireCount, 2);
});
