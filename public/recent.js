/* Schemata - the recent drawings list, kept apart from the page so it can be tested on its own.
   - read: the saved list from storage; anything that is not a list reads as empty.
   - write: saves the list; when storage is full, drops the oldest drawings until it fits.
   - put: the list with one drawing put first (replacing an older copy of it), cut to the most it keeps.
   - unchanged: whether a reopened drawing is still exactly as it was opened (then nothing new needs saving).
   - entry: the saved form of the drawing on screen; with no notes on screen, the ones saved before stay.
   - summary: what a row of the list says about a saved drawing ({ title, parts, when }); it never throws, so one odd
     entry (components not a list, no time saved) can't blank the whole list.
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

  // isNet(c): whether a component is a net (node, terminal...) rather than a part, as app.js counts them.
  // when: a short local date and time, or '' when the saved time is missing or not a valid one.
  function summary(item, isNet) {
    item = item && typeof item === 'object' ? item : {};
    var circuit = item.circuit && typeof item.circuit === 'object' ? item.circuit : {};
    var list = Array.isArray(circuit.components) ? circuit.components : [];
    var parts = list.filter(function (c) {
      if (!c || typeof c !== 'object') return false;
      try { return !(isNet && isNet(c)); } catch (e) { return true; }
    }).length;
    var at = typeof item.at === 'number' ? item.at : NaN, when = '';
    if (isFinite(at)) {
      try { when = new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { when = ''; }
      if (/invalid/i.test(when)) when = '';
    }
    return { title: typeof item.title === 'string' && item.title ? item.title : 'Schematic', parts: parts, when: when };
  }

  // The Open button's name: "Open <title>", the title the row shows, so each row's button says which drawing (#226).
  function openLabel(item) { return 'Open ' + summary(item).title; }
  // After row `index` of `count` is removed, what takes focus: the Remove button of the row now at that place (the one
  // before, when the last went), or the dialog's close button when no row is left (#226).
  function focusAfterRemove(count, index) {
    var left = (Number(count) || 0) - 1;
    if (left <= 0) return { to: 'close' };
    var i = Math.max(0, Math.min(Number(index) || 0, left - 1));
    return { to: 'remove', index: i };
  }
  global.Recent = { KEY: KEY, MAX: MAX, read: read, write: write, put: put, unchanged: unchanged, entry: entry, summary: summary,
    openLabel: openLabel, focusAfterRemove: focusAfterRemove };
})(typeof window !== 'undefined' ? window : globalThis);
