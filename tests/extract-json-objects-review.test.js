'use strict';

// Review of #362 (#353; core's tests, test-writer's are in tests/extract-json-objects.test.js): a complete object that is not the
// answer, followed by the answer cut short, gives null, never the earlier object.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { extractJson } = require('../lib/normalize');

test('a non-answer object then an unclosed answer gives null, not the non-answer', () => {
  assert.equal(extractJson('{"a":1} and then {"kind":"schematic","circuit":{"components":[{"id":"R1"}'), null);
  assert.equal(extractJson('note {"x":2}\n{"kind":"board","title":"t"'), null);
  assert.equal(extractJson('{"a":1} {"b":2} {"circuit":{"components":['), null);
});

test('an answer before an unclosed object is still returned; a non-answer with nothing unclosed is still returned', () => {
  assert.deepEqual(extractJson('{"kind":"schematic"} then {"a":'), { kind: 'schematic' });
  assert.deepEqual(extractJson('{"a":1} then {see below'), { a: 1 });
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
});
