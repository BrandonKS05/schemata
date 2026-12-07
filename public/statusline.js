/* Schemata - the status line's words (#318; tests/status-line.test.js). The footer shows the last message until the next one,
   with a mark for its kind and how long ago it came.
   - mark(kind) -> { glyph, cls } for the kind the caller gives: 'bad' (it failed: × in --danger), 'warn' (nothing happened,
     and why: ! in --warn-text) or 'ok' (✓ in --ok). Anything else, or no kind, is neutral: no mark.
   - ago(ms) -> 'just now' (under a minute), '1 min ago', 'N min ago', then 'N h ago'. */
(function (global) {
  'use strict';
  // the caller says what a message is; nothing is guessed from its words, so a new message without a kind shows no mark, never ✓ (#399)
  var MARKS = { ok: '✓', warn: '!', bad: '×' };
  function mark(kind) { return MARKS.hasOwnProperty(kind) ? { glyph: MARKS[kind], cls: kind } : { glyph: '', cls: '' }; }
  function ago(ms) {
    ms = Math.max(0, Number(ms) || 0);
    if (ms < 60000) return 'just now';
    if (ms < 3600000) { var m = Math.floor(ms / 60000); return m + ' min ago'; }
    return Math.floor(ms / 3600000) + ' h ago';
  }
  var api = { mark: mark, ago: ago };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.StatusLine = api;
})(typeof window !== 'undefined' ? window : globalThis);
