/* Schemata - DeskVision: the frame analysis behind the desk set-up (Room Scan, then Desk Alignment). Pure functions
   and small state machines over grey frames, with no DOM and no camera, so node tests can drive them
   (tests/deskvision-*.test.js); public/app.js feeds them frames it has already shrunk to about 320 px wide.
   Frames stay in memory: nothing here keeps, saves or sends a picture.
   A frame is { w, h, data: Uint8Array } of 8-bit grey, row-major. */
(function (global) {
  'use strict';

  // ---- frames and metrics (#144) ----------------------------------------------------------------------------------
  // A frame is { w, h, data: Uint8Array } of 8-bit grey, row-major. Everything here reads frames and returns numbers;
  // nothing keeps or sends a picture.

  // RGBA bytes -> a grey frame at most targetW wide (Rec. 601 luma), shrunk by averaging every source pixel into the
  // output pixel it falls in, so each output pixel is the mean of its patch. Narrower pictures are only converted.
  function toGray(rgba, w, h, targetW) {
    targetW = targetW || 320;
    var tw = w <= targetW ? w : targetW, th = w <= targetW ? h : Math.max(1, Math.round(h * tw / w));
    var out = new Uint8Array(tw * th);
    if (tw === w && th === h) {
      for (var i = 0, j = 0; i < out.length; i++, j += 4) out[i] = Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]);
      return { w: tw, h: th, data: out };
    }
    var sum = new Float64Array(tw * th), cnt = new Uint32Array(tw * th), colOf = new Uint32Array(w);
    for (var x = 0; x < w; x++) colOf[x] = Math.min(tw - 1, Math.floor(x * tw / w));
    for (var y = 0; y < h; y++) {
      var row = Math.min(th - 1, Math.floor(y * th / h)) * tw, p = y * w * 4;
      for (x = 0; x < w; x++, p += 4) {
        var k = row + colOf[x];
        sum[k] += 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]; cnt[k]++;
      }
    }
    for (i = 0; i < out.length; i++) out[i] = cnt[i] ? Math.round(sum[i] / cnt[i]) : 0;
    return { w: tw, h: th, data: out };
  }

  // { mean: 0-255, level: 'dim' under 50, 'bright' over 200, else 'good' }
  function light(frame) {
    var d = frame.data, s = 0;
    for (var i = 0; i < d.length; i++) s += d[i];
    var mean = d.length ? s / d.length : 0;
    return { mean: mean, level: mean < 50 ? 'dim' : mean > 200 ? 'bright' : 'good' };
  }

  // The variance of the 4-neighbour Laplacian over the inner pixels: 0 for a flat picture, higher the crisper its edges.
  function sharpness(frame) {
    var w = frame.w, h = frame.h, d = frame.data, n = 0, s = 0, s2 = 0;
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1, i = y * w + 1; x < w - 1; x++, i++) {
        var l = 4 * d[i] - d[i - 1] - d[i + 1] - d[i - w] - d[i + w];
        s += l; s2 += l * l; n++;
      }
    }
    if (!n) return 0;
    var m = s / n;
    return Math.max(0, s2 / n - m * m);
  }

  // ---- feature points and optical flow (#145) ---------------------------------------------------------------------

  // Sobel gradients of a frame as two Float32Arrays (0 on the one-pixel border).
  function gradients(frame) {
    var w = frame.w, h = frame.h, d = frame.data, gx = new Float32Array(w * h), gy = new Float32Array(w * h);
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1, i = y * w + 1; x < w - 1; x++, i++) {
        var a = d[i - w - 1], b = d[i - w], c = d[i - w + 1], e = d[i - 1], f = d[i + 1], g = d[i + w - 1], k = d[i + w], l = d[i + w + 1];
        gx[i] = (c + 2 * f + l - a - 2 * e - g) / 8;
        gy[i] = (g + 2 * k + l - a - 2 * b - c) / 8;
      }
    }
    return { gx: gx, gy: gy };
  }
  // Box sum of radius r (separable), in place into a new array.
  function boxSum(src, w, h, r) {
    var tmp = new Float32Array(w * h), out = new Float32Array(w * h), x, y, s;
    for (y = 0; y < h; y++) {
      var row = y * w; s = 0;
      for (x = -r; x <= r; x++) if (x >= 0 && x < w) s += src[row + x];
      for (x = 0; x < w; x++) {
        tmp[row + x] = s;
        var add = x + r + 1, sub = x - r;
        if (add < w) s += src[row + add];
        if (sub >= 0) s -= src[row + sub];
      }
    }
    for (x = 0; x < w; x++) {
      s = 0;
      for (y = -r; y <= r; y++) if (y >= 0 && y < h) s += tmp[y * w + x];
      for (y = 0; y < h; y++) {
        out[y * w + x] = s;
        var a2 = y + r + 1, b2 = y - r;
        if (a2 < h) s += tmp[a2 * w + x];
        if (b2 >= 0) s -= tmp[b2 * w + x];
      }
    }
    return out;
  }

  // Corner points: the Harris response (k 0.04, a 5x5 window over Sobel gradients), local maxima within 2 px, above
  // `threshold` (default: 1% of the strongest response, and never a flat or straight-edge spot), strongest first,
  // at most `max`. Points closer than 3 px to the border are left out. Ties keep raster order, so it is deterministic.
  function features(frame, opts) {
    opts = opts || {};
    var max = opts.max != null ? opts.max : 300, w = frame.w, h = frame.h, g = gradients(frame), n = w * h, i;
    var xx = new Float32Array(n), yy = new Float32Array(n), xy = new Float32Array(n);
    for (i = 0; i < n; i++) { var a = g.gx[i], b = g.gy[i]; xx[i] = a * a; yy[i] = b * b; xy[i] = a * b; }
    var sxx = boxSum(xx, w, h, 2), syy = boxSum(yy, w, h, 2), sxy = boxSum(xy, w, h, 2), R = new Float32Array(n), top = 0;
    for (i = 0; i < n; i++) {
      var det = sxx[i] * syy[i] - sxy[i] * sxy[i], tr = sxx[i] + syy[i];
      R[i] = det - 0.04 * tr * tr;
      if (R[i] > top) top = R[i];
    }
    var thr = opts.threshold != null ? opts.threshold : Math.max(top * 0.01, 1);
    var pts = [], B = 3;
    for (var y = B; y < h - B; y++) {
      for (var x = B; x < w - B; x++) {
        i = y * w + x;
        var r = R[i];
        if (r <= thr) continue;
        var best = true;
        for (var dy = -2; dy <= 2 && best; dy++) for (var dx = -2; dx <= 2; dx++) {
          if (!dx && !dy) continue;
          var q = R[i + dy * w + dx];
          if (q > r || (q === r && (dy < 0 || (dy === 0 && dx < 0)))) { best = false; break; }   // plateaus: the first pixel wins
        }
        if (!best) continue;
        // refine to the centre of the response around it (positive part, 5x5): a corner whose response is flat on top,
        // as on a clean checkerboard, comes out at its middle instead of the plateau's first pixel
        var sw = 0, sx = 0, sy = 0;
        for (var ry = -2; ry <= 2; ry++) for (var rx = -2; rx <= 2; rx++) {
          var v = R[i + ry * w + rx] - thr;
          if (v > 0) { sw += v; sx += v * rx; sy += v * ry; }
        }
        pts.push({ x: sw ? x + sx / sw : x, y: sw ? y + sy / sw : y, score: r });
      }
    }
    pts.sort(function (p, q) { return q.score - p.score || p.y - q.y || p.x - q.x; });
    return pts.length > max ? pts.slice(0, max) : pts;
  }

  // An image pyramid of a frame normalised to mean 128 and spread 40, so a camera that changes its exposure (gain)
  // or brightness (bias) between two frames gives the same picture to track. Level 0 is the frame, each next level
  // half the size by 2x2 averaging, each with central-difference gradients.
  function pyramid(frame, levels) {
    var src = frame.data, n = src.length, mean = 0, sd = 0, i;
    for (i = 0; i < n; i++) mean += src[i];
    mean /= n || 1;
    for (i = 0; i < n; i++) sd += (src[i] - mean) * (src[i] - mean);
    sd = Math.sqrt(sd / (n || 1)) || 1;
    var d0 = new Float32Array(n), k = 40 / sd;
    for (i = 0; i < n; i++) d0[i] = 128 + (src[i] - mean) * k;
    var out = [{ w: frame.w, h: frame.h, d: d0 }];
    for (var l = 1; l < levels; l++) {
      var p = out[l - 1], w = p.w >> 1, h = p.h >> 1;
      if (w < 16 || h < 16) break;
      var d = new Float32Array(w * h);
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
        i = 2 * y * p.w + 2 * x;
        d[y * w + x] = (p.d[i] + p.d[i + 1] + p.d[i + p.w] + p.d[i + p.w + 1]) / 4;
      }
      out.push({ w: w, h: h, d: d });
    }
    out.forEach(function (p) {
      var w = p.w, h = p.h, gx = new Float32Array(w * h), gy = new Float32Array(w * h);
      for (var y = 1; y < h - 1; y++) for (var x = 1, j = y * w + 1; x < w - 1; x++, j++) {
        gx[j] = (p.d[j + 1] - p.d[j - 1]) / 2; gy[j] = (p.d[j + w] - p.d[j - w]) / 2;
      }
      p.gx = gx; p.gy = gy;
    });
    return out;
  }
  function sample(a, w, x, y) {   // bilinear; the caller keeps (x, y) inside [0, w-1] x [0, h-1]
    var x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fy) + (a[i + w] * (1 - fx) + a[i + w + 1] * fx) * fy;
  }

  // One point through the pyramids A -> B: Lucas-Kanade on mean-subtracted windows of (2 win + 1)^2 pixels, coarse
  // to fine, starting from the guess (gx0, gy0) in level-0 pixels. -> [dx, dy] in level-0 pixels, or null when the
  // point is too close to the border or its window at full size is flat or one-directional.
  function lk(A, B, x, y, gx0, gy0, win) {
    var L = Math.min(A.length, B.length), side = 2 * win + 1, cnt = side * side;
    var Ix = new Float32Array(cnt), Iy = new Float32Array(cnt), I0 = new Float32Array(cnt), I1 = new Float32Array(cnt);
    var gx = gx0 / (1 << (L - 1)), gy = gy0 / (1 << (L - 1));
    for (var l = L - 1; l >= 0; l--) {
      var p = A[l], q = B[l], s = 1 / (1 << l), px = x * s, py = y * s;
      if (px < win + 1 || py < win + 1 || px > p.w - win - 2 || py > p.h - win - 2) {
        if (l === 0) return null;
        gx *= 2; gy *= 2; continue;
      }
      var G11 = 0, G12 = 0, G22 = 0, m0 = 0, k = 0, wy, wx;
      for (wy = -win; wy <= win; wy++) for (wx = -win; wx <= win; wx++, k++) {
        var X = px + wx, Y = py + wy, a = sample(p.gx, p.w, X, Y), b = sample(p.gy, p.w, X, Y);
        Ix[k] = a; Iy[k] = b; I0[k] = sample(p.d, p.w, X, Y); m0 += I0[k];
        G11 += a * a; G12 += a * b; G22 += b * b;
      }
      m0 /= cnt;
      var tr = G11 + G22, det = G11 * G22 - G12 * G12, minEig = (tr - Math.sqrt(Math.max(0, tr * tr - 4 * det))) / 2;
      if (minEig / cnt < 0.5 || det <= 0) {   // nothing to lock onto at this level
        if (l === 0) return null;
        gx *= 2; gy *= 2; continue;
      }
      var vx = 0, vy = 0;
      for (var it = 0; it < 12; it++) {
        var cx = px + gx + vx, cy = py + gy + vy;
        if (cx < win || cy < win || cx > q.w - win - 2 || cy > q.h - win - 2) break;
        var m1 = 0;
        for (k = 0, wy = -win; wy <= win; wy++) for (wx = -win; wx <= win; wx++, k++) { I1[k] = sample(q.d, q.w, cx + wx, cy + wy); m1 += I1[k]; }
        m1 /= cnt;
        var b1 = 0, b2 = 0;
        for (k = 0; k < cnt; k++) { var dI = (I0[k] - m0) - (I1[k] - m1); b1 += dI * Ix[k]; b2 += dI * Iy[k]; }
        var ex = (G22 * b1 - G12 * b2) / det, ey = (G11 * b2 - G12 * b1) / det;
        vx += ex; vy += ey;
        if (ex * ex + ey * ey < 1e-3) break;
      }
      gx += vx; gy += vy;
      if (l > 0) { gx *= 2; gy *= 2; }
    }
    return [gx, gy];
  }
  // Normalised cross-correlation of the full-size windows around (x, y) in A and (x2, y2) in B: 1 is the same
  // pattern, whatever the brightness or contrast.
  function ncc(A, B, x, y, x2, y2, win) {
    var p = A[0], q = B[0], sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
    for (var wy = -win; wy <= win; wy++) for (var wx = -win; wx <= win; wx++, n++) {
      var a = sample(p.d, p.w, x + wx, y + wy), b = sample(q.d, q.w, x2 + wx, y2 + wy);
      sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
    }
    var va = saa - sa * sa / n, vb = sbb - sb * sb / n;
    return va > 0 && vb > 0 ? (sab - sa * sb / n) / Math.sqrt(va * vb) : 0;
  }

  // Pyramidal Lucas-Kanade: where each point of `prev` went in `next`.
  //   -> [{ x, y, dx, dy, ok, conf }] in the order of `points`; x, y is the point as given, dx, dy where it moved.
  // Each frame is normalised first and each window compared without its mean, so a change of exposure between the
  // frames does not matter. A track is ok only when:
  //   - the point is clear of the border, and its window has texture in two directions (not flat, not one edge);
  //   - tracking it back from where it landed returns within 1 px of where it started (forward-backward check),
  //     which throws out the wrong local minima a large move can fall into;
  //   - the two windows match: normalised cross-correlation of at least 0.8.
  // conf (0-1) falls with the round-trip error and the mismatch: 1 for an exact match that comes back exactly.
  // levels defaults to 3, so the coarsest level of a 320 px frame is 80 px and a move of 10 px is 2.5 px there.
  function track(prev, next, points, opts) {
    opts = opts || {};
    var win = opts.win || 7, levels = Math.max(1, opts.levels || 3);
    var P = pyramid(prev, levels), N = pyramid(next, levels);
    return points.map(function (pt) {
      var fail = { x: pt.x, y: pt.y, dx: 0, dy: 0, ok: false, conf: 0 };
      if (pt.x < win + 1 || pt.y < win + 1 || pt.x > prev.w - win - 2 || pt.y > prev.h - win - 2) return fail;
      var f = lk(P, N, pt.x, pt.y, 0, 0, win);
      if (!f) return fail;
      var nx = pt.x + f[0], ny = pt.y + f[1];
      if (nx < win + 1 || ny < win + 1 || nx > next.w - win - 2 || ny > next.h - win - 2) return fail;
      var b = lk(N, P, nx, ny, -f[0], -f[1], win);
      if (!b) return fail;
      var fb = Math.hypot(f[0] + b[0], f[1] + b[1]);
      if (!(fb <= 1)) return fail;
      var c = ncc(P, N, pt.x, pt.y, nx, ny, win);
      if (!(c >= 0.8)) return fail;
      return { x: pt.x, y: pt.y, dx: f[0], dy: f[1], ok: true, conf: Math.max(0, Math.min(1, (c - 0.8) / 0.2)) * (1 - fb / 2) };
    });
  }

  function median(a) { if (!a.length) return 0; var s = a.slice().sort(function (p, q) { return p - q; }), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

  // How the laptop (its camera) turned, from the good tracks: { dx, dy, mag, dir, agree }. The scene moves the other
  // way from the camera. In the helper's set-up picture, which is mirrored (renderSetup in native/deskview.swift), the
  // scene moving right (dx > 0) means the camera turned to the user's left, and the scene moving down (dy > 0) that it
  // tilted up. mirrored: false flips left and right.
  // The shift is the median of the ok tracks, refined to the mean of those within 1 px of it (the inliers); agree is
  // the inliers' share of the ok tracks. dir is null under 0.75 px, or when fewer than half the tracks agree (they
  // point different ways, so no prompt is better than a wrong one); else it names the larger axis.
  function motion(tracks, opts) {
    var mirrored = !opts || opts.mirrored !== false;
    var good = (tracks || []).filter(function (t) { return t && t.ok; });
    if (!good.length) return { dx: 0, dy: 0, mag: 0, dir: null, agree: 0 };
    var mx = median(good.map(function (t) { return t.dx; })), my = median(good.map(function (t) { return t.dy; }));
    var inl = good.filter(function (t) { return Math.hypot(t.dx - mx, t.dy - my) <= 1; });
    var agree = inl.length / good.length, dx = mx, dy = my;
    var mag = Math.hypot(dx, dy), dir = null;
    if (agree >= 0.5 && mag >= 0.75) {
      if (Math.abs(dx) >= Math.abs(dy)) dir = (dx > 0) === mirrored ? 'left' : 'right';
      else dir = dy > 0 ? 'up' : 'down';
    }
    return { dx: dx, dy: dy, mag: mag, dir: dir, agree: agree };
  }

  // ---- the room mesh (#146) ---------------------------------------------------------------------------------------

  // Delaunay triangulation (Bowyer-Watson) of [{x, y}] -> [[i, j, k], ...] as indices into `points`, counter-clockwise.
  // Repeated points are used once (the first); fewer than 3 distinct points, or all on one line, give [].
  // The points are centred and scaled to a span of 1 first, so the circle tests stay exact far from the origin.
  // The starting super-triangle's corners are treated as infinitely far away ("ghost" triangles): a triangle with
  // one such corner stands for the half-plane beyond its real edge, one with two for the half-plane beyond its real
  // point, and these are tested by which side of a line a point is on, not with a huge circle. So nothing depends
  // on how big the super-triangle is: hull slivers are kept and nearly collinear sets triangulate.
  function delaunay(points) {
    var raw = [], idx = [], seen = {};
    (points || []).forEach(function (p, i) {
      if (!p || !isFinite(p.x) || !isFinite(p.y)) return;
      var key = p.x + ',' + p.y;
      if (seen[key]) return;
      seen[key] = true; raw.push(p); idx.push(i);
    });
    var n = raw.length;
    if (n < 3) return [];
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    raw.forEach(function (p) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); });
    var span = Math.max(maxX - minX, maxY - minY) || 1, cx0 = (minX + maxX) / 2, cy0 = (minY + maxY) / 2;
    var X = new Float64Array(n + 3), Y = new Float64Array(n + 3);
    raw.forEach(function (p, i) { X[i] = (p.x - cx0) / span; Y[i] = (p.y - cy0) / span; });   // within [-0.5, 0.5]
    X[n] = -10; Y[n] = -10; X[n + 1] = 10; Y[n + 1] = -10; X[n + 2] = 0; Y[n + 2] = 10;   // the super-triangle
    // the direction from super corner i to super corner j (exact small numbers)
    function sdir(i, j) { return [(X[j] - X[i]) / 10, (Y[j] - Y[i]) / 10]; }
    function orient(ax, ay, bx, by, px, py) { return (bx - ax) * (py - ay) - (by - ay) * (px - ax); }
    var tris = [];
    function addTri(a, b, c) {
      // counter-clockwise (by real coordinates; the super corners' places only set the order)
      if (orient(X[a], Y[a], X[b], Y[b], X[c], Y[c]) < 0) { var t = b; b = c; c = t; }
      var T = { a: a, b: b, c: c, ghosts: (a >= n) + (b >= n) + (c >= n) };
      if (!T.ghosts) {
        var ax = X[a], ay = Y[a], bx = X[b], by = Y[b], qx = X[c], qy = Y[c];
        var d = 2 * (ax * (by - qy) + bx * (qy - ay) + qx * (ay - by));
        if (d === 0) return;   // three points on a line make no triangle
        var a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = qx * qx + qy * qy;
        T.x = (a2 * (by - qy) + b2 * (qy - ay) + c2 * (ay - by)) / d;
        T.y = (a2 * (qx - bx) + b2 * (ax - qx) + c2 * (bx - ax)) / d;
        T.r2 = (ax - T.x) * (ax - T.x) + (ay - T.y) * (ay - T.y);
      }
      tris.push(T);
    }
    // Is point i inside triangle T's circumcircle (strictly)?
    function inside(T, i) {
      var px = X[i], py = Y[i];
      if (T.ghosts === 3) return true;
      if (T.ghosts === 0) { var dx = px - T.x, dy = py - T.y; return dx * dx + dy * dy < T.r2 * (1 - 1e-12); }
      var v = [T.a, T.b, T.c];
      if (T.ghosts === 1) {   // the half-plane beyond the real edge (u, w), the side the ghost corner is on
        var k = v[0] >= n ? 0 : v[1] >= n ? 1 : 2, u = v[(k + 1) % 3], w = v[(k + 2) % 3];
        var o = orient(X[u], Y[u], X[w], Y[w], px, py);
        if (o > 1e-15) return true;
        if (o < -1e-15) return false;
        // on the edge's line: inside only between its ends (the edge is split there)
        var t = (px - X[u]) * (X[w] - X[u]) + (py - Y[u]) * (Y[w] - Y[u]), len = (X[w] - X[u]) * (X[w] - X[u]) + (Y[w] - Y[u]) * (Y[w] - Y[u]);
        return t > 0 && t < len;
      }
      // two ghosts and real point r: the half-plane through r, parallel to the ghosts' direction, on their side. With
      // (r, g1, g2) counter-clockwise the ghosts lie to the right of the line r -> r + (g2 - g1).
      var ri = v[0] < n ? 0 : v[1] < n ? 1 : 2, r = v[ri], g1 = v[(ri + 1) % 3], g2 = v[(ri + 2) % 3], dd = sdir(g1, g2);
      return orient(X[r], Y[r], X[r] + dd[0], Y[r] + dd[1], px, py) < -1e-15;
    }
    addTri(n, n + 1, n + 2);
    for (var i = 0; i < n; i++) {
      var edges = {}, keep = [];
      for (var t = 0; t < tris.length; t++) {
        var T = tris[t];
        if (inside(T, i)) {
          [[T.a, T.b], [T.b, T.c], [T.c, T.a]].forEach(function (e) {
            var k = e[0] < e[1] ? e[0] + ':' + e[1] : e[1] + ':' + e[0];
            if (edges[k]) edges[k].n++; else edges[k] = { n: 1, a: e[0], b: e[1] };
          });
        } else keep.push(T);
      }
      tris = keep;
      for (var k in edges) if (edges[k].n === 1) addTri(edges[k].a, edges[k].b, i);
    }
    var out = [];
    tris.forEach(function (T) { if (!T.ghosts) out.push([idx[T.a], idx[T.b], idx[T.c]]); });
    return out;
  }

  // The mesh that grows as the room is scanned: at most one vertex per `cell` x `cell` square of the frame (a newer
  // point replaces the cell's vertex), at most maxVertices (the oldest go first), and every cell a point ever fell
  // in stays visited, so what was scanned stays faintly lit.
  //   add(points, t): points [{x, y}] in frame pixels; t: when (ms)
  //   snapshot() -> { vertices: [{x, y, t}], triangles: delaunay(vertices), coverage: 0-1 share of cells visited,
  //                   visited: Uint8Array(cols x rows), cols, rows }
  // Age is kept as a queue of cells in the order they were last refreshed (a refresh queues the cell again and the
  // older entry is skipped later), so dropping the oldest never sorts.
  function createMesh(opts) {
    opts = opts || {};
    var w = opts.w || 320, h = opts.h || 240, cell = opts.cell || 16, maxV = opts.maxVertices || 600;
    var cols = Math.ceil(w / cell), rows = Math.ceil(h / cell), visited = new Uint8Array(cols * rows), seen = 0;
    var byCell = {}, count = 0, order = 0, queue = [], head = 0;
    function add(points, t) {
      (points || []).forEach(function (p) {
        if (!p || !(p.x >= 0 && p.x < w && p.y >= 0 && p.y < h)) return;
        var c = Math.floor(p.y / cell) * cols + Math.floor(p.x / cell);
        if (!visited[c]) { visited[c] = 1; seen++; }
        if (!byCell[c]) count++;
        byCell[c] = { x: p.x, y: p.y, t: t, n: order };
        queue.push({ c: c, n: order++ });
      });
      while (count > maxV && head < queue.length) {
        var q = queue[head++], v = byCell[q.c];
        if (v && v.n === q.n) { delete byCell[q.c]; count--; }   // else a stale entry: the cell was refreshed since
      }
      if (head > 1024 && head * 2 > queue.length) { queue = queue.slice(head); head = 0; }
    }
    function snapshot() {
      var vertices = Object.keys(byCell).map(function (k) { return byCell[k]; })
        .sort(function (a, b) { return a.n - b.n; }).map(function (v) { return { x: v.x, y: v.y, t: v.t }; });
      return { vertices: vertices, triangles: delaunay(vertices), coverage: seen / visited.length, visited: visited.slice(), cols: cols, rows: rows };
    }
    return { add: add, snapshot: snapshot };
  }

  // ---- Desk Alignment: checks, paper coverage and the lock (#148) --------------------------------------------------

  function area(poly) {   // signed (shoelace); positive counter-clockwise in y-up terms
    var s = 0;
    for (var i = 0; i < poly.length; i++) { var a = poly[i], b = poly[(i + 1) % poly.length]; s += a.x * b.y - b.x * a.y; }
    return s / 2;
  }
  // Sutherland-Hodgman: the part of `subject` inside the convex polygon `clip` (either winding).
  function clipPolygon(subject, clip) {
    var out = subject.slice(), sign = area(clip) >= 0 ? 1 : -1;
    for (var i = 0; i < clip.length && out.length; i++) {
      var A = clip[i], B = clip[(i + 1) % clip.length], input = out;
      out = [];
      var inside = function (p) { return sign * ((B.x - A.x) * (p.y - A.y) - (B.y - A.y) * (p.x - A.x)) >= 0; };
      var cross = function (p, q) {   // where segment p-q meets the line A-B
        var a1 = B.y - A.y, b1 = A.x - B.x, c1 = a1 * A.x + b1 * A.y, a2 = q.y - p.y, b2 = p.x - q.x, c2 = a2 * p.x + b2 * p.y;
        var det = a1 * b2 - a2 * b1;
        return det === 0 ? q : { x: (b2 * c1 - b1 * c2) / det, y: (a1 * c2 - a2 * c1) / det };
      };
      for (var j = 0; j < input.length; j++) {
        var P = input[j], Q = input[(j + 1) % input.length], pin = inside(P), qin = inside(Q);
        if (pin) { out.push(P); if (!qin) out.push(cross(P, Q)); }
        else if (qin) out.push(cross(P, Q));
      }
    }
    return out;
  }
  // The corners in order around their centre, so corners given in any order (even crossed, a "bow tie") make the
  // convex quad they outline.
  function ordered(poly) {
    var cx = 0, cy = 0;
    poly.forEach(function (p) { cx += p.x; cy += p.y; });
    cx /= poly.length; cy /= poly.length;
    return poly.slice().sort(function (p, q) { return Math.atan2(p.y - cy, p.x - cx) - Math.atan2(q.y - cy, q.x - cx); });
  }
  // area(page ∩ zone) / area(zone), 0-1. Quads are 4 points [{x, y}] in 0-1 desk-picture coordinates.
  function coverage(page, zone) {
    if (!page || !zone || page.length < 3 || zone.length < 3) return 0;
    var z = Math.abs(area(zone));
    if (!z) return 0;
    var inter = clipPolygon(ordered(page), ordered(zone));
    return inter.length < 3 ? 0 : Math.max(0, Math.min(1, Math.abs(area(inter)) / z));
  }

  var HINGE_TO_CAMERA_CM = 19.5;
  // The camera's height above the desk: the lid is a straight line from the hinge (on the desk) to the camera, at
  // `angle` degrees from the keyboard, so height = 19.5 cm * sin(angle). 90° gives 19.5 cm, 100° and 80° 19.2 cm.
  function cameraHeightCm(angle) { return angle == null ? null : HINGE_TO_CAMERA_CM * Math.sin(angle * Math.PI / 180); }

  // createAlign({ ideal: [lo, hi] = [85, 95], stableMs = 1000 }) -> { update(input), state() }
  //   input: { t (ms), camera: bool, angle: lid degrees | null, page: quad | null, zone: quad, light: { mean, level } }
  // The page is smoothed like the start screen's pageLook: taken after 3 hits in a row, dropped after 6 misses in a
  // row; paper.conf is the share of hits over the last 10 updates. It locks once every check has held for stableMs
  // without a break, and then stays locked.
  function createAlign(opts) {
    opts = opts || {};
    var ideal = opts.ideal || [85, 95], stableMs = opts.stableMs != null ? opts.stableMs : 1000;
    var hits = 0, misses = 0, accepted = false, quad = null, history = [];
    var st = null, since = null, locked = false, lockedAt = null;
    function update(input) {
      input = input || {};
      var t = input.t || 0, seen = !!(input.page && input.page.length >= 3);
      if (seen) { hits++; misses = 0; quad = input.page; if (hits >= 3) accepted = true; }
      else { misses++; hits = 0; if (misses >= 6) { accepted = false; quad = null; } }
      history.push(seen ? 1 : 0); if (history.length > 10) history.shift();
      var conf = history.reduce(function (a, b) { return a + b; }, 0) / history.length;
      var angle = input.angle == null || !isFinite(input.angle) ? null : input.angle;
      var cov = accepted && quad ? coverage(quad, input.zone) : 0;
      var angleOk = angle == null || (angle >= ideal[0] && angle <= ideal[1]);
      var checks = { camera: !!input.camera, angle: angleOk, paper: accepted && cov >= 0.8 };
      var off = angle == null ? 0 : angle < ideal[0] ? ideal[0] - angle : angle > ideal[1] ? angle - ideal[1] : 0;
      var hint = !checks.camera ? 'Turn on the camera'
        : angle == null ? 'Screen angle unavailable'
        : angle > ideal[1] ? 'Tilt toward you a little'
        : angle < ideal[0] ? 'Tilt back a little'
        : !accepted ? 'Place the paper in the outline'
        : !checks.paper ? 'Move the paper to fill the outline'
        : 'Good angle';
      var all = checks.camera && checks.angle && checks.paper;
      if (!locked) {
        if (!all) since = null;
        else { if (since == null) since = t; if (t - since >= stableMs) { locked = true; lockedAt = t; } }
      }
      st = {
        checks: checks, angle: angle, angleText: angle == null ? '—' : Math.round(angle) + '°', hint: hint,
        angleProgress: angle == null ? 1 : Math.max(0, 1 - off / 30), coverage: cov,
        distanceCm: cameraHeightCm(angle), paper: { accepted: accepted, conf: conf, quad: accepted ? quad : null },
        light: input.light || null, locked: locked, lockedAt: lockedAt,
        heldMs: locked ? stableMs : since == null ? 0 : Math.min(stableMs, t - since),   // how far toward the lock
      };
      return st;
    }
    function state() {   // before the first update: nothing checked yet
      return st || { checks: { camera: false, angle: true, paper: false }, angle: null, angleText: '—', hint: 'Turn on the camera',
        angleProgress: 1, coverage: 0, distanceCm: null, paper: { accepted: false, conf: 0, quad: null }, light: null,
        locked: false, lockedAt: null, heldMs: 0 };
    }
    return { update: update, state: state };
  }

  // ---- the Room Scan's steps (#147) -------------------------------------------------------------------------------

  // createScan({ steps = ['left','right','up','down'], stepTimeoutMs = 2000, holdMs = 300, minStepMs = 1200 })
  //   -> { update(input), state() }
  //   input: { t (ms), motion: { dir, mag }, light: { mean, level }, sharpness, featureCount, mesh: snapshot,
  //            lidDeg?, features?: [{x, y}], h?: frame height }
  // A step is done when motion.dir has matched it for holdMs in a row and the step has lasted minStepMs, or at
  // stepTimeoutMs (timedOut: true), so the scan never gets stuck: four steps take 4 x 1.2 s to 4 x 2 s (plus a hold).
  function createScan(opts) {
    opts = opts || {};
    var steps = opts.steps || ['left', 'right', 'up', 'down'], timeout = opts.stepTimeoutMs != null ? opts.stepTimeoutMs : 2000;
    var holdMs = opts.holdMs != null ? opts.holdMs : 300, minStep = opts.minStepMs != null ? opts.minStepMs : 1200;
    var cur = 0, start = null, match = null, completed = [], stepProgress = 0, lines = [], facts = {};
    var lid = null, lower = 0, plane = { pitchDeg: 0, conf: 0 };
    function say(key, value, text) {   // a status line, once per fact and again only when it changes meaningfully
      if (facts[key] === value) return;
      facts[key] = value;
      lines.push(text);
      if (lines.length > 4) lines.shift();
    }
    function facts_(input) {
      if (input.light && input.light.level) say('light', input.light.level, '> sampling light… ' + (input.light.level === 'good' ? 'ok' : input.light.level));
      var f = input.featureCount;
      if (f > 0) say('features', Math.round(f / 25) * 25 || 25, '> tracking ' + f + ' features');   // again only per 25
      var cov = input.mesh && input.mesh.coverage;
      if (cov > 0) say('mesh', Math.floor(cov * 10), '> building mesh… ' + Math.round(cov * 100) + '%');   // per 10%
      if (input.sharpness != null && isFinite(input.sharpness)) say('focus', input.sharpness >= 100 ? 'sharp' : 'soft', '> checking focus… ' + (input.sharpness >= 100 ? 'ok' : 'soft'));
    }
    function deskPlane(input) {
      if (input.lidDeg != null && isFinite(input.lidDeg)) lid = input.lidDeg;
      var pts = input.features || (input.mesh && input.mesh.vertices), H = input.h || 240;
      if (pts) lower = Math.max(lower, pts.filter(function (p) { return p.y >= H * 2 / 3; }).length);
      else if (input.lowerFeatures != null) lower = Math.max(lower, input.lowerFeatures);
      var fromFeatures = Math.min(1, lower / 40);
      plane = lid != null ? { pitchDeg: lid - 90, conf: 0.5 + 0.5 * fromFeatures } : { pitchDeg: 0, conf: 0.3 * fromFeatures };
    }
    function update(input) {
      input = input || {};
      var t = input.t || 0;
      facts_(input); deskPlane(input);
      if (cur >= steps.length) return state();
      if (start == null) start = t;
      var step = steps[cur], elapsed = t - start;
      if (input.motion && input.motion.dir === step) { if (match == null) match = t; } else match = null;
      var held = match != null ? t - match : 0;
      // a running max over the step: a match that breaks must not pull the bar back
      stepProgress = Math.max(stepProgress, Math.min(1, Math.max(elapsed / timeout, match != null ? Math.min(elapsed / minStep, held / holdMs) : 0)));
      var done = match != null && held >= holdMs && elapsed >= minStep, timedOut = !done && elapsed >= timeout;
      if (done || timedOut) {
        completed.push({ step: step, timedOut: timedOut });
        cur++; start = t; match = null; stepProgress = 0;
      }
      return state();
    }
    function state() {
      var done = cur >= steps.length;
      return {
        step: done ? 'done' : steps[cur], stepProgress: done ? 1 : stepProgress,
        progress: done ? 100 : Math.min(100, (completed.length + stepProgress) / steps.length * 100),
        completed: completed.slice(), deskPlane: { pitchDeg: plane.pitchDeg, conf: plane.conf }, status: lines.slice(),
      };
    }
    return { update: update, state: state };
  }

  var DeskVision = { toGray: toGray, light: light, sharpness: sharpness, features: features, track: track, motion: motion, delaunay: delaunay, createMesh: createMesh, createAlign: createAlign, coverage: coverage, cameraHeightCm: cameraHeightCm, createScan: createScan };
  global.DeskVision = DeskVision;
  if (typeof module !== 'undefined' && module.exports) module.exports = DeskVision;
})(typeof window !== 'undefined' ? window : globalThis);
