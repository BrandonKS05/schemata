'use strict';

// Review of #251 (#247; core's tests, test-writer's are in tests/extract-json.test.js): extractJson costs a few passes
// over the reply whatever it holds, so a megabyte of junk braces is answered in well under a second.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { extractJson } = require('../lib/normalize');

const GOOD = '{"kind":"schematic","circuit":{"components":[{"id":"R1","type":"resistor","value":"1k"}],"wires":[]}}';
const MB = 1 << 20;
const timed = (text) => { const t = process.hrtime.bigint(); const out = extractJson(text); return { out, ms: Number(process.hrtime.bigint() - t) / 1e6 }; };

test('1 MB of "{" and 1 MB of "{x " are each answered (null) in under 2 s (the quadratic scan took 10 s)', () => {
  for (const [what, text] of [['{', '{'.repeat(MB)], ['{x ', '{x '.repeat(MB / 3)], ['{} ', '{} '.repeat(MB / 3)], ['{"', '{"'.repeat(MB / 2)], ['}{', '}{'.repeat(MB / 2)]]) {
    const { out, ms } = timed(text);
    assert.ok(ms < 2000, `${JSON.stringify(what)} x ${text.length}: ${ms.toFixed(0)} ms`);
    if (what !== '{} ' && what !== '}{') assert.equal(out, null, what);   // '{}' is an object
  }
});

test('the object is still found after a lot of junk braces, and quickly', () => {
  for (const junk of ['{x} '.repeat(50000), 'see {R1} '.repeat(50000), '{x '.repeat(5)]) {
    const { out, ms } = timed(junk + GOOD + ' {tail}');
    assert.deepEqual(out, JSON.parse(GOOD));
    assert.ok(ms < 2000, ms.toFixed(0) + ' ms');
  }
});

test('an unclosed "{" in the prose before the object does not hide it', () => {
  assert.deepEqual(extractJson('Use {R1 as the input: ' + GOOD), JSON.parse(GOOD));
  assert.deepEqual(extractJson('a { b { c ' + GOOD + ' tail'), JSON.parse(GOOD));
});
