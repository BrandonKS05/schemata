'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/usage');
const { PRICES, cost, tokens, add, dayKey, empty, line } = globalThis.Usage;

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, a + ' vs ' + b);
const M = 1e6;

test('prices: the published per-million prices (checked 2026-12-04, see public/usage.js)', () => {
  assert.deepEqual(PRICES.opus, { in: 4, out: 20, fastIn: 8, fastOut: 40 });
  assert.deepEqual(PRICES.sonnet, { in: 2, out: 10 });
});

test('cost: input and output at the model price', () => {
  near(cost({ input: M }, 'claude-opus-5-5'), 4);
  near(cost({ output: M }, 'claude-opus-5-5'), 20);
  near(cost({ input: M }, 'claude-sonnet-5-5'), 2);
  near(cost({ output: M }, 'claude-sonnet-5-5'), 10);
  near(cost({ input: 1000, output: 500 }, 'claude-opus-5-5'), (1000 * 4 + 500 * 20) / M);
});

test('cost: cache reads at 0.05x and 5-minute cache writes at 1.25x the input price', () => {
  near(cost({ cache_read: M }, 'claude-opus-5-5'), 0.2);
  near(cost({ cache_write: M }, 'claude-opus-5-5'), 5);
  near(cost({ cache_read: M }, 'claude-sonnet-5-5'), 0.1);
  near(cost({ cache_write: M }, 'claude-sonnet-5-5'), 2.5);
});

test('cost: fast mode on Opus 5.5, with the cache multipliers on top; Sonnet has no fast price', () => {
  near(cost({ input: M, speed: 'fast' }, 'claude-opus-5-5'), 8);
  near(cost({ output: M, speed: 'fast' }, 'claude-opus-5-5'), 40);
  near(cost({ cache_read: M, speed: 'fast' }, 'claude-opus-5-5'), 0.4);
  near(cost({ cache_write: M, speed: 'fast' }, 'claude-opus-5-5'), 10);
  near(cost({ input: M, speed: 'fast' }, 'claude-sonnet-5-5'), 2);   // falls back to the standard price
  near(cost({ input: M, speed: 'standard' }, 'claude-opus-5-5'), 4);
});

test('cost: a model it has no prices for gives null; missing fields count as 0', () => {
  assert.equal(cost({ input: M }, 'claude-haiku-5-5'), null);
  assert.equal(cost({ input: M }, undefined), null);
  assert.equal(cost({ input: M }, 'mock'), null);
  near(cost({}, 'claude-opus-5-5'), 0);
});

test('tokens: every kind of token counts once', () => {
  assert.equal(tokens({ input: 1, output: 2, cache_read: 30, cache_write: 400 }), 433);
  assert.equal(tokens({}), 0);
});

test('add: counts a reply; an unpriced reply makes the tally "at least"', () => {
  const t = empty('2026-12-4');
  add(t, 1000, 0.25);
  add(t, 500, null);
  add(t, 0, 0.5);
  assert.equal(t.calls, 3);
  assert.equal(t.tokens, 1500);
  near(t.usd, 0.75);
  assert.equal(t.priced, false);
  assert.equal(t.day, '2026-12-4');
});

test('dayKey: the local calendar day, not zero-padded, so a new day starts a new tally', () => {
  assert.equal(dayKey(new Date(2026, 11, 4, 23, 59)), '2026-12-4');
  assert.equal(dayKey(new Date(2026, 11, 5, 0, 1)), '2026-12-5');
  assert.equal(dayKey(new Date(2027, 0, 1)), '2027-1-1');
});

test('line: a tally in words', () => {
  assert.equal(line(empty('d')), 'nothing yet');
  assert.equal(line(add(empty('d'), 800, 0.004)), '1 call · 800 tokens · <$0.01');
  assert.equal(line(add(add(empty('d'), 12345, 0.1), 2000, 0.2)), '2 calls · 14k tokens · $0.30');
  assert.equal(line(add(empty('d'), 2500000, null)), '1 call · 2.50M tokens · at least $0.00');
});

// The move out of public/app.js must not change any number: the same usage priced by the code as it was there.
test('cost: the same as the code it replaced, for every kind of usage', () => {
  const PR = { opus: { in: 4, out: 20, fastIn: 8, fastOut: 40 }, sonnet: { in: 2, out: 10 } };
  function before(u, model) {   // public/app.js usageCost at main 98be90e, verbatim
    var p = /opus-5-5/.test(model || '') ? PR.opus : /sonnet-5-5/.test(model || '') ? PR.sonnet : null;
    if (!p) return null;
    var fast = u.speed === 'fast' && p.fastIn, pin = fast ? p.fastIn : p.in, pout = fast ? p.fastOut : p.out;
    return ((u.input || 0) * pin + (u.cache_read || 0) * pin * 0.05 + (u.cache_write || 0) * pin * 1.25 + (u.output || 0) * pout) / 1e6;
  }
  for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', undefined]) {
    for (const speed of [undefined, 'standard', 'fast']) {
      const u = { input: 1234, output: 567, cache_read: 8910, cache_write: 1112, speed };
      assert.equal(cost(u, model), before(u, model));
    }
  }
});

test('valid: a stored tally is used only when it is a sound one for today; anything else starts afresh', () => {
  const { valid } = globalThis.Usage;
  const ok = { day: '2026-12-4', calls: 2, tokens: 900, usd: 0.05, priced: true };
  assert.equal(valid(ok, '2026-12-4'), true);
  assert.equal(valid(empty('2026-12-4'), '2026-12-4'), true);
  assert.equal(valid(ok, '2026-12-5'), false);                          // another day
  assert.equal(valid(null, '2026-12-4'), false);
  assert.equal(valid('x', '2026-12-4'), false);
  assert.equal(valid({ ...ok, usd: '0.05' }, '2026-12-4'), false);      // usd saved as a string
  assert.equal(valid({ ...ok, calls: undefined }, '2026-12-4'), false); // calls missing
  assert.equal(valid({ ...ok, tokens: NaN }, '2026-12-4'), false);
  assert.equal(valid({ ...ok, calls: -1 }, '2026-12-4'), false);
  assert.equal(valid({ ...ok, priced: 'yes' }, '2026-12-4'), false);
  // what the settings would have shown for such records before: line() threw or said NaN
  assert.throws(() => line({ ...ok, usd: '0.05' }));
  assert.match(line({ ...ok, tokens: undefined }), /undefined tokens/);
  assert.match(line(add({ ...ok, tokens: undefined }, 100, 0.01)), /NaN tokens/);   // and NaN once a reply is added to it
});

test('line: 999500 tokens and up print as M, never "1000k" (#46)', () => {
  assert.match(line({ calls: 1, tokens: 999500, usd: 1, priced: true }), /1\.00M tokens/);
  assert.match(line({ calls: 1, tokens: 999600, usd: 1, priced: true }), /1\.00M tokens/);
  assert.doesNotMatch(line({ calls: 1, tokens: 999600, usd: 1, priced: true }), /1000k/);
});

test('line: just under that threshold still prints as k (guard, #46)', () => {
  assert.match(line({ calls: 1, tokens: 999400, usd: 1, priced: true }), /999k tokens/);
});

test('line: a real call under half a cent prints "<$0.01", not "$0.00" (#46)', () => {
  const s = line({ calls: 1, tokens: 1200, usd: 0.004, priced: true });
  assert.match(s, /<\$0\.01/);
  assert.doesNotMatch(s, /\$0\.00/);
});

test('line: zero calls still says "nothing yet" (guard, #46)', () => {
  assert.equal(line(empty('2026-12-4')), 'nothing yet');
});
