/* Schemata - where "Add part" puts a new part (#224; tests/freespot.test.js). Pure geometry, no DOM.
   FreeSpot.find(parts, segments, opts) -> { x, y }
     parts: [{ x, y }] the part centres (and anything else to keep clear of); segments: [{ x1, y1, x2, y2 }] the wires, in
     the same units; opts.width (default 16): how far the new part's centre stays from every part centre and every wire
     (distance to the whole segment, not only its ends).
   The spot is on the 8-unit grid, at x >= 8 and y >= 8. The scan goes row by row over the drawing's own width (at least
   four part-widths), from its top-left, and goes on in new rows below it: free room inside the drawing is used first,
   and many adds grow the drawing downwards in rows rather than into one long line. An empty drawing gives { x: 20, y: 20 }. */
(function (global) {
  'use strict';
  var GRID = 8, MAX_ROWS = 2000;
  function segDist(px, py, s) {
    var dx = s.x2 - s.x1, dy = s.y2 - s.y1, l2 = dx * dx + dy * dy;
    var t = l2 ? Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / l2)) : 0;
    return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
  }
  var finite = function (v) { return typeof v === 'number' && isFinite(v); };
  function find(parts, segments, opts) {
    var w = opts && finite(opts.width) && opts.width > 0 ? opts.width : 16;
    var ps = (Array.isArray(parts) ? parts : []).filter(function (p) { return p && finite(p.x) && finite(p.y); });
    var ss = (Array.isArray(segments) ? segments : []).filter(function (s) { return s && finite(s.x1) && finite(s.y1) && finite(s.x2) && finite(s.y2); });
    if (!ps.length && !ss.length) return { x: 20, y: 20 };
    var minX = Infinity, minY = Infinity, maxX = -Infinity;
    ps.forEach(function (p) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); });
    ss.forEach(function (s) { minX = Math.min(minX, s.x1, s.x2); maxX = Math.max(maxX, s.x1, s.x2); minY = Math.min(minY, s.y1, s.y2); });
    var x0 = Math.max(GRID, Math.floor(minX / GRID) * GRID), y0 = Math.max(GRID, Math.floor(minY / GRID) * GRID);
    var x1 = Math.max(Math.floor(maxX / GRID) * GRID, x0 + 4 * w);
    var free = function (x, y) {
      for (var i = 0; i < ps.length; i++) if (Math.hypot(ps[i].x - x, ps[i].y - y) < w) return false;
      for (var j = 0; j < ss.length; j++) if (segDist(x, y, ss[j]) < w) return false;
      return true;
    };
    for (var r = 0, y = y0; r < MAX_ROWS; r++, y += GRID) {
      for (var x = x0; x <= x1; x += GRID) if (free(x, y)) return { x: x, y: y };
    }
    return { x: x0, y: y };   // not reached in practice: below every row scanned
  }
  var FreeSpot = { find: find };
  if (typeof module !== 'undefined' && module.exports) module.exports = FreeSpot;
  else global.FreeSpot = FreeSpot;
})(typeof window !== 'undefined' ? window : globalThis);
