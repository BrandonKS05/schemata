/* Schemata - the status line's words (#318; tests/status-line.test.js). The footer shows the last message until the next one,
   with a mark for its kind and how long ago it came.
   - kindOf(msg) -> 'bad' (it failed: × in --danger), 'warn' (nothing happened, and why: ! in --warn-text) or 'ok' (✓ in --ok).
   - ago(ms) -> 'just now' (under a minute), '1 min ago', 'N min ago', then 'N h ago'. */
(function (global) {
  'use strict';
  var BAD = /^(could not|couldn't|can't|cannot|failed|error)\b|\bfailed\b/i;
  var WARN = /^(nothing|no |none |a pin name|type |add |pick |select |that |there is no|not )/i;
  function kindOf(msg) {
    var s = String(msg == null ? '' : msg).trim();
    if (BAD.test(s)) return 'bad';
    if (WARN.test(s)) return 'warn';
    return 'ok';
  }
  function ago(ms) {
    ms = Math.max(0, Number(ms) || 0);
    if (ms < 60000) return 'just now';
    if (ms < 3600000) { var m = Math.floor(ms / 60000); return m + ' min ago'; }
    return Math.floor(ms / 3600000) + ' h ago';
  }
  var api = { kindOf: kindOf, ago: ago };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.StatusLine = api;
})(typeof window !== 'undefined' ? window : globalThis);
