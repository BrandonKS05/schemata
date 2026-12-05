// The part hover card's text (public/partinfo.js, #65): parse(titleText, dataId) and glue(text), pure string logic moved out of parts.js.
// parse reads the <title> text app.js writes ("R1 · Resistor · 330 Ω", then optional lines such as "Check: ...") and returns
// { id, what, line, check } or null for a junction; dataId is the fallback id when the title has none.
// Expected values below were taken from the current parts.js info()/glue(), apart from the trailing-space fix.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { parse, glue } = require('../public/partinfo.js');

const NB = ' ';

test('parse: "R1 · Resistor · 330 Ω" gives the id, the lowercased type after the value, and the card line', () => {
  assert.deepEqual(parse('R1 · Resistor · 330 Ω', 'R1'), { id: 'R1', what: '330 Ω resistor', line: 'R1 · 330 Ω resistor', check: '' });
});

test('parse: only a capital followed by a lowercase letter is lowercased ("LED", "DC source" stay as written)', () => {
  assert.equal(parse('LED1 · LED · red', 'LED1').what, 'red LED');
  assert.equal(parse('V1 · DC source · 5 V', 'V1').what, '5 V DC source');
  assert.equal(parse('C1 · capacitor · 100 nF', 'C1').what, '100 nF capacitor');
});

test('parse: a value that already contains the type is not repeated ("red LED", not "red LED LED")', () => {
  assert.equal(parse('LED1 · LED · red LED', 'LED1').what, 'red LED');
  assert.equal(parse('LED1 · LED · red LED', 'LED1').line, 'LED1 · red LED');
  assert.equal(parse('R1 · Resistor · resistor 10k', 'R1').what, 'resistor 10k');
});

test('parse: no value gives just the type', () => {
  assert.deepEqual(parse('R2 · Resistor', 'R2'), { id: 'R2', what: 'resistor', line: 'R2 · resistor', check: '' });
});

test('parse: an empty type with a value "10k" gives "10k", with no trailing space', () => {
  const r = parse('X1 ·  · 10k', 'X1');
  assert.equal(r.what, '10k');
  assert.equal(r.line, 'X1 · 10k');
});

test('parse: no type and no value leaves no stray space either', () => {
  const r = parse('X1', 'X1');
  assert.equal(r.what, r.what.trim());
  assert.equal(r.line, r.line.trim());
});

test('parse: junctions return null, whatever the case', () => {
  assert.equal(parse('J1 · Junction', 'J1'), null);
  assert.equal(parse('J2 · junction', 'J2'), null);
});

test('parse: a "Check: " line becomes `check`, without its prefix', () => {
  const r = parse('R1 · Resistor · 330 Ω\nA current limiter\nCheck: value unclear', 'R1');
  assert.equal(r.check, 'value unclear');
  assert.equal(r.what, '330 Ω resistor');
  assert.equal(r.line, 'R1 · 330 Ω resistor');
});

test('parse: with several "Check: " lines the first one is used; no such line gives ""', () => {
  assert.equal(parse('R1 · Resistor · 330 Ω\nCheck: a\nCheck: b', 'R1').check, 'a');
  assert.equal(parse('R1 · Resistor · 330 Ω\nJust a note', 'R1').check, '');
});

test('parse: a title without an id falls back to dataId', () => {
  const r = parse(' · Resistor · 1k', 'R3');
  assert.equal(r.id, 'R3');
  assert.equal(r.line, 'R3 · 1k resistor');
});

test('glue: "390 Ω" is joined with a no-break space', () => {
  assert.equal(glue('390 Ω'), '390' + NB + 'Ω');
  assert.equal(glue('330 kΩ'), '330' + NB + 'kΩ');
  assert.equal(glue('5 V'), '5' + NB + 'V');
  assert.equal(glue('50 %'), '50' + NB + '%');
});

test('glue: only a number and its unit are joined; other spaces and line breaks stay', () => {
  assert.equal(glue('2 apples'), '2 apples');
  assert.equal(glue('390 Ω and 5 V\n4 Ω'), '390' + NB + 'Ω and 5' + NB + 'V\n4' + NB + 'Ω');
  assert.equal(glue('no numbers here'), 'no numbers here');
  assert.equal(glue(''), '');
});

test('wiring: parts.js uses partinfo.js; index.html loads it before parts.js (and app.js)', () => {
  const root = path.join(__dirname, '..', 'public');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const at = html.indexOf('src="/partinfo.js"');
  assert.ok(at >= 0, 'index.html has a script tag for /partinfo.js');
  assert.ok(at < html.indexOf('src="/parts.js"'), 'partinfo.js loads before parts.js');
  const parts = fs.readFileSync(path.join(root, 'parts.js'), 'utf8');
  assert.ok(/\.parse\(|PartInfo|Partinfo|partinfo/.test(parts), 'parts.js calls into partinfo.js');
  assert.ok(!/function glue\(/.test(parts), 'parts.js no longer defines glue()');
  assert.ok(!/function info\(/.test(parts), 'parts.js no longer defines info()');
});
