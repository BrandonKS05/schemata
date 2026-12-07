// normalize() must not crash or silently mis-read odd input (#352): long ids/types/values are capped before any regex, kind is matched
// case-insensitively, a numeric-string confidence is read, a non-string non-number value becomes '' with an unclear note, and no shape throws.
// Assumed caps: id 64, type 64, value 200 characters; a cut part gets an `unclear` note on the component (a non-empty string). Canned model
// output goes through normalize() as the scan does; no API.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');

const part = (o) => normalize({ kind: 'schematic', circuit: { components: [Object.assign({ id: 'R1', type: 'resistor', value: '1k' }, o)], wires: [] } }).circuit.components;

test('a 100,000-character id does not throw; the id is capped at 64 with an unclear note (#352)', () => {
  const long = 'R'.repeat(100000);
  let comps;
  assert.doesNotThrow(() => { comps = part({ id: long, value: long + ' 10k' }); });
  assert.equal(comps.length, 1);
  assert.ok(comps[0].id.length <= 64, 'id length ' + comps[0].id.length);
  assert.ok(typeof comps[0].unclear === 'string' && comps[0].unclear.length > 0, 'unclear note');
});

test('long types and values are capped at 64 and 200 with a note (#352)', () => {
  const [a] = part({ type: 'x'.repeat(5000) });
  assert.ok(a.type.length <= 64, 'type ' + a.type.length);
  assert.ok(a.unclear, 'note for the cut type');
  const [b] = part({ value: '9'.repeat(50000) });
  assert.ok(b.value.length <= 200, 'value ' + b.value.length);
  assert.ok(b.unclear, 'note for the cut value');
});

test('ordinary ids, types and values are untouched, with no note (#352)', () => {
  const [a] = part({ id: 'R' + '1'.repeat(30), type: 'resistor', value: '4.7k' });
  assert.equal(a.id, 'R' + '1'.repeat(30));
  assert.equal(a.value, '4.7k');
  assert.equal(a.unclear, undefined);
});

test('kind is matched ignoring case (#352)', () => {
  for (const [k, want] of [['Schematic', 'schematic'], ['SCHEMATIC', 'schematic'], ['Board', 'board']]) assert.equal(normalize({ kind: k }).kind, want, k);
  assert.equal(normalize({ kind: 'photo' }).kind, 'unclear');
});

test('a numeric-string confidence is read and clamped (#352)', () => {
  assert.equal(normalize({ confidence: '0.9' }).confidence, 0.9);
  assert.equal(normalize({ confidence: ' 0.4 ' }).confidence, 0.4);
  assert.equal(normalize({ confidence: '7' }).confidence, 1);
  assert.equal(normalize({ confidence: 'high' }).confidence, 0);
  assert.equal(normalize({ confidence: '' }).confidence, 0);
});

test('a value that is neither a string nor a number becomes "" with an unclear note (#352)', () => {
  for (const v of [{ v: '1k' }, ['1k'], true]) {
    const [c] = part({ value: v });
    assert.equal(c.value, '', JSON.stringify(v));
    assert.ok(typeof c.unclear === 'string' && c.unclear.length > 0, 'note for ' + JSON.stringify(v));
  }
  assert.equal(part({ value: 4700 })[0].value, '4700', 'a number is still read');
});

test('no input shape throws, and each is quick (#352)', () => {
  const big = 'x'.repeat(200000), deep = (n) => { let o = {}; for (let i = 0; i < n; i++) o = { a: o }; return o; };
  const shapes = [
    undefined, null, 0, NaN, 'text', big, [], [[]], { circuit: null }, { circuit: big }, { circuit: [] }, { circuit: { components: big } },
    { circuit: { components: { R1: { type: 'resistor' } } } }, { circuit: { components: [null, 1, 'R1', [], { id: null }, { id: 7 }, { id: {} }, { id: [] }] } },
    { circuit: { components: [{ id: big, type: big, value: big }] } }, { circuit: { components: [{ id: 'R1', type: {}, value: {} }, { id: 'R1', type: [], value: [] }] } },
    { circuit: { wires: [null, 1, 'x', [], { from: big, to: big }, { from: {}, to: [] }] } }, { circuit: { labels: [null, 'x', big] } },
    { parts: [null, 1, big, { ref: big, name: {}, value: [] }] }, { analysis: { facts: [null, big, { label: {} }], nodes: [null, { pins: big }], warnings: [1, null, {}] } },
    { title: big, summary: big, kind: big, confidence: big }, { title: {}, summary: [], kind: {}, confidence: {} }, { resistor: big, board: big },
    { circuit: { components: [{ id: 'R' + ' '.repeat(100000) + '1', value: 'R ' + ' '.repeat(100000) + '1k' }] } }, deep(2000),
  ];
  // timed on the perf helper (#392): one wall-clock sample with no warm-up failed at load ~100; each shape takes under
  // 0.5 ms on the reference machine, so 50 ms still catches a pathological pass
  const { budget } = require('./helpers/perf');
  shapes.forEach((s, i) => {
    assert.doesNotThrow(() => normalize(s), 'shape #' + i);
    budget(() => normalize(s), 50, { runs: 5, warm: 1, what: 'shape #' + i });
  });
});
