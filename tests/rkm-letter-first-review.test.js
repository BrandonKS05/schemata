'use strict';

// Review of #403 (core's tests; test-writer's are in tests/rkm-letter-first.test.js): the RKM note states the value as the code
// means it, including below a picofarad, where format() has no prefix; a polarized capacitor reads the same way.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const notes = (type, value) => {
  const id = type === 'inductor' ? 'L1' : 'C1';
  const d = render({ components: [c('V1', 'battery', 10, 30, '5V', 90), c(id, type, 30, 10, value), c('G', 'ground', 10, 50)], wires: [w('V1.1', id + '.1'), w(id + '.2', 'G.1'), w('V1.2', 'G.1')] });
  return solve(d).assumptions.filter((a) => a.startsWith(id + ':'));
};

test('the RKM note says what the code means: "p5 = 0.5 pF", "u1 = 0.1 µF", "μ47 = 0.47 µF", "u47H = 0.47 µH" (review of #403)', () => {
  for (const [type, v, said] of [['capacitor', 'p5', '0.5 pF'], ['capacitor', 'p68', '0.68 pF'], ['capacitor', 'u1', '0.1 µF'], ['capacitor', 'μ47', '0.47 µF'], ['capacitor', 'm1', '0.1 mF'], ['inductor', 'u47H', '0.47 µH'], ['inductor', 'n1', '0.1 nH']]) {
    const n = notes(type, v);
    assert.equal(n.length, 1, `${v}: ${JSON.stringify(n)}`);
    assert.ok(n[0].includes(v + ' = ' + said), `${v}: ${n[0]}`);
  }
});

test('a polarized capacitor reads a letter-first code the same way (review of #403)', () => {
  const n = notes('capacitor_polarized', 'u47');
  assert.equal(n.length, 1); assert.ok(n[0].includes('u47 = 0.47 µF'), n[0]);
});
