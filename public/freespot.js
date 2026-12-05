/* Schemata - where "Add part" puts a new part (#224; tests/freespot.test.js, tests/freespot-boxes.test.js). Pure geometry, no DOM.
   FreeSpot.find(parts, segments, opts) -> { x, y }
     parts: [{ x, y, box? }] the part centres, each with box = { x0, y0, x1, y1 } (absolute) around its symbol and its name and
       value text when known; segments: [{ x1, y1, x2, y2 }] the wires, in the same units.
     opts.width (default 16): the new centre stays this far from every part centre and every wire (the whole segment).
     opts.box: the new part's own box relative to its centre (its symbol and labels); with it, that box grown by opts.gap
       (default 2) overlaps no part box and crosses no wire.
     opts.aspect (default 1.3): the width / height the rows grow toward (app.js passes the paper's).
   The spot is on the 8-unit grid, at x >= 8 and y >= 8. The scan goes row by row from the drawing's top-left over a row
   as wide as the wires reach, or as wide as the aspect asks for its height, whichever is wider (at least four part-widths): free
   room inside the drawing is used first, then new rows below it, and the rows widen as it grows. An empty drawing gives
   { x: 20, y: 20 }. */
(function (global) {
  'use strict';
  var GRID = 8, MAX_ROWS = 2000;
  function segDist(px, py, s) {
    var dx = s.x2 - s.x1, dy = s.y2 - s.y1, l2 = dx * dx + dy * dy;
    var t = l2 ? Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / l2)) : 0;
    return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
  }
  // does segment s pass through rectangle r (Liang-Barsky clipping)?
  function crosses(r, s) {
    var t0 = 0, t1 = 1, dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    var ps = [-dx, dx, -dy, dy], qs = [s.x1 - r.x0, r.x1 - s.x1, s.y1 - r.y0, r.y1 - s.y1];
    for (var i = 0; i < 4; i++) {
      var p = ps[i], q = qs[i];
      if (p === 0) { if (q < 0) return false; continue; }
      var t = q / p;
      if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
      else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return true;
  }
  var finite = function (v) { return typeof v === 'number' && isFinite(v); };
  var isBox = function (b) { return b && finite(b.x0) && finite(b.y0) && finite(b.x1) && finite(b.y1); };
  function find(parts, segments, opts) {
    opts = opts || {};
    var w = finite(opts.width) && opts.width > 0 ? opts.width : 16;
    var gap = finite(opts.gap) && opts.gap >= 0 ? opts.gap : 2;
    var aspect = finite(opts.aspect) && opts.aspect > 0 ? opts.aspect : 1.3;
    var own = isBox(opts.box) ? opts.box : null;
    var ps = (Array.isArray(parts) ? parts : []).filter(function (p) { return p && finite(p.x) && finite(p.y); });
    var ss = (Array.isArray(segments) ? segments : []).filter(function (s) { return s && finite(s.x1) && finite(s.y1) && finite(s.x2) && finite(s.y2); });
    var boxes = ps.map(function (p) { return p.box; }).filter(isBox);
    if (!ps.length && !ss.length) return { x: 20, y: 20 };
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var grow = function (x0, y0, x1, y1) { minX = Math.min(minX, x0); minY = Math.min(minY, y0); maxX = Math.max(maxX, x1); maxY = Math.max(maxY, y1); };
    ps.forEach(function (p) { grow(p.x, p.y, p.x, p.y); });
    ss.forEach(function (s) { grow(Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.max(s.x1, s.x2), Math.max(s.y1, s.y2)); });
    boxes.forEach(function (b) { grow(b.x0, b.y0, b.x1, b.y1); });
    var x0 = Math.max(GRID, Math.floor(minX / GRID) * GRID), y0 = Math.max(GRID, Math.floor(minY / GRID) * GRID);
    // the row: as wide as the wires reach (the drawing as read; added parts have none), or as the aspect asks for the
    // height, so it widens only as the drawing grows down. Its own width would feed on each add and run off to the right.
    var wireW = ss.length ? Math.max.apply(null, ss.map(function (s) { return Math.max(s.x1, s.x2); })) - Math.min.apply(null, ss.map(function (s) { return Math.min(s.x1, s.x2); })) : 0;
    var span = Math.max(wireW, aspect * (maxY - minY), 4 * w);
    var x1 = x0 + Math.floor(span / GRID) * GRID;
    var free = function (x, y) {
      for (var i = 0; i < ps.length; i++) if (Math.hypot(ps[i].x - x, ps[i].y - y) < w) return false;
      for (var j = 0; j < ss.length; j++) if (segDist(x, y, ss[j]) < w) return false;
      if (!own) return true;
      var r = { x0: x + own.x0 - gap, y0: y + own.y0 - gap, x1: x + own.x1 + gap, y1: y + own.y1 + gap };
      if (r.x0 < 0 || r.y0 < 0) return false;   // its labels stay on the page
      for (var k = 0; k < boxes.length; k++) { var b = boxes[k]; if (r.x0 < b.x1 && b.x0 < r.x1 && r.y0 < b.y1 && b.y0 < r.y1) return false; }
      for (var m = 0; m < ss.length; m++) if (crosses(r, ss[m])) return false;
      return true;
    };
    for (var n = 0, y = y0; n < MAX_ROWS; n++, y += GRID) {
      for (var x = x0; x <= x1; x += GRID) if (free(x, y)) return { x: x, y: y };
    }
    return { x: x0, y: y };   // not reached in practice: below every row scanned
  }
  var FreeSpot = { find: find };
  if (typeof module !== 'undefined' && module.exports) module.exports = FreeSpot;
  else global.FreeSpot = FreeSpot;
})(typeof window !== 'undefined' ? window : globalThis);
