/* Schemata - the Desk View set-up screen's 3D view.
   A laptop drawn in perspective whose lid follows the hinge sensor, a dashed ghost lid at the target angle (90°),
   the webcam on top of the lid with lines from its lens to the patch of desk it can see, and the page: the real
   sheet where the camera found it, or, while there is none, a pulsing dashed "place a page here" outline. Amber while
   the angle is out of range, green (with one pulse of the lens) within ±tolerance.
   The person at the desk sits past the page as a shaded mannequin, seen from behind over their right shoulder, and
   moves as they do: setPerson() takes their body points (the helper's "seen" message) and the figure shows how they
   have moved since they sat down (shifting, leaning in, tilting, turning or tipping the head, raising an arm). The
   camera is wide and close, so the first readings are taken as "sitting normally" and slowly re-learnt.
   Everything eases toward the latest reading every frame, so the view moves at the display's rate however often the
   sensor and the camera report. Geometry and framing come from the plain-canvas reference
   (desk-view-3d-reference.html).

   createLidAngleView(canvas, options) ->
     { setAngle(deg), setPerson(pts | null), setPage({ state: 'none' | 'found' | 'outside', uv } | null), redraw(), destroy() }
   uv: the page's four corners as 0-1 of the camera's desk picture (u: left to right, v: near the screen to far).
   options.onStatus(status) is called with { angle, ok, direction: 'back' | 'toward' | null } on every setAngle;
   options.onFrame(angle) with the angle as drawn (fractional, eased) whenever it changes. */
(function () {
  'use strict';

  function createLidAngleView(canvas, options) {
    var o = Object.assign({
      target: 90,          // degrees between keyboard and screen
      tolerance: 5,        // +/- degrees that count as "good"
      minAngle: 60,
      maxAngle: 135,
      onStatus: null,
      onFrame: null,
    }, options || {});
    o.colors = Object.assign({}, createLidAngleView.defaults.colors, (options && options.colors) || {});

    // ---- scene geometry (units: lid height ~ 1) ------------------------------
    // x = right, y = up, z = toward the user. Hinge runs along x at y = 0, z = 0.
    var W = 1.5, D = 1.0, L = 1.05;           // base width, base depth, lid height
    var NEAR = deg(30), FAR = deg(20);        // view-cone edges, measured down from the lid's normal
    var SIDE = deg(22);                       // half-width of the view cone
    var ZMAX = 3.6;                           // don't draw the cone past this depth
    var PAGE = [[-0.56, 0, 1.92], [0.56, 0, 1.92], [0.56, 0, 2.78], [-0.56, 0, 2.78]];
    var DESK = [[-1.6, 0, -0.45], [1.6, 0, -0.45], [1.6, 0, 3.75], [-1.6, 0, 3.75]];
    var YAW = 0.85, PITCH = 0.56, PERSP = 9, ZC = 1.9;   // viewing camera: behind the person's right shoulder
    // the person: on a chair just past the desk's edge, a little smaller than life so the laptop stays the subject
    var PZ = 4.2, HIPY = -0.38, TORSO = 1.18, SH = 0.38, HEADR = 0.2, UPPER = 0.55, FORE = 0.55;
    var FIGURE = [[-1.3, -0.9, PZ - 1.0], [1.3, -0.9, PZ + 0.4], [-1.3, HIPY + TORSO + 0.7, PZ + 0.4], [1.3, HIPY + TORSO + 0.7, PZ - 0.6]];

    function deg(a) { return a * Math.PI / 180; }
    function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
    function clampAngle(a) { return clamp(a, o.minAngle, o.maxAngle); }
    function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
    function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
    function mul(a, k) { return [a[0] * k, a[1] * k, a[2] * k]; }
    function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
    function lerp(a, b, k) { return a + (b - a) * k; }
    function lidDir(t) { return [0, Math.sin(t), Math.cos(t)]; }          // up along the lid
    function lensAt(t) { var d = lidDir(t); return [0, L * d[1], L * d[2]]; }
    function lidQuad(t) {
      var d = lidDir(t);
      return [[-W / 2, 0, 0], [W / 2, 0, 0], [W / 2, L * d[1], L * d[2]], [-W / 2, L * d[1], L * d[2]]];
    }
    var baseQuad = [[-W / 2, 0, 0], [W / 2, 0, 0], [W / 2, 0, D], [-W / 2, 0, D]];

    // Direction of a ray leaving the lens: `down` radians below the lid normal, to one side.
    function ray(t, down, side) {
      var up = lidDir(t), n = [0, -up[2], up[1]];                // normal faces the user
      var c = Math.cos(down), s = Math.sin(down);
      var f = [0, n[1] * c - up[1] * s, n[2] * c - up[2] * s];
      return [side * Math.tan(SIDE), f[1], f[2]];
    }
    function onDesk(lens, d, far) {   // where a ray from the lens meets the desk (clipped to ZMAX unless `far`)
      var dy = Math.min(d[1], -0.04);                            // aiming above the horizon: treat as far away
      var k = -lens[1] / dy;
      var p = [lens[0] + k * d[0], 0, lens[2] + k * d[2]];
      if (!far && p[2] > ZMAX) {
        var s = (ZMAX - lens[2]) / (p[2] - lens[2]);
        p = [lens[0] + s * (p[0] - lens[0]), 0, ZMAX];
      }
      return p;
    }
    function seenPatch(t, far) {   // near-left, near-right, far-right, far-left (near: by the screen)
      var lens = lensAt(t);
      return [onDesk(lens, ray(t, NEAR, -1), far), onDesk(lens, ray(t, NEAR, 1), far),
              onDesk(lens, ray(t, FAR, 1), far), onDesk(lens, ray(t, FAR, -1), far)];
    }
    function onPatch(q, u, v) {   // a point of the camera's desk picture (0-1) on the desk
      return [0, 1, 2].map(function (i) {
        return (1 - u) * (1 - v) * q[0][i] + u * (1 - v) * q[1][i] + u * v * q[2][i] + (1 - u) * v * q[3][i];
      });
    }

    // ---- projection and fitting ---------------------------------------------
    var scale = 80, ox = 0, oy = 0, cssW = 0, cssH = 0;
    function view(p) {   // [screen x, screen y, depth (bigger is nearer the viewer), perspective factor]
      var x = p[0], y = p[1], z = p[2] - ZC;
      var x1 = x * Math.cos(YAW) - z * Math.sin(YAW);
      var z1 = x * Math.sin(YAW) + z * Math.cos(YAW);
      var y1 = y * Math.cos(PITCH) - z1 * Math.sin(PITCH);
      var z2 = y * Math.sin(PITCH) + z1 * Math.cos(PITCH);
      var s = PERSP / (PERSP - z2);
      return [x1 * s, -y1 * s, z2, s];
    }
    function fit() {
      // Fit every angle the view can show, and the person, so nothing ever runs off the canvas and the framing
      // doesn't zoom while the lid moves.
      var pts = DESK.concat(PAGE, baseQuad, FIGURE);
      for (var a = o.minAngle; a <= o.maxAngle; a += 5) {
        var t = deg(a); pts = pts.concat(lidQuad(t), seenPatch(t), [lensAt(t)]);
      }
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      pts.forEach(function (p) {
        var q = view(p);
        minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]);
        minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1]);
      });
      var pad = 0.02;
      scale = Math.max(0, Math.min(cssW * (1 - 2 * pad) / (maxX - minX), cssH * (1 - 2 * pad) / (maxY - minY)));
      ox = cssW / 2 - scale * (minX + maxX) / 2;
      oy = cssH / 2 - scale * (minY + maxY) / 2;
    }
    function toScreen(p) { var q = view(p); return [ox + q[0] * scale, oy + q[1] * scale]; }
    function depth(p) { return view(p)[2]; }
    function px(p, r) { return r * scale * view(p)[3]; }   // a length at p, in CSS px

    // ---- drawing --------------------------------------------------------------
    var ctx = canvas.getContext('2d');
    function path(pts) {
      ctx.beginPath();
      pts.forEach(function (p, i) { var q = toScreen(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
      ctx.closePath();
    }
    function shape(pts, fill, stroke, dash, width) {
      path(pts);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) {
        ctx.setLineDash(dash || []); ctx.lineWidth = width || 1.25; ctx.strokeStyle = stroke;
        ctx.lineJoin = 'round'; ctx.stroke(); ctx.setLineDash([]);
      }
    }
    function segment(a, b, color, width) {
      var p = toScreen(a), q = toScreen(b);
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
      ctx.strokeStyle = color; ctx.lineWidth = width || 1; ctx.stroke();
    }
    function rgba(hex, a) {
      var n = parseInt(hex.slice(1), 16);
      return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')';
    }
    function shade(rgb, k) { return 'rgb(' + rgb.map(function (v) { return Math.round(clamp(v * k, 0, 255)); }).join(',') + ')'; }

    var shown = o.target + 13, goal = shown, wasOk = null, pulseStart = 0, raf = 0, dead = false, lastT = 0, told = NaN;
    var page = null;                                     // { state, uv } from setPage
    var motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    function reduceMotion() { return !!(motionQuery && motionQuery.matches); }

    // ---- the person -------------------------------------------------------------
    // The pose as a few numbers (where they sit, lean, tilt, head turn/tip/tilt) plus the arms as offsets, each eased.
    var NEUTRAL = { px: 0, lean: 0.12, roll: 0, rise: 0, hyaw: 0, hpitch: 0.15, hroll: 0 };
    var fig = null, figGoal = null, figAlpha = 0, figSeenAt = -1e9;
    var base = null;                                     // "sitting normally": averaged readings, re-learnt slowly
    function mid(a, b) { return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : null; }
    function measure(pts) {
      var ls = pts.lsh, rs = pts.rsh;
      if (!ls || !rs) return null;
      var sw = Math.hypot(rs[0] - ls[0], rs[1] - ls[1]);
      if (sw < 0.02) return null;
      var m = { mx: (ls[0] + rs[0]) / 2, my: (ls[1] + rs[1]) / 2, sw: sw, ang: Math.atan2(rs[1] - ls[1], rs[0] - ls[0]) };
      var hm = mid(pts.lear, pts.rear) || mid(pts.leye, pts.reye), em = mid(pts.leye, pts.reye);
      if (pts.nose && hm) m.hr = (pts.nose[0] - hm[0]) / sw;             // nose left/right of the ears: turning
      if (pts.nose && em) m.hq = (pts.nose[1] - em[1]) / sw;             // nose below the eyes: tipping down
      if (pts.leye && pts.reye) m.er = Math.atan2(pts.reye[1] - pts.leye[1], pts.reye[0] - pts.leye[0]);
      return m;
    }
    function learn(m) {
      if (!base) { base = { n: 0 }; }
      var k = base.n < 15 ? 1 / (base.n + 1) : 0.004;                     // the first second, then ~20 s
      ['mx', 'my', 'sw', 'ang', 'hr', 'hq', 'er'].forEach(function (key) {
        if (m[key] == null) return;
        base[key] = base[key] == null ? m[key] : base[key] + (m[key] - base[key]) * k;
      });
      base.n++;
    }
    // a limb from `from` toward the picture's 2D offset (scene units, y up), `len` long: the depth the picture
    // cannot show goes toward the screen, and a hand never goes through the desk
    function limb(from, dx, dy, len) {
      var l2 = Math.hypot(dx, dy);
      if (l2 > len) { dx *= len / l2; dy *= len / l2; l2 = len; }
      var p = [from[0] + dx, from[1] + dy, from[2] - Math.sqrt(Math.max(0, len * len - l2 * l2))];
      if (p[1] < 0.06 && p[2] < 3.75) { p[2] -= (0.06 - p[1]) * 0.8; p[1] = 0.06; }
      return sub(p, from);
    }
    function poseFrom(pts) {
      var m = measure(pts);
      if (!m) return null;
      learn(m);
      var prev = figGoal || NEUTRAL, b = base, u = m.sw / (2 * SH);       // picture units per scene unit
      var g = {
        px: clamp((m.mx - 0.5) * 2.4, -1.1, 1.1),
        lean: clamp(NEUTRAL.lean + (m.sw / b.sw - 1) * 2.6, -0.25, 0.75),
        roll: clamp(-(m.ang - b.ang) * 1.3, -0.5, 0.5),
        rise: clamp((b.my - m.my) / (b.sw / (2 * SH)) * 0.9, -0.3, 0.25),
        hyaw: m.hr != null && b.hr != null ? clamp((m.hr - b.hr) * 4.5, -1.1, 1.1) : prev.hyaw,
        hpitch: m.hq != null && b.hq != null ? clamp(NEUTRAL.hpitch + (m.hq - b.hq) * 5, -0.5, 0.8) : prev.hpitch,
        hroll: m.er != null && b.er != null ? clamp(-(m.er - b.er) * 1.2, -0.5, 0.5) : prev.hroll,
      };
      // arms: in the picture, relative to each shoulder; at rest (hands on the desk) where it cannot see them
      var body = build(g, null);
      [['l', pts.lsh, pts.lel, pts.lwr, -1], ['r', pts.rsh, pts.rel, pts.rwr, 1]].forEach(function (a) {
        var sh = body[a[0] + 's'], ue, fe;
        if (a[2]) ue = limb(sh, (a[2][0] - a[1][0]) / u, (a[1][1] - a[2][1]) / u, UPPER);
        else if (a[3]) ue = limb(sh, (a[3][0] - a[1][0]) / u / 2, (a[1][1] - a[3][1]) / u / 2, UPPER);
        else ue = limb(sh, 0.06 * a[4], -0.42, UPPER);
        var el = add(sh, ue);
        if (a[3]) { var f = a[2] || a[1], k = a[2] ? 1 : 2; fe = limb(el, (a[3][0] - f[0]) / u / k, (f[1] - a[3][1]) / u / k, FORE); }
        else fe = limb(el, -0.08 * a[4], -el[1] + 0.06, FORE);
        g[a[0] + 'u'] = ue; g[a[0] + 'f'] = fe;
      });
      return g;
    }
    var SCALARS = ['px', 'lean', 'roll', 'rise', 'hyaw', 'hpitch', 'hroll'], VECS = ['lu', 'lf', 'ru', 'rf'];
    function easeFig(k) {   // toward the reading; true while still moving
      if (!figGoal) return false;
      if (!fig) { fig = JSON.parse(JSON.stringify(figGoal)); return true; }
      var moving = false;
      SCALARS.forEach(function (n) { var d = figGoal[n] - fig[n]; if (Math.abs(d) > 0.002) moving = true; fig[n] += d * k; });
      VECS.forEach(function (n) {
        for (var i = 0; i < 3; i++) { var d = figGoal[n][i] - fig[n][i]; if (Math.abs(d) > 0.002) moving = true; fig[n][i] += d * k; }
      });
      return moving;
    }
    // The body from the pose: hips on the chair, the torso leaning and tilting about them, the head on the neck.
    function build(g, arms) {
      var r = g.roll, l = g.lean, cr = Math.cos(r), sr = Math.sin(r), cl = Math.cos(l), sl = Math.sin(l);
      var R = [cr, sr, 0], U0 = [-sr, cr, 0], F0 = [0, 0, -1];
      var U = add(mul(U0, cl), mul(F0, sl)), F = sub(mul(F0, cl), mul(U0, sl));
      var hip = [g.px, HIPY, PZ], top = add(hip, mul(U, TORSO + g.rise));
      var j = { R: R, U: U, F: F, hip: hip, top: top };
      j.ls = add(top, mul(R, -SH)); j.rs = add(top, mul(R, SH));
      j.neck = add(top, mul(U, 0.06));
      // the head: turned, then tipped, then tilted
      var cy = Math.cos(g.hyaw), sy = Math.sin(g.hyaw), cp = Math.cos(g.hpitch), sp = Math.sin(g.hpitch), ch = Math.cos(g.hroll), sh = Math.sin(g.hroll);
      var Fy = add(mul(F, cy), mul(R, sy)), Ry = sub(mul(R, cy), mul(F, sy));
      var Fp = sub(mul(Fy, cp), mul(U, sp)), Up = add(mul(U, cp), mul(Fy, sp));
      var Rr = add(mul(Ry, ch), mul(Up, sh)), Ur = sub(mul(Up, ch), mul(Ry, sh));
      j.hF = Fp; j.hR = Rr; j.hU = Ur;
      j.head = add(j.neck, mul(Ur, HEADR + 0.08));
      if (arms) {
        j.le = add(j.ls, arms.lu); j.lw = add(j.le, arms.lf);
        j.re = add(j.rs, arms.ru); j.rw = add(j.re, arms.rf);
      }
      return j;
    }
    var SKIN = [222, 196, 166], SHIRT = [150, 116, 86], PANTS = [74, 62, 52], HAIR = [58, 42, 30];
    var LIGHT = (function () { var v = [-0.35, 0.85, 0.4], n = Math.hypot(v[0], v[1], v[2]); return mul(v, 1 / n); })();
    function lit(n) { return 0.5 + 0.55 * Math.max(0, dot(n, LIGHT)); }
    function capsule(a, b, r, rgb) {   // a limb: a round-ended tube, shaded along its length
      var p = toScreen(a), q = toScreen(b), w = 2 * px(a, r);
      var dir = sub(b, a), len = Math.hypot(dir[0], dir[1], dir[2]) || 1, side = Math.abs(dot(mul(dir, 1 / len), LIGHT));
      var k = 0.62 + 0.38 * (1 - side);
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
      ctx.strokeStyle = shade(rgb, 0.42); ctx.lineWidth = w + 2; ctx.stroke();
      ctx.strokeStyle = shade(rgb, k); ctx.lineWidth = w; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p[0] - w * 0.18, p[1] - w * 0.2); ctx.lineTo(q[0] - w * 0.18, q[1] - w * 0.2);
      ctx.strokeStyle = shade(rgb, k * 1.22); ctx.lineWidth = w * 0.32; ctx.stroke();
    }
    function sphere(c, r, rgb) {
      var p = toScreen(c), rr = px(c, r);
      var grad = ctx.createRadialGradient(p[0] - rr * 0.35, p[1] - rr * 0.4, rr * 0.1, p[0], p[1], rr);
      grad.addColorStop(0, shade(rgb, 1.25)); grad.addColorStop(0.65, shade(rgb, 0.9)); grad.addColorStop(1, shade(rgb, 0.55));
      ctx.beginPath(); ctx.arc(p[0], p[1], rr, 0, Math.PI * 2); ctx.fillStyle = grad; ctx.fill();
    }
    // everything of the person, as pieces drawn far to near; `below`: only what is under the desk (drawn before it)
    function figurePieces(j, below) {
      var items = [];
      function put(pts, fn) { items.push({ d: pts.reduce(function (s, p) { return s + depth(p); }, 0) / pts.length, fn: fn }); }
      var R = j.R, hipL = add(j.hip, mul(R, -0.17)), hipR = add(j.hip, mul(R, 0.17));
      var kneeL = add(hipL, [0, 0.04, -0.78]), kneeR = add(hipR, [0, 0.04, -0.78]);
      if (below) {   // thighs and shins, under the desk
        [[hipL, kneeL], [hipR, kneeR]].forEach(function (t) {
          put(t, function () { capsule(t[0], t[1], 0.12, PANTS); });
          var foot = add(t[1], [0, -0.62, 0.05]);
          put([t[1], foot], function () { capsule(t[1], foot, 0.1, PANTS); });
        });
        return items;
      }
      // the torso: a tapered box, each face lit by its own slant
      var U = j.U, F = j.F, top = add(j.top, mul(U, -0.04));
      function box(c, w, d) { return [add(add(c, mul(R, -w)), mul(F, -d)), add(add(c, mul(R, w)), mul(F, -d)), add(add(c, mul(R, w)), mul(F, d)), add(add(c, mul(R, -w)), mul(F, d))]; }
      var waist = add(j.hip, mul(U, (TORSO + 0.0) * 0.45));
      function slab(lo, hi, rgb) {   // one part of the torso: the box between two cross-sections, each face lit by its slant
        var faces = [[lo[0], lo[1], hi[1], hi[0], mul(F, -1)], [lo[3], lo[2], hi[2], hi[3], F], [lo[1], lo[2], hi[2], hi[1], R],
                     [lo[0], lo[3], hi[3], hi[0], mul(R, -1)], [hi[0], hi[1], hi[2], hi[3], U]];
        faces.forEach(function (f) {
          var pts = f.slice(0, 4), n = f[4];
          put(pts, function () { ctx.lineJoin = 'round'; shape(pts, shade(rgb, lit(n)), shade(rgb, lit(n) * 0.82), null, 2); });
        });
      }
      slab(box(j.hip, 0.25, 0.14), box(waist, 0.27, 0.13), PANTS);            // hips and belly
      slab(box(waist, 0.27, 0.13), box(top, SH * 0.92, 0.15), SHIRT);         // chest, wider at the shoulders
      [j.ls, j.rs].forEach(function (p) { put([p], function () { sphere(p, 0.115, SHIRT); }); });   // round shoulders
      // arms: upper arm, forearm, hand
      ['l', 'r'].forEach(function (s) {
        var sh = j[s + 's'], el = j[s + 'e'], wr = j[s + 'w'];
        put([sh, el], function () { capsule(sh, el, 0.075, SHIRT); });
        put([el, wr], function () { capsule(el, wr, 0.062, SKIN); });
        put([wr, wr], function () { sphere(wr, 0.075, SKIN); });
      });
      // neck and head: skin, hair over the back and top, ears at the sides, the nose where the face points
      var head = j.head;
      put([j.neck, j.neck], function () { capsule(j.top, add(head, mul(j.hU, -HEADR * 0.6)), 0.07, SKIN); });
      put([head], function () { sphere(head, HEADR, SKIN); });
      var hair = add(add(head, mul(j.hF, -0.075)), mul(j.hU, 0.05));
      put([hair], function () { sphere(hair, HEADR * 0.92, HAIR); });
      [-1, 1].forEach(function (s) {
        var ear = add(add(head, mul(j.hR, s * HEADR * 0.95)), mul(j.hF, 0.01));
        put([ear], function () { sphere(ear, 0.045, SKIN); });
      });
      var nose = add(head, mul(j.hF, HEADR * 0.98));
      put([nose], function () { sphere(nose, 0.04, SKIN); });
      return items;
    }
    function drawFigure(below) {
      if (!fig || figAlpha < 0.01) return;
      var j = build(fig, fig);
      ctx.save(); ctx.globalAlpha = figAlpha; ctx.lineJoin = 'round';
      figurePieces(j, below).sort(function (a, b) { return a.d - b.d; }).forEach(function (it) { it.fn(); });
      ctx.restore();
    }

    // ---- the page --------------------------------------------------------------
    function drawPage(t, now, accent) {
      var st = page ? page.state : 'none';
      if (st !== 'none' && page.uv) {
        var q = seenPatch(t, true), pts = page.uv.map(function (p) { return onPatch(q, p[0], p[1]); });
        var col = st === 'found' ? o.colors.ok : o.colors.warn;
        if (st === 'outside') shape(PAGE, null, rgba(o.colors.warn, 0.55), [7, 5], 1.4);   // where it should go
        shape(pts, 'rgba(244,239,229,0.82)', col, null, 2);                                  // the sheet itself
        return;
      }
      // no page: the place for one, dashed and breathing, with a label
      var k = reduceMotion() ? 1 : 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(now / 420));
      shape(PAGE, rgba(o.colors.warn, 0.06 + 0.1 * k), rgba(o.colors.warn, 0.45 + 0.55 * k), [7, 5], 1.8);
      var c = toScreen(onPatch(PAGE, 0.5, 0.5)), size = clamp(scale * 0.14, 11, 17);
      ctx.save();
      ctx.font = '600 ' + size.toFixed(1) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(30,25,20,0.85)'; ctx.strokeText('No page here yet', c[0], c[1]);
      ctx.fillStyle = o.colors.warn; ctx.fillText('No page here yet', c[0], c[1]);
      ctx.restore();
    }

    function draw(now) {
      if (!cssW || !cssH) return;
      ctx.clearRect(0, 0, cssW, cssH);
      var t = deg(shown), ok = Math.abs(goal - o.target) <= o.tolerance;
      var accent = ok ? o.colors.ok : o.colors.warn;

      drawFigure(true);                                                        // legs, under the desk
      shape(DESK, o.colors.deskFill, o.colors.desk, [1.5, 5], 1);            // the desk
      shape(baseQuad, o.colors.laptopFill, o.colors.line);                   // keyboard base
      shape(lidQuad(deg(o.target)), null, o.colors.ghost, [4, 4], 1);       // target lid

      var patch = seenPatch(t), lens = lensAt(t);
      shape(lidQuad(t), o.colors.lidFill, o.colors.line, null, 1.5);        // live lid
      [[0, 1], [1, 2], [2, 3], [3, 0]].forEach(function (e) {               // view-cone walls
        shape([lens, patch[e[0]], patch[e[1]]], rgba(accent, 0.05), null);
      });
      shape(patch, rgba(accent, 0.14), null);                               // what the camera sees
      drawPage(t, now, accent);
      patch.forEach(function (p) { segment(lens, p, rgba(accent, 0.85), 1.2); });   // lens -> desk lines

      var c = toScreen(lens);                                               // the webcam
      if (pulseStart && !reduceMotion()) {
        var k = (now - pulseStart) / 700;
        if (k < 1) {
          ctx.beginPath(); ctx.arc(c[0], c[1], 5 + 16 * k, 0, Math.PI * 2);
          ctx.strokeStyle = rgba(accent, 0.6 * (1 - k)); ctx.lineWidth = 2; ctx.stroke();
        } else pulseStart = 0;
      } else pulseStart = 0;
      ctx.beginPath(); ctx.arc(c[0], c[1], 5, 0, Math.PI * 2); ctx.fillStyle = accent; ctx.fill();
      ctx.beginPath(); ctx.arc(c[0], c[1], 2, 0, Math.PI * 2); ctx.fillStyle = o.colors.lens; ctx.fill();
      drawFigure(false);                                                       // the person, nearest the viewer
    }

    function frame(now) {
      raf = 0;
      if (dead) return;
      var dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 1 / 60; lastT = now;
      var still = reduceMotion();
      shown = still ? goal : shown + (goal - shown) * (1 - Math.exp(-dt / 0.06));   // ~60 ms behind the sensor
      if (Math.abs(goal - shown) < 0.02) shown = goal;
      var figMoving = easeFig(still ? 1 : 1 - Math.exp(-dt / 0.08));
      var want = now - figSeenAt < 800 ? 1 : 0, fa = figAlpha;              // fades out when they leave the picture
      figAlpha = still ? want : figAlpha + (want - figAlpha) * (1 - Math.exp(-dt / 0.3));
      if (Math.abs(want - figAlpha) < 0.01) figAlpha = want;
      draw(now);
      if (o.onFrame && shown !== told) { told = shown; o.onFrame(shown); }
      var breathing = (!page || page.state === 'none') && !still;            // the empty page outline pulses
      if (shown !== goal || pulseStart || figMoving || figAlpha !== fa || (figAlpha > 0 && want === 0) || breathing) raf = requestAnimationFrame(frame);
      else lastT = 0;
    }
    function kick() { if (!raf && !dead) raf = requestAnimationFrame(frame); }

    function resize() {
      var r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      cssW = r.width; cssH = r.height;
      canvas.width = Math.max(1, Math.round(cssW * dpr)); canvas.height = Math.max(1, Math.round(cssH * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fit(); draw(performance.now()); kick();
    }
    var ro = new ResizeObserver(resize);
    ro.observe(canvas);

    function setAngle(a) {
      goal = clampAngle(a);
      var ok = Math.abs(goal - o.target) <= o.tolerance;
      if (ok && wasOk === false) pulseStart = performance.now();
      wasOk = ok;
      if (o.onStatus) o.onStatus({ angle: Math.round(a), ok: ok, direction: ok ? null : (a > o.target ? 'toward' : 'back') });
      kick();
    }
    function setPerson(pts) {
      var g = pts && poseFrom(pts);
      if (g) { figGoal = g; figSeenAt = performance.now(); }
      kick();
    }
    function setPage(p) { page = p; kick(); }

    return {
      setAngle: setAngle,
      setPerson: setPerson,
      setPage: setPage,
      redraw: function () { draw(performance.now()); },
      destroy: function () { dead = true; ro.disconnect(); cancelAnimationFrame(raf); raf = 0; },
    };
  }
  createLidAngleView.defaults = {
    colors: {              // the dark palette (style.css .theme-dark): the set-up screen is always dark
      line: '#B8936E', laptopFill: 'rgba(184,147,110,0.20)', lidFill: 'rgba(184,147,110,0.30)', ghost: 'rgba(237,229,217,0.45)',
      desk: 'rgba(237,229,217,0.22)', deskFill: 'rgba(50,40,31,0.92)', lens: '#1E1914', ok: '#9CC27A', warn: '#E3AE55',
    },
  };

  window.createLidAngleView = createLidAngleView;
})();
