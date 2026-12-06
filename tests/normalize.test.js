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
  assert.equal(normalize({ confidence: '0.9' }).confidence, 0.9);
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

// ---- entries of the circuit and parts lists are checked one by one (#127) ----
const goodComp = { id: 'R1', type: 'resistor', value: '1k', x: 10, y: 20, rotation: 0, notes: '' };

test('normalize drops components that are not objects with a non-empty string id', () => {
  const n = normalize({ circuit: { components: [null, 'x', 7, [], {}, { id: '' }, { id: 5 }, { id: null, type: 'resistor' }, goodComp] } });
  assert.deepEqual(n.circuit.components, [goodComp]);
});

test('normalize gives a kept component an empty type and value when they are missing', () => {
  const n = normalize({ circuit: { components: [{ id: 'X1' }, { id: 'X2', type: 'led' }, { id: 'X3', value: '5 V' }] } });
  const [a, b, c3] = n.circuit.components;
  assert.equal(a.id, 'X1'); assert.equal(a.type, ''); assert.equal(a.value, '');
  assert.equal(b.type, 'led'); assert.equal(b.value, '');
  assert.equal(c3.type, ''); assert.equal(c3.value, '5 V');
});

test('normalize drops wires without a string from and to, and labels that are not objects', () => {
  const wire = { from: 'R1.1', to: 'R1.2', via: [] };
  const n = normalize({ circuit: { components: [goodComp], wires: [null, 'w', { from: 'R1.1' }, { to: 'R1.2' }, { from: 1, to: 2 }, { from: 'R1.1', to: null }, wire], labels: [7, 'a', null, { net: 'GND', at: 'R1.1' }] } });
  assert.deepEqual(n.circuit.wires, [wire]);
  assert.deepEqual(n.circuit.labels, [{ net: 'GND', at: 'R1.1' }]);
});

test('normalize turns a non-finite confidence into 0 and a bad parts-list qty into 1', () => {
  assert.equal(normalize({ confidence: NaN }).confidence, 0);
  assert.equal(normalize({ confidence: Infinity }).confidence, 0);
  assert.equal(normalize({ confidence: -Infinity }).confidence, 0);
  const qty = (q) => normalize({ parts: [{ ref: 'R1', name: 'resistor', qty: q }] }).parts[0].qty;
  for (const bad of [-2, 2.5, 0, NaN, Infinity, 'x']) assert.equal(qty(bad), 1, String(bad));
  for (const ok of [1, 3, 12]) assert.equal(qty(ok), ok, String(ok));
});

test('normalize leaves a well-formed result unchanged (deep-equal)', () => {
  const input = {
    kind: 'schematic', title: 'LED', summary: 'a loop', confidence: 0.8,
    circuit: {
      components: [goodComp, { id: 'D1', type: 'led', value: 'red', x: 30, y: 20, rotation: 90, notes: '' }],
      wires: [{ from: 'R1.2', to: 'D1.1', via: [] }],
      labels: [{ net: 'GND', at: 'D1.2' }],
    },
    parts: [{ ref: 'R1', name: 'resistor', value: '1k', qty: 2, notes: '' }],
    analysis: { facts: [], nodes: [], observations: [], warnings: [] },
  };
  const n = normalize(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(n.circuit, input.circuit);
  assert.deepEqual(n.parts, input.parts);
  assert.equal(n.confidence, 0.8);
  assert.equal(n.title, 'LED');
});

// ---- the entry checks are shared, so the streaming path can use them (#143) ----
// Assumed exports of lib/normalize.js: normComponent(c) -> the kept, cleaned component or null; isWire(w) -> boolean;
// isObject(o) -> boolean (the label rule). They are the very functions normalize() itself uses.
test('lib/normalize exports the entry checks the streaming path shares', () => {
  const m = require('../lib/normalize');
  for (const name of ['normComponent', 'isWire', 'isObject']) assert.equal(typeof m[name], 'function', name + ' is exported');
});

test('normComponent keeps only objects with a non-empty string id, and fills type and value', () => {
  const { normComponent } = require('../lib/normalize');
  for (const bad of [null, undefined, 'x', 7, [], {}, { id: '' }, { id: '  ' }, { id: 5 }, { id: null, type: 'resistor' }]) assert.equal(normComponent(bad), null, JSON.stringify(bad));
  const good = { id: 'R1', type: 'resistor', value: '1k', x: 10, y: 20, rotation: 0, notes: '' };
  assert.deepEqual(normComponent(good), good);
  const filled = normComponent({ id: 'X1' });
  assert.equal(filled.id, 'X1'); assert.equal(filled.type, ''); assert.equal(filled.value, '');
});

test('normComponent gives what normalize() puts in circuit.components', () => {
  const { normComponent } = require('../lib/normalize');
  const input = [null, { id: 'X1' }, { id: 'R1', type: 'resistor', value: 'R1 4.7u' }, { id: 'C1', type: 'capacitor', value: 47 }];
  assert.deepEqual(normalize({ circuit: { components: input } }).circuit.components, input.map(normComponent).filter(Boolean));
});

test('isWire needs a string from and a string to; isObject rejects null, arrays and primitives', () => {
  const { isWire, isObject } = require('../lib/normalize');
  assert.equal(isWire({ from: 'R1.1', to: 'R1.2' }), true);
  assert.equal(isWire({ from: 'R1.1', to: 'R1.2', via: [] }), true);
  for (const bad of [null, 'w', { from: 'R1.1' }, { to: 'R1.2' }, { from: 1, to: 2 }, { from: 'a', to: null }]) assert.equal(isWire(bad), false, JSON.stringify(bad));
  assert.equal(isObject({ net: 'GND' }), true);
  for (const bad of [null, undefined, 7, 'a', []]) assert.equal(isObject(bad), false, JSON.stringify(bad));
});

// ---- duplicate and space-padded part ids (#175) ----
const part = (id, type = 'resistor', value = '1k') => ({ id, type, value, x: 10, y: 10, rotation: 0, notes: '' });
const wire = (from, to) => ({ from, to, via: [] });
const norm = (components, wires = []) => normalize({ circuit: { components, wires, labels: [] } }).circuit;
const ids = (circuit) => circuit.components.map(c => c.id);

test('component ids are trimmed, and so is the id part of a wire end', () => {
  const n = norm([part('R1 '), part(' V1', 'battery', '9 V')], [wire(' V1.1', 'R1 .1'), wire('R1.2 ', 'V1 .2')]);
  assert.deepEqual(ids(n), ['R1', 'V1']);
  assert.deepEqual(n.wires.map(x => [x.from, x.to]), [['V1.1', 'R1.1'], ['R1.2', 'V1.2']]);
});

test('a space-padded id no longer leaves its wires dangling when the drawing is rendered', () => {
  require('../public/schematic');
  const n = norm([part('R1 '), part('V1', 'battery', '9 V')], [wire('V1.1', 'R1.1'), wire('R1.2', 'V1.2')]);
  const r = globalThis.Schematic.render(n);
  assert.deepEqual(r.problems, []);
});

test('a repeated id is renamed to the next free id of that prefix, and the first keeps its name', () => {
  assert.deepEqual(ids(norm([part('R1', 'resistor', '1k'), part('R1', 'resistor', '2k')])), ['R1', 'R2']);
  assert.deepEqual(norm([part('R1', 'resistor', '1k'), part('R1', 'resistor', '2k')]).components.map(c => c.value), ['1k', '2k']);
  assert.deepEqual(ids(norm([part('R1'), part('R2'), part('R1')])), ['R1', 'R2', 'R3'], 'R2 is taken, so the third is R3');
  assert.deepEqual(ids(norm([part('R1'), part('R1'), part('R1')])), ['R1', 'R2', 'R3']);
  assert.deepEqual(ids(norm([part('R1'), part('C1', 'capacitor', '1u'), part('R1')])), ['R1', 'C1', 'R2'], 'other prefixes are left alone');
  assert.deepEqual(ids(norm([part('U1', 'opamp', ''), part('U1', 'opamp', '')])), ['U1', 'U2']);
});

test('ids repeat case-insensitively, and a repeat after trimming counts too', () => {
  const a = ids(norm([part('R1'), part('r1')]));
  assert.equal(a[0], 'R1');
  assert.equal(new Set(a.map(x => x.toLowerCase())).size, 2, 'no repeat ignoring case: ' + a);
  assert.match(a[1], /^r2$/i);
  const b = ids(norm([part('R1'), part('R1 ')]));
  assert.deepEqual(b, ['R1', 'R2']);
});

test('wires keep pointing at the first R1; the renamed part gets an unclear note naming its old id', () => {
  const n = norm([part('V1', 'battery', '9 V'), part('R1', 'resistor', '1k'), part('R1', 'resistor', '2k')], [wire('V1.1', 'R1.1'), wire('R1.2', 'V1.2')]);
  assert.deepEqual(n.wires.map(x => [x.from, x.to]), [['V1.1', 'R1.1'], ['R1.2', 'V1.2']]);
  const [, first, second] = n.components;
  assert.equal(second.id, 'R2');
  assert.ok(second.unclear && /R1/.test(second.unclear) && /renamed/i.test(second.unclear), 'note: ' + second.unclear);
  assert.ok(!first.unclear, 'the first R1 is untouched');
});

test('two R1 parts no longer merge in parallel in the simulation', () => {
  require('../public/schematic'); require('../public/simulate');
  const n = norm([part('V1', 'battery', '9 V'), part('R1', 'resistor', '1k'), part('R1', 'resistor', '2k'), { id: 'G', type: 'ground', value: '', x: 10, y: 10, rotation: 0, notes: '' }],
    [wire('V1.1', 'R1.1'), wire('R1.2', 'G.1'), wire('V1.2', 'G.1')]);
  const r = globalThis.Simulate.solve(globalThis.Schematic.render(n));
  assert.ok(r.ok);
  assert.ok(Math.abs(r.parts.R1.i - 9e-3) < 1e-6, '1 k alone on 9 V is 9 mA, not 13.5 mA: ' + r.parts.R1.i);
  assert.ok(r.parts.R2, 'the second part has its own row');
});

test('a scan with no duplicates and no stray spaces comes out byte-identical (guard)', () => {
  const comps = [part('V1', 'battery', '9 V'), part('R1', 'resistor', '1k'), part('R2', 'resistor', '2k'), part('C1', 'capacitor', '100n')];
  const wires = [wire('V1.1', 'R1.1'), wire('R1.2', 'R2.1'), wire('R2.2', 'C1.1'), wire('C1.2', 'V1.2')];
  const n = norm(JSON.parse(JSON.stringify(comps)), JSON.parse(JSON.stringify(wires)));
  assert.equal(JSON.stringify(n.components), JSON.stringify(comps));
  assert.equal(JSON.stringify(n.wires), JSON.stringify(wires));
});
