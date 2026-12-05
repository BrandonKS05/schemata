/* Schemata - Desk Alignment (#151): the words and numbers for the screen, and the 3D desk scene.
   AlignView.model(alignState) -> { angleText, hint, meter: {now, text}, checklist: [{key, label, ok, text}],
     outline: 'dashed' | 'solid', badge: '' | 'Locked', hud: [{key, label, text}], ariaLabel }
   alignState is DeskVision.createAlign's state() (#148) with paper: {accepted, conf} and light: {mean, level}.
   AlignView.createScene(canvas, { reducedMotion, angle }) -> { set({ angle, locked }), destroy() }: the desk, the laptop on it
   with its screen at the real angle (eased, unless reduced motion), the camera on top of the screen, its view cone onto
   the desk, and the dashed place for the paper (solid once locked), as an amber wireframe with a soft glow. To scale in
   cm: a 30 x 21 cm base, 19.5 cm from the hinge to the camera (as distanceCm in #148). Nothing here reads the camera.
   The scene's wire() gives points along its lines in canvas pixels, for the morph from the scan to land on.
   AlignView.morph(fromPts, toPts, k): each point on the straight line to its target, k clamped to 0..1; points past the
   end of toPts go to the nearest target. AlignView.mixColor(k): the scan's cyan at 0 to the app's amber at 1.
   AlignView.morphFrame(k, from, to, { reducedMotion, center }) (#202): one frame of the morph in three phases, from the
   scan's mesh ({ points, edges: [[i, j]] }) to the desk's wireframe (the scene's wireframe(), same shape).
     0 - 0.35   the mesh collapses: every point is pulled (eased) straight toward the centre while its edges fade out;
     0.35-0.75  the points travel (easeInOutCubic) to their places on the wireframe (point i to to.points[i]); the points
                with no place fade out;
     0.75-1     the wireframe draws itself in (wireReveal, a fraction of each segment).
   The colour goes round the hue circle from cyan to amber at full strength, so it never passes through grey, with a
   glow throughout. At most 150 segments are drawn at once. Reduced motion: nothing moves, the mesh fades as the
   wireframe appears. Returns { points: [{ x, y, alpha }], edges: [{ a, b }], wire: [{ a, b }], color, glow, edgeAlpha,
   wireReveal }; a wire segment also carries its line's style ({ alpha, width, dash, dashOffset }) when `to` gives one.
   AlignView.sceneLines(deg, locked): the scene's lines and their styles; AlignView.wireframeOf(deg, locked, W, H): those
   lines as points and styled segments in canvas pixels (the scene's wireframe()). */
(function (global) {
  'use strict';
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function pct(v) { return Math.round(clamp(+v || 0, 0, 1) * 100) + '%'; }
  var PAPER_COVER = 0.8;   // createAlign's paper check: the page covers 80% of the outline

  function model(s) {
    s = s || {};
    var checks = s.checks || {}, has = s.angle != null && isFinite(s.angle);
    var angleText = has ? (s.angleText || Math.round(s.angle) + '°') : '–';
    var now = Math.round(clamp(+s.angleProgress || 0, 0, 1) * 100);
    var hint = s.hint || '';
    var paper = s.paper || {}, light = s.light || {}, cov = clamp(+s.coverage || 0, 0, 1);
    var meterText = has ? angleText + ', ' + (now >= 100 ? 'in the best range' : now >= 60 ? 'close' : now >= 30 ? 'off' : 'far off')
      : 'Screen angle not known';
    var checklist = [
      { key: 'camera', label: 'Camera', ok: !!checks.camera, text: checks.camera ? 'On, and it can see' : 'Waiting for a picture' },
      { key: 'angle', label: 'Screen angle', ok: !!checks.angle,
        text: checks.angle ? (has ? 'Good: ' + angleText : 'Angle unavailable; carry on') : (hint || 'Adjust the screen') + (has ? ' (' + angleText + ')' : '') },
      { key: 'paper', label: 'Paper placed', ok: !!checks.paper,
        text: checks.paper ? 'In the outline' : paper.accepted ? 'Slide it into the outline (' + pct(cov) + ' inside)' : 'Lay a white sheet in the outline' },
    ];
    var hud = [
      { key: 'angle', label: 'ANGLE', text: has ? angleText : 'n/a' },
      { key: 'distance', label: 'DIST', text: s.distanceCm != null && isFinite(s.distanceCm) ? Math.round(s.distanceCm) + ' cm' : 'n/a' },
      { key: 'paper', label: 'PAPER', text: paper.accepted && (checks.paper || cov >= PAPER_COVER) ? 'yes ' + pct(paper.conf)   // yes only where the check would pass
        : paper.accepted ? pct(cov) + ' — move it into the outline' : 'no' },
      { key: 'coverage', label: 'COVER', text: pct(cov) },
      { key: 'light', label: 'LUX', text: light.mean != null ? Math.round(light.mean) + ' ' + (light.level || '') : 'n/a' },
    ];
    var aria = (has ? 'Laptop on the desk with its screen at ' + angleText + '.' : 'Laptop on the desk; the screen angle is not known.')
      + ' The camera looks at the desk in front of it.'
      + (checks.paper ? ' The paper is in the outline.' : paper.accepted ? ' The paper is partly in the outline.' : ' No paper in the outline yet.')
      + (s.locked ? ' Locked.' : '');
    return { angleText: angleText, hint: hint, meter: { now: now, text: meterText }, checklist: checklist,
             outline: s.locked ? 'solid' : 'dashed', badge: s.locked ? 'Locked' : '', hud: hud, ariaLabel: aria };
  }

  // ---- the scene. Desk coordinates in cm: x to the right, y up, z toward the person; the hinge runs along z = 0.
  var BASE_W = 30, BASE_D = 21, LID = 19.5, LID_H = 21;
  var CONE_NEAR = 19, CONE_FAR = 39, CONE_X = 52;   // the view cone's edges, degrees down from the screen's normal, and across
  var A4 = [21, 29.7];
  function lidVec(deg) { var t = deg * Math.PI / 180; return [0, Math.sin(t), Math.cos(t)]; }   // 90°: straight up
  function deskHit(c, d) {   // where a ray from the camera meets the desk, no further than 90 cm out
    if (d[1] > -0.05) d = [d[0], -0.05, d[2]];
    var k = -c[1] / d[1], p = [c[0] + d[0] * k, 0, c[2] + d[2] * k], r = Math.hypot(p[0], p[2] - c[2]);
    return r > 90 ? [p[0] * 90 / r, 0, c[2] + (p[2] - c[2]) * 90 / r] : p;
  }
  function geometry(deg) {   // the camera, the patch of desk it sees, the paper's place
    var u = lidVec(deg), cam = [0, u[1] * LID, u[2] * LID];
    var n = [0, -u[2], u[1]];   // the screen's normal, toward the person
    function ray(down, across) {   // turn the normal down about x, then across about y
      var a = down * Math.PI / 180, b = across * Math.PI / 180;
      var y = n[1] * Math.cos(a) - n[2] * Math.sin(a), z = n[1] * Math.sin(a) + n[2] * Math.cos(a);
      return [z * Math.sin(b), y, z * Math.cos(b)];
    }
    var near = [-1, 1].map(function (s) { return deskHit(cam, ray(CONE_FAR, s * CONE_X / 2)); });
    var far = [-1, 1].map(function (s) { return deskHit(cam, ray(CONE_NEAR, s * CONE_X / 2)); });
    var patch = [far[0], far[1], near[1], near[0]];   // far-left, far-right, near-right, near-left
    var zc = (Math.min(far[0][2], 140) + near[0][2]) / 2, depth = Math.min(A4[1], Math.max(8, Math.abs(near[0][2] - Math.min(far[0][2], 140)) * 0.7));
    var wide = Math.min(A4[0], (Math.abs(near[1][0] - near[0][0]) + Math.min(Math.abs(far[1][0] - far[0][0]), 80)) / 2 * 0.8), zone = [[-wide / 2, 0, zc - depth / 2], [wide / 2, 0, zc - depth / 2], [wide / 2, 0, zc + depth / 2], [-wide / 2, 0, zc + depth / 2]];
    return { cam: cam, u: u, patch: patch, zone: zone };
  }
  var EYE = [62, 96, 138], AT = [0, 0, 34];
  function project(p, W, H) {   // a look-at camera from the person's side, above and to the right
    var f = [AT[0] - EYE[0], AT[1] - EYE[1], AT[2] - EYE[2]], fl = Math.hypot(f[0], f[1], f[2]); f = f.map(function (v) { return v / fl; });
    var r = [f[2], 0, -f[0]], rl = Math.hypot(r[0], r[2]); r = [r[0] / rl, 0, r[2] / rl];
    r = [-r[0], 0, -r[2]];
    var up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    var d = [p[0] - EYE[0], p[1] - EYE[1], p[2] - EYE[2]];
    var x = d[0] * r[0] + d[1] * r[1] + d[2] * r[2], y = d[0] * up[0] + d[1] * up[1] + d[2] * up[2], z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
    var s = Math.min(W, H) * 1.9 / Math.max(z, 1);
    return [W / 2 + x * s, H * 0.5 - y * s];
  }

  // The scene's lines, each with the style it is drawn in (#210): draw() strokes these, and wireframe() is made of them,
  // so the morph lands on exactly what the scene then shows. The desk grid (alpha 0.08) is not one of them.
  function sceneLines(deg, locked) {
    var g = geometry(deg), top = [g.u[0] * LID_H, g.u[1] * LID_H, g.u[2] * LID_H], L = [];
    function add(key, pts, close, alpha, width, dash) { L.push({ key: key, pts: pts, close: close, alpha: alpha, width: width || 1, dash: dash || [] }); }
    add('patch', g.patch, true, 0.35);
    g.patch.forEach(function (p) { add('ray', [g.cam, p], false, 0.22); });
    add('base', [[-BASE_W / 2, 0, 0], [BASE_W / 2, 0, 0], [BASE_W / 2, 0, BASE_D], [-BASE_W / 2, 0, BASE_D]], true, 0.9, 1.6);
    add('keys', [[-12, 0.2, 3], [12, 0.2, 3], [12, 0.2, 11], [-12, 0.2, 11]], true, 0.35);
    add('pad', [[-5, 0.2, 13.5], [5, 0.2, 13.5], [5, 0.2, 19], [-5, 0.2, 19]], true, 0.35);
    add('lid', [[-BASE_W / 2, 0, 0], [BASE_W / 2, 0, 0], [BASE_W / 2, top[1], top[2]], [-BASE_W / 2, top[1], top[2]]], true, 0.95, 1.8);
    add('zone', g.zone, true, locked ? 1 : 0.85, locked ? 2.4 : 1.6, locked ? [] : [7, 6]);
    return L;
  }
  var PIECES = { patch: 4, ray: 4, base: 6, keys: 2, pad: 2, lid: 6, zone: 4 };
  // The lines as points and segments in canvas pixels, each segment with its line's style and where the dash pattern
  // stands at its start (dashOffset, the length of the line before it), so pieces drawn one by one dash as the whole does.
  function wireframeOf(deg, locked, W, H) {
    var pts = [], edges = [];
    sceneLines(deg, locked).forEach(function (ln, li) {
      var n = PIECES[ln.key] || 4, q = ln.pts.map(function (p) { return project(p, W, H); }), sides = ln.close ? q.length : q.length - 1, run = 0;
      for (var s = 0; s < sides; s++) {
        var A = q[s], B = q[(s + 1) % q.length];
        for (var j = 0; j < n; j++) {
          var p0 = [A[0] + (B[0] - A[0]) * j / n, A[1] + (B[1] - A[1]) * j / n], p1 = [A[0] + (B[0] - A[0]) * (j + 1) / n, A[1] + (B[1] - A[1]) * (j + 1) / n];
          pts.push({ x: p0[0], y: p0[1] }); pts.push({ x: p1[0], y: p1[1] });
          edges.push([pts.length - 2, pts.length - 1, { key: ln.key, line: li, alpha: ln.alpha, width: ln.width, dash: ln.dash.slice(), dashOffset: run }]);
          run += Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        }
      }
    });
    return { points: pts, edges: edges };
  }
  function createScene(canvas, opts) {
    opts = opts || {};
    var a0 = opts.angle != null && isFinite(opts.angle) ? clamp(opts.angle, 40, 160) : 90;   // start at the real angle: the morph lands on it
    var ctx = canvas.getContext('2d'), want = { angle: a0, locked: false }, shown = a0, raf = 0, dead = false, t0 = 0;
    var reduced = !!opts.reducedMotion;
    function draw(now) {
      raf = 0; if (dead) return;
      var dpr = (global.devicePixelRatio || 1), W = canvas.clientWidth || canvas.width, H = canvas.clientHeight || canvas.height;
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      var moving = false;
      if (reduced) shown = want.angle;
      else { var d = want.angle - shown; if (Math.abs(d) > 0.05) { shown += d * 0.12; moving = true; } else shown = want.angle; }
      var g = geometry(shown), P = function (p) { return project(p, W, H); };
      var glow = reduced ? 0.6 : 0.5 + 0.25 * Math.sin((now - t0) / 600);
      function line(pts, close, alpha, width, dash) {
        ctx.beginPath(); pts.forEach(function (p, i) { var q = P(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
        if (close) ctx.closePath();
        ctx.setLineDash(dash || []); ctx.lineDashOffset = 0; ctx.lineWidth = width || 1; ctx.strokeStyle = 'rgba(227,174,85,' + alpha + ')'; ctx.stroke();
      }
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(227,174,85,' + (0.55 * glow) + ')'; ctx.shadowBlur = 8;
      for (var i = -60; i <= 60; i += 10) { line([[i, 0, -30], [i, 0, 90]], false, 0.08); }   // the desk
      for (var k = -30; k <= 90; k += 10) { line([[-60, 0, k], [60, 0, k]], false, 0.08); }
      function fill(pts, style) { ctx.beginPath(); pts.forEach(function (p, i) { var q = P(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }); ctx.closePath(); ctx.fillStyle = style; ctx.fill(); }
      sceneLines(shown, want.locked).forEach(function (ln) {
        if (ln.key === 'patch') fill(ln.pts, 'rgba(227,174,85,0.06)');   // the patch of desk the camera sees
        if (ln.key === 'lid') fill(ln.pts, 'rgba(30,25,20,0.55)');       // the screen
        line(ln.pts, ln.close, ln.alpha, ln.width, ln.dash);
        if (ln.key === 'lid') { var c = P(g.cam); ctx.beginPath(); ctx.arc(c[0], c[1], 3.2, 0, 7); ctx.fillStyle = 'rgba(227,174,85,1)'; ctx.fill(); }   // the camera
        if (ln.key === 'zone' && want.locked) fill(ln.pts, 'rgba(156,194,122,0.14)');   // where the paper goes, filled once it is there
      });
      ctx.shadowBlur = 0; ctx.setLineDash([]);
      if (!reduced || moving) raf = global.requestAnimationFrame(draw);
    }
    function kick() { if (!raf && !dead) raf = global.requestAnimationFrame(draw); }
    t0 = (global.performance && performance.now()) || 0;
    kick();
    return {
      set: function (o) {
        o = o || {};
        if (o.angle != null && isFinite(o.angle)) want.angle = clamp(o.angle, 40, 160);
        if (o.locked != null) want.locked = !!o.locked;
        kick();
      },
      wire: function () { return this.wireframe().points; },
      wireframe: function () {   // the scene's lines as points and styled segments, in canvas pixels (CSS), as drawn now
        return wireframeOf(shown, want.locked, canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height);
      },
      destroy: function () { dead = true; if (raf) global.cancelAnimationFrame(raf); raf = 0; },
    };
  }

  // ---- the scan-to-desk morph
  function morph(from, to, k) {
    k = clamp(+k || 0, 0, 1);
    return (from || []).map(function (p, i) {
      var q = to && to.length ? to[i] : null;
      if (!q && to && to.length) {   // past the end of the targets: the nearest one
        var best = Infinity;
        to.forEach(function (t) { var dd = (t.x - p.x) * (t.x - p.x) + (t.y - p.y) * (t.y - p.y); if (dd < best) { best = dd; q = t; } });
      }
      if (!q) return { x: p.x, y: p.y };
      return { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k };
    });
  }
  var CYAN = [95, 212, 232], AMBER = [227, 174, 85];
  function mixColor(k) {
    k = clamp(+k || 0, 0, 1);
    return 'rgb(' + CYAN.map(function (c, i) { return Math.round(c + (AMBER[i] - c) * k); }).join(', ') + ')';
  }

  // ---- the morph in three phases (#202)
  var P1 = 0.35, P2 = 0.75, PULL = 0.85, MAX_SEGS = 150;
  function easeInOutCubic(u) { u = clamp(u, 0, 1); return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
  function rgbToHsl(c) {
    var r = c[0] / 255, g = c[1] / 255, b = c[2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dd = mx - mn, h = 0;
    if (dd) h = mx === r ? ((g - b) / dd + 6) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
    return [h * 60, dd ? dd / (1 - Math.abs(2 * l - 1)) : 0, l];
  }
  function hslToRgb(h, s, l) {
    var ch = (1 - Math.abs(2 * l - 1)) * s, hp = ((h % 360) + 360) % 360 / 60, x = ch * (1 - Math.abs(hp % 2 - 1)), m = l - ch / 2;
    var c = [[ch, x, 0], [x, ch, 0], [0, ch, x], [0, x, ch], [x, 0, ch], [ch, 0, x]][Math.floor(hp) % 6];
    return c.map(function (v) { return Math.round((v + m) * 255); });
  }
  var CYAN_HSL = rgbToHsl(CYAN), AMBER_HSL = rgbToHsl(AMBER);
  function morphColor(k) {   // cyan -> green-gold -> amber, at the ends' own strength and lightness
    if (k <= 0) return 'rgb(' + CYAN.join(', ') + ')';
    if (k >= 1) return 'rgb(' + AMBER.join(', ') + ')';
    var h = CYAN_HSL[0] + (AMBER_HSL[0] - CYAN_HSL[0]) * k, s = CYAN_HSL[1] + (AMBER_HSL[1] - CYAN_HSL[1]) * k, l = CYAN_HSL[2] + (AMBER_HSL[2] - CYAN_HSL[2]) * k;
    return 'rgb(' + hslToRgb(h, s, l).join(', ') + ')';
  }
  function centroid(pts) {
    if (!pts || !pts.length) return null;
    var x = 0, y = 0; pts.forEach(function (p) { x += p.x; y += p.y; }); return { x: x / pts.length, y: y / pts.length };
  }
  function thin(list, budget) {   // an even spread of at most `budget` entries
    if (list.length <= budget) return list;
    var out = []; for (var j = 0; j < budget; j++) out.push(list[Math.floor(j * list.length / budget)]); return out;
  }
  function morphFrame(k, from, to, opts) {
    k = clamp(+k || 0, 0, 1); opts = opts || {};
    var fp = (from && from.points) || [], fe = (from && from.edges) || [], tp = (to && to.points) || [], te = (to && to.edges) || [];
    var c = opts.center || centroid(tp) || centroid(fp) || { x: 0, y: 0 }, n = tp.length, reduced = !!opts.reducedMotion;
    var edgeAlpha, wireReveal, points;
    if (reduced) {
      edgeAlpha = 1 - k; wireReveal = k;
      points = fp.map(function (p, i) {
        if (k >= 1) return i < n ? { x: tp[i].x, y: tp[i].y, alpha: 1 } : { x: p.x, y: p.y, alpha: 0 };
        return { x: p.x, y: p.y, alpha: 1 - k };
      });
    } else {
      edgeAlpha = k >= P1 ? 0 : 1 - k / P1;
      wireReveal = k <= P2 ? 0 : (k - P2) / (1 - P2);
      var pull = PULL * easeInOutCubic(Math.min(k, P1) / P1), travel = k <= P1 ? 0 : easeInOutCubic((k - P1) / (P2 - P1));
      var fade = k <= P1 ? 1 : Math.max(0, 1 - (k - P1) / (P2 - P1));
      points = fp.map(function (p, i) {
        var q = { x: c.x + (p.x - c.x) * (1 - pull), y: c.y + (p.y - c.y) * (1 - pull) };
        if (i < n) return { x: q.x + (tp[i].x - q.x) * travel, y: q.y + (tp[i].y - q.y) * travel, alpha: 1 };
        return { x: q.x, y: q.y, alpha: fade };
      });
    }
    var wire = wireReveal > 0 ? thin(te.filter(function (e) { return tp[e[0]] && tp[e[1]]; }), MAX_SEGS).map(function (e) { return { a: tp[e[0]], b: tp[e[1]], style: e[2] || null }; }) : [];
    var edges = edgeAlpha > 0.02 ? thin(fe.filter(function (e) { return points[e[0]] && points[e[1]]; }), MAX_SEGS - wire.length)
      .map(function (e) { return { a: points[e[0]], b: points[e[1]] }; }) : [];
    return { points: points, edges: edges, wire: wire, color: morphColor(k), glow: 6 + 6 * Math.sin(Math.PI * k), edgeAlpha: edgeAlpha, wireReveal: wireReveal };
  }

  var AlignView = { model: model, createScene: createScene, geometry: geometry, morph: morph, mixColor: mixColor, morphFrame: morphFrame,
    sceneLines: sceneLines, wireframeOf: wireframeOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = AlignView;
  else global.AlignView = AlignView;
})(typeof window !== 'undefined' ? window : globalThis);
