/* Schemata - stepping through a drawing's parts from the keyboard (tests/partnav.test.js); public/app.js selects them.
   nextPart(components, currentId, dir): the id of the part after (dir 1) or before (dir -1) currentId in reading
   order, top to bottom (y), then left to right (x), wrapping round at both ends. With no current id, or one not in
   the list, it starts at the first (dir 1) or the last (dir -1). An empty list gives null. The list is not changed.
   partLabel(c): the part in words for a screen reader, "R1, resistor, 10k"; with no value, just "D1, led". */
(function (global) {
  'use strict';
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : 0; }
  function nextPart(components, currentId, dir) {
    var list = (Array.isArray(components) ? components : []).filter(function (c) { return c && c.id != null; })
      .map(function (c, i) { return { id: c.id, x: num(c.x), y: num(c.y), i: i }; })
      .sort(function (a, b) { return a.y - b.y || a.x - b.x || a.i - b.i; });
    if (!list.length) return null;
    var back = dir < 0, at = -1;
    for (var k = 0; k < list.length; k++) if (list[k].id === currentId) { at = k; break; }
    if (at < 0) return list[back ? list.length - 1 : 0].id;
    return list[(at + (back ? -1 : 1) + list.length) % list.length].id;
  }
  function partLabel(c) {
    c = c || {};
    return [c.id, c.type && String(c.type).replace(/_/g, ' '), c.value]
      .filter(function (v) { return v != null && String(v).trim() !== ''; })
      .map(function (v) { return String(v).trim(); }).join(', ');
  }
  var api = { nextPart: nextPart, partLabel: partLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.PartNav = api;
})(typeof window !== 'undefined' ? window : globalThis);
