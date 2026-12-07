// A source's ground pin, and a rating after its value (#466). Two gaps left by #458 (PR #462):
//   1. a part already read as a two-terminal source ("PSU", "power supply", "battery", "voltage source") wired from + and GND carries 0 mA: GND,
//      ground, 0V and COM name no pin of it, so that wire is skipped. GND as the negative end applied only to a rail converted by #458;
//   2. "10V battery 2Ah" takes "2Ah", the last word with a digit, as its value; the 10 V written before the type is lost. Of the values written around
//      the type, the first that fits the part is its value (volts on a source), as #458 does for several values before it.
// Raw read JSON through normalize() -> render() -> solve(), as tests/supply-two-terminal.test.js does.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
require('../public/simulate');
const { render, splitType } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
// PS1 wired pins[0] -> R1 (1k) -> R2 (1k) -> pins[1]: 12 V / 2 kohm = 6 mA
function loop(type, value, pins) {
  const n = normalize({ kind: 'schematic', circuit: { components: [c('PS1', type, 10, 30, value), c('R1', 'resistor', 30, 20, '1k'), c('R2', 'resistor', 50, 30, '1k', 90)],
    wires: [w('PS1.' + pins[0], 'R1.1'), w('R1.2', 'R2.1'), w('R2.2', 'PS1.' + pins[1])], labels: [] } });
  const d = render(n.circuit), s = solve(d);
  // across: V(R1.1) - V(R2.2), the source's voltage as it drives the loop from pins[0] to pins[1] (no ground is drawn, so the
  // solver's reference is one end, and a single node voltage says nothing about polarity)
  return { n, d, s, ma: s.ok && s.parts.R1 ? Math.abs(s.parts.R1.i) * 1e3 : 0, across: s.ok ? s.nets[s.pinNet['R1.1']].v - s.nets[s.pinNet['R2.2']].v : NaN };
}
const GROUNDS = ['GND', 'gnd', 'ground', 'Ground', '0V', '0v', 'COM', 'com', 'common'];

test('a source wired + and a ground pin carries 6 mA: PSU, power supply, battery, voltage source, DC supply (#466 1)', () => {
  for (const type of ['PSU', 'power supply', 'battery', 'voltage source', 'DC supply', 'voltage_source']) {
    for (const g of GROUNDS) {
      const r = loop(type, '12V', ['+', g]);
      assert.ok(r.s.ok, r.s.error);
      assert.ok(Math.abs(r.ma - 6) < 0.01, `${type} wired +/${g}: ${r.ma} mA`);
    }
  }
});

test('the ground pin is the negative end: wired + first the loop sees +12 V, GND first -12 V (#466 1)', () => {
  assert.ok(Math.abs(loop('PSU', '12V', ['+', 'GND']).across - 12) < 1e-6);
  assert.ok(Math.abs(loop('PSU', '12V', ['GND', '+']).across + 12) < 1e-6);
  assert.ok(Math.abs(loop('battery', '12V', ['1', 'gnd']).across - 12) < 1e-6, 'with 1 as the positive pin');
  assert.ok(Math.abs(loop('battery', '12V', ['0V', '1']).across + 12) < 1e-6, '0V first');
});

test('a resistor, capacitor or diode wired to a "gnd" pin is not given one: as on main, the wire names no pin of it (#466 1)', () => {
  const n = normalize({ kind: 'schematic', circuit: { components: [c('V1', 'battery', 10, 30, '12V', 90), c('R1', 'resistor', 30, 20, '1k'), c('G', 'ground', 10, 60)],
    wires: [w('V1.1', 'R1.1'), w('R1.gnd', 'G.1'), w('V1.2', 'G.1')], labels: [] } });
  const s = solve(render(n.circuit));
  assert.ok(!s.ok || !s.parts.R1 || Math.abs(s.parts.R1.i) < 1e-9, 'R1.gnd is no pin of a resistor');
});

test('"10V battery 2Ah" is 10V: the first value around the type that fits the part (#466 2)', () => {
  const cases = [['10V battery 2Ah', 'battery', '10V'], ['12V supply 2A', 'supply', '12V'], ['battery 9V 500mAh', 'battery', '9V'], ['2Ah battery 3V7', 'battery', '3V7'],
    ['resistor 10k 5%', 'resistor', '10k'], ['5% resistor 4k7', 'resistor', '4k7'], ['12V power supply 3A', 'voltage_source', '12V'], ['capacitor 100n 50V', 'capacitor', '100n']];
  for (const [t, type, value] of cases) assert.deepEqual(splitType(t), { type, value }, t);
});

test('as before: a lone value after the type is kept even if it does not fit; a bracketed value wins; a designator is not a value (#466 2)', () => {
  assert.deepEqual(splitType('battery 2Ah'), { type: 'battery', value: '2Ah' });
  assert.deepEqual(splitType('battery 9V'), { type: 'battery', value: '9V' });
  assert.deepEqual(splitType('12V battery (2Ah)'), { type: 'battery', value: '2Ah' });
  assert.deepEqual(splitType('Resistor R1'), { type: 'resistor', value: '' });
  assert.deepEqual(splitType('555 timer'), { type: null, value: '' });
});

test('"10V battery 2Ah" through normalize simulates 10 V (#466 2)', () => {
  const r = loop('10V battery 2Ah', '', ['+', '-']);
  assert.equal(r.n.circuit.components[0].value, '10V');
  assert.ok(Math.abs(r.ma - 5) < 0.01, `${r.ma} mA`);
});
