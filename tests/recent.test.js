'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/recent');
const { KEY, MAX, read, write, put, unchanged, entry } = globalThis.Recent;

// localStorage as the page has it; `limit` is the most characters it holds before setItem throws, as a full one does
function store(limit) {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { v = String(v); if (limit != null && v.length > limit) throw new Error('QuotaExceededError'); m.set(k, v); },
    raw: (k) => m.get(k),
  };
}
const d = (id, extra) => Object.assign({ id, title: 'D' + id, at: 0, circuit: { components: [] }, notes: null }, extra);
const ids = (l) => l.map((x) => x.id);

test('read: the saved list; nothing saved, broken JSON or a non-list read as empty', () => {
  const s = store();
  assert.deepEqual(read(s), []);
  s.setItem(KEY, JSON.stringify([d('a'), d('b')]));
  assert.deepEqual(ids(read(s)), ['a', 'b']);
  s.setItem(KEY, '{not json');
  assert.deepEqual(read(s), []);
  s.setItem(KEY, JSON.stringify({ a: 1 }));
  assert.deepEqual(read(s), []);
  s.setItem(KEY, 'null');
  assert.deepEqual(read(s), []);
});

test('put: the drawing goes first, an older copy of it is replaced, at most MAX are kept', () => {
  let l = [];
  for (let i = 0; i < MAX + 5; i++) l = put(l, d('n' + i));
  assert.equal(l.length, MAX);
  assert.equal(l[0].id, 'n' + (MAX + 4));   // the newest first
  assert.equal(l[MAX - 1].id, 'n5');         // the 5 oldest dropped
  l = put(l, d('n10', { title: 'again' }));
  assert.equal(l.length, MAX);
  assert.equal(l[0].title, 'again');
  assert.equal(ids(l).filter((x) => x === 'n10').length, 1);
  assert.deepEqual(ids(put([d('a'), d('b'), d('c')], d('x'), 2)), ['x', 'a']);
});

test('put: null entries in a saved list are dropped', () => {
  assert.deepEqual(ids(put([null, d('a'), null], d('b'))), ['b', 'a']);
});

test('write: when storage is full, the oldest drawings are dropped, never the newest', () => {
  const big = (id) => d(id, { circuit: { components: [], pad: 'x'.repeat(1000) } });
  const list = [big('new'), big('mid'), big('old')];
  const s = store(JSON.stringify(list.slice(0, 2)).length);   // room for two
  write(s, list);
  assert.deepEqual(ids(read(s)), ['new', 'mid']);
});

test('write: if not even one drawing fits, the saved list is left as it was', () => {
  const kept = JSON.stringify([d('kept')]);
  const tight = store(kept.length + 50);   // holds the small saved list, but not one oversized drawing
  write(tight, [d('kept')]);
  assert.deepEqual(ids(read(tight)), ['kept']);
  write(tight, [d('too-big', { title: 'x'.repeat(500) }), d('also-big', { title: 'y'.repeat(500) })]);
  assert.deepEqual(ids(read(tight)), ['kept']);   // not wiped, not replaced
  assert.equal(tight.raw(KEY), kept);
});

test('unchanged: a reopened drawing gone back to live with nothing new is not saved again', () => {
  const c = { components: [{ id: 'R1' }] };
  assert.equal(unchanged(null, JSON.stringify(c), c), true);
  assert.equal(unchanged(null, JSON.stringify(c), { components: [{ id: 'R2' }] }), false);   // edited since
  assert.equal(unchanged('id1', JSON.stringify(c), c), false);   // it is its own drawing now
  assert.equal(unchanged(null, null, c), false);                 // not reopened
});

test('entry: notes on screen are saved; with none, the ones saved before stay', () => {
  const notes = { description: 'x', question: 'q', answer: 'a' };
  assert.deepEqual(entry('a', 'T', 5, {}, notes, null).notes, notes);
  assert.deepEqual(entry('a', 'T', 5, {}, null, { notes }).notes, notes);
  assert.equal(entry('a', 'T', 5, {}, null, null).notes, null);
  assert.equal(entry('a', '', 5, {}, null, null).title, 'Schematic');
});

// Issue #33: removing the last drawing in the list must stick.
test('write: removing the last drawing in the list saves the empty list', () => {
  const s = store();
  write(s, [d('only')]);
  write(s, []);   // what the ✕ on the only row does
  assert.deepEqual(read(s), []);
});

test('write: an empty list is stored as empty (or the key removed), never the old list', () => {
  const s = store();
  write(s, [d('a'), d('b')]);
  write(s, []);
  assert.deepEqual(read(s), []);
  assert.ok(s.raw(KEY) === undefined || s.raw(KEY) === '[]');
});

test('write: removing drawings one by one, down to none, stays removed on reopening', () => {
  const s = store();
  let list = [d('a'), d('b')];
  write(s, list);
  list = read(s).filter((x) => x.id !== 'a'); write(s, list);
  assert.deepEqual(ids(read(s)), ['b']);
  list = read(s).filter((x) => x.id !== 'b'); write(s, list);   // the ✕ on the last row
  assert.deepEqual(read(s), []);
});

// Issue #34: a broken stored entry must not break the whole list. renderRecent shows what Recent.read() returns.
test('read: entries that are not drawings are left out, so the list can still be shown', () => {
  const s = store();
  s.setItem(KEY, JSON.stringify([d('a'), null, { id: 'b' }, 7]));
  assert.deepEqual(ids(read(s)), ['a']);
});

test('read: every valid entry is kept, in order, around the broken ones', () => {
  const s = store();
  s.setItem(KEY, JSON.stringify([null, d('a'), { id: 'x', title: 'no circuit' }, d('b'), 'str', d('c'), { id: 'y', circuit: null }]));
  assert.deepEqual(ids(read(s)), ['a', 'b', 'c']);
});

test('read: with only broken entries the list is empty, so the normal empty state shows', () => {
  const s = store();
  s.setItem(KEY, JSON.stringify([null, { id: 'b' }, 7, {}]));
  assert.deepEqual(read(s), []);
});

// ---- #92: Recent.summary(item, isNet) -> { title, parts, when } ----
const isNet = (c) => /^(node|terminal|junction|supply)/.test(c.type);
const partCount = (p) => (typeof p === 'number' ? p : parseInt(String(p), 10));
const sum = (item) => globalThis.Recent.summary(item, isNet);

test('summary: title, the count of parts (nets left out) and a when string', () => {
  const s = sum({ id: 'a', title: 'Divider', at: Date.UTC(2024, 0, 15, 12, 0), circuit: { components: [{ type: 'resistor' }, { type: 'resistor' }, { type: 'node' }, { type: 'supply_bar' }] } });
  assert.equal(s.title, 'Divider');
  assert.equal(partCount(s.parts), 2);
  assert.equal(typeof s.when, 'string');
  assert.notEqual(s.when, '');
  assert.ok(!/invalid/i.test(s.when));
});

test('summary: a missing title reads as "Schematic"', () => {
  assert.equal(sum({ circuit: { components: [] }, at: 0 }).title, 'Schematic');
});

test('summary: a non-array components counts as no parts and does not throw', () => {
  for (const components of ['x', 5, {}, null, undefined, true]) {
    const s = sum({ title: 'T', at: 1700000000000, circuit: { components } });
    assert.equal(partCount(s.parts), 0, JSON.stringify(components));
    assert.equal(s.title, 'T');
  }
});

test('summary: a missing or invalid at gives when "" (never "Invalid Date")', () => {
  for (const at of [undefined, null, 'nope', NaN, {}]) {
    const s = sum({ title: 'T', at, circuit: { components: [] } });
    assert.equal(s.when, '', String(at));
  }
});

test('summary: never throws on odd entries (no circuit, null entries in components)', () => {
  assert.doesNotThrow(() => sum({}));
  assert.doesNotThrow(() => sum({ circuit: null }));
  assert.doesNotThrow(() => sum({ circuit: { components: [null, { type: 'resistor' }] } }));
  assert.equal(sum({ circuit: { components: [{ type: 'resistor' }] }, at: 0 }).title, 'Schematic');
});

test('read + summary: one entry with odd components stays in the list and the rest still summarise', () => {
  const s = store();
  s.setItem(KEY, JSON.stringify([d('a'), d('b', { circuit: { components: 'x' } }), d('c', { at: undefined })]));
  const l = read(s);
  assert.deepEqual(ids(l), ['a', 'b', 'c']);
  assert.doesNotThrow(() => l.map(sum));
  assert.equal(sum(l[2]).when, '');
});

test('wiring: renderRecent uses Recent.summary', () => {
  const app = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/app.js'), 'utf8');
  assert.match(app, /Recent\.summary|\.summary\(/);
});
