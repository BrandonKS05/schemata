/* Schemata - the recent drawings list, kept apart from the page so it can be tested on its own.
   - read: the saved list from storage; anything that is not a list reads as empty.
   - write: saves the list; when storage is full, drops the oldest drawings until it fits.
   - put: the list with one drawing put first (replacing an older copy of it), cut to the most it keeps.
   - unchanged: whether a reopened drawing is still exactly as it was opened (then nothing new needs saving).
   - entry: the saved form of the drawing on screen; with no notes on screen, the ones saved before stay.
   No DOM: app.js passes in localStorage and the drawing's state. */
(function (global) {
  'use strict';

  var KEY = 'cs.recent', MAX = 20;

  function read(storage) {
    try { var l = JSON.parse(storage.getItem(KEY) || '[]'); return Array.isArray(l) ? l.filter(drawing) : []; } catch (e) { return []; }
  }
  // A stored entry worth showing: an object with a circuit. Anything else (null, a number, a circuit-less entry left
  // by an old version or a broken write) is left out, so one bad entry can't break the whole list.
  function drawing(x) { return !!x && typeof x === 'object' && !Array.isArray(x) && !!x.circuit && typeof x.circuit === 'object'; }
  function write(storage, list) {
    if (!list.length) {   // the last drawing removed: save the empty list (or drop the key), never leave the old one
      try { storage.setItem(KEY, '[]'); } catch (e) { try { storage.removeItem(KEY); } catch (e2) {} }
      return;
    }
    for (var n = list.length; n > 0; n--) {   // when storage is full, drop the oldest until it fits
      try { storage.setItem(KEY, JSON.stringify(list.slice(0, n))); return; } catch (e) {}
    }
    // not even one drawing fits: the saved list is left as it was
  }
  function put(list, item, max) {
    list = list.filter(function (x) { return x && x.id !== item.id; });
    list.unshift(item);
    return list.slice(0, max || MAX);
  }
  function unchanged(drawId, forkFrom, circuit) { return !drawId && !!forkFrom && forkFrom === JSON.stringify(circuit); }
  function entry(id, title, at, circuit, notes, old) {
    return { id: id, title: title || 'Schematic', at: at, circuit: circuit, notes: notes || (old && old.notes) || null };
  }

  global.Recent = { KEY: KEY, MAX: MAX, read: read, write: write, put: put, unchanged: unchanged, entry: entry };
})(typeof window !== 'undefined' ? window : globalThis);
