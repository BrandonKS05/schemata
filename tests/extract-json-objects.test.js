// extractJson picks the right object from a malformed or multi-object reply (#353). Canned replies, no API.
// The top-level object that has kind or circuit is preferred over an earlier one without; an object nested inside an unclosed outer one is
// never returned (null, which takes the existing error path). Optional NaN/Infinity-as-null is not asserted.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { extractJson } = require('../lib/normalize');

test('"{"a":1} and also {"kind":"schematic"}" returns the object with kind (#353)', () => {
  assert.deepEqual(extractJson('{"a":1} and also {"kind":"schematic"}'), { kind: 'schematic' });
  assert.deepEqual(extractJson('Here: {"note":"x"} then {"circuit":{"components":[],"wires":[]}}'), { circuit: { components: [], wires: [] } });
  assert.deepEqual(extractJson('```json\n{"x":2}\n```\n```json\n{"kind":"board","title":"t"}\n```'), { kind: 'board', title: 't' });
});

test('an unclosed outer reply gives null, never an object nested inside it (#353)', () => {
  assert.equal(extractJson('{"kind":"schematic","circuit":{"components":[{"id":"R1","type":"resistor","value":"1k"}'), null);
  assert.equal(extractJson('{"kind":"schematic","circuit":{"components":[{"id":"R1","type":"resistor"},{"id":"R2","type":"resistor"}],"wires":['), null);
  assert.equal(extractJson('Sure! {"kind":"schematic","circuit":{"components":[{"id":"R1"}]'), null);
});

test('guards: one object, prose around it, an object with both kind and circuit, and two with kind (first wins) are unchanged (#247, #353)', () => {
  const GOOD = '{"kind":"schematic","title":"t","circuit":{"components":[{"id":"R1","type":"resistor","value":"1k"}],"wires":[]}}';
  assert.deepEqual(extractJson('Here is {the} result:\n' + GOOD + '\nNote: {done}'), JSON.parse(GOOD));
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('prose {"a":1} more'), { a: 1 });
  assert.deepEqual(extractJson('{"kind":"board"} {"kind":"resistor"}'), { kind: 'board' });
  assert.equal(extractJson('no json here'), null);
});
