'use strict';

// JsonArrayTap (the scan stream's reader in api/analyze.js) must cost O(chunk) per feed, not re-scan what it has seen (#176).
// The timing check never lets main's slow reader run for minutes: it stops feeding as soon as the budget is blown.

const assert = require('node:assert/strict');
const { test } = require('node:test');
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-key';
const analyze = require('../api/analyze.js');

const tap = (key) => { assert.ok(analyze.__test && analyze.__test.JsonArrayTap, 'api/analyze.js exports JsonArrayTap as __test'); return new analyze.__test.JsonArrayTap(key); };

const part = (i) => ({ id: 'R' + i, type: 'resistor', value: '1k', x: i, y: 5, rotation: 0, notes: 'a note, with ] and } and "quotes" \\ ', role: 'closes the loop } then ] ends' });
const scan = (n) => JSON.stringify({ kind: 'schematic', circuit: { components: Array.from({ length: n }, (_, i) => part(i)), wires: [{ from: 'R1.1', to: 'R2.1', via: [] }], labels: [{ text: 'Vin [x]', x: 1, y: 2 }] } });

// Timing: warm up, then the median of several runs, against 4x the real limit by default and the real limit with SCHEMATA_PERF=1.
const STRICT = process.env.SCHEMATA_PERF === '1';
const feedAll = (text, size, deadlineMs) => {
  const t = tap('components'), t0 = Date.now(); let n = 0;
  for (let i = 0; i < text.length; i += size) {
    n += t.feed(text.slice(i, i + size)).length;
    if ((i / size) % 2048 === 0 && Date.now() - t0 > deadlineMs) return { n, ms: Date.now() - t0, aborted: true };
  }
  return { n, ms: Date.now() - t0, aborted: false };
};

test('1 MB of scan JSON fed one byte at a time takes under 2 s (median of 5 runs; 8 s unless SCHEMATA_PERF=1)', () => {
  const text = scan(9000);
  assert.ok(text.length > 1e6 - 1e5, 'about 1 MB: ' + text.length);
  const budget = STRICT ? 2000 : 8000, mode = STRICT ? 'strict' : 'default', times = [];
  feedAll(text.slice(0, 50000), 1, 1e9);   // warm-up
  for (let run = 0; run < 5; run++) {
    const r = feedAll(text, 1, budget * 1.25);
    assert.ok(!r.aborted, `run ${run + 1} gave up after ${r.ms} ms (budget ${budget} ms, ${mode})`);
    assert.equal(r.n, 9000, 'every component came out');
    times.push(r.ms);
    if (r.ms > budget * 2) assert.fail(`median would be over: run took ${r.ms} ms > ${budget} ms (${mode})`);
  }
  times.sort((a, b) => a - b);
  assert.ok(times[2] <= budget, `median ${times[2]} ms > ${budget} ms (${mode})`);
});

test('in 4 KB chunks the output is the same elements as parsing the JSON (guard)', () => {
  const text = scan(2000), want = JSON.parse(text).circuit.components;
  const t = tap('components'), got = [];
  for (let i = 0; i < text.length; i += 4096) got.push(...t.feed(text.slice(i, i + 4096)));
  assert.deepEqual(got, want);
});

test('every chunk split gives the same elements, with brackets and escapes inside strings (guard)', () => {
  const text = scan(12), want = JSON.parse(text).circuit;
  const run = (chunks, key) => { const t = tap(key); return chunks.flatMap(c => t.feed(c)); };
  const sizes = [1, 2, 3, 5, 7, 13, 64, text.length];
  for (const size of sizes) {
    const chunks = []; for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
    assert.deepEqual(run(chunks, 'components'), want.components, 'components, chunk ' + size);
    assert.deepEqual(run(chunks, 'wires'), want.wires, 'wires, chunk ' + size);
    assert.deepEqual(run(chunks, 'labels'), want.labels, 'labels, chunk ' + size);
  }
  // a split at every single position (two chunks)
  for (let at = 1; at < text.length; at += 7) assert.deepEqual(run([text.slice(0, at), text.slice(at)], 'components'), want.components, 'split at ' + at);
});

test('consumed input is released: after the array is read the tap holds no long copy of the stream', () => {
  const text = scan(9000), t = tap('components');
  for (let i = 0; i < text.length; i += 4096) t.feed(text.slice(i, i + 4096));
  const longest = (o, depth = 0) => {
    if (typeof o === 'string') return o.length;
    if (!o || typeof o !== 'object' || depth > 3) return 0;
    return Math.max(0, ...Object.values(o).map(v => longest(v, depth + 1)));
  };
  assert.ok(longest(t) < 100000, 'the tap keeps a string of ' + longest(t) + ' characters out of ' + text.length);
});

test('while reading, the tap keeps about one element, not everything it has seen', () => {
  const text = scan(9000), t = tap('components');
  const longest = (o, depth = 0) => (typeof o === 'string' ? o.length : !o || typeof o !== 'object' || depth > 3 ? 0 : Math.max(0, ...Object.values(o).map(v => longest(v, depth + 1))));
  let worst = 0;
  for (let i = 0; i < text.length / 2; i += 4096) { t.feed(text.slice(i, i + 4096)); worst = Math.max(worst, longest(t)); }
  assert.ok(worst < 100000, 'at most ' + worst + ' characters held halfway through ' + text.length);
});
