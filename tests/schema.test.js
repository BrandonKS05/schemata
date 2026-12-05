'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const S = require('../lib/schema');
const { SYSTEM_PROMPT } = require('../lib/prompt');
require('../public/schematic');

const SCHEMAS = {
  RESULT_SCHEMA: S.RESULT_SCHEMA,
  CIRCUIT_SCHEMA: S.CIRCUIT_SCHEMA,
  FIRST_READ_SCHEMA: S.FIRST_READ_SCHEMA,
  DESCRIBE_SCHEMA: S.DESCRIBE_SCHEMA,
  CHAT_SCHEMA: S.CHAT_SCHEMA,
};

// Visit every schema node, descending into object properties and array items.
function walk(node, path, visit) {
  visit(node, path);
  if (node.type === 'object') for (const [k, v] of Object.entries(node.properties)) walk(v, `${path}.${k}`, visit);
  if (node.type === 'array') walk(node.items, `${path}[]`, visit);
}

for (const [name, schema] of Object.entries(SCHEMAS)) {
  test(`${name}: every object lists all its keys as required and forbids extras`, () => {
    let objects = 0;
    walk(schema, name, (node, path) => {
      if (node.type !== 'object') return;
      objects++;
      assert.ok(node.properties && typeof node.properties === 'object', `${path} has properties`);
      assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort(), `${path}: required equals the property keys`);
      assert.strictEqual(node.additionalProperties, false, `${path}: additionalProperties is false`);
    });
    assert.ok(objects >= 1, 'the walk found at least one object');
  });
}

test('COMPONENT_TYPES matches the keys of Schematic.PINS', () => {
  assert.deepEqual([...S.COMPONENT_TYPES].sort(), Object.keys(globalThis.Schematic.PINS).sort());
  assert.equal(new Set(S.COMPONENT_TYPES).size, S.COMPONENT_TYPES.length, 'no duplicates');
});

test('COMPONENT_TYPES matches the allowed types listed in the prompt', () => {
  const m = SYSTEM_PROMPT.match(/Allowed `type` values: ([^\n]+?)\.\n/);
  assert.ok(m, 'the prompt has an "Allowed `type` values:" line');
  const listed = m[1].split(',').map(s => s.trim());
  assert.deepEqual([...listed].sort(), [...S.COMPONENT_TYPES].sort());
});

// The API compiles each schema into a grammar and rejects large ones (schema.js says size is a hard limit).
// RESULT_SCHEMA, the largest, serializes to 2750 characters today; the cap is 1.5x that, so a small addition fits
// but a change that nears the grammar limit (as adding `labels` to `circuit` once did) fails here first.
const SIZE_CAP = 4125;
for (const [name, schema] of Object.entries(SCHEMAS)) {
  test(`${name} stays under the serialized size cap (${SIZE_CAP} characters)`, () => {
    const n = JSON.stringify(schema).length;
    assert.ok(n < SIZE_CAP, `${name} is ${n} characters, over the cap of ${SIZE_CAP}`);
  });
}
