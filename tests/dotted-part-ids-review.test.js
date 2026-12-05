'use strict';

// Review of #290 (#281; core's tests, test-writer's are in tests/dotted-part-ids.test.js): a wire end is first an
// explicit split, the longest known id whose remainder is a real pin, and only then the whole text as an id. When
// both read, the split wins and problems names the other reading. Schematic.splitEnd is the same rule for the app.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render, splitEnd } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9, `${msg}: ${a} is not ${b}`);

test('"R1.1" beside parts R1 and "R1.1" is R1 pin 1, with a problem naming the other reading', () => {
  const d = render({
    components: [c('V1', 'battery', 10, 30, '5V'), c('R1', 'resistor', 30, 30, '1k'), c('R1.1', 'resistor', 50, 30, '2k'), c('G1', 'ground', 10, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'G1.1'), w('V1.2', 'G1.1')],
  });
  assert.equal(d.wireCount, 3);
  assert.deepEqual(d.problems, ['Wire end "R1.1" could be R1 pin 1 or part R1.1; read as R1 pin 1']);
  const s = solve(d);
  assert.ok(s.ok, s.error);
  near(Math.abs(s.parts.V1.i), 5e-3, 'V1 drives R1 (1 k), not a short and not the unwired R1.1');
  assert.ok(!s.warnings.some((x) => /shorted/.test(x)), JSON.stringify(s.warnings));
});

test('"R1.5.2" beside parts R1.5 and "R1.5.2" is R1.5 pin 2, and says so', () => {
  const d = render({
    components: [c('V1', 'battery', 10, 30, '5V'), c('R1.5', 'resistor', 30, 30, '1k'), c('R1.5.2', 'resistor', 50, 30, '2k'), c('G1', 'ground', 10, 50)],
    wires: [w('V1.1', 'R1.5.1'), w('R1.5.2', 'G1.1'), w('V1.2', 'G1.1')],
  });
  assert.equal(d.wireCount, 3);
  assert.deepEqual(d.problems, ['Wire end "R1.5.2" could be R1.5 pin 2 or part R1.5.2; read as R1.5 pin 2']);
  near(Math.abs(solve(d).parts.V1.i), 5e-3, 'through R1.5');
});

test('the whole text is the id only when no split reads, and then quietly', () => {
  const d = render({
    components: [c('V1', 'battery', 10, 30, '5V'), c('R1.1', 'resistor', 30, 30, '1k'), c('G1', 'ground', 10, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.1.2', 'G1.1'), w('V1.2', 'G1.1')],
  });
  assert.equal(d.wireCount, 3);
  assert.deepEqual(d.problems, []);
  near(Math.abs(solve(d).parts.V1.i), 5e-3, '"R1.1" alone is part R1.1 at its pin 1');
});

test('a split names a real pin: "G1.5" beside a ground G1 and a part G1.5 is the part, and a ground still takes any pin', () => {
  const d = render({
    components: [c('V1', 'battery', 10, 30, '5V'), c('G1.5', 'resistor', 30, 30, '1k'), c('G1', 'ground', 10, 50)],
    wires: [w('V1.1', 'G1.5'), w('G1.5.2', 'G1.top'), w('V1.2', 'G1.1')],
  });
  assert.equal(d.wireCount, 3);
  assert.deepEqual(d.problems, []);
  near(Math.abs(solve(d).parts.V1.i), 5e-3, 'through G1.5');
});

test('Schematic.splitEnd gives the app the same reading', () => {
  const parts = [{ id: 'R1', type: 'resistor' }, { id: 'R1.1', type: 'resistor' }, { id: 'R 2', type: 'Resistor' }, { id: 'Q1', type: 'NPN' }];
  assert.deepEqual(splitEnd('R1.1', parts), { id: 'R1', pin: '1', also: 'R1.1' });
  assert.deepEqual(splitEnd('R1.1.2', parts), { id: 'R1.1', pin: '2', also: null });
  assert.deepEqual(splitEnd(' r2 . 2 ', parts), { id: 'R 2', pin: '2', also: null });
  assert.deepEqual(splitEnd('Q1.b', parts), { id: 'Q1', pin: 'b', also: null });
  assert.equal(splitEnd('R9.1', parts), null);
  assert.equal(splitEnd('R1.', parts), null);
  assert.equal(splitEnd('', parts), null);
});

test('two parts whose ids differ only in case: a wire meets the later one, as render always did (the LaTeX export counts on it)', () => {
  const d = render({
    components: [c('V1', 'battery', 10, 30, '5V'), c('X1', 'resistor', 30, 30, '1k'), c('x1', 'resistor', 50, 30, '2k'), c('G1', 'ground', 10, 50)],
    wires: [w('V1.1', 'X1.1'), w('X1.2', 'G1.1'), w('V1.2', 'G1.1')],
  });
  assert.equal(d.wireCount, 3);
  near(Math.abs(solve(d).parts.V1.i), 2.5e-3, 'through the later x1 (2 k)');
  assert.deepEqual(splitEnd('X1.2', [{ id: 'X1', type: 'resistor' }, { id: 'x1', type: 'resistor' }]), { id: 'x1', pin: '2', also: null });
});
