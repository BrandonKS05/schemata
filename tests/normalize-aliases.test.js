// normalize() accepts the alias shapes models commonly use for wires and components, and counts what it still cannot read (#354).
// Canned model output through normalize(); no API.
// Wires: {source,target}, {start,end}, ["R1.1","R1.2"], {from:{part:"R1",pin:1},to:{part:"C1",pin:2}} -> {from:"R1.1", to:"C1.2"}.
// Components: {ref|name, part|kind} for id and type, and an object map {R1:{type,value}} -> id R1.
// Unreadable wires are counted in analysis.warnings as "<N> wires in the reply could not be read" (N exact; "1 wire ... could not be read"
// is accepted for one). The wording around the count is assumed from the issue.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');

const wires = (list) => normalize({ kind: 'schematic', circuit: { components: [], wires: list } });
const ends = (n) => n.circuit.wires.map((w) => [w.from, w.to]);
const comps = (c) => normalize({ kind: 'schematic', circuit: { components: c, wires: [] } }).circuit.components;

test('wire aliases: source/target, start/end, a pair, and part+pin objects (#354)', () => {
  assert.deepEqual(ends(wires([{ source: 'R1.1', target: 'R1.2' }])), [['R1.1', 'R1.2']]);
  assert.deepEqual(ends(wires([{ start: 'V1.1', end: 'R1.1' }])), [['V1.1', 'R1.1']]);
  assert.deepEqual(ends(wires([['R1.1', 'R1.2']])), [['R1.1', 'R1.2']]);
  assert.deepEqual(ends(wires([{ from: { part: 'R1', pin: 1 }, to: { part: 'C1', pin: 2 } }])), [['R1.1', 'C1.2']]);
  assert.deepEqual(ends(wires([{ from: 'A.1', to: 'B.1' }, { source: 'B.2', target: 'C.1' }])), [['A.1', 'B.1'], ['B.2', 'C.1']]);
});

test('component aliases: ref/name with part/kind, and an object map keyed by id (#354)', () => {
  const a = comps([{ ref: 'R1', part: 'resistor', value: '1k' }, { name: 'C1', kind: 'capacitor', value: '1u' }]);
  assert.deepEqual(a.map((c) => [c.id, c.type, c.value]), [['R1', 'resistor', '1k'], ['C1', 'capacitor', '1u']]);
  const m = normalize({ kind: 'schematic', circuit: { components: { R1: { type: 'resistor', value: '2k' }, V1: { type: 'battery', value: '5V' } }, wires: [] } }).circuit.components;
  assert.deepEqual(m.map((c) => [c.id, c.type, c.value]), [['R1', 'resistor', '2k'], ['V1', 'battery', '5V']]);
});

test('wires still unreadable are counted in analysis.warnings (#354)', () => {
  const n = wires([{ from: 'R1.1', to: 'R1.2' }, { foo: 1 }, 'R1.1-R1.2', null, { source: 'R1.1' }]);
  assert.equal(n.circuit.wires.length, 1);
  assert.ok(n.analysis.warnings.some((s) => /\b4 wires in the reply could not be read/.test(s)), JSON.stringify(n.analysis.warnings));
  assert.ok(wires([{ nope: 1 }]).analysis.warnings.some((s) => /\b1 wires? in the reply could not be read/.test(s)));
});

test('guards: documented shapes are unchanged and add no warning (#354)', () => {
  const n = wires([{ from: 'R1.1', to: 'R1.2', via: [] }]);
  assert.deepEqual(ends(n), [['R1.1', 'R1.2']]);
  assert.deepEqual(n.analysis.warnings, []);
  const c = comps([{ id: 'R1', type: 'resistor', value: '1k' }]);
  assert.deepEqual(c.map((x) => [x.id, x.type, x.value]), [['R1', 'resistor', '1k']]);
});
