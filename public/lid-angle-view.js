/* Schemata - the Desk View set-up screen's 3D lid-angle view.
   A laptop drawn in perspective whose lid follows the hinge sensor, a dashed ghost lid at the target angle (90°),
   the webcam on top of the lid with lines from its lens to the patch of desk it can see, and the dashed outline of
   where the page goes. Amber while the angle is out of range, green (with one pulse of the lens) within ±tolerance.
   Ported from the plain-canvas reference (desk-view-3d-reference.html): same geometry, framing and colours.

   The person at the desk is drawn too, as a plain figure seen from behind, when setPerson() is given their body
   points (the helper's "person" message): it sits past the page, leans and turns as they do, and its arms follow
   theirs down onto the desk. Everything eases toward the latest reading every frame, so the view moves at the
   display's rate however often the sensor and the camera report.

   createLidAngleView(canvas, options) -> { setAngle(deg), setPerson(pts | null), redraw(), destroy() }
   options.onStatus(status) is called with { angle, ok, direction: 'back' | 'toward' | null } on every setAngle;
   options.onFrame(angle) with the angle as drawn (fractional, eased) on every frame the lid moves. */
(function () {
  'use strict';

  function createLidAngleView(canvas, options) {
    var o = Object.assign({
      target: 90,          // degrees between keyboard and screen
      tolerance: 5,        // +/- degrees that count as "good"
      minAngle: 60,
      maxAngle: 135,
      colors: {            // the dark palette (style.css .theme-dark): this view always sits over the camera picture
        line: '#B8936E',                       // laptop outline
        laptopFill: 'rgba(184,147,110,0.20)',
        lidFill: 'rgba(184,147,110,0.30)',
        ghost: 'rgba(237,229,217,0.45)',       // dashed target lid
        desk: 'rgba(237,229,217,0.18)',        // dotted desk edge
        lens: '#1E1914',
        ok: '#9CC27A',
        warn: '#E3AE55',
        figure: '#EDE5D9',                     // the person
      },
      onStatus: null,
      onFrame: null,
    }, options || {});
    if (options && options.colors) o.colors = Object.assign({}, createLidAngleView.defaults.colors, options.colors);

    // ---- scene geometry (units: lid height ~ 1) ------------------------------
    // x = right, y = up, z = toward the user. Hinge runs along x at y = 0, z = 0.
    var W = 1.5, D = 1.0, L = 1.05;           // base width, base depth, lid height
    var NEAR = deg(30), FAR = deg(20);        // view-cone edges, measured down from the lid's normal
    var SIDE = deg(22);                       // half-width of the view cone
    var ZMAX = 3.6;                           // don't draw the cone past this depth
    var PAGE = [[-0.56, 0, 1.92], [0.56, 0, 1.92], [0.56, 0, 2.78], [-0.56, 0, 2.78]];
    var DESK = [[-1.7, 0, -0.45], [1.7, 0, -0.45], [1.7, 0, 3.7], [-1.7, 0, 3.7]];
    var YAW = 0.85, PITCH = 0.42, PERSP = 9, ZC = 1.7;  // viewing camera: behind the person's right shoulder
    // the person: seated past the page, a little smaller than life so the laptop stays the subject
    var PZ = 3.5, SH = 0.4, SHY = 0.9, HEADR = 0.19, ARM = 0.46;
    var FIGURE = [[-1.6, 0, PZ - 0.55], [1.6, 0, PZ + 0.4], [-1.6, SHY + 0.5 + HEADR, PZ + 0.4], [1.6, SHY + 0.5 + HEADR, PZ - 0.55]];

    function deg(a) { return a * Math.PI / 180; }
    function clampAngle(a) { return Math.min(o.maxAngle, Math.max(o.minAngle, a)); }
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
    // Where a ray from the lens meets the desk, clipped to ZMAX.
    function onDesk(lens, d) {
      var dy = Math.min(d[1], -0.04);                            // aiming above the horizon: treat as far away
      var k = -lens[1] / dy;
      var p = [lens[0] + k * d[0], 0, lens[2] + k * d[2]];
      if (p[2] > ZMAX) {
        var s = (ZMAX - lens[2]) / (p[2] - lens[2]);
        p = [lens[0] + s * (p[0] - lens[0]), 0, ZMAX];
      }
      return p;
    }
    function seenPatch(t) {
      var lens = lensAt(t);
      return [onDesk(lens, ray(t, NEAR, -1)), onDesk(lens, ray(t, NEAR, 1)),
              onDesk(lens, ray(t, FAR, 1)), onDesk(lens, ray(t, FAR, -1))];
    }

    // ---- projection and fitting ---------------------------------------------
    var scale = 80, ox = 0, oy = 0, cssW = 0, cssH = 0;
    function project(p) {
      var x = p[0], y = p[1], z = p[2] - ZC;
      var x1 = x * Math.cos(YAW) - z * Math.sin(YAW);
      var z1 = x * Math.sin(YAW) + z * Math.cos(YAW);
      var y1 = y * Math.cos(PITCH) - z1 * Math.sin(PITCH);
      var z2 = y * Math.sin(PITCH) + z1 * Math.cos(PITCH);
      var s = PERSP / (PERSP - z2);
      return [x1 * s, -y1 * s];
    }
    function fit() {
      // Fit every angle the view can show, so nothing ever runs off the canvas
      // and the framing doesn't zoom while the lid moves.
      var pts = DESK.concat(PAGE, baseQuad, FIGURE);
      for (var a = o.minAngle; a <= o.maxAngle; a += 5) {
        var t = deg(a); pts = pts.concat(lidQuad(t), seenPatch(t), [lensAt(t)]);
      }
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      pts.forEach(function (p) {
        var q = project(p);
        minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]);
        minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1]);
      });
      var pad = 0.03;
      scale = Math.max(0, Math.min(cssW * (1 - 2 * pad) / (maxX - minX), cssH * (1 - 2 * pad) / (maxY - minY)));
      ox = cssW / 2 - scale * (minX + maxX) / 2;
      oy = cssH / 2 - scale * (minY + maxY) / 2;
    }
    function toScreen(p) { var q = project(p); return [ox + q[0] * scale, oy + q[1] * scale]; }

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
    var fig = null, figGoal = null, figAlpha = 0, figSeenAt = -1e9, swAvg = 0;   // the person: drawn, wanted, how visible

    function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
    function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
    // a limb from `from` toward the picture's 2D offset (scene units, y up), always `len` long: what the picture
    // cannot show (depth) goes toward the screen, and a hand never goes through the desk
    function limb(from, dx, dy, len) {
      var l2 = Math.hypot(dx, dy);
      if (l2 > len) { dx *= len / l2; dy *= len / l2; l2 = len; }
      var p = [from[0] + dx, from[1] + dy, from[2] - Math.sqrt(Math.max(0, len * len - l2 * l2))];
      if (p[1] < 0.03) { p[2] -= (0.03 - p[1]) * 0.8; p[1] = 0.03; }
      return p;
    }
    // body points (0-1 of the mirrored picture, origin top-left) -> the figure's joints in the scene
    function poseFrom(pts) {
      var ls = pts.lsh, rs = pts.rsh;
      if (!ls || !rs) return null;
      var mx = (ls[0] + rs[0]) / 2, my = (ls[1] + rs[1]) / 2, sw = Math.hypot(rs[0] - ls[0], rs[1] - ls[1]);
      if (sw < 0.01) return null;
      swAvg = swAvg ? swAvg + (sw - swAvg) * 0.02 : sw;                // a few seconds' average: leaning in is relative to it
      var u = sw / (2 * SH);                                           // picture units per scene unit
      var px = clamp((mx - 0.5) * 3.2, -1.2, 1.2), pz = clamp(PZ - (sw / swAvg - 1) * 1.8, PZ - 0.5, PZ + 0.35);
      var roll = clamp(-Math.atan2(rs[1] - ls[1], rs[0] - ls[0]), -0.5, 0.5), cr = Math.cos(roll), sr = Math.sin(roll);
      var j = { waist: [[px - 0.3, 0, pz + 0.05], [px + 0.3, 0, pz + 0.05]] };
      j.ls = [px - SH * cr, SHY - SH * sr, pz]; j.rs = [px + SH * cr, SHY + SH * sr, pz];
      j.neck = [px - 0.1 * sr, SHY + 0.1 * cr, pz];
      var hp = pts.nose || (pts.lear && pts.rear && [(pts.lear[0] + pts.rear[0]) / 2, (pts.lear[1] + pts.rear[1]) / 2])
        || (pts.leye && pts.reye && [(pts.leye[0] + pts.reye[0]) / 2, (pts.leye[1] + pts.reye[1]) / 2]);
      var hdx = hp ? clamp((hp[0] - mx) / u, -0.3, 0.3) : 0, hdy = hp ? clamp((my - hp[1]) / u, 0.2, 0.9) : 0.6;
      // the head sits on the neck: tilted by where the face is, and forward (toward the screen) when it is low
      var hl = 0.03 + HEADR, ha = Math.atan2(hdx, hdy), lean = clamp((0.6 - hdy) * 1.4, 0, 0.7);
      j.head = [j.neck[0] + hl * Math.sin(ha) * Math.cos(lean), j.neck[1] + hl * Math.cos(ha) * Math.cos(lean), pz - hl * Math.sin(lean)];
      [['l', ls, pts.lel, pts.lwr, -1], ['r', rs, pts.rel, pts.rwr, 1]].forEach(function (a) {
        var sh = j[a[0] + 's'], el, wr;
        if (a[2]) el = limb(sh, (a[2][0] - a[1][0]) / u, (a[1][1] - a[2][1]) / u, ARM);
        else if (a[3]) el = limb(sh, (a[3][0] - a[1][0]) / u / 2, (a[1][1] - a[3][1]) / u / 2, ARM);
        else el = limb(sh, 0.05 * a[4], -0.38, ARM);                   // not seen: at rest, hands on the desk
        if (a[3]) wr = limb(el, (a[3][0] - (a[2] || a[1])[0]) / u / (a[2] ? 1 : 2), ((a[2] || a[1])[1] - a[3][1]) / u / (a[2] ? 1 : 2), ARM);
        else wr = limb(el, -0.1 * a[4], -0.3, ARM);
        j[a[0] + 'e'] = el; j[a[0] + 'w'] = wr;
      });
      return j;
    }
    var JOINTS = ['ls', 'rs', 'neck', 'head', 'le', 're', 'lw', 'rw'];
    function easeFig(k) {   // joints toward the reading; true while still moving
      if (!figGoal) return false;
      if (!fig) { fig = JSON.parse(JSON.stringify(figGoal)); return true; }
      var moving = false;
      JOINTS.forEach(function (n) {
        for (var i = 0; i < 3; i++) { var d = figGoal[n][i] - fig[n][i]; if (Math.abs(d) > 0.002) moving = true; fig[n][i] += d * k; }
      });
      fig.waist = figGoal.waist.map(function (w, i) { return fig.waist[i].map(function (v, c) { return v + (w[c] - v) * k; }); });
      return moving;
    }
    function drawFigure() {
      if (!fig || figAlpha < 0.01) return;
      var c = o.colors.figure, a = figAlpha;
      var r = Math.hypot.apply(null, (function (p, q) { return [p[0] - q[0], p[1] - q[1]]; })(toScreen(add(fig.head, [HEADR, 0, 0])), toScreen(fig.head)));
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      shape([fig.waist[0], fig.waist[1], fig.rs, fig.neck, fig.ls], rgba(c, 0.09 * a), rgba(c, 0.5 * a), null, 1.4);   // body
      [['ls', 'le', 'lw'], ['rs', 're', 'rw']].forEach(function (arm) {                // arms, then hands
        ctx.beginPath();
        arm.forEach(function (n, i) { var q = toScreen(fig[n]); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
        ctx.strokeStyle = rgba(c, 0.42 * a); ctx.lineWidth = Math.max(2, scale * 0.07); ctx.stroke();
        var h = toScreen(fig[arm[2]]);
        ctx.beginPath(); ctx.arc(h[0], h[1], Math.max(2.5, scale * 0.05), 0, Math.PI * 2); ctx.fillStyle = rgba(c, 0.55 * a); ctx.fill();
      });
      var hc = toScreen(fig.head);                                                      // head
      ctx.beginPath(); ctx.arc(hc[0], hc[1], r, 0, Math.PI * 2);
      ctx.fillStyle = rgba(c, 0.12 * a); ctx.fill(); ctx.strokeStyle = rgba(c, 0.6 * a); ctx.lineWidth = 1.4; ctx.stroke();
      ctx.restore();
    }
    var motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    function reduceMotion() { return !!(motionQuery && motionQuery.matches); }

    function draw(now) {
      if (!cssW || !cssH) return;
      ctx.clearRect(0, 0, cssW, cssH);
      var t = deg(shown), ok = Math.abs(goal - o.target) <= o.tolerance;
      var accent = ok ? o.colors.ok : o.colors.warn;

      shape(DESK, null, o.colors.desk, [1.5, 5], 1);                        // desk edge
      shape(baseQuad, o.colors.laptopFill, o.colors.line);                   // keyboard base
      shape(lidQuad(deg(o.target)), null, o.colors.ghost, [4, 4], 1);       // target lid

      var patch = seenPatch(t), lens = lensAt(t);
      shape(lidQuad(t), o.colors.lidFill, o.colors.line, null, 1.5);        // live lid
      [[0, 1], [1, 2], [2, 3], [3, 0]].forEach(function (e) {               // view-cone walls
        shape([lens, patch[e[0]], patch[e[1]]], rgba(accent, 0.05), null);
      });
      shape(patch, rgba(accent, 0.14), null);                               // what the camera sees
      shape(PAGE, rgba(accent, 0.10), accent, [7, 5], 1.6);                 // where the page goes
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
      drawFigure();
    }

    function frame(now) {
      raf = 0;
      if (dead) return;
      var dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 1 / 60; lastT = now;
      var still = reduceMotion();
      shown = still ? goal : shown + (goal - shown) * (1 - Math.exp(-dt / 0.06));   // ~60 ms behind the sensor
      if (Math.abs(goal - shown) < 0.02) shown = goal;
      var figMoving = easeFig(still ? 1 : 1 - Math.exp(-dt / 0.09));
      var want = now - figSeenAt < 800 ? 1 : 0, fa = figAlpha;              // fades out when they leave the picture
      figAlpha = still ? want : figAlpha + (want - figAlpha) * (1 - Math.exp(-dt / 0.3));
      if (Math.abs(want - figAlpha) < 0.01) figAlpha = want;
      draw(now);
      if (o.onFrame && shown !== told) { told = shown; o.onFrame(shown); }
      if (shown !== goal || pulseStart || figMoving || figAlpha !== fa || (figAlpha > 0 && want === 0)) raf = requestAnimationFrame(frame);
      else lastT = 0;
    }
    function kick() { if (!raf && !dead) raf = requestAnimationFrame(frame); }

    function resize() {
      var r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      cssW = r.width; cssH = r.height;
      canvas.width = Math.max(1, Math.round(cssW * dpr)); canvas.height = Math.max(1, Math.round(cssH * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fit(); draw(performance.now());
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
      var j = pts && poseFrom(pts);
      if (j) { figGoal = j; figSeenAt = performance.now(); }
      kick();
    }

    return {
      setAngle: setAngle,
      setPerson: setPerson,
      redraw: function () { draw(performance.now()); },
      destroy: function () { dead = true; ro.disconnect(); cancelAnimationFrame(raf); raf = 0; },
    };
  }
  createLidAngleView.defaults = {
    colors: { line: '#B8936E', laptopFill: 'rgba(184,147,110,0.20)', lidFill: 'rgba(184,147,110,0.30)', ghost: 'rgba(237,229,217,0.45)',
              desk: 'rgba(237,229,217,0.18)', lens: '#1E1914', ok: '#9CC27A', warn: '#E3AE55', figure: '#EDE5D9' },
  };

  window.createLidAngleView = createLidAngleView;
})();
