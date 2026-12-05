'use strict';

// Capacitor code cases from the review of #182 (core's tests; test-writer's are in tests/spice.test.js): codes that
// could mean microfarads get a note, the 8 and 9 multipliers, and a code with a voltage rating.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
require('../public/scanmath');
const { solve } = globalThis.Simulate;
const { render } = globalThis.Schematic;
const valueNote = (globalThis.ScanMath || require('../public/scanmath')).valueNote;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const capOn = (value, type = 'capacitor') => {
  const r = solve(render({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('C1', type, 50, 30, value, 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')],
  }));
  assert.ok(r.ok, value);
  return { r, notes: r.assumptions.filter(a => /^C1:/.test(a)) };
};
const farads = (value, type) => {
  const deck = globalThis.Simulate.toSpice(render({
    components: [c('V1', 'battery', 10, 30, '9 V', 90), c('C1', type || 'capacitor', 30, 10, value), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'C1.1'), w('C1.2', 'G.1'), w('V1.2', 'G.1')],
  }), 'T');
  const s = deck.split('\n').find(l => /^C1 /.test(l)).split(/\s+/)[3];
  const m = /^([\d.]+(?:e[+-]?\d+)?)(Meg|[fpnumkG])?$/i.exec(s);
  return parseFloat(m[1]) * ({ f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, meg: 1e6, g: 1e9 }[(m[2] || '').toLowerCase()] || 1);
};
const close = (got, want, label) => assert.ok(Math.abs(got - want) <= 1e-6 * want, `${label}: ${got} F is not ${want} F`);

test('a code ending in 0 is read as the code, with a note saying how to write microfarads', () => {
  for (const [value, f] of [['100', 10e-12], ['470', 47e-12], ['220', 22e-12]]) {
    close(farads(value), f, value);
    const { notes } = capOn(value);
    assert.equal(notes.length, 1, value + ': ' + JSON.stringify(notes));
    assert.match(notes[0], new RegExp('code ' + value));
    assert.match(notes[0], new RegExp(value + 'µF'));
  }
});

test('an unambiguous code gets no note', () => {
  for (const value of ['104', '473', '104K', '222', '681']) assert.deepEqual(capOn(value).notes, [], value);
});

test('a tolerance letter marks a printed code: "100K" and "470J" get no note', () => {
  for (const [value, f] of [['100K', 10e-12], ['470J', 47e-12]]) {
    close(farads(value), f, value);
    assert.deepEqual(capOn(value).notes, [], value);
  }
});

test('third digit 8 is x0.01 pF and 9 is x0.1 pF', () => {
  close(farads('109'), 1.0e-12, '109');
  close(farads('108'), 0.1e-12, '108');
  close(farads('229'), 2.2e-12, '229');
  close(farads('479J'), 4.7e-12, '479J');
});

test('a code with a voltage rating before or after it is read as the code', () => {
  close(farads('104 50V'), 100e-9, '104 50V');
  close(farads('104K 100V'), 100e-9, '104K 100V');
  close(farads('50V 104'), 100e-9, '50V 104');
  close(farads('473J, 63 VDC'), 47e-9, '473J, 63 VDC');
  assert.equal(valueNote('capacitor', '104 50V'), '');
  assert.equal(valueNote('capacitor', '473J 63V'), '');
  close(farads('10µF 16V'), 10e-6, '10µF 16V (guard)');
});
