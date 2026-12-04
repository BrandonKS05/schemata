/* Schemata - the scan's arithmetic, kept apart from the page so it can be tested on its own.
   - nudgeText: the words that say which way to move the page when the circuit is cut off.
   - labelSpots: where each target box's label goes around its reticle, covering as little as it can.
   - circuitSig: one string that changes whenever the circuit's parts, values or wires change.
   - fitLayout: the scale and offset that lay a drawing's places onto the schematic grid.
   No DOM and no app state: app.js measures the page, calls these and applies what they return. */
(function (global) {
  'use strict';

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  // cut: which sides of the shown picture cut the circuit off ({ l, t, r, b }). Cut off on two opposite sides, the
  // circuit is too big; otherwise the page should slide away from the cutting sides.
  function nudgeText(cut) {
    var dx = (cut.l ? 1 : 0) - (cut.r ? 1 : 0), dy = (cut.t ? 1 : 0) - (cut.b ? 1 : 0), words = [];
    if ((cut.l && cut.r) || (cut.t && cut.b)) return 'Cut off · zoom out or move back';
    if (dy) words.push(dy > 0 ? 'down' : 'up');
    if (dx) words.push(dx > 0 ? 'right' : 'left');
    return 'Move the page ' + words.join(' and ') + ' ' + (dy && dx ? (dy > 0 ? (dx > 0 ? '↘' : '↙') : (dx > 0 ? '↗' : '↖')) : dy ? (dy > 0 ? '↓' : '↑') : (dx > 0 ? '→' : '←'));
  }

  // Each label goes on the first place around its reticle (below right, below left, above right, above left, then
  // beside and straight above or below) where it covers no other label, no other reticle and nothing in `keep` (the
  // camera's own controls), and stays inside `box`; if no place is free, the one that covers least. Left to right,
  // so the labels settle the same way every time.
  //   pts: [{ x, y, w, h, big }] reticle centres and label sizes; keep: [{ x0, y0, x1, y1 }]; box: { width, height }
  //   returns, in the order of pts: [{ o: [left, top] from the reticle centre, r: the label's rectangle, flip }]
  function labelSpots(pts, keep, box) {
    keep = keep.slice();
    pts.forEach(function (p) { var h = p.big ? 26 : 16; keep.push({ x0: p.x - h, y0: p.y - h, x1: p.x + h, y1: p.y + h, own: p }); });
    var over = function (a, b) { return Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)); };
    var out = new Array(pts.length);
    pts.map(function (p, i) { return { p: p, i: i }; }).sort(function (a, b) { return a.p.x - b.p.x || a.p.y - b.p.y; }).forEach(function (e) {
      var p = e.p, w = p.w, h = p.h, dx = p.big ? 30 : 20, dy = p.big ? 20 : 12, best = null;
      var spots = [[dx, dy], [-dx - w, dy], [dx, -dy - h], [-dx - w, -dy - h],   // the four corners
                   [dx + 4, -h / 2], [-dx - 4 - w, -h / 2], [-w / 2, -dy - 8 - h], [-w / 2, dy + 8]];   // beside, above, below
      spots.forEach(function (o) {
        var r = { x0: p.x + o[0], y0: p.y + o[1], x1: p.x + o[0] + w, y1: p.y + o[1] + h };
        var cost = 20 * ((Math.max(0, -r.x0) + Math.max(0, r.x1 - box.width)) * h + (Math.max(0, -r.y0) + Math.max(0, r.y1 - box.height)) * w);   // cut off is worst
        keep.forEach(function (q) { if (q.own !== p) cost += over(r, q); });
        if (!best || cost < best.cost - 1) best = { cost: cost, o: o, r: r };
      });
      out[e.i] = { o: best.o, r: best.r, flip: best.r.x1 <= p.x };   // flip: its edge mark on the side facing the reticle
      keep.push(best.r);
    });
    return out;
  }

  // components: [{ id, type, value }], wires: [{ from, to }]. Order does not matter, nor which end a wire starts at.
  function circuitSig(components, wires) {
    var cs = components.map(function (c) { return [c.id, c.type, c.value || ''].join('|'); }).sort();
    var ws = wires.map(function (w) { var a = String(w.from), b = String(w.to); return a < b ? a + '>' + b : b + '>' + a; }).sort();
    return cs.join(';') + '#' + ws.join(';');
  }

  // The scale and offset that lay these source-pixel places onto the grid. pts: [{ x, y, big }];
  // LAY: { near, small, min, max } grid units: spacing for two symbols, for a symbol and a dot, and the drawing's span.
  function fitLayout(pts, LAY) {
    if (!pts.length) return null;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, tight = Infinity, near = [];
    pts.forEach(function (p) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); });
    // Each part's nearest neighbour, as the distance over the room the two need. The scale comes from the typical
    // spacing (the lower quarter of these), not from the single closest pair: one part drawn right beside another
    // would otherwise spread the whole schematic thin. The closest pair still keeps at least half its room, and
    // separate() pushes apart whatever ends up too close.
    for (var i = 0; i < pts.length; i++) {
      var best = Infinity;
      for (var j = 0; j < pts.length; j++) {
        if (i === j) continue;
        var d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y), need = pts[i].big && pts[j].big ? LAY.near : LAY.small;
        if (d > 1) best = Math.min(best, d / need);
      }
      if (isFinite(best)) { near.push(best); tight = Math.min(tight, best); }
    }
    if (near.length) { near.sort(function (a, b) { return a - b; }); tight = Math.min(near[Math.floor((near.length - 1) / 4)], tight * 2); }
    var span = Math.max(maxX - minX, maxY - minY, 1);
    var sc = clamp(isFinite(tight) ? 1 / tight : 100 / span, LAY.min / span, LAY.max / span);
    return { s: sc, ox: 10 - minX * sc, oy: 10 - minY * sc };
  }

  global.ScanMath = { nudgeText: nudgeText, labelSpots: labelSpots, circuitSig: circuitSig, fitLayout: fitLayout };
})(typeof window !== 'undefined' ? window : globalThis);
