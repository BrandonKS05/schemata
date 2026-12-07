// A part whose id is cut to 64 characters (#361, #352) keeps its wires, and firstSentence is linear (#368). Canned model output through
// normalize() / deriveTitle(); no API. Wire forms covered: the {from, to} strings main reads today (the #364 aliases are covered at the end of
// aliases were added after #364 merged.
// Assumed: a wire end "<id>.<pin>" is cut with the same rule as ids (the id part, 64 characters then trimmed); colliding ids get distinct ids
// (a suffix, length not asserted) and an `unclear` note on the later one; an end that cannot be told apart is dropped and counted in
// analysis.warnings (not asserted here: the collision case below gives each wire its own part).
// firstSentence is observed as the title derived from a summary with no title: deriveTitle({summary}).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize, deriveTitle } = require('../lib/normalize');
const { budget } = require('./helpers/perf');

const part = (id, type = 'resistor') => ({ id, type, value: '1k' });
const run = (components, wires) => normalize({ kind: 'schematic', circuit: { components, wires } }).circuit;
const partOf = (end) => end.slice(0, end.lastIndexOf('.'));

test('a part with a 100-character id keeps its wires: the ends are cut like the id (#368)', () => {
  const long = 'U' + 'x'.repeat(99);
  const c = run([part(long), part('R2')], [{ from: long + '.1', to: 'R2.1' }, { from: 'R2.2', to: long + '.2' }, { from: ' ' + long + ' .1', to: 'R2.1' }]);
  assert.equal(c.components.length, 2);
  const id = c.components[0].id;
  assert.ok(id.length <= 64);
  assert.equal(c.wires.length, 3, JSON.stringify(c.wires));
  assert.equal(c.wires[0].from, id + '.1');
  assert.equal(c.wires[1].to, id + '.2');
  assert.equal(c.wires[2].from, id + '.1');
});

test('two ids that cut to the same 64 characters get distinct ids, a note, and each keeps its own wires (#368)', () => {
  const base = 'P'.repeat(64), a = base + 'AAAA', b = base + 'BBBB';
  const c = run([part(a), part(b), part('R1')], [{ from: a + '.1', to: 'R1.1' }, { from: b + '.1', to: 'R1.2' }]);
  assert.equal(c.components.length, 3);
  const [ca, cb] = c.components;
  assert.notEqual(ca.id.toLowerCase(), cb.id.toLowerCase());
  assert.ok(typeof cb.unclear === 'string' && cb.unclear.length > 0, 'a note on the renamed part');
  assert.equal(c.wires.length, 2, JSON.stringify(c.wires));
  assert.equal(partOf(c.wires[0].from), ca.id);
  assert.equal(partOf(c.wires[1].from), cb.id);
});

test('guards: short ids and their wires are untouched (#368)', () => {
  const c = run([part('R1'), part('R2')], [{ from: 'R1.1', to: 'R2.1' }]);
  assert.deepEqual(c.wires.map((w) => [w.from, w.to]), [['R1.1', 'R2.1']]);
  assert.deepEqual(c.components.map((x) => x.id), ['R1', 'R2']);
  const id63 = 'Q'.repeat(64), c2 = run([part(id63)], [{ from: id63 + '.1', to: id63 + '.2' }]);
  assert.equal(c2.components[0].id, id63);
  assert.equal(c2.wires.length, 1);
});

// The limit is load-proof (#392): today these take 0.1-27 ms on the reference machine; the quadratic scan before #368
// took about 12 s on the first, so 1 s (2 s with the helper's slack) still catches it. 3 runs with no warm-up failed at
// load ~100; 5 runs after a warm-up take the median of more paired samples.
test('firstSentence: 40,000 x "a. " and a 1 MB summary take under 1 s, as scaled by the perf helper (#368, #392)', () => {
  budget(() => deriveTitle({ summary: 'a. '.repeat(40000) }), 1000, { runs: 5, warm: 1, what: '40,000 x "a. "' });
  budget(() => deriveTitle({ summary: 'word '.repeat(200000) }), 1000, { runs: 5, warm: 1, what: '1 MB of words' });
  budget(() => deriveTitle({ summary: 'x'.repeat(1000000) + '. Next.' }), 1000, { runs: 5, warm: 1, what: '1 MB one sentence' });
});

test('guard: ordinary summaries give the same title as today (#368)', () => {
  assert.equal(deriveTitle({ summary: 'A low-pass filter. It cuts highs.' }), 'A low-pass filter.');
  assert.equal(deriveTitle({ summary: 'See Fig. 3 for the layout. More text.' }), 'See Fig. 3 for the layout.');
  assert.equal(deriveTitle({ summary: 'fc = 1 kHz. Then more.' }), 'fc = 1 kHz.');
  assert.equal(deriveTitle({ summary: 'Is it? Yes! Done.' }), 'Is it?');
});

test('the #354 alias wire forms keep their wires to a part with a long id too (#368)', () => {
  const long = 'U' + 'x'.repeat(99), R = 'R1';
  const forms = [
    { source: long + '.1', target: R + '.1' }, { start: long + '.1', end: R + '.1' }, [long + '.1', R + '.1'],
    { from: { part: long, pin: 1 }, to: { part: R, pin: 1 } },
  ];
  const c = run([part(long), part(R)], forms);
  const id = c.components[0].id;
  assert.ok(id.length <= 64);
  assert.equal(c.wires.length, 4, JSON.stringify(c.wires));
  for (const wi of c.wires) { assert.equal(wi.from, id + '.1', JSON.stringify(wi)); assert.equal(wi.to, 'R1.1'); }
});

test('the alias forms with two colliding ids keep each wire on its own part (#368)', () => {
  const base = 'P'.repeat(64), a = base + 'AAAA', b = base + 'BBBB';
  const c = run([part(a), part(b), part('R1')], [{ source: a + '.1', target: 'R1.1' }, { start: b + '.1', end: 'R1.2' }]);
  const [ca, cb] = c.components;
  assert.equal(c.wires.length, 2, JSON.stringify(c.wires));
  assert.equal(partOf(c.wires[0].from), ca.id);
  assert.equal(partOf(c.wires[1].from), cb.id);
});
