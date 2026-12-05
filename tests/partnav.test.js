// Keyboard stepping through parts (public/partnav.js, #93). Components carry { id, type, value, x, y } as in
// public/schematic.js; reading order is top to bottom (y), then left to right (x).
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { nextPart, partLabel } = require('../public/partnav');

const c = (id, x, y, extra) => Object.assign({ id, type: 'resistor', value: '1k', x, y }, extra);
// reading order: A(10,10) B(30,10) C(20,30) D(40,30) E(10,50)
const parts = [c('D', 40, 30), c('A', 10, 10), c('E', 10, 50), c('C', 20, 30), c('B', 30, 10)];

test('nextPart steps forward in reading order, whatever the array order', () => {
  assert.equal(nextPart(parts, 'A', 1), 'B');
  assert.equal(nextPart(parts, 'B', 1), 'C');
  assert.equal(nextPart(parts, 'C', 1), 'D');
  assert.equal(nextPart(parts, 'D', 1), 'E');
});

test('nextPart steps backward', () => {
  assert.equal(nextPart(parts, 'E', -1), 'D');
  assert.equal(nextPart(parts, 'D', -1), 'C');
  assert.equal(nextPart(parts, 'B', -1), 'A');
});

test('nextPart wraps at both ends', () => {
  assert.equal(nextPart(parts, 'E', 1), 'A');
  assert.equal(nextPart(parts, 'A', -1), 'E');
});

test('nextPart with no or an unknown current id starts at the first (forward) or last (backward)', () => {
  for (const id of [null, undefined, 'nope']) {
    assert.equal(nextPart(parts, id, 1), 'A', String(id));
    assert.equal(nextPart(parts, id, -1), 'E', String(id));
  }
});

test('nextPart on an empty list is null', () => {
  assert.equal(nextPart([], 'A', 1), null);
  assert.equal(nextPart([], null, -1), null);
  assert.equal(nextPart(undefined, 'A', 1), null);
});

test('nextPart with one part stays on it', () => {
  assert.equal(nextPart([c('A', 5, 5)], 'A', 1), 'A');
  assert.equal(nextPart([c('A', 5, 5)], 'A', -1), 'A');
});

test('nextPart does not reorder or change the list it is given', () => {
  const copy = JSON.parse(JSON.stringify(parts));
  nextPart(parts, 'A', 1);
  assert.deepEqual(parts, copy);
});

test('partLabel: "R1, resistor, 10k"', () => {
  assert.equal(partLabel({ id: 'R1', type: 'resistor', value: '10k' }), 'R1, resistor, 10k');
  assert.equal(partLabel({ id: 'C2', type: 'capacitor', value: '100nF' }), 'C2, capacitor, 100nF');
});

test('partLabel handles a missing value (no dangling comma, no "undefined")', () => {
  for (const value of [undefined, null, '']) {
    const l = partLabel({ id: 'D1', type: 'led', value });
    assert.equal(l, 'D1, led');
  }
});

test('wiring: app.js uses partnav and index.html loads partnav.js before app.js', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(app, /nextPart/);
  assert.match(app, /partLabel/);
  const a = html.indexOf('/partnav.js'), b = html.indexOf('/app.js');
  assert.ok(a !== -1 && a < b, 'partnav.js before app.js');
});
