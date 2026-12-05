'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render } = globalThis.Schematic;
const { toSpice } = globalThis.Simulate;

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });

// Split a deck into element lines (not comments, not directives) and directive lines.
const parse = (deck) => {
  const lines = deck.split('\n').map(l => l.trim()).filter(l => l !== '');
  const elements = lines.filter(l => !l.startsWith('*') && !l.startsWith('.')).map(l => l.split(/\s+/));
  return { lines, elements, directives: lines.filter(l => l.startsWith('.')) };
};
const hasDcPathToZero = (elements) => {
  const parent = {};
  const find = (k) => { parent[k] = parent[k] || k; while (parent[k] !== k) k = parent[k]; return k; };
  elements.forEach(t => {
    // nodes are the tokens after the name; ignore the value/model tail
    const nodes = t.slice(1, t[0][0].toUpperCase() === 'Q' ? 4 : 3);
    nodes.forEach(n => find(n));
    for (let i = 1; i < nodes.length; i++) parent[find(nodes[i])] = find(nodes[0]);
  });
  const nodes = [...new Set(elements.flatMap(t => t.slice(1, t[0][0].toUpperCase() === 'Q' ? 4 : 3)))];
  return nodes.every(n => find(n) === find('0'));
};

const batteryAndResistor = () => ({
  components: [c('V1', 'battery', 10, 30, '5 V', 90), c('R1', 'resistor', 30, 10, '1k')],
  wires: [w('V1.1', 'R1.1'), w('V1.2', 'R1.2')],
});

test('element names are unique ignoring case ("R1" and "1" both become R1)', () => {
  const deck = toSpice(render({
    components: [c('V1', 'battery', 10, 30, '5 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('1', 'resistor', 50, 30, '2k', 90), c('r1', 'resistor', 70, 30, '3k', 90), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', '1.1'), w('1.2', 'r1.1'), w('r1.2', 'G.1'), w('V1.2', 'G.1')],
  }), 'dupes');
  const names = parse(deck).elements.map(t => t[0].toLowerCase());
  assert.equal(names.length, 4);
  assert.equal(new Set(names).size, names.length, 'duplicate element names: ' + names.join(' '));
  assert.ok(names.some(n => /^r1_\d+$/.test(n)), 'later duplicates get a _2/_3 suffix');
});

test('newlines in the title become spaces and cannot inject lines', () => {
  const title = 'Fig 1\nR9 a b 1\n.end\r\n.op';
  const deck = toSpice(render(batteryAndResistor()), title);
  const { lines, elements } = parse(deck);
  assert.ok(!elements.some(t => t[0].toUpperCase() === 'R9'), 'injected R9 line');
  const ends = lines.filter(l => l.toLowerCase() === '.end');
  assert.equal(ends.length, 1, 'exactly one .end');
  assert.equal(lines[lines.length - 1].toLowerCase(), '.end', '.end is last');
  assert.ok(deck.split('\n')[0].startsWith('*'), 'title stays a comment');
  assert.ok(/Fig 1 R9 a b 1 \.end/.test(deck.split('\n')[0]), 'newlines became spaces: ' + deck.split('\n')[0]);
  elements.forEach(t => assert.match(t[0], /^[RCLVIDQMX]/i, 'real element: ' + t.join(' ')));
});

test('without a ground symbol the reference net is node 0 and every node has a DC path to it', () => {
  const deck = toSpice(render(batteryAndResistor()), 'no ground');
  const { elements } = parse(deck);
  assert.equal(elements.length, 2);
  assert.ok(elements.some(t => t.slice(1, 3).includes('0')), 'node 0 appears: ' + deck);
  assert.ok(hasDcPathToZero(elements), 'every net reaches 0');
  assert.match(deck, /^\* Assumed:/m, 'the Assumed: comment stays');
});

test('the two nodes are the reference (0) and one normally named net, never an unused empty GND', () => {
  const nodes = parse(toSpice(render(batteryAndResistor()))).elements.flatMap(t => t.slice(1, 3));
  assert.equal(new Set(nodes).size, 2, 'two distinct nodes: ' + nodes.join(' '));
  assert.ok(nodes.includes('0'));
});

test('a circuit with a ground symbol still ties ground to 0', () => {
  const deck = toSpice(render({
    components: [c('V1', 'battery', 10, 30, '5 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 30, 50)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')],
  }));
  const { elements } = parse(deck);
  assert.ok(hasDcPathToZero(elements));
  assert.ok(elements.some(t => t.slice(1, 3).includes('0')));
});

// ---- op-amp supply pins limit the output in the exported deck (#142) ----
const opamp = (rails) => ({
  components: [c('V1', 'voltage_source', 10, 40, '1 V', 90), c('U1', 'opamp', 40, 30), c('G1', 'ground', 10, 56), c('G2', 'ground', 24, 30)]
    .concat(rails.includes('vp') ? [c('VP', 'supply', 40, 18, '+12 V')] : [], rails.includes('vn') ? [c('VN', 'supply', 40, 42, '-12 V', 180)] : []),
  wires: [w('V1.1', 'U1.inp'), w('V1.2', 'G1.1'), w('U1.inn', 'G2.1')]
    .concat(rails.includes('vp') ? [w('VP.1', 'U1.vp')] : [], rails.includes('vn') ? [w('VN.1', 'U1.vn')] : []),
});
const deckOf = (rails) => toSpice(render(opamp(rails)), 'T');
const nodeOf = (deck, name) => new RegExp('^' + name + ' (\\S+) 0 DC', 'm').exec(deck)[1];
const subOf = (deck) => deck.slice(deck.indexOf('.subckt'), deck.indexOf('.ends'));

test('with neither supply pin wired the op-amp deck is exactly as before', () => {
  const deck = deckOf([]);
  assert.equal(deck, [
    '* T', '* Netlist exported by Schemata from a hand-drawn schematic', '',
    'V1 N1 0 DC 1', 'XU1 N1 0 N2 IDEAL_OPAMP', '',
    '.subckt IDEAL_OPAMP inp inn out', 'E1 out 0 inp inn 1e6', '.ends IDEAL_OPAMP', '',
    '.op', '.end', '',
  ].join('\n'));
});

test('with both supply pins wired the X line passes both rail nodes', () => {
  const deck = deckOf(['vp', 'vn']);
  const x = deck.split('\n').find(l => /^XU1 /.test(l)).split(/\s+/);
  const vp = nodeOf(deck, 'VP'), vn = nodeOf(deck, 'VN');
  assert.ok(x.includes(vp), 'the + rail node ' + vp + ' is on the X line: ' + x);
  assert.ok(x.includes(vn), 'the - rail node ' + vn + ' is on the X line: ' + x);
  assert.equal(x.length, 1 + 5 + 1, 'name, five nodes, subckt name');
});

test('the subcircuit limits the output to the rails', () => {
  const sub = subOf(deckOf(['vp', 'vn']));
  assert.match(sub, /V\s*=\s*min\(\s*max\(/, 'a clamp on both sides: ' + sub);
  assert.match(sub, /1e6/);
  assert.match(sub, /V\(vp\)/);
  assert.match(sub, /V\(vn\)/);
  // the subckt header lists the extra ports, and the X line has as many nodes as the header has ports
  const header = sub.split('\n')[0].trim().split(/\s+/);
  assert.equal(header.length, 1 + 1 + 5, '.subckt, name, five ports: ' + header);
  assert.ok(header.includes('vp') && header.includes('vn'));
});

test('one supply pin wired clamps only that side', () => {
  const vnOnly = deckOf(['vn']), vpOnly = deckOf(['vp']);
  assert.match(subOf(vnOnly), /max\(/);
  assert.doesNotMatch(subOf(vnOnly), /min\(/);
  assert.match(subOf(vnOnly), /V\(vn\)/);
  assert.doesNotMatch(subOf(vnOnly), /V\(vp\)/);
  assert.match(subOf(vpOnly), /min\(/);
  assert.doesNotMatch(subOf(vpOnly), /max\(/);
  assert.match(subOf(vpOnly), /V\(vp\)/);
  assert.doesNotMatch(subOf(vpOnly), /V\(vn\)/);
  const x = vnOnly.split('\n').find(l => /^XU1 /.test(l)).split(/\s+/);
  assert.ok(x.includes(nodeOf(vnOnly, 'VN')));
});

test('a comment line names the op-amp and the rails it uses', () => {
  const deck = deckOf(['vp', 'vn']);
  const line = deck.split('\n').find(l => /^\*/.test(l) && /U1/.test(l) && /rail/i.test(l));
  assert.ok(line, 'a comment naming U1 and its rails');
  assert.ok(line.includes(nodeOf(deck, 'VP')) && line.includes(nodeOf(deck, 'VN')), line);
  assert.equal(deckOf([]).split('\n').filter(l => /rail/i.test(l)).length, 0, 'no such comment without rails');
});

test('the deck still has the usual parts around an op-amp with rails', () => {
  const deck = deckOf(['vp', 'vn']);
  assert.match(deck, /^V1 \S+ 0 DC 1$/m);
  assert.match(deck, /^\.op$/m);
  assert.match(deck, /^\.end$/m);
  assert.match(deck, /^VP \S+ 0 DC 12$/m);
  assert.match(deck, /^VN \S+ 0 DC -12$/m);
});
