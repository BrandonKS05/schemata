// Review tests for #458 (core): what the two-terminal reading leaves alone, and the value written before a type.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
require('../public/simulate');
const { render, canonType, splitType } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const read = (components, wires) => normalize({ kind: 'schematic', circuit: { components, wires, labels: [] } });

test('a value before the type is read only when the rest names a part: "10k resistor", "1N4148 diode"; "555 timer" and "R1 resistor" as before (review of #458)', () => {
  assert.deepEqual(splitType('10k resistor'), { type: 'resistor', value: '10k' });
  assert.deepEqual(splitType('1N4148 diode'), { type: 'diode', value: '1N4148' });
  assert.deepEqual(splitType('555 timer'), { type: null, value: '' });
  assert.equal(canonType('555 timer'), '555 timer');
  assert.deepEqual(splitType('R1 resistor'), { type: 'resistor', value: '' });
  assert.deepEqual(splitType('12V supply (bench)'), { type: 'supply', value: 'bench' });   // a bracketed value is the value, as before
});

test('a rail with only a + wire, or only - wires, stays a rail with no note (review of #458)', () => {
  for (const pins of [['+'], ['1'], ['-', '−']]) {
    const n = read([c('V1', 'supply', 10, 10, '5V'), c('R1', 'resistor', 30, 10, '1k'), c('R2', 'resistor', 30, 30, '1k'), c('G', 'ground', 50, 50)],
      [w('V1.' + pins[0], 'R1.1'), w('R1.2', 'G.1')].concat(pins[1] ? [w('V1.' + pins[1], 'R2.1'), w('R2.2', 'G.1')] : []));
    assert.equal(n.circuit.components.find((x) => x.id === 'V1').type, 'supply', pins.join('/'));
    assert.ok(!n.analysis.warnings.some((x) => /V1/.test(x)), JSON.stringify(n.analysis.warnings));
  }
});

test('every rail symbol wired + and - becomes a source; the ends are 1 and 2; another part whose id starts the same is untouched (review of #458)', () => {
  for (const t of ['supply', 'supply_bar', 'supply_circle', 'supply_arrow']) {
    const n = read([c('PS1', t, 10, 30, '12V'), c('PS10', 'resistor', 30, 20, '1k'), c('R2', 'resistor', 50, 30, '1k')],
      [w('PS1.pos', 'PS10.1'), w('PS10.2', 'R2.1'), w('R2.2', 'PS1.neg')]);
    const ps = n.circuit.components.find((x) => x.id === 'PS1');
    assert.equal(ps.type, 'voltage_source', t);
    assert.deepEqual(n.circuit.wires.map((x) => [x.from, x.to]), [['PS1.1', 'PS10.1'], ['PS10.2', 'R2.1'], ['R2.2', 'PS1.2']], t);
    assert.equal(n.circuit.components.find((x) => x.id === 'PS10').type, 'resistor');
    const s = solve(render(n.circuit));
    assert.ok(Math.abs(Math.abs(s.parts.R2.i) - 0.006) < 1e-5, `${t}: ${s.parts.R2.i}`);
  }
});

test('the polarity is kept: + to the top of the divider gives +6 V at the middle, - to it gives -6 V (review of #458)', () => {
  const mid = (a, b) => {
    const n = read([c('PS1', 'supply', 10, 30, '12V'), c('R1', 'resistor', 30, 20, '1k'), c('R2', 'resistor', 50, 30, '1k'), c('G', 'ground', 50, 60)],
      [w('PS1.' + a, 'R1.1'), w('R1.2', 'R2.1'), w('R2.2', 'PS1.' + b), w('R2.2', 'G.1')]);
    const s = solve(render(n.circuit));
    return s.nets[s.pinNet['R1.2']].v;
  };
  assert.ok(Math.abs(mid('+', '-') - 6) < 1e-6, String(mid('+', '-')));
  assert.ok(Math.abs(mid('-', '+') + 6) < 1e-6, String(mid('-', '+')));
});

// ---- round 2
test('of several values before the type, the first that fits the part is kept: "12V 2A supply" is 12V, "1k 5% resistor" 1k (review of #458)', () => {
  assert.deepEqual(splitType('12V 2A supply'), { type: 'supply', value: '12V' });
  assert.deepEqual(splitType('2A 12V power supply'), { type: 'voltage_source', value: '12V' });
  assert.deepEqual(splitType('1k 5% resistor'), { type: 'resistor', value: '1k' });
  assert.deepEqual(splitType('5% 4k7 resistor'), { type: 'resistor', value: '4k7' });
  assert.deepEqual(splitType('50V 100n capacitor'), { type: 'capacitor', value: '100n' });
  assert.deepEqual(splitType('1mA 9V current source'), { type: 'current_source', value: '1mA' });
  assert.deepEqual(splitType('2A supply'), { type: 'supply', value: '' }, 'nothing fits: no value');
});

test('a bare number before the type is not a value: "2 way switch", "3 pin header", "4 channel relay" are as on main (review of #458)', () => {
  for (const t of ['2 way switch', '3 pin header', '4 channel relay', '2 switch', '10 resistor']) assert.deepEqual(splitType(t), { type: null, value: '' }, t);
});

function loop(type, id, pins, value = '12V') {
  const n = read([c(id, type, 10, 30, value), c('R1', 'resistor', 30, 20, '1k'), c('R2', 'resistor', 50, 30, '1k')],
    [w(id + '.' + pins[0], 'R1.1'), w('R1.2', 'R2.1'), w('R2.2', id + '.' + pins[1])]);
  const s = solve(render(n.circuit));
  return { n, ps: n.circuit.components.find((x) => x.id === id), ma: Math.abs(s.parts.R1.i) * 1e3, notes: n.analysis.warnings.filter((x) => x.includes(id)) };
}

test('a ground pin is the negative end: a rail wired + and GND (or out and 0V) is a source with a note, 6 mA (review of #458)', () => {
  for (const pins of [['+', 'GND'], ['+', 'gnd'], ['1', 'ground'], ['out', '0V'], ['+', 'com'], ['VCC', 'GND']]) {
    const r = loop('supply', 'PS1', pins);
    assert.equal(r.ps.type, 'voltage_source', pins.join('/'));
    assert.ok(Math.abs(r.ma - 6) < 0.01, `${pins.join('/')}: ${r.ma} mA`);
    assert.equal(r.notes.length, 1, JSON.stringify(r.notes));
  }
});

test('a rail named for a net, its wires written 1 and 2, stays a rail: VCC, VDD, 5V, +12V, 3V3, or the value VCC; + and - still make a source (review of #458)', () => {
  for (const [id, value] of [['VCC', '5V'], ['VDD', ''], ['5V', ''], ['+12V', ''], ['3V3', ''], ['P1', 'VCC']]) {
    const two = read([c(id, 'supply', 10, 10, value), c('R1', 'resistor', 30, 10, '1k'), c('R2', 'resistor', 30, 30, '1k'), c('G', 'ground', 50, 50)],
      [w(id + '.1', 'R1.1'), w('R1.2', 'G.1'), w(id + '.2', 'R2.1'), w('R2.2', 'G.1')]);
    assert.equal(two.circuit.components.find((x) => x.id === id).type, 'supply', `${id}|${value}`);
    assert.ok(!two.analysis.warnings.some((x) => x.includes(id + ':')), `${id}|${value}: ${JSON.stringify(two.analysis.warnings)}`);
    assert.equal(loop('supply', id, ['+', '-'], value || '12V').ps.type, 'voltage_source', `${id} with + and -`);
  }
  // a supply not named for a net keeps 1 and 2 as polarity (test-writer's PS1 with "supply 12V")
  assert.equal(loop('supply', 'PS1', ['1', '2']).ps.type, 'voltage_source');
});
