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
