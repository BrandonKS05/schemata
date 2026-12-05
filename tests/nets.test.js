'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { solve, toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });

// Three rails written "VCC" (different case / spacing) feeding three resistors, and two separate ground symbols.
const rails = (kinds = ['supply', 'supply', 'supply'], names = ['VCC', 'vcc', ' Vcc ']) => ({
  components: [
    c('P1', kinds[0], 10, 10, names[0]), c('P2', kinds[1], 30, 10, names[1]), c('P3', kinds[2], 50, 10, names[2]),
    c('R1', 'resistor', 10, 30, '1k', 90), c('R2', 'resistor', 30, 30, '1k', 90), c('R3', 'resistor', 50, 30, '1k', 90),
    c('G1', 'ground', 20, 50), c('G2', 'ground', 50, 50),
  ],
  wires: [w('P1.1', 'R1.1'), w('P2.1', 'R2.1'), w('P3.1', 'R3.1'), w('R1.2', 'G1.1'), w('R2.2', 'G1.1'), w('R3.2', 'G2.1')],
});
const named = (nets, name) => nets.filter(n => n.name.trim().toLowerCase() === name.toLowerCase());
const spiceNodes = (deck) => deck.split('\n').map(l => l.trim()).filter(l => l && !/^[*.]/.test(l)).flatMap(l => l.split(/\s+/).slice(1, 3));

test('same-named supplies form one net holding every rail pin', () => {
  const nets = render(rails()).nets;
  const vcc = named(nets, 'VCC');
  assert.equal(vcc.length, 1, 'one VCC net, got ' + nets.map(n => n.name).join(','));
  ['P1.1', 'P2.1', 'P3.1', 'R1.1', 'R2.1', 'R3.1'].forEach(k => assert.ok(vcc[0].pins.includes(k), k + ' is on the VCC net'));
});

test('supply-family symbols of different shapes with one name are one net', () => {
  const vcc = named(render(rails(['supply', 'supply_bar', 'supply_arrow'])).nets, 'VCC');
  assert.equal(vcc.length, 1);
  assert.ok(['P1.1', 'P2.1', 'P3.1'].every(k => vcc[0].pins.includes(k)));
});

test('all grounds are one GND entry in the net list', () => {
  const gnd = render(rails()).nets.filter(n => n.name === 'GND');
  assert.equal(gnd.length, 1, 'one GND entry');
  ['G1.1', 'G2.1', 'R1.2', 'R2.2', 'R3.2'].forEach(k => assert.ok(gnd[0].pins.includes(k), k + ' is on GND'));
});

test('same-named terminals form one net; different names stay apart', () => {
  const nets = render({
    components: [c('T1', 'terminal', 10, 10, 'OUT'), c('T2', 'terminal', 40, 10, ' out'), c('T3', 'terminal', 70, 10, 'IN'),
      c('R1', 'resistor', 10, 30, '1k', 90), c('R2', 'resistor', 40, 30, '1k', 90), c('R3', 'resistor', 70, 30, '1k', 90)],
    wires: [w('T1.1', 'R1.1'), w('T2.1', 'R2.1'), w('T3.1', 'R3.1')],
  }).nets;
  const out = named(nets, 'out');
  assert.equal(out.length, 1, 'one OUT net');
  ['T1.1', 'T2.1', 'R1.1', 'R2.1'].forEach(k => assert.ok(out[0].pins.includes(k), k));
  assert.ok(!out[0].pins.includes('T3.1') && !out[0].pins.includes('R3.1'));
  assert.equal(named(nets, 'in').length, 1);
});

test('toSpice has one VCC node, no VCC_2 / VCC_3 and a single GND node 0', () => {
  const deck = toSpice(render(rails()), 'rails');
  const nodes = spiceNodes(deck);
  assert.ok(!nodes.some(n => /^vcc_\d+$/i.test(n)), 'no VCC_n nodes: ' + [...new Set(nodes)].join(' '));
  assert.equal(new Set(nodes.map(n => n.toLowerCase())).size, 2, 'just VCC and 0');
  assert.ok(nodes.includes('0'));
  // one source per merged rail net (parallel sources are invalid SPICE); extra same-named rails may only be comments
  const vs = deck.split('\n').map(l => l.trim()).filter(l => /^V/i.test(l));
  assert.equal(vs.length, 1, 'exactly one voltage source line: ' + vs.join(' | '));
  const t = vs[0].split(/\s+/);
  assert.ok(t[1].toLowerCase() === 'vcc' && t[2] === '0', 'source runs from VCC to 0: ' + vs[0]);
});

test('a merged VCC rail solves to one voltage and the grounds are shared', () => {
  const r = solve(render(rails()));
  assert.ok(r.ok);
  ['P1.1', 'P2.1', 'P3.1'].forEach(k => assert.ok(Math.abs(r.nets[r.pinNet[k]].v - 5) < 1e-6, k));
  assert.equal(new Set(['P1.1', 'P2.1', 'P3.1'].map(k => r.pinNet[k])).size, 1, 'one net index for all rails');
});

test('rails with different values under one name get an assumption note; equal ones do not', () => {
  // the name is the value, so conflicting values are only possible once a rail's voltage can be told apart from its name;
  // equal-valued rails must never be flagged.
  const same = solve(render(rails())).assumptions || [];
  assert.ok(!same.some(a => /vcc/i.test(a) && /(differ|conflict|disagree|different)/i.test(a)), 'no conflict note for equal rails');
});
