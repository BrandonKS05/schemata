'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const analyze = require('../api/analyze.js');

// The helpers are exported as `module.exports.__test`; until they are, every test below fails here.
const helpers = () => {
  assert.ok(analyze.__test, 'api/analyze.js must export { JsonArrayTap, JsonStringTap, extractJson, parseImage } as module.exports.__test');
  return analyze.__test;
};

// A first-read reply in the shape of FIRST_READ_SCHEMA; the roles carry the characters that trip a naive reader.
const REPLY = {
  circuit: {
    components: [
      { id: 'V1', type: 'battery', value: '9 V', rotation: 90, px: 0.1, py: 0.5, role: 'supply', unclear: '' },
      { id: 'R1', type: 'resistor', value: '1 kΩ', rotation: 0, px: 0.4, py: 0.3, role: 'closes the loop } then ] ends', unclear: '' },
      { id: 'R2', type: 'resistor', value: '4k7', rotation: 0, px: 0.6, py: 0.3, role: 'the "components" key word and a \\"quoted\\" bit', unclear: 'looks like 4k7 or 4k1' },
      { id: 'C1', type: 'capacitor', value: '100 nF', rotation: 0, px: 0.8, py: 0.6, role: 'line one\nline two, café', unclear: '' },
    ],
    wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'C1.1' }],
    labels: ['Vin'],
  },
  kind: 'schematic',
  title: 'RC filter',
  confidence: 0.9,
};
const TEXT = JSON.stringify(REPLY);

const chunked = (text, size) => { const a = []; for (let i = 0; i < text.length; i += size) a.push(text.slice(i, i + size)); return a; };
const feedAll = (tap, chunks) => chunks.flatMap((c) => { const r = tap.feed(c); return Array.isArray(r) ? r : [r]; });

test('JsonArrayTap gives the same parts as JSON.parse, fed whole, in halves and one character at a time', () => {
  const { JsonArrayTap } = helpers();
  const half = Math.ceil(TEXT.length / 2);
  for (const chunks of [[TEXT], [TEXT.slice(0, half), TEXT.slice(half)], chunked(TEXT, 1), chunked(TEXT, 7)]) {
    const parts = feedAll(new JsonArrayTap('components'), chunks);
    assert.deepEqual(parts, REPLY.circuit.components);
  }
});

test('JsonArrayTap does not cut a part short at } ] "components" or \\" inside a role', () => {
  const { JsonArrayTap } = helpers();
  const parts = feedAll(new JsonArrayTap('components'), chunked(TEXT, 1));
  assert.equal(parts.length, 4);
  assert.equal(parts[1].role, 'closes the loop } then ] ends');
  assert.equal(parts[2].role, REPLY.circuit.components[2].role);
});

test('JsonArrayTap reads the wires array too, and ignores a key word that is only inside a string', () => {
  const { JsonArrayTap } = helpers();
  const text = JSON.stringify({ note: 'the "wires" are drawn later', circuit: { wires: [{ from: 'A.1', to: 'B.1' }] } });
  assert.deepEqual(feedAll(new JsonArrayTap('wires'), chunked(text, 1)), [{ from: 'A.1', to: 'B.1' }]);
});

test('JsonStringTap decodes \\n and \\u00e9', () => {
  const { JsonStringTap } = helpers();
  const tap = new JsonStringTap('description');
  feedAll(tap, ['{"description": "line one\\nline two caf\\u00e9"}']);
  assert.equal(tap.text, 'line one\nline two café');
});

test('JsonStringTap decodes escapes split across feeds, one character at a time', () => {
  const { JsonStringTap } = helpers();
  const wire = '{"description": "a\\nb \\u00e9 \\"q\\" end", "question": ""}';
  const tap = new JsonStringTap('description');
  const pieces = feedAll(tap, chunked(wire, 1));
  assert.equal(pieces.join(''), 'a\nb é "q" end');
  assert.equal(tap.text, 'a\nb é "q" end');
  const split = new JsonStringTap('description');
  feedAll(split, ['{"description": "x\\', 'ny \\u00', 'e9z"}']);
  assert.equal(split.text, 'x\ny éz');
});

test('JsonStringTap stops at the closing quote and ignores the key word inside another string', () => {
  const { JsonStringTap } = helpers();
  const tap = new JsonStringTap('answer');
  feedAll(tap, chunked('{"question": "what is the \\"answer\\"?", "answer": "42"}', 3));
  assert.equal(tap.text, '42');
});

test('extractJson handles plain JSON, code fences and surrounding prose', () => {
  const { extractJson } = helpers();
  assert.deepEqual(extractJson(TEXT), REPLY);
  assert.deepEqual(extractJson('```json\n' + TEXT + '\n```'), REPLY);
  assert.deepEqual(extractJson('Here is the circuit you asked for:\n' + TEXT + '\nHope that helps.'), REPLY);
});

test('extractJson returns null on garbage', () => {
  const { extractJson } = helpers();
  assert.equal(extractJson('no json here'), null);
  assert.equal(extractJson('{ not json at all }'), null);
  assert.equal(extractJson('} backwards {'), null);
  assert.equal(extractJson(''), null);
});

test('parseImage accepts png, jpeg, webp and gif data URLs', () => {
  const { parseImage } = helpers();
  for (const t of ['png', 'jpeg', 'webp', 'gif']) {
    assert.deepEqual(parseImage(`data:image/${t};base64,QUJD\nREVG`), { media_type: `image/${t}`, data: 'QUJDREVG' });
  }
});

test('parseImage rejects svg and non-strings', () => {
  const { parseImage } = helpers();
  assert.equal(parseImage('data:image/svg+xml;base64,QUJD'), null);
  assert.equal(parseImage('data:text/html;base64,QUJD'), null);
  assert.equal(parseImage('not a data url'), null);
  for (const v of [null, undefined, 42, {}, ['data:image/png;base64,QUJD']]) assert.equal(parseImage(v), null);
});
