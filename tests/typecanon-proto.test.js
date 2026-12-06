'use strict';

// Part types and pin names that are also Object.prototype members (review of #203; core's tests, test-writer's are in
// tests/typecanon.test.js): they are unknown, never taken as a known part or pin, and nothing throws.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
require('../public/scanmath');
const { render, canonType } = globalThis.Schematic;
const ScanMath = globalThis.ScanMath || require('../public/scanmath');

const PROTO = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'isPrototypeOf'];
const comp = (id, type, value = '') => ({ id, type, value, x: 20, y: 20, rotation: 0, notes: '' });
const R1 = { id: 'R1', type: 'resistor', value: '1k', x: 50, y: 20, rotation: 0, notes: '' };

test('a type named like an Object.prototype member is "other", with its text as the value', () => {
  for (const t of PROTO) {
    assert.equal(canonType(t), t, t + ' is not turned into a known type');
    const r = render({ components: [comp('X1', t), R1], wires: [], labels: [] });
    const x = r.parts.find(p => p.id === 'X1');
    assert.equal(x.type, 'other', t);
    assert.equal(x.value, t, t);
  }
});

// #328 supersedes "its wires are reported as unknown pins": such a type is a box part that takes any pin name, so the wire is kept; what
// still matters is that nothing throws and that a pin or type named like a prototype member is not mistaken for a known one or polluting
test('such a type goes through normalize and render without throwing, its wire is kept on the box and it is reported as unsupported once (#328)', () => {
  for (const t of PROTO) {
    const n = normalize({ circuit: { components: [comp('X1', t), R1], wires: [{ from: 'X1.b', to: 'R1.1', via: [] }], labels: [] } }).circuit;
    const r = render(n);
    assert.equal(r.wireCount, 1, t + ': ' + JSON.stringify(r.problems));
    assert.ok(!r.problems.some(p => /unknown pin/.test(p)), t + ': ' + JSON.stringify(r.problems));
    assert.equal(r.problems.filter(p => p === 'unsupported part: ' + t).length, 1, t + ': ' + JSON.stringify(r.problems));
  }
});

test('a box part takes prototype-like pin names without throwing or polluting anything (#328)', () => {
  for (const pin of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const r = render({ components: [comp('X1', 'ne555'), R1], wires: [{ from: 'X1.' + pin, to: 'R1.1', via: [] }], labels: [] });
    assert.equal(r.wireCount, 1, pin + ': ' + JSON.stringify(r.problems));
    assert.equal(({}).polluted, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, 'b'), false);
  }
});

test('a pin named like an Object.prototype member is unknown, not a pin', () => {
  for (const pin of PROTO) {
    const r = render({ components: [comp('Q1', 'npn'), R1], wires: [{ from: 'Q1.' + pin, to: 'R1.1', via: [] }], labels: [] });
    assert.equal(r.wireCount, 0, pin);
    assert.equal(r.problems.length, 1, pin + ': ' + JSON.stringify(r.problems));
  }
});

test('the value and open-pin checks do not trip on such a type', () => {
  for (const t of PROTO) {
    assert.equal(ScanMath.valueNote(t, '10k'), '', t);
    assert.deepEqual(ScanMath.openPins([comp('X1', t)], [], globalThis.Schematic.PINS), [], t + ': an unknown type has no pins to be open');
  }
});

// ---- round 2: ids and values used as map keys (part ids, net-label names, a caller's toggles) ----
require('../public/simulate');
const { solve, toSpice } = globalThis.Simulate;
const loop = (extra = [], wires = []) => ({
  components: [comp('V1', 'battery', '9 V'), R1, comp('G1', 'ground')].concat(extra),
  wires: [{ from: 'V1.1', to: 'R1.1', via: [] }, { from: 'R1.2', to: 'G1.1', via: [] }, { from: 'V1.2', to: 'G1.1', via: [] }].concat(wires),
  labels: [],
});
const all = (circuit, opts) => { const d = render(circuit); return { d, r: solve(d, opts), deck: toSpice(d, 'T', opts) }; };

test('a wire end naming a missing part called like a prototype member is skipped, in render, solve and toSpice', () => {
  for (const name of PROTO) {
    const { d, r } = all(loop([], [{ from: name + '.1', to: 'R1.1', via: [] }, { from: 'R1.1', to: name, via: [] }]));
    assert.equal(d.wireCount, 3, name);
    assert.equal(d.problems.filter(p => /skipped: unknown pin/.test(p)).length, 2, name + ': ' + JSON.stringify(d.problems));
    assert.ok(r.ok, name);
  }
});

test('a part whose id is a prototype member is an ordinary part', () => {
  for (const name of PROTO) {
    const c = loop();
    c.components[1] = Object.assign({}, R1, { id: name });
    c.wires = [{ from: 'V1.1', to: name + '.1', via: [] }, { from: name + '.2', to: 'G1.1', via: [] }, { from: 'V1.2', to: 'G1.1', via: [] }];
    const { d, r, deck } = all(c);
    assert.deepEqual(d.problems, [], name);
    assert.equal(d.wireCount, 3, name);
    assert.ok(Math.abs(Math.abs(r.parts[name].i) - 9e-3) < 1e-6, name + ': 9 V across 1 k');
    assert.match(deck, /^R\S+ /m, name);
  }
});

test('net labels and supplies whose value is a prototype member join by name and do not throw', () => {
  for (const name of PROTO) {
    const c = loop([comp('N1', 'node', name), comp('N2', 'node', name), comp('R2', 'resistor', '1k')],
      [{ from: 'R1.1', to: 'N1.1', via: [] }, { from: 'N2.1', to: 'R2.1', via: [] }, { from: 'R2.2', to: 'G1.1', via: [] }]);
    const { d, r } = all(c);
    assert.deepEqual(d.problems, [], name);
    assert.equal(r.pinNet['N1.1'], r.pinNet['N2.1'], name + ': the two labels are one net');
    assert.ok(Math.abs(Math.abs(r.parts.R2.i) - 9e-3) < 1e-6, name + ': R2 is across the source through the label');
  }
});

test('a switch or pot whose id is a prototype member reads no inherited toggle or wiper position', () => {
  for (const name of PROTO) {
    const c = loop([Object.assign(comp(name, 'switch'), { x: 30 })]);
    c.wires = [{ from: 'V1.1', to: name + '.1', via: [] }, { from: name + '.2', to: 'R1.1', via: [] }, { from: 'R1.2', to: 'G1.1', via: [] }, { from: 'V1.2', to: 'G1.1', via: [] }];
    const { r } = all(c, { switches: {}, wipers: {} });
    assert.ok(Math.abs(Math.abs(r.parts.R1.i) - 9e-3) < 1e-6, name + ': a switch with no toggle starts closed');
    const { r: opened } = all(c, { switches: { [name]: true } });
    assert.ok(Math.abs(opened.parts.R1.i) < 1e-9, name + ': its own toggle still opens it');
  }
});
