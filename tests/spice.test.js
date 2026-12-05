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
