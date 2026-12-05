// extractJson reads the JSON object out of a text reply that has prose, code fences or small slips around it (#247).
// Assumed: it returns the first balanced top-level {...} that parses (after removing trailing commas outside strings), or null.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { extractJson } = require('../lib/normalize');

const GOOD = '{"kind":"schematic","title":"t","circuit":{"components":[{"id":"R1","type":"resistor","value":"1k"}],"wires":[]}}';
const parsed = JSON.parse(GOOD);

test('braces in prose before the object are skipped (#247)', () => {
  assert.deepEqual(extractJson('Here is {the} result:\n' + GOOD), parsed);
  assert.deepEqual(extractJson('Using the {1k} and {2k} parts: ' + GOOD), parsed);
});

test('braces in prose after the object are ignored (#247)', () => {
  assert.deepEqual(extractJson(GOOD + '\nNote: {done}'), parsed);
  assert.deepEqual(extractJson(GOOD + '\n\nLet me know if {anything} is unclear {really}.'), parsed);
});

test('braces on both sides at once (#247)', () => {
  assert.deepEqual(extractJson('Sure {here} you go:\n```json\n' + GOOD + '\n```\nThat is {all}.'), parsed);
});

test('trailing commas before } or ] are removed (#247)', () => {
  assert.deepEqual(extractJson(GOOD.replace('"wires":[]', '"wires":[],')), parsed);
  assert.deepEqual(extractJson(GOOD.replace('}}', '},}')), parsed);
  assert.deepEqual(extractJson('{"a":[1,2,],"b":{"c":1,},}'), { a: [1, 2], b: { c: 1 } });
  assert.deepEqual(extractJson('{"a":[1,2 , \n ],\n}'), { a: [1, 2] });
});

test('a comma-brace inside a string value is left alone (#247)', () => {
  assert.deepEqual(extractJson('{"a":"x,}","b":[1,],}'), { a: 'x,}', b: [1] });
  assert.deepEqual(extractJson('{"a":"keep ,] this"}'), { a: 'keep ,] this' });
});

test('a brace inside a string value does not end or start the object (#247)', () => {
  assert.deepEqual(extractJson('Result: {"a":"}{ not the end","b":2} done'), { a: '}{ not the end', b: 2 });
  assert.deepEqual(extractJson('{"note":"a { b","x":1}\nthen {junk}'), { note: 'a { b', x: 1 });
});

test('an escaped quote in a string does not end the string (#247)', () => {
  assert.deepEqual(extractJson('pre {"a":"say \\"}\\" now","b":1} post {x}'), { a: 'say "}" now', b: 1 });
  assert.deepEqual(extractJson('{"p":"back\\\\","q":"}"} tail {z}'), { p: 'back\\', q: '}' });
});

test('the first top-level object that parses wins (#247)', () => {
  assert.deepEqual(extractJson('{not json} {"ok":true}'), { ok: true });
  assert.deepEqual(extractJson('{"a":1} {"b":2}'), { a: 1 });
  assert.deepEqual(extractJson('{} then {"a":1}'), {});
});

test('a nested object is not mistaken for a top-level one (#247)', () => {
  assert.deepEqual(extractJson('x {"a":{"b":{"c":1}},"d":2} y {z}'), { a: { b: { c: 1 } }, d: 2 });
});

test('code fences still work (#247 guard)', () => {
  assert.deepEqual(extractJson('```json\n' + GOOD + '\n```'), parsed);
  assert.deepEqual(extractJson('```\n' + GOOD + '\n```'), parsed);
  assert.deepEqual(extractJson('Here you go:\n```json\n' + GOOD + '\n```'), parsed);
});

test('plain JSON, whitespace around it and prose around it still work (#247 guard)', () => {
  assert.deepEqual(extractJson(GOOD), parsed);
  assert.deepEqual(extractJson('  \n' + GOOD + '\n  '), parsed);
  assert.deepEqual(extractJson('Here is the result: ' + GOOD + ' Hope that helps.'), parsed);
  assert.deepEqual(extractJson('{"a":1,"b":[1,2,3],"c":{"d":null}}'), { a: 1, b: [1, 2, 3], c: { d: null } });
});

test('no object, or none that parses, gives null (#247 guard)', () => {
  assert.equal(extractJson(''), null);
  assert.equal(extractJson('no braces here'), null);
  assert.equal(extractJson('{nope}'), null);
  assert.equal(extractJson('{"a":1'), null);
  assert.equal(extractJson('} {'), null);
});
