/* Schemata - what the API calls cost, kept apart from the page so it can be tested on its own.
   - PRICES: USD per million tokens, by model. Checked 2026-12-04 against
     https://platform.claude.com/docs/en/about-claude/pricing (Opus 5.5 $4/$20, Sonnet 5.5 $2/$10; cache hits 0.05x
     and 5-minute cache writes 1.25x the input price on both) and
     https://platform.claude.com/docs/en/build-with-claude/fast-mode#pricing (Opus 5.5 fast $8/$40; the cache
     multipliers apply on top of the fast prices).
   - cost: one reply's usage in USD, or null for a model it has no prices for.
   - tokens: all the tokens of one reply's usage.
   - add: counts one reply into a tally ({ calls, tokens, usd, priced }); a reply it could not price makes the tally a
     floor (priced: false).
   - dayKey: the local calendar day a tally belongs to.
   - valid: whether a tally read back from storage is a sound one for that day.
   - line: a tally in words, as the settings show it.
   No DOM and no storage: app.js keeps the session's and today's tallies and shows them. */
(function (global) {
  'use strict';

  var PRICES = { opus: { in: 4, out: 20, fastIn: 8, fastOut: 40 }, sonnet: { in: 2, out: 10 } };   // Claude Opus 5.5, Sonnet 5.5

  function cost(u, model) {
    var p = /opus-5-5/.test(model || '') ? PRICES.opus : /sonnet-5-5/.test(model || '') ? PRICES.sonnet : null;
    if (!p) return null;
    var fast = u.speed === 'fast' && p.fastIn, pin = fast ? p.fastIn : p.in, pout = fast ? p.fastOut : p.out;
    // cache reads 0.05x and 5-minute cache writes 1.25x the input price on these models (the app writes only
    // 5-minute cache entries: cache_control { type: 'ephemeral' } in api/analyze.js)
    return ((u.input || 0) * pin + (u.cache_read || 0) * pin * 0.05 + (u.cache_write || 0) * pin * 1.25 + (u.output || 0) * pout) / 1e6;
  }
  function tokens(u) { return (u.input || 0) + (u.output || 0) + (u.cache_read || 0) + (u.cache_write || 0); }
  function add(t, n, usd) { t.calls++; t.tokens += n; if (usd == null) t.priced = false; else t.usd += usd; return t; }
  function dayKey(d) { return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function empty(day) { return { day: day, calls: 0, tokens: 0, usd: 0, priced: true }; }
  // A tally read back from storage, if it is one for `day` that the code can count on: anything else (another day,
  // usd saved as a string, calls missing, a negative count...) is to be started afresh, as if nothing were saved.
  function valid(t, day) {
    var n = function (v) { return typeof v === 'number' && isFinite(v) && v >= 0; };
    return !!t && typeof t === 'object' && t.day === day && n(t.calls) && n(t.tokens) && n(t.usd) && typeof t.priced === 'boolean';
  }
  function line(t) {
    if (!t.calls) return 'nothing yet';
    // M from 999500 up: what would round to "1000k" is shown as "1.00M"
    var k = t.tokens >= 999500 ? (t.tokens / 1e6).toFixed(2) + 'M' : t.tokens >= 1e3 ? Math.round(t.tokens / 1e3) + 'k' : String(t.tokens);
    // under half a cent: "<$0.01", not "$0.00" next to a real call (with unpriced calls, "at least" as before)
    var cost = !t.priced ? 'at least $' + t.usd.toFixed(2) : t.usd < 0.005 ? '<$0.01' : '$' + t.usd.toFixed(2);
    return t.calls + ' call' + (t.calls === 1 ? '' : 's') + ' · ' + k + ' tokens · ' + cost;
  }

  global.Usage = { PRICES: PRICES, cost: cost, tokens: tokens, add: add, dayKey: dayKey, empty: empty, valid: valid, line: line };
})(typeof window !== 'undefined' ? window : globalThis);
