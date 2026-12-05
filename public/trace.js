/* Schemata - live ink tracer.
   Finds the drawn lines in a camera frame (adaptive threshold → Zhang-Suen thinning → prune specks)
   and returns a one-pixel skeleton the page draws as a glow over the camera, so you can see
   exactly which strokes the reader is looking at. Pure typed-array JS, no dependencies.
   Exposed as window.Trace (and as module.exports in node, for the tests). */
(function (global) {
  'use strict';
  function Tracer(W, H) {
    this.W = W; this.H = H;
    var n = W * H;
    this.gray = new Uint8Array(n);
    this.sat = new Uint32Array((W + 1) * (H + 1));
    this.mask = new Uint8Array(n);
    this.pad = new Uint8Array((W + 2) * (H + 2));
    this.del = new Int32Array((W + 2) * (H + 2));
    this.skel = new Uint8Array(n);
    this.seen = new Uint8Array(n);
    this.stack = new Int32Array(n);
    this.comp = new Int32Array(n);
    this.img = null;
    this.count = 0;
  }
  Tracer.prototype.toGray = function (data) {
    var g = this.gray;
    for (var i = 0, j = 0, n = g.length; j < n; i += 4, j++) g[j] = (data[i] * 77 + data[i + 1] * 151 + data[i + 2] * 28) >> 8;
  };
  Tracer.prototype.threshold = function (contrast, radius) {
    var W = this.W, H = this.H, g = this.gray, sat = this.sat, out = this.mask, SW = W + 1;
    for (var y = 1; y <= H; y++) {
      var row = 0, base = y * SW, prev = (y - 1) * SW, src = (y - 1) * W;
      for (var x = 1; x <= W; x++) { row += g[src + x - 1]; sat[base + x] = sat[prev + x] + row; }
    }
    for (var yy = 0; yy < H; yy++) {
      var y0 = yy - radius < 0 ? 0 : yy - radius, y1 = yy + radius + 1 > H ? H : yy + radius + 1;
      var r0 = y0 * SW, r1 = y1 * SW, rows = y1 - y0;
      for (var xx = 0; xx < W; xx++) {
        var x0 = xx - radius < 0 ? 0 : xx - radius, x1 = xx + radius + 1 > W ? W : xx + radius + 1;
        var sum = sat[r1 + x1] - sat[r0 + x1] - sat[r1 + x0] + sat[r0 + x0];
        var mean = sum / (rows * (x1 - x0));
        out[yy * W + xx] = (mean > 80 && g[yy * W + xx] < mean - contrast) ? 1 : 0;
      }
    }
  };
  Tracer.prototype.thin = function () {
    var W = this.W, H = this.H, PW = W + 2, p = this.pad, del = this.del, mask = this.mask;
    p.fill(0);
    for (var y = 0; y < H; y++) { var o = (y + 1) * PW + 1, s = y * W; for (var x = 0; x < W; x++) p[o + x] = mask[s + x]; }
    var changed = true, iter = 0;
    while (changed && iter++ < 40) {
      changed = false;
      for (var step = 0; step < 2; step++) {
        var n = 0;
        for (var yy = 1; yy <= H; yy++) {
          for (var xx = 1, i = yy * PW + 1; xx <= W; xx++, i++) {
            if (!p[i]) continue;
            var p2 = p[i - PW], p3 = p[i - PW + 1], p4 = p[i + 1], p5 = p[i + PW + 1], p6 = p[i + PW], p7 = p[i + PW - 1], p8 = p[i - 1], p9 = p[i - PW - 1];
            var B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
            if (B < 2 || B > 6) continue;
            var A = (p2 === 0 && p3 === 1 ? 1 : 0) + (p3 === 0 && p4 === 1 ? 1 : 0) + (p4 === 0 && p5 === 1 ? 1 : 0) + (p5 === 0 && p6 === 1 ? 1 : 0) +
                    (p6 === 0 && p7 === 1 ? 1 : 0) + (p7 === 0 && p8 === 1 ? 1 : 0) + (p8 === 0 && p9 === 1 ? 1 : 0) + (p9 === 0 && p2 === 1 ? 1 : 0);
            if (A !== 1) continue;
            if (step === 0) { if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue; }
            else if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
            del[n++] = i;
          }
        }
        for (var k = 0; k < n; k++) p[del[k]] = 0;
        if (n) changed = true;
      }
    }
    var sk = this.skel;
    for (var y2 = 0; y2 < H; y2++) { var o2 = (y2 + 1) * PW + 1, s2 = y2 * W; for (var x2 = 0; x2 < W; x2++) sk[s2 + x2] = p[o2 + x2]; }
  };
  Tracer.prototype.prune = function (minSize) {
    var W = this.W, H = this.H, sk = this.skel, seen = this.seen, stack = this.stack, comp = this.comp, kept = 0;
    seen.fill(0);
    for (var i = 0, n = W * H; i < n; i++) {
      if (!sk[i] || seen[i]) continue;
      var sp = 0, cn = 0;
      stack[sp++] = i; seen[i] = 1;
      while (sp) {
        var j = stack[--sp]; comp[cn++] = j;
        var x = j % W, y = (j - x) / W;
        for (var dy = -1; dy <= 1; dy++) {
          var yy = y + dy; if (yy < 0 || yy >= H) continue;
          for (var dx = -1; dx <= 1; dx++) {
            var xx = x + dx; if (xx < 0 || xx >= W || (!dx && !dy)) continue;
            var k = yy * W + xx;
            if (sk[k] && !seen[k]) { seen[k] = 1; stack[sp++] = k; }
          }
        }
      }
      if (cn < minSize) for (var m = 0; m < cn; m++) sk[comp[m]] = 0; else kept += cn;
    }
    return kept;
  };
  Tracer.prototype.run = function (imageData, opts) {
    opts = opts || {};
    this.toGray(imageData.data);
    this.threshold(opts.contrast || 22, opts.radius || Math.max(6, Math.round(this.W / 28)));
    this.thin();
    this.count = this.prune(opts.minSize || 7);
    return this.count;
  };
  // Skeleton as an RGBA image in the given colour; `alpha` (0..1) scales opacity, `band` optionally
  // brightens the columns inside [band.x0, band.x1) so a moving sweep can show where the reading is.
  Tracer.prototype.image = function (rgb, alpha, band) {
    var W = this.W, H = this.H, sk = this.skel;
    if (!this.img || this.img.width !== W || this.img.height !== H) this.img = new ImageData(W, H);
    var d = this.img.data, a = Math.round((alpha == null ? 1 : alpha) * 255);
    var bx0 = band ? band.x0 : -1, bx1 = band ? band.x1 : -1;
    for (var i = 0, j = 0, n = W * H; i < n; i++, j += 4) {
      if (sk[i]) {
        var x = i % W, inBand = x >= bx0 && x < bx1;
        d[j] = inBand ? 255 : rgb[0]; d[j + 1] = inBand ? 255 : rgb[1]; d[j + 2] = inBand ? 255 : rgb[2]; d[j + 3] = inBand ? 255 : a;
      } else d[j + 3] = 0;
    }
    return this.img;
  };
  // Feature points of the skeleton for the HUD: line ends (one branch) and junctions (three or more branches,
  // by crossing number, so a staircase pixel on a diagonal line is not one), at most `max` of them spread over
  // the whole picture. Returns { x, y: Int16Array, kind: Uint8Array (1 end, 2 junction), n }.
  Tracer.prototype.features = function (max) {
    var W = this.W, H = this.H, sk = this.skel, taken = this.seen, cap = 4096;
    if (!this.cx) { this.cx = new Int16Array(cap); this.cy = new Int16Array(cap); this.ck = new Uint8Array(cap); }
    var cx = this.cx, cy = this.cy, ck = this.ck, n = 0;
    taken.fill(0);
    for (var y = 1; y < H - 1 && n < cap; y++) {
      for (var x = 1, i = y * W + 1; x < W - 1 && n < cap; x++, i++) {
        if (!sk[i]) continue;
        var p2 = sk[i - W], p3 = sk[i - W + 1], p4 = sk[i + 1], p5 = sk[i + W + 1], p6 = sk[i + W], p7 = sk[i + W - 1], p8 = sk[i - 1], p9 = sk[i - W - 1];
        var B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        var A = (p2 === 0 && p3 === 1 ? 1 : 0) + (p3 === 0 && p4 === 1 ? 1 : 0) + (p4 === 0 && p5 === 1 ? 1 : 0) + (p5 === 0 && p6 === 1 ? 1 : 0) +
                (p6 === 0 && p7 === 1 ? 1 : 0) + (p7 === 0 && p8 === 1 ? 1 : 0) + (p8 === 0 && p9 === 1 ? 1 : 0) + (p9 === 0 && p2 === 1 ? 1 : 0);
        if (A === 1 && B <= 2) { cx[n] = x; cy[n] = y; ck[n++] = 1; }
        else if (A >= 3) {
          if (taken[i]) continue;
          for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) { var yy = y + dy, xx = x + dx; if (yy >= 0 && yy < H && xx >= 0 && xx < W) taken[yy * W + xx] = 1; }
          cx[n] = x; cy[n] = y; ck[n++] = 2;
        }
      }
    }
    if (!this.feat || this.feat.x.length !== max) this.feat = { x: new Int16Array(max), y: new Int16Array(max), kind: new Uint8Array(max), n: 0, ends: 0, junctions: 0 };
    var f = this.feat, step = n > max ? n / max : 1, m = 0, ends = 0, junctions = 0;
    for (var k = 0; k < n; k++) { if (ck[k] === 2) junctions++; else ends++; }
    for (var q = 0; q < n && m < max; q += step) { var j = Math.floor(q); f.x[m] = cx[j]; f.y[m] = cy[j]; f.kind[m++] = ck[j]; }
    f.n = m; f.ends = ends; f.junctions = junctions;
    return f;
  };
  global.Trace = { Tracer: Tracer };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.Trace;
})(typeof window !== 'undefined' ? window : globalThis);
