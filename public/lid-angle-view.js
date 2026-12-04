/* Schemata - the Desk View set-up screen's 3D view, to scale (1 unit is about 20.5 cm: the lid's height).
   A laptop whose lid follows the hinge sensor, a dashed ghost lid at the target angle (90°), the webcam on top of the
   lid with lines from its lens to the patch of desk it can see, and the page: the real sheet where the camera found
   it, or, while there is none, a pulsing dashed "no page here yet" outline. Amber while the angle is out of range,
   green (with one pulse of the lens) within ±tolerance.
   The patch of desk comes from the camera itself: the desk picture's outline in the camera's whole view (setOutline)
   turned into rays from the lens, through a camera of about 108° x 92°.
   The person is not drawn as a body: a small glowing orb marks where their head is, at their real place. setPerson() takes their body points in the camera's
   picture, and their distance comes from how wide their shoulders look (about 40 cm across), their direction from
   where they are in the picture. They sit at the desk facing it; when the camera sees them off to one side (they
   moved, or the laptop was turned), the laptop turns on the desk to match.
   Everything eases toward the latest reading every frame, so the view moves at the display's rate however often the
   sensor and the camera report. Drawing style and framing come from the plain-canvas reference
   (desk-view-3d-reference.html).

   createLidAngleView(canvas, options) ->
     { setAngle(deg), setOutline(outline | null), setPerson(pts | null),
       setPage({ state: 'none' | 'found' | 'outside', uv } | null), redraw(), destroy() }
   outline: the desk picture's corners in the camera's whole (mirrored) view, 0-1, origin top-left: near-left,
   near-right, far-right, far-left. uv: the page's corners as 0-1 of the desk picture (u: left to right, v: near to far).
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

    // ---- scene (units: the lid's height, ~20.5 cm) -----------------------------
    // x = right (the user's right), y = up, z = toward the user. The hinge runs along x at y = 0, z = 0.
    var W = 1.5, D = 1.05, L = 1.05;          // base width, base depth, lid height (a 14" laptop)
    var ZMAX = 3.2;                           // don't draw the camera's view past this depth
    var YAW = 1.15, PITCH = 0.42, PERSP = 12, ZC = 1.3;   // viewing camera: from the front right, a little above
    // The light: from above, behind the laptop and to its left; shadows fall toward the user and to the right.
    var LIGHT = [0.35, -1, 0.3];
    // the camera: ~108° across, ~92° down the picture
    var KX = 2 * Math.tan(deg(54)), KY = 2 * Math.tan(deg(46));
    // Desk View's desk outline in the camera's whole picture, measured on a MacBook at three lid angles: it reaches
    // further up the picture (further out on the desk) as the lid comes forward. Used until the camera reports its own.
    var OUTLINES = [
      [88, [[0.1932, 0.9996], [0.8125, 0.9996], [0.6588, 0.7127], [0.3466, 0.7127]]],
      [104, [[0.19, 1], [0.81, 1], [0.66, 0.844], [0.34, 0.844]]],
      [117, [[0.1932, 0.9995], [0.8124, 0.9995], [0.6634, 0.8538], [0.342, 0.8538]]],
    ];
    function outlineAt(a) {
      if (a <= OUTLINES[0][0]) return OUTLINES[0][1];
      for (var i = 1; i < OUTLINES.length; i++) if (a <= OUTLINES[i][0]) {
        var A = OUTLINES[i - 1], B = OUTLINES[i], k = (a - A[0]) / (B[0] - A[0]);
        return A[1].map(function (p, j) { return [p[0] + (B[1][j][0] - p[0]) * k, p[1] + (B[1][j][1] - p[1]) * k]; });
      }
      return OUTLINES[OUTLINES.length - 1][1];
    }
    // the person, to scale
    var SHW = 1.95, HEADR = 0.46, NECK = 0.22, HIPY = -0.55;   // shoulder width ~40 cm, head, neck, seat height
    // the space a seated person's head can be in, kept in the frame so the orb never leaves the view
    var SEAT_SPACE = [[-1.8, 0, 1.6], [1.8, 0, 4.4], [-1.8, 3.0, 4.4], [1.8, 3.0, 1.6]];

    function deg(a) { return a * Math.PI / 180; }
    function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
    function clampAngle(a) { return clamp(a, o.minAngle, o.maxAngle); }
    function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
    function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
    function mul(a, k) { return [a[0] * k, a[1] * k, a[2] * k]; }
    function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
    function len(a) { return Math.hypot(a[0], a[1], a[2]); }
    function norm(a) { var n = len(a) || 1; return mul(a, 1 / n); }
    function mid(a, b) { return mul(add(a, b), 0.5); }
    function lidDir(t) { return [0, Math.sin(t), Math.cos(t)]; }          // up along the lid
    function lensAt(t) { var d = lidDir(t); return [0, L * d[1], L * d[2]]; }
    function lidQuad(t) {
      var d = lidDir(t);
      return [[-W / 2, 0, 0], [W / 2, 0, 0], [W / 2, L * d[1], L * d[2]], [-W / 2, L * d[1], L * d[2]]];
    }
    var baseQuad = [[-W / 2, 0, 0], [W / 2, 0, 0], [W / 2, 0, D], [-W / 2, 0, D]];

    // A ray from the lens through a point of the camera's (mirrored) picture, with the lid at t.
    function camRay(t, x, y) {
      var up = lidDir(t), n = [0, -up[2], up[1]];               // n: the way the camera faces (toward the user)
      return norm(add(add([(x - 0.5) * KX, 0, 0], mul(up, -(y - 0.5) * KY)), n));
    }
    function onDesk(lens, d, far) {   // where a ray from the lens meets the desk (clipped to ZMAX unless `far`)
      var dy = Math.min(d[1], -0.03);                            // aiming above the horizon: treat as far away
      var k = -lens[1] / dy;
      var p = [lens[0] + k * d[0], 0, lens[2] + k * d[2]];
      var zmax = Math.min(ZMAX, DESK_FRONT || ZMAX);
      if (!far && p[2] > zmax) {
        var s = (zmax - lens[2]) / (p[2] - lens[2]);
        p = [lens[0] + s * (p[0] - lens[0]), 0, zmax];
      }
      return p;
    }
    var outline = null;     // the camera's own, once it reports one; else outlineAt(the lid's angle)
    // (The person doesn't cut the camera's view short: their head and shoulders sit well above its lines to the desk,
    // which 30 cm out run only a few cm above the top. The table's front edge is where the camera's desk ends.)
    function seenPatch(t, far, ol) {   // near-left, near-right, far-right, far-left (near: by the screen)
      var lens = lensAt(t);
      return (ol || outline || outlineAt(t * 180 / Math.PI)).map(function (p) { return onDesk(lens, camRay(t, p[0], p[1]), far); });
    }
    function onPatch(q, u, v) {   // a point of the camera's desk picture (0-1) on the desk
      return [0, 1, 2].map(function (i) {
        return (1 - u) * (1 - v) * q[0][i] + u * (1 - v) * q[1][i] + u * v * q[2][i] + (1 - u) * v * q[3][i];
      });
    }
    // Where the page should go: a Letter sheet lying landscape (27.9 x 21.6 cm), as far out as the camera's view of
    // the desk at the target angle allows: its centre at 3/4 of the range that keeps the whole sheet in view (at 90°,
    // the camera sees ~21-49 cm out from the hinge, so the sheet lies ~26-47 cm out). The table reaches past it.
    var SHEET_W = 27.9 / 20.5, SHEET_D = 21.6 / 20.5;
    var PAGE = (function () {
      var q = seenPatch(deg(o.target), true, outlineAt(o.target));
      var near = Math.max(q[0][2], q[1][2]), far = Math.min(q[2][2], q[3][2]);
      var w = SHEET_W, d = SHEET_D;
      if (far - near < d * 1.04) { var k = (far - near) / (d * 1.04); w *= k; d *= k; }   // a short view: a smaller sheet
      var lo = near + d / 2 + 0.02, hi = far - d / 2 - 0.02, cz = lo + (hi - lo) * 0.75;
      var cx = (onPatch(q, 0.5, (cz - near) / Math.max(0.01, far - near))[0]);
      return [[cx - w / 2, 0, cz - d / 2], [cx + w / 2, 0, cz - d / 2], [cx + w / 2, 0, cz + d / 2], [cx - w / 2, 0, cz + d / 2]];
    })();
    // The table: its top at y = 0, ~3 cm thick, reaching ~9 cm past the page toward the user; legs going down.
    var DESK_FRONT = Math.max(1.9, PAGE[2][2] + 0.45), TOP_T = 0.15, LEG_DOWN = 1.6, DESK_X = 1.75, DESK_BACK = -0.75;
    var DESK = [[-DESK_X, 0, DESK_BACK], [DESK_X, 0, DESK_BACK], [DESK_X, 0, DESK_FRONT], [-DESK_X, 0, DESK_FRONT]];

    // The laptop's turn on the desk (radians about the vertical through the hinge's middle).
    var yaw = 0, yawGoal = 0;
    function LW(p) { var c = Math.cos(yaw), s = Math.sin(yaw); return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]; }
    function LWs(pts) { return pts.map(LW); }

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
      // Fit every angle the view can show, the person, and the laptop turned either way, so nothing ever runs off
      // the canvas and the framing doesn't zoom while things move.
      // (the table's thickness, but not its legs: those fade into the dark and may run off the bottom)
      var pts = DESK.concat(PAGE, baseQuad, SEAT_SPACE, [[DESK_X, -TOP_T, DESK_FRONT], [-DESK_X, -TOP_T, DESK_FRONT]]);
      for (var a = o.minAngle; a <= o.maxAngle; a += 5) {
        var t = deg(a); pts = pts.concat(lidQuad(t), seenPatch(t), [lensAt(t)]);
      }
      [-0.5, 0.5].forEach(function (y) {
        var keep = yaw; yaw = y;
        pts = pts.concat(LWs(seenPatch(deg(o.target))), LWs(lidQuad(deg(o.maxAngle))));
        yaw = keep;
      });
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
    function px(p, r) { return r * scale * view(p)[3]; }   // a length at p, in CSS px

    // ---- drawing --------------------------------------------------------------
    var ctx = canvas.getContext('2d');
    function shape(pts, fill, stroke, dash, width) {
      ctx.beginPath();
      pts.forEach(function (p, i) { var q = toScreen(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
      ctx.closePath();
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

    var shown = o.target + 13, goal = shown, wasOk = null, pulseStart = 0, raf = 0, dead = false, lastT = 0, told = NaN;
    var page = null;                                     // { state, uv } from setPage
    var motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    function reduceMotion() { return !!(motionQuery && motionQuery.matches); }

    // ---- the person ------------------------------------------------------------
    // Where they are in the scene (world terms, the laptop's turn applied), eased: the middle of the shoulders (S),
    // the head (where the orb goes, and the distance line starts) and the seat (hip; it sets which way is up from
    // the shoulders when the camera can't see the head). `hipZ` is learnt slowly, so leaning in moves the shoulders, not the chair.
    var fig = null, figGoal = null, figAlpha = 0, figSeenAt = -1e9, hipZ = null;
    var KEYS = ['S', 'head', 'hip'];
    function personFrom(pts) {
      var a = pts.lsh, b = pts.rsh;
      if (!a || !b) return null;
      var t = deg(goal), lens = lensAt(t), dl = camRay(t, a[0], a[1]), dr = camRay(t, b[0], b[1]);
      var span = Math.acos(clamp(dot(dl, dr), -1, 1));
      if (span < 0.03) return null;
      var dist = clamp((SHW / 2) / Math.tan(span / 2), 1.3, 7);   // shoulders ~40 cm across
      function at(p, k) { return add(lens, mul(camRay(t, p[0], p[1]), dist * (k || 1))); }
      var S = mid(at(a), at(b)), rel = sub(S, lens);
      var turn = clamp(-Math.atan2(rel[0], rel[2]), -0.6, 0.6);    // the laptop's turn that puts them straight ahead
      var c = Math.cos(turn), s = Math.sin(turn);
      function W_(p) { return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]; }
      var g = { yaw: turn };
      g.S = S = W_(S);
      hipZ = hipZ == null ? S[2] + 0.35 : hipZ + (S[2] + 0.35 - hipZ) * 0.02;
      g.hip = [S[0] * 0.6, HIPY, Math.max(hipZ, S[2] + 0.1)];
      var U = norm(sub(S, g.hip));
      // the head: toward where the camera sees it (ears, else nose, else eyes), on the neck
      var hp = (pts.lear && pts.rear && [(pts.lear[0] + pts.rear[0]) / 2, (pts.lear[1] + pts.rear[1]) / 2]) || pts.nose
        || (pts.leye && pts.reye && [(pts.leye[0] + pts.reye[0]) / 2, (pts.leye[1] + pts.reye[1]) / 2]);
      var hd = hp ? norm(sub(W_(at(hp, 0.97)), S)) : U;
      if (hd[1] < 0.55) hd = norm([hd[0], 0.55, hd[2]]);          // a head stays above the shoulders
      g.head = add(add(S, mul(U, NECK)), mul(hd, HEADR + 0.12));
      return g;
    }
    function easeFig(k) {   // toward the reading; true while still moving
      if (!figGoal) return false;
      if (!fig) { fig = JSON.parse(JSON.stringify(figGoal)); return true; }
      var moving = false;
      KEYS.forEach(function (n) {
        for (var i = 0; i < 3; i++) { var d = figGoal[n][i] - fig[n][i]; if (Math.abs(d) > 0.003) moving = true; fig[n][i] += d * k; }
      });
      return moving;
    }
    // Someone is there: a small glowing orb where their head is, nothing of their body.
    var ORB = 0.1;   // its radius, in scene units (about 2 cm)
    function drawOrb(at, alpha) {
      var c = toScreen(at), r = Math.max(3, px(at, ORB));
      ctx.save();
      ctx.globalAlpha = alpha;
      var glow = ctx.createRadialGradient(c[0], c[1], r * 0.6, c[0], c[1], r * 3.2);   // the soft light around it
      glow.addColorStop(0, rgba(o.colors.presenceGlow, 0.42)); glow.addColorStop(1, rgba(o.colors.presenceGlow, 0));
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(c[0], c[1], r * 3.2, 0, Math.PI * 2); ctx.fill();
      var ball = ctx.createRadialGradient(c[0] - r * 0.35, c[1] - r * 0.4, r * 0.1, c[0], c[1], r);   // lit from the upper left
      ball.addColorStop(0, '#ffffff'); ball.addColorStop(0.45, o.colors.presence); ball.addColorStop(1, o.colors.presenceDeep);
      ctx.fillStyle = ball; ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      return { c: c, r: r };
    }
    function drawPresence() {
      if (fig && figAlpha >= 0.01) drawOrb(fig.head, figAlpha);
    }
    // Nobody seen: the same orb, dim and slowly breathing, where a head would be (where they were last, else a usual
    // seat about 45 cm back), with a short line under it. It fades out as the real one fades in.
    var SEAT_HEAD = [0, 2.1, DESK_FRONT + 0.55];   // a head ~43 cm above the table, ~11 cm back from its edge
    function drawWaiting(now) {
      var a = 1 - figAlpha;
      if (a < 0.01) return;
      var k = reduceMotion() ? 0.5 : 0.5 + 0.5 * Math.sin(now / 650);
      var o2 = drawOrb(fig ? fig.head : SEAT_HEAD, a * (0.22 + 0.12 * k)), c = o2.c;
      var size = clamp(scale * 0.09, 11, 14), y = c[1] + o2.r * 3.2 + 6;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = '500 ' + size.toFixed(1) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(30,25,20,0.85)'; ctx.strokeText('Sit in front of the laptop', c[0], y);
      ctx.fillStyle = rgba(o.colors.presence, 0.8); ctx.fillText('Sit in front of the laptop', c[0], y);
      ctx.restore();
    }

    // ---- solids: the table and the laptop's base --------------------------------------------------------------
    // A face is drawn only when it faces the viewer; its shade comes from how squarely it faces the light.
    function rot(p) {   // world -> view space (before perspective); the viewer sits at z = PERSP
      var x = p[0], y = p[1], z = p[2] - ZC;
      var x1 = x * Math.cos(YAW) - z * Math.sin(YAW), z1 = x * Math.sin(YAW) + z * Math.cos(YAW);
      return [x1, y * Math.cos(PITCH) - z1 * Math.sin(PITCH), y * Math.sin(PITCH) + z1 * Math.cos(PITCH)];
    }
    function faces(pts, n) {   // does a face with outward normal n, through these points, face the viewer?
      var c = rot(pts.reduce(function (a, q) { return add(a, mul(q, 1 / pts.length)); }, [0, 0, 0]));
      var nv = sub(rot(n), rot([0, 0, 0]));
      return dot(nv, sub([0, 0, PERSP], c)) > 0;
    }
    var LIT = norm(mul(LIGHT, -1));
    function lit(n) { return clamp(dot(norm(n), LIT), 0, 1); }   // 0 (turned away) .. 1 (square to the light)
    function shade(rgb, n, a) {   // a palette colour, darker on faces turned from the light
      var k = 0.55 + 0.45 * lit(n);
      return 'rgba(' + Math.round(rgb[0] * k) + ',' + Math.round(rgb[1] * k) + ',' + Math.round(rgb[2] * k) + ',' + (a == null ? 1 : a) + ')';
    }
    // a box's six faces, each [points, outward normal]; T maps points (the laptop's turn, or nothing)
    function boxFaces(x0, x1, y0, y1, z0, z1, T) {
      var f = function (pts) { return T ? pts.map(T) : pts; }, nn = function (n) { return T ? sub(T(n), T([0, 0, 0])) : n; };
      return [
        [f([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]), nn([0, 1, 0])],
        [f([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]), nn([0, 0, 1])],
        [f([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]]), nn([0, 0, -1])],
        [f([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]]), nn([1, 0, 0])],
        [f([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]), nn([-1, 0, 0])],
      ];
    }
    var WOOD = [58, 46, 36];   // the table: espresso wood, a little lighter than the background
    function drawTable() {
      // legs first (they're under everything), fading out as they go down into the dark
      [[DESK_X - 0.22, DESK_BACK + 0.22], [-DESK_X + 0.22, DESK_BACK + 0.22], [DESK_X - 0.22, DESK_FRONT - 0.22], [-DESK_X + 0.22, DESK_FRONT - 0.22]].forEach(function (c) {
        var r = 0.08, top = toScreen([c[0], -TOP_T, c[1]]), bot = toScreen([c[0], -TOP_T - LEG_DOWN, c[1]]);
        boxFaces(c[0] - r, c[0] + r, -TOP_T - LEG_DOWN, -TOP_T, c[1] - r, c[1] + r).forEach(function (fc) {
          if (fc[1][1] !== 0 || !faces(fc[0], fc[1])) return;
          var g = ctx.createLinearGradient(top[0], top[1], bot[0], bot[1]);
          g.addColorStop(0, shade(WOOD, fc[1], 1)); g.addColorStop(1, shade(WOOD, fc[1], 0));
          shape(fc[0], g, null);
        });
      });
      // the top's edges (its thickness), then the top, lit from the back left
      boxFaces(-DESK_X, DESK_X, -TOP_T, 0, DESK_BACK, DESK_FRONT).forEach(function (fc) {
        if (fc[1][1] !== 0 && faces(fc[0], fc[1])) shape(fc[0], shade(WOOD, fc[1]), 'rgba(0,0,0,0.25)', null, 0.75);
      });
      var a = toScreen([-DESK_X, 0, DESK_BACK]), b = toScreen([DESK_X, 0, DESK_FRONT]);
      var g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
      g.addColorStop(0, 'rgb(' + WOOD.map(function (v) { return Math.round(v * 1.12); }).join(',') + ')');
      g.addColorStop(1, 'rgb(' + WOOD.map(function (v) { return Math.round(v * 0.86); }).join(',') + ')');
      shape(DESK, g, null);
      // a thin highlight along the near edges, where the top turns down into the thickness
      segment([-DESK_X, 0, DESK_FRONT], [DESK_X, 0, DESK_FRONT], 'rgba(237,229,217,0.16)', 1);
      segment([DESK_X, 0, DESK_BACK], [DESK_X, 0, DESK_FRONT], 'rgba(237,229,217,0.12)', 1);
    }
    function onTable(p) { var k = p[1] / LIGHT[1]; return [p[0] - LIGHT[0] * k, 0, p[2] - LIGHT[2] * k]; }   // a point's shadow
    function hull(pts) {   // convex hull of screen points (monotone chain)
      pts = pts.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
      var cr = function (o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }, lo = [], up = [];
      pts.forEach(function (p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); });
      pts.slice().reverse().forEach(function (p) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); });
      return lo.slice(0, -1).concat(up.slice(0, -1));
    }
    function softShadow(worldPts, alpha, blurUnits) {   // a soft dark patch on the table under these points
      var h = hull(worldPts.map(function (p) { return toScreen(onTable(p)); }));
      var b = Math.max(2, px([0, 0, 1.5], blurUnits));
      ctx.save();
      ctx.filter = 'blur(' + b.toFixed(1) + 'px)';
      ctx.fillStyle = 'rgba(8,5,3,' + alpha + ')';
      ctx.beginPath(); h.forEach(function (q, i) { if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    var BASE_T = 0.07;   // the laptop's base, ~1.5 cm thick
    function drawLaptopShadow(t) {
      var lid = lidQuad(t);
      softShadow(LWs(baseQuad.concat([[-W / 2, BASE_T, 0], [W / 2, BASE_T, D]], [lid[2], lid[3]])), 0.42, 0.14);
    }
    function drawBase() {
      var fs = boxFaces(-W / 2, W / 2, 0, BASE_T, 0, D, LW);
      fs.forEach(function (fc) { if (fc[1][1] === 0 && faces(fc[0], fc[1])) shape(fc[0], 'rgba(70,55,42,0.95)', o.colors.line, null, 0.9); });
      shape(fs[0][0], o.colors.laptopFill, o.colors.line);   // the keyboard deck
    }

    // ---- the page --------------------------------------------------------------
    var SHEET_LIFT = 0.06;    // lift the sheet this much for its shadow, so the shadow peeks out a little on the far side from the light
    function drawSheet(pts, alpha, edge, edgeW, dash) {   // a sheet of paper lying flat, with a slight soft shadow
      var lifted = pts.map(function (p) { return [p[0], SHEET_LIFT, p[2]]; });
      softShadow(lifted, 0.35 * alpha, 0.05);
      var a = toScreen(pts[0]), b = toScreen(pts[2]), g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
      g.addColorStop(0, 'rgba(247,242,233,' + alpha + ')'); g.addColorStop(1, 'rgba(226,217,203,' + alpha + ')');   // lit from the back
      shape(pts, g, edge, dash, edgeW);
    }
    function drawPage(t, now) {
      var st = page ? page.state : 'none';
      if (st !== 'none' && page.uv) {
        var q = seenPatch(t, true), pts = LWs(page.uv.map(function (p) { return onPatch(q, p[0], p[1]); }));
        if (st === 'outside') shape(LWs(PAGE), rgba(o.colors.warn, 0.06), rgba(o.colors.warn, 0.55), [7, 5], 1.4);   // where it should go
        drawSheet(pts, 0.92, st === 'found' ? o.colors.ok : o.colors.warn, 2);
        return;
      }
      // no page: the place for one, dashed and breathing, with a label
      // a ghost sheet: where to lay one, dashed and breathing, with a label
      var k = reduceMotion() ? 1 : 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(now / 420));
      drawSheet(LWs(PAGE), 0.14 + 0.06 * k, rgba(o.colors.warn, 0.5 + 0.5 * k), 1.8, [7, 5]);
      var c = toScreen(LW(onPatch(PAGE, 0.5, 0.5))), size = clamp(scale * 0.1, 11, 16);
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

      drawTable();                                                             // the table: legs, thickness, top
      drawLaptopShadow(t);                                                     // the laptop's soft shadow on it
      drawPresence();   // the person: before the laptop, so its camera's view and the page always show over them
      drawBase();                                                              // the base, with its thickness
      shape(LWs(lidQuad(deg(o.target))), null, o.colors.ghost, [4, 4], 1);  // target lid

      var patch = LWs(seenPatch(t)), lens = LW(lensAt(t));
      shape(LWs(lidQuad(t)), o.colors.lidFill, o.colors.line, null, 1.5);   // live lid
      [[0, 1], [1, 2], [2, 3], [3, 0]].forEach(function (e) {               // view-cone walls
        shape([lens, patch[e[0]], patch[e[1]]], rgba(accent, 0.05), null);
      });
      shape(patch, rgba(accent, 0.14), null);                               // what the camera sees
      drawPage(t, now);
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
      drawReach(t);
      drawWaiting(now);
    }

    // How far the person's face is from the screen, to scale: a thin dashed line from the face to the middle of the
    // lid, with the distance in cm. (1 unit ~ 20.5 cm: the lid is about 21.5 cm tall.)
    var CM = 20.5, reachCm = null;
    function drawReach(t) {
      if (!fig || figAlpha < 0.5) return;
      var q = LWs(lidQuad(t)), mid4 = mul(add(add(q[0], q[1]), add(q[2], q[3])), 0.25);
      var d = sub(mid4, fig.head), len = Math.sqrt(dot(d, d));
      if (len < HEADR * 1.5) return;
      var u = mul(d, 1 / len), a = add(fig.head, mul(u, ORB * 2.2)), b = mid4;
      // in 5 cm steps (the estimate isn't finer than that), and sticky: it moves on only once clearly past a step
      var raw = len * CM;
      if (reachCm == null || Math.abs(raw - reachCm) > 3.5) reachCm = Math.round(raw / 5) * 5;
      var cm = reachCm;
      var A = toScreen(a), B = toScreen(b), M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
      ctx.save();
      ctx.globalAlpha = Math.min(1, (figAlpha - 0.5) * 2);
      ctx.setLineDash([3, 4]); ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(237,229,217,0.55)';
      ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke();
      ctx.setLineDash([]);
      [A, B].forEach(function (P) { ctx.beginPath(); ctx.arc(P[0], P[1], 2.2, 0, Math.PI * 2); ctx.fillStyle = 'rgba(237,229,217,0.8)'; ctx.fill(); });
      var size = clamp(scale * 0.095, 11, 15), text = '\u2248 ' + cm + ' cm';
      ctx.font = '600 ' + size.toFixed(1) + 'px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      var y = M[1] - 6;
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(30,25,20,0.9)'; ctx.strokeText(text, M[0], y);
      ctx.fillStyle = 'rgba(237,229,217,0.92)'; ctx.fillText(text, M[0], y);
      ctx.restore();
    }

    function frame(now) {
      raf = 0;
      if (dead) return;
      var dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 1 / 60; lastT = now;
      var still = reduceMotion();
      shown = still ? goal : shown + (goal - shown) * (1 - Math.exp(-dt / 0.06));   // ~60 ms behind the sensor
      if (Math.abs(goal - shown) < 0.02) shown = goal;
      var yawWas = yaw;
      yaw = still ? yawGoal : yaw + (yawGoal - yaw) * (1 - Math.exp(-dt / 0.25));
      if (Math.abs(yawGoal - yaw) < 0.001) yaw = yawGoal;
      var figMoving = easeFig(still ? 1 : 1 - Math.exp(-dt / 0.08));
      var want = now - figSeenAt < 800 ? 1 : 0, fa = figAlpha;              // fades out when they leave the picture
      figAlpha = still ? want : figAlpha + (want - figAlpha) * (1 - Math.exp(-dt / 0.3));
      if (Math.abs(want - figAlpha) < 0.01) figAlpha = want;
      draw(now);
      if (o.onFrame && shown !== told) { told = shown; o.onFrame(shown); }
      var breathing = ((!page || page.state === 'none') || figAlpha < 1) && !still;   // the empty page outline and the empty seat pulse
      if (shown !== goal || yaw !== yawWas || pulseStart || figMoving || figAlpha !== fa || (figAlpha > 0 && want === 0) || breathing) raf = requestAnimationFrame(frame);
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
    function setOutline(ol) {
      outline = ol && ol.length === 4 ? ol : null;
      kick();
    }
    function setPerson(pts) {
      var g = pts && personFrom(pts);
      if (g) { figGoal = g; yawGoal = g.yaw; figSeenAt = performance.now(); }
      kick();
    }
    function setPage(p) { page = p; kick(); }

    return {
      setAngle: setAngle,
      setOutline: setOutline,
      setPerson: setPerson,
      reach: function () { return fig && figAlpha > 0.5 ? reachCm : null; },
      setPage: setPage,
      redraw: function () { draw(performance.now()); },
      destroy: function () { dead = true; ro.disconnect(); cancelAnimationFrame(raf); raf = 0; },
    };
  }
  createLidAngleView.defaults = {
    colors: {              // the dark palette (style.css .theme-dark): the set-up screen is always dark
      line: '#B8936E', laptopFill: 'rgba(184,147,110,0.20)', lidFill: 'rgba(184,147,110,0.30)', ghost: 'rgba(237,229,217,0.45)',
      desk: 'rgba(237,229,217,0.22)', deskFill: 'rgba(50,40,31,0.92)', lens: '#1E1914', ok: '#9CC27A', warn: '#E3AE55',
      presence: '#BDEEFF', presenceDeep: '#3C8FB8', presenceGlow: '#8CE1FF',
    },
  };

  window.createLidAngleView = createLidAngleView;
})();
