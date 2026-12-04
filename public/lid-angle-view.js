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
    var DESK = [[-2.3, 0, -1.2], [2.3, 0, -1.2], [2.3, 0, 1.9], [-2.3, 0, 1.9]];   // its near edge ~39 cm from the hinge
    var DESK_EDGE = 1.9;
    var YAW = 1.57, PITCH = 0.4, PERSP = 12, ZC = 1.1;    // viewing camera: side on (from the right), a little above
    // the camera: ~108° across, ~92° down the picture
    var KX = 2 * Math.tan(deg(54)), KY = 2 * Math.tan(deg(46));
    var OUTLINE0 = [[0.19, 1], [0.81, 1], [0.66, 0.844], [0.34, 0.844]];   // measured on a MacBook, lid at ~104°
    // the person, to scale
    var SHW = 1.95, HEADR = 0.46, NECK = 0.22, UPPER = 1.4, FORE = 1.3, HIPY = -0.55;
    var FIGURE = [[-1.8, -0.9, 1.6], [1.8, -0.9, 4.2], [-1.8, 3.0, 4.2], [1.8, 3.0, 1.6]];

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
      var zmax = Math.min(ZMAX, bodyZ);
      if (!far && p[2] > zmax) {
        var s = (zmax - lens[2]) / (p[2] - lens[2]);
        p = [lens[0] + s * (p[0] - lens[0]), 0, zmax];
      }
      return p;
    }
    var outline = OUTLINE0;
    var bodyZ = Infinity;   // the front of the person's body: the camera's view of the desk ends there (it sees them)
    function seenPatch(t, far, ol) {   // near-left, near-right, far-right, far-left (near: by the screen)
      var lens = lensAt(t);
      return (ol || outline).map(function (p) { return onDesk(lens, camRay(t, p[0], p[1]), far); });
    }
    function onPatch(q, u, v) {   // a point of the camera's desk picture (0-1) on the desk
      return [0, 1, 2].map(function (i) {
        return (1 - u) * (1 - v) * q[0][i] + u * (1 - v) * q[1][i] + u * v * q[2][i] + (1 - u) * v * q[3][i];
      });
    }
    // where the page should go: a page-sized rectangle in the middle of what the camera sees at the target angle
    var PAGE = (function () {
      var q = seenPatch(deg(o.target), true, OUTLINE0), c = onPatch(q, 0.5, 0.5);
      var w = Math.min(1.02, 0.7 * Math.abs(q[1][0] - q[0][0])), d = Math.min(1.45, 0.8 * Math.abs(q[3][2] - q[0][2]));
      return [[c[0] - w / 2, 0, c[2] - d / 2], [c[0] + w / 2, 0, c[2] - d / 2], [c[0] + w / 2, 0, c[2] + d / 2], [c[0] - w / 2, 0, c[2] + d / 2]];
    })();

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
      var pts = DESK.concat(PAGE, baseQuad, FIGURE);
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
    // Their joints in the scene (world terms, the laptop's turn applied), each eased; `hipZ` is learnt slowly, so
    // leaning in moves the shoulders, not the chair.
    var fig = null, figGoal = null, figAlpha = 0, figSeenAt = -1e9, hipZ = null;
    var KEYS = ['S', 'ls', 'rs', 'head', 'le', 're', 'lw', 'rw', 'hip'];
    function personFrom(pts) {
      var a = pts.lsh, b = pts.rsh;
      if (!a || !b) return null;
      var t = deg(goal), lens = lensAt(t), dl = camRay(t, a[0], a[1]), dr = camRay(t, b[0], b[1]);
      var span = Math.acos(clamp(dot(dl, dr), -1, 1));
      if (span < 0.03) return null;
      var dist = clamp((SHW / 2) / Math.tan(span / 2), 1.3, 7);   // shoulders ~40 cm across
      function at(p, k) { return add(lens, mul(camRay(t, p[0], p[1]), dist * (k || 1))); }
      var ls = at(a), rs = at(b), S = mid(ls, rs), rel = sub(S, lens);
      var turn = clamp(-Math.atan2(rel[0], rel[2]), -0.6, 0.6);    // the laptop's turn that puts them straight ahead
      var c = Math.cos(turn), s = Math.sin(turn);
      function W_(p) { return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]; }
      var g = { yaw: turn };
      S = W_(S); ls = W_(ls); rs = W_(rs);
      var half = mul(norm(sub(rs, ls)), SHW / 2), dy = clamp(half[1], -0.35, 0.35);   // keep the width; limit the tilt
      half = mul(norm([half[0], dy, half[2]]), SHW / 2);
      g.S = S; g.ls = sub(S, half); g.rs = add(S, half);
      hipZ = hipZ == null ? S[2] + 0.35 : hipZ + (S[2] + 0.35 - hipZ) * 0.02;
      g.hip = [S[0] * 0.6, HIPY, Math.max(hipZ, S[2] + 0.1)];
      var U = norm(sub(S, g.hip));
      // the head: toward where the camera sees it (ears, else nose, else eyes), on the neck
      var hp = (pts.lear && pts.rear && [(pts.lear[0] + pts.rear[0]) / 2, (pts.lear[1] + pts.rear[1]) / 2]) || pts.nose
        || (pts.leye && pts.reye && [(pts.leye[0] + pts.reye[0]) / 2, (pts.leye[1] + pts.reye[1]) / 2]);
      var hd = hp ? norm(sub(W_(at(hp, 0.97)), S)) : U;
      if (hd[1] < 0.55) hd = norm([hd[0], 0.55, hd[2]]);          // a head stays above the shoulders
      g.head = add(add(S, mul(U, NECK)), mul(hd, HEADR + 0.12));
      // arms: toward the elbows and wrists it sees, at their real lengths; at rest (hands on the desk) when unseen
      [['l', a, pts.lel, pts.lwr, -1], ['r', b, pts.rel, pts.rwr, 1]].forEach(function (arm) {
        var sh = g[arm[0] + 's'], el, wr;
        el = arm[2] ? add(sh, mul(norm(sub(W_(at(arm[2], 0.95)), sh)), UPPER))
          : add(sh, mul(norm([0.2 * arm[4], -1.25, -0.55]), UPPER));
        var aim = arm[3] ? W_(at(arm[3], 0.88)) : [sh[0] * 0.35, 0.1, S[2] - 1.7];
        wr = add(el, mul(norm(sub(aim, el)), FORE));
        if (wr[1] < 0.1 && wr[2] < DESK_EDGE) wr[1] = 0.1;          // hands rest on the desk, not in it
        g[arm[0] + 'e'] = el; g[arm[0] + 'w'] = wr;
      });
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
    // Someone is there: a small glowing orb where their head is, nothing of their body. (`below` was the legs under
    // the desk; there is nothing to draw there now.)
    var ORB = 0.1;   // its radius, in scene units (about 2 cm)
    function drawFigure(below) {
      if (below || !fig || figAlpha < 0.01) return;
      var c = toScreen(fig.head), r = Math.max(3, px(fig.head, ORB));
      ctx.save();
      ctx.globalAlpha = figAlpha;
      var glow = ctx.createRadialGradient(c[0], c[1], r * 0.6, c[0], c[1], r * 3.2);   // the soft light around it
      glow.addColorStop(0, rgba(o.colors.presenceGlow, 0.42)); glow.addColorStop(1, rgba(o.colors.presenceGlow, 0));
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(c[0], c[1], r * 3.2, 0, Math.PI * 2); ctx.fill();
      var ball = ctx.createRadialGradient(c[0] - r * 0.35, c[1] - r * 0.4, r * 0.1, c[0], c[1], r);   // lit from the upper left
      ball.addColorStop(0, '#ffffff'); ball.addColorStop(0.45, o.colors.presence); ball.addColorStop(1, o.colors.presenceDeep);
      ctx.fillStyle = ball; ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    // Nobody seen: a dim, hollow orb breathing where a head would be (where they were last, else a usual seat about
    // 45 cm back), and a short line under it. It fades out as the real orb fades in.
    var SEAT_HEAD = [0, 1.85, 1.85];
    function drawWaiting(now) {
      var a = 1 - figAlpha;
      if (a < 0.01) return;
      var at = fig ? fig.head : SEAT_HEAD, c = toScreen(at), r = Math.max(3, px(at, ORB));
      var k = reduceMotion() ? 0.5 : 0.5 + 0.5 * Math.sin(now / 650);
      ctx.save();
      ctx.globalAlpha = a;
      var glow = ctx.createRadialGradient(c[0], c[1], r * 0.6, c[0], c[1], r * (2.4 + 0.8 * k));
      glow.addColorStop(0, rgba(o.colors.presenceGlow, 0.1 + 0.08 * k)); glow.addColorStop(1, rgba(o.colors.presenceGlow, 0));
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(c[0], c[1], r * (2.4 + 0.8 * k), 0, Math.PI * 2); ctx.fill();
      ctx.setLineDash([3, 3]); ctx.lineWidth = 1.3; ctx.strokeStyle = rgba(o.colors.presence, 0.35 + 0.25 * k);
      ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      var size = clamp(scale * 0.09, 11, 14), y = c[1] + r * 3.2 + 6;
      ctx.font = '500 ' + size.toFixed(1) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(30,25,20,0.85)'; ctx.strokeText('Sit in front of the laptop', c[0], y);
      ctx.fillStyle = rgba(o.colors.presence, 0.8); ctx.fillText('Sit in front of the laptop', c[0], y);
      ctx.restore();
    }

    // ---- the page --------------------------------------------------------------
    function drawPage(t, now) {
      var st = page ? page.state : 'none';
      if (st !== 'none' && page.uv) {
        var q = seenPatch(t, true), pts = LWs(page.uv.map(function (p) { return onPatch(q, p[0], p[1]); }));
        if (st === 'outside') shape(LWs(PAGE), null, rgba(o.colors.warn, 0.55), [7, 5], 1.4);   // where it should go
        shape(pts, 'rgba(244,239,229,0.85)', st === 'found' ? o.colors.ok : o.colors.warn, null, 2);
        return;
      }
      // no page: the place for one, dashed and breathing, with a label
      var k = reduceMotion() ? 1 : 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(now / 420));
      shape(LWs(PAGE), rgba(o.colors.warn, 0.06 + 0.1 * k), rgba(o.colors.warn, 0.45 + 0.55 * k), [7, 5], 1.8);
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

      drawFigure(true);                                                        // legs, under the desk
      shape(DESK, o.colors.deskFill, o.colors.desk, [1.5, 5], 1);            // the desk
      drawFigure(false);   // the person: before the laptop, so its camera's view and the page always show over them
      shape(LWs(baseQuad), o.colors.laptopFill, o.colors.line);              // keyboard base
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
      bodyZ = fig && figAlpha > 0.5 ? Math.max(1.3, Math.min(fig.S[2], fig.hip[2]) - 0.5) : Infinity;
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
      outline = ol && ol.length === 4 ? ol : OUTLINE0;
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
