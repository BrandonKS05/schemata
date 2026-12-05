'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize, deriveTitle, extractJson, parseImage, readBody } = require('../lib/normalize');

// ---- normalize: defaults, clamping, empty resistor/board ----

test('normalize fills every field with a default when given nothing usable', () => {
  for (const input of [undefined, null, 'text', 42, {}]) {
    const n = normalize(input);
    assert.equal(n.kind, 'unclear');
    assert.equal(n.title, 'Untitled scan');
    assert.equal(n.summary, '');
    assert.equal(n.confidence, 0);
    assert.deepEqual(n.circuit, { components: [], wires: [], labels: [] });
    assert.deepEqual(n.parts, []);
    assert.deepEqual(n.analysis, { facts: [], nodes: [], observations: [], warnings: [] });
    assert.equal(n.resistor, null);
    assert.equal(n.board, null);
  }
});

test('normalize keeps a known kind and falls back to unclear for an unknown one', () => {
  for (const kind of ['schematic', 'resistor', 'board', 'unclear']) assert.equal(normalize({ kind }).kind, kind);
  assert.equal(normalize({ kind: 'photo' }).kind, 'unclear');
  assert.equal(normalize({ kind: 3 }).kind, 'unclear');
});

test('normalize clamps confidence to 0..1 and ignores non-numbers', () => {
  assert.equal(normalize({ confidence: 1.7 }).confidence, 1);
  assert.equal(normalize({ confidence: -0.3 }).confidence, 0);
  assert.equal(normalize({ confidence: 0.42 }).confidence, 0.42);
  assert.equal(normalize({ confidence: 0 }).confidence, 0);
  assert.equal(normalize({ confidence: 1 }).confidence, 1);
  assert.equal(normalize({ confidence: '0.9' }).confidence, 0);
  assert.equal(normalize({ confidence: null }).confidence, 0);
});

test('normalize turns an empty resistor into null and keeps one with content', () => {
  const empty = { bands: [], band_count: 0, value_ohms: 0, value_text: '', tolerance: '', temp_coefficient: '', e_series: '', reading_note: '' };
  assert.equal(normalize({ resistor: empty }).resistor, null);
  assert.equal(normalize({ resistor: {} }).resistor, null);
  assert.equal(normalize({ resistor: 'nope' }).resistor, null);
  const real = { ...empty, bands: ['yellow', 'violet', 'red', 'gold'], band_count: 4, value_ohms: 4700, value_text: '4.7 kΩ' };
  assert.deepEqual(normalize({ resistor: real }).resistor, real);
  assert.deepEqual(normalize({ resistor: { ...empty, value_text: '10 kΩ' } }).resistor, { ...empty, value_text: '10 kΩ' });
});

test('normalize turns an empty board into null and keeps one with content', () => {
  const empty = { board_type: '', likely_function: '', identified: [] };
  assert.equal(normalize({ board: empty }).board, null);
  assert.equal(normalize({ board: {} }).board, null);
  const real = { board_type: 'breadboard', likely_function: '', identified: [] };
  assert.deepEqual(normalize({ board: real }).board, real);
  const withParts = { board_type: '', likely_function: '', identified: [{ name: 'U1', type: 'ic', marking: '555', location: 'centre', purpose: 'timer' }] };
  assert.deepEqual(normalize({ board: withParts }).board, withParts);
});

test('normalize keeps an explicit title and a summary', () => {
  const n = normalize({ title: '  My circuit ', summary: 'Two resistors.' });
  assert.equal(n.title, 'My circuit');
  assert.equal(n.summary, 'Two resistors.');
});

// ---- deriveTitle ----

test('deriveTitle: "Fig. 3 shows a voltage divider." is not cut at "Fig."', () => {
  assert.equal(deriveTitle({ summary: 'Fig. 3 shows a voltage divider.' }), 'Fig. 3 shows a voltage divider.');
  assert.equal(normalize({ summary: 'Fig. 3 shows a voltage divider.' }).title, 'Fig. 3 shows a voltage divider.');
});

test('deriveTitle stops at the first real sentence end after an abbreviation', () => {
  assert.equal(deriveTitle({ summary: 'Fig. 3 shows a voltage divider. It has two resistors.' }), 'Fig. 3 shows a voltage divider.');
  assert.equal(deriveTitle({ summary: 'See fig. 2 for the gain stage. The rest is bias.' }), 'See fig. 2 for the gain stage.');
  assert.equal(deriveTitle({ summary: 'Eq. 4 gives the cutoff. Check it.' }), 'Eq. 4 gives the cutoff.');
});

test('deriveTitle: an abbreviation period before a lowercase word is not a sentence end', () => {
  assert.equal(deriveTitle({ summary: 'R1 vs. the load sets the gain. Check it.' }), 'R1 vs. the load sets the gain.');
});

test('deriveTitle still cuts at an ordinary sentence end', () => {
  assert.equal(deriveTitle({ summary: 'Two resistors in series. Total 3k.' }), 'Two resistors in series.');
  assert.equal(deriveTitle({ summary: 'Is this a filter? Probably.' }), 'Is this a filter?');
  assert.equal(deriveTitle({ summary: 'A low-pass filter! It rolls off.' }), 'A low-pass filter!');
});

test('deriveTitle prefers an explicit title and falls back by kind', () => {
  assert.equal(deriveTitle({ title: 'Divider', summary: 'Something else.' }), 'Divider');
  assert.equal(deriveTitle({ kind: 'schematic' }), 'Circuit scan');
  assert.equal(deriveTitle({ kind: 'resistor' }), 'Resistor scan');
  assert.equal(deriveTitle({ kind: 'board' }), 'Board scan');
  assert.equal(deriveTitle({ kind: 'unclear' }), 'Untitled scan');
  assert.equal(deriveTitle({}), 'Untitled scan');
});

test('deriveTitle cuts a long summary with no sentence end at a word boundary', () => {
  const words = ['alpha', 'bravo', 'charlie', 'delta', 'echoes', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima', 'mike', 'november', 'oscar'];
  const summary = words.join(' ');
  assert.ok(summary.length > 70);
  const title = deriveTitle({ summary });
  assert.ok(title.length <= 70, `title is ${title.length} characters`);
  assert.ok(title.endsWith('…'), 'a cut title ends with an ellipsis');
  const kept = title.slice(0, -1).trimEnd().split(' ');
  kept.forEach((w) => assert.ok(words.includes(w), `"${w}" is a whole word of the summary`));
  assert.ok(kept.length >= 5, 'most of the budget is used');
});

test('deriveTitle also cuts a long first sentence after an abbreviation at a word boundary', () => {
  const body = 'resistors capacitors inductors transistors amplifiers oscillators regulators comparators';
  const title = deriveTitle({ summary: `Fig. 3 shows ${body} wired together. Next.` });
  assert.ok(title.startsWith('Fig. 3 shows'), title);
  assert.ok(title.length <= 70, `title is ${title.length} characters`);
  const kept = title.replace(/…$/, '').trimEnd().split(' ');
  const whole = new Set(`Fig. 3 shows ${body} wired together.`.split(' '));
  kept.forEach((w) => assert.ok(whole.has(w), `"${w}" is a whole word`));
});

// ---- extractJson, parseImage, readBody ----

test('extractJson reads plain, fenced and prose-wrapped JSON, and gives null otherwise', () => {
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('```json\n{"a":{"b":2}}\n```'), { a: { b: 2 } });
  assert.deepEqual(extractJson('Here you go: {"a":1} hope that helps'), { a: 1 });
  assert.equal(extractJson('no json here'), null);
  assert.equal(extractJson('{broken'), null);
});

test('parseImage accepts base64 image data URLs and rejects anything else', () => {
  assert.deepEqual(parseImage('data:image/png;base64,AAAA'), { media_type: 'image/png', data: 'AAAA' });
  assert.deepEqual(parseImage('data:image/jpeg;base64,AA AA\nBB=='), { media_type: 'image/jpeg', data: 'AAAABB==' });
  assert.equal(parseImage('data:image/svg+xml;base64,AAAA'), null);
  assert.equal(parseImage('data:text/plain;base64,AAAA'), null);
  assert.equal(parseImage('AAAA'), null);
  assert.equal(parseImage(null), null);
  assert.equal(parseImage(5), null);
});

test('readBody accepts an object, a JSON string or a Buffer, and gives null otherwise', () => {
  assert.deepEqual(readBody({ body: { a: 1 } }), { a: 1 });
  assert.deepEqual(readBody({ body: '{"a":1}' }), { a: 1 });
  assert.deepEqual(readBody({ body: Buffer.from('{"a":1}') }), { a: 1 });
  assert.equal(readBody({}), null);
  assert.equal(readBody({ body: 'not json' }), null);
  assert.equal(readBody({ body: '5' }), null);
  assert.equal(readBody({ body: null }), null);
});

// ---- api/analyze.js uses the moved helpers ----

test('api/analyze.js still exposes the stream helpers, with extractJson and parseImage coming from lib/normalize', () => {
  const analyze = require('../api/analyze.js');
  assert.ok(analyze.__test);
  assert.deepEqual(Object.keys(analyze.__test).sort(), ['JsonArrayTap', 'JsonStringTap', 'extractJson', 'parseImage']);
  assert.equal(analyze.__test.extractJson, extractJson);
  assert.equal(analyze.__test.parseImage, parseImage);
});
