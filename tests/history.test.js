// Edit history (public/history.js, #111): create(cap), push(h, snapshot, key, now), step(h, d) -> snapshot | null.
// Plain strings stand in for the whole-circuit snapshots. `now` is passed in, in milliseconds.
// Assumed: the first push seeds the history (as histReset does today); step(h, -1) from the first entry gives null.
// Assumed: a push identical to the current entry is dropped, as histPush does today.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const H = require('../public/history.js');

const make = (...snaps) => { const h = H.create(200); snaps.forEach((s, i) => H.push(h, s, '', i * 5000)); return h; };

test('create/push/step: undo and redo walk the entries', () => {
  const h = make('a', 'b', 'c');
  assert.equal(H.step(h, -1), 'b');
  assert.equal(H.step(h, -1), 'a');
  assert.equal(H.step(h, 1), 'b');
  assert.equal(H.step(h, 1), 'c');
});

test('step: past either end gives null and stays put', () => {
  const h = make('a', 'b');
  assert.equal(H.step(h, 1), null);
  assert.equal(H.step(h, -1), 'a');
  assert.equal(H.step(h, -1), null);
  assert.equal(H.step(h, 1), 'b');
});

test('step: an empty history gives null both ways', () => {
  const h = H.create(200);
  assert.equal(H.step(h, -1), null);
  assert.equal(H.step(h, 1), null);
});

test('push: a new push clears redo', () => {
  const h = make('a', 'b', 'c');
  H.step(h, -1); H.step(h, -1);
  H.push(h, 'x', '', 99999);
  assert.equal(H.step(h, 1), null);
  assert.equal(H.step(h, -1), 'a');
  assert.equal(H.step(h, 1), 'x');
});

test('push: a snapshot identical to the current one adds nothing', () => {
  const h = make('a', 'b');
  H.push(h, 'b', '', 50000);
  assert.equal(H.step(h, -1), 'a');
  assert.equal(H.step(h, -1), null);
});

test('push: the cap drops the oldest entries', () => {
  const h = H.create(3);
  ['a', 'b', 'c', 'd', 'e'].forEach((s, i) => H.push(h, s, '', i * 5000));
  assert.equal(H.step(h, -1), 'd');
  assert.equal(H.step(h, -1), 'c');
  assert.equal(H.step(h, -1), null);
});

test('push: the default 200 cap keeps exactly 200 entries', () => {
  const h = H.create(200);
  for (let i = 0; i < 250; i++) H.push(h, 's' + i, '', i * 5000);
  let n = 0; while (H.step(h, -1) !== null) n++;
  assert.equal(n, 199);
  assert.equal(H.step(h, 1), 's51');
});

test('coalescing: same key within 1000 ms merges into one entry', () => {
  const h = make('start');
  H.push(h, '4', 'value:R1', 100000);
  H.push(h, '4.', 'value:R1', 100400);
  H.push(h, '4.7', 'value:R1', 100900);
  H.push(h, '4.7k', 'value:R1', 101300);   // 400 ms after the previous push
  assert.equal(H.step(h, -1), 'start', 'one undo reverts the whole run');
  assert.equal(H.step(h, -1), null);
  assert.equal(H.step(h, 1), '4.7k', 'redo restores the last value');
});

test('coalescing: a gap of exactly 1000 ms still merges; over 1000 ms does not', () => {
  const h = make('start');
  H.push(h, 'a', 'value:R1', 100000);
  H.push(h, 'b', 'value:R1', 101000);
  assert.equal(H.step(h, -1), 'start');
  const g = make('start');
  H.push(g, 'a', 'value:R1', 100000);
  H.push(g, 'b', 'value:R1', 101500);
  assert.equal(H.step(g, -1), 'a');
  assert.equal(H.step(g, -1), 'start');
});

test('coalescing: a different key starts a new entry', () => {
  const h = make('start');
  H.push(h, 'a', 'value:R1', 100000);
  H.push(h, 'b', 'value:R2', 100100);
  H.push(h, 'c', 'label:2', 100200);
  assert.equal(H.step(h, -1), 'b');
  assert.equal(H.step(h, -1), 'a');
  assert.equal(H.step(h, -1), 'start');
});

test('coalescing: a push with no key (or an empty key) never merges', () => {
  const h = make('start');
  H.push(h, 'a', undefined, 100000);
  H.push(h, 'b', undefined, 100100);
  H.push(h, 'c', '', 100200);
  H.push(h, 'd', '', 100300);
  H.push(h, 'e', 'move:R1', 100400);
  H.push(h, 'f', undefined, 100500);
  assert.equal(H.step(h, -1), 'e');
  assert.equal(H.step(h, -1), 'd');
  assert.equal(H.step(h, -1), 'c');
  assert.equal(H.step(h, -1), 'b');
  assert.equal(H.step(h, -1), 'a');
  assert.equal(H.step(h, -1), 'start');
});

test('coalescing: arrow-key nudges merge, then a different part starts a new entry', () => {
  const h = make('start');
  ['n1', 'n2', 'n3'].forEach((s, i) => H.push(h, s, 'move:R1', 100000 + i * 150));
  H.push(h, 'm1', 'move:C1', 100600);
  assert.equal(H.step(h, -1), 'n3');
  assert.equal(H.step(h, -1), 'start');
});

test('coalescing: a merged entry is cleared of redo like any push', () => {
  const h = make('a', 'b');
  H.push(h, 'x', 'label:1', 100000);
  H.step(h, -1);
  H.push(h, 'y', '', 200000);
  assert.equal(H.step(h, 1), null);
});
