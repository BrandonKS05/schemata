/* Schemata - the edit history behind undo and redo (tests/history.test.js); public/app.js keeps one for the drawing.
   Entries are snapshots (app.js stores the circuit as a JSON string); `now` is passed in, in ms.
   - create(cap): an empty history keeping at most `cap` entries (the oldest go first).
   - reset(h, snapshot): starts over with just that snapshot (or empty, for none).
   - push(h, snapshot, key, now): records an edit. The first push seeds the history; a snapshot identical to the
     current entry adds nothing; a new entry drops anything that could be redone. Pushes with the same non-empty key
     (e.g. "value:R1" for typing in a part's value, "move:R1" for arrow-key nudges) at most 1000 ms apart merge into
     one entry, so one undo takes back the whole run. A different key, a longer gap, no key, or an undo or redo in
     between starts a new entry.
   - step(h, d): moves back (d -1) or forward (d 1) and gives the snapshot to show, or null past either end. */
(function (global) {
  'use strict';
  var MERGE_MS = 1000;
  function create(cap) { return { stack: [], i: -1, cap: cap > 0 ? cap : 200, key: '', at: 0 }; }
  function reset(h, snapshot) {
    h.stack = snapshot == null ? [] : [snapshot]; h.i = h.stack.length - 1; h.key = ''; h.at = 0;
  }
  function push(h, snapshot, key, now) {
    key = key ? String(key) : '';
    if (h.i >= 0 && h.stack[h.i] === snapshot) return;
    var atEnd = h.i === h.stack.length - 1;
    if (key && key === h.key && atEnd && h.i > 0 && now - h.at <= MERGE_MS) {
      h.stack[h.i] = snapshot; h.at = now;
      if (h.stack[h.i - 1] === snapshot) { h.stack.pop(); h.i--; h.key = ''; }   // typed back to how it was: no entry left
      return;
    }
    h.stack = h.stack.slice(0, h.i + 1);
    h.stack.push(snapshot);
    while (h.stack.length > h.cap) h.stack.shift();
    h.i = h.stack.length - 1; h.key = key; h.at = now;
  }
  function step(h, d) {
    var j = h.i + d;
    if (j < 0 || j >= h.stack.length) return null;
    h.i = j; h.key = '';   // the next edit after an undo or redo is a new entry
    return h.stack[j];
  }
  var api = { create: create, reset: reset, push: push, step: step };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.History = api;
})(typeof window !== 'undefined' ? window : globalThis);
