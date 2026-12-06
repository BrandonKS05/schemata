'use strict';

// Review of #251 (#247; core's tests, test-writer's are in tests/extract-json.test.js): extractJson costs a few passes
// over the reply whatever it holds, so a megabyte of junk braces is answered in well under a second.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { extractJson } = require('../lib/normalize');

const GOOD = '{"kind":"schematic","circuit":{"components":[{"id":"R1","type":"resistor","value":"1k"}],"wires":[]}}';
const MB = 1 << 20;
// Timing (#340): the shared load-corrected check (tests/helpers/perf.js), still 2 s, timed against a reference workload so
// a busy machine does not fail it. The quadratic scan took 10 s, well past the 4 s allowed by default. (A test of how the
// time grows with the input was tried in #340 and dropped: under heavy load this allocation-heavy code read 0.5x to 54x.)
const { budget } = require('./helpers/perf');
const PATTERNS = [['{', '{'.repeat(MB)], ['{x ', '{x '.repeat(MB / 3)], ['{} ', '{} '.repeat(MB / 3)], ['{"', '{"'.repeat(MB / 2)], ['}{', '}{'.repeat(MB / 2)]];

test('1 MB of "{" and 1 MB of "{x " are each answered (null) in under 2 s (the quadratic scan took 10 s)', () => {
  for (const [what, text] of PATTERNS) {
    let out;
    budget(() => { out = extractJson(text); }, 2000, { runs: 1, warm: 0, what: `${JSON.stringify(what)} x ${text.length}` });
    if (what !== '{} ' && what !== '}{') assert.equal(out, null, what);   // '{}' is an object
  }
});

test('the object is still found after a lot of junk braces, and quickly', () => {
  for (const junk of ['{x} '.repeat(50000), 'see {R1} '.repeat(50000), '{x '.repeat(5)]) {
    let out;
    budget(() => { out = extractJson(junk + GOOD + ' {tail}'); }, 2000, { runs: 1, warm: 0, what: 'junk ' + junk.length });
    assert.deepEqual(out, JSON.parse(GOOD));
  }
});

test('an unclosed "{" in the prose before the object does not hide it', () => {
  assert.deepEqual(extractJson('Use {R1 as the input: ' + GOOD), JSON.parse(GOOD));
  assert.deepEqual(extractJson('a { b { c ' + GOOD + ' tail'), JSON.parse(GOOD));
});
