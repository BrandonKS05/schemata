/* Schemata - Room Scan (#150): the HUD's words, the typed status lines, the analysis throttle, and the overlay.
   RoomScanView.hud(state) -> [{key, label, text}]: lux, sharp, feat, motion, mesh, fps, scan, plane, each from a real
     value ("LUX 142 good", "MOTION ← 2.4px", "PLANE −3° 0.7"); a value not there yet reads "–".
   RoomScanView.typed(line, ms, cps = 40) -> the part of line typed out ms after it appeared.
   RoomScanView.throttle(fps) -> { due(t) }: true at most fps times a second.
   RoomScanView.PROMPTS: the step names of DeskVision.createScan with their words and arrows.
   RoomScanView.fallbackScan(opts): DeskVision.createScan's shape ({update, state}), used until that is in (#147).
   RoomScanView.createOverlay(canvas, { reducedMotion }) -> { paint(data), destroy() }: the camera's set-up picture
     darkened by about 40%, the cells already scanned faintly lit, the mesh in thin cyan lines with a soft glow, and
     brackets on the strongest tracked points. data: { bitmap, w, h (the analysed frame's size), mesh, brackets, t }.
   Nothing here keeps a picture: the overlay draws the bitmap it is handed and lets it go. */
(function (global) {
  'use strict';
  var MINUS = '−';
  var ARROWS = { left: '←', right: '→', up: '↑', down: '↓' };
  var PROMPTS = { left: { text: 'Turn slightly left', arrow: '←' }, right: { text: 'Turn slightly right', arrow: '→' },
                  up: { text: 'Tilt up', arrow: '↑' }, down: { text: 'Tilt down', arrow: '↓' } };
  function num(v) { return typeof v === 'number' && isFinite(v); }
  function round(v) { return num(v) ? String(Math.round(v)) : '–'; }
  function signed(v) { var r = Math.round(v); return (r < 0 ? MINUS : '') + Math.abs(r); }

  function hud(s) {
    s = s || {};
    var light = s.light || {}, m = s.motion || {}, mesh = s.mesh || {}, plane = s.deskPlane || {};
    var lux = num(light.mean) ? Math.round(light.mean) + (light.level ? ' ' + light.level : '') : '–';
    var mot = num(m.mag) ? (ARROWS[m.dir] ? ARROWS[m.dir] + ' ' : '') + m.mag.toFixed(1) + 'px' : '–';
    var meshT = num(mesh.vertices) || Array.isArray(mesh.vertices)
      ? (Array.isArray(mesh.vertices) ? mesh.vertices.length : Math.round(mesh.vertices)) + 'v ' + (Array.isArray(mesh.triangles) ? mesh.triangles.length : round(mesh.triangles)) + 't' : '–';
    var planeT = num(plane.pitchDeg) ? signed(plane.pitchDeg) + '° ' + (num(plane.conf) ? plane.conf.toFixed(1) : '') : '–';
    var rows = [
      ['lux', 'LUX', lux], ['sharp', 'SHARP', round(s.sharpness)], ['feat', 'FEAT', round(s.featureCount)], ['motion', 'MOTION', mot],
      ['mesh', 'MESH', meshT], ['fps', 'FPS', round(s.fps)], ['scan', 'SCAN', num(s.progress) ? Math.round(s.progress) + '%' : '–'], ['plane', 'PLANE', planeT.trim()],
    ];
    return rows.map(function (r) { return { key: r[0], label: r[1], text: r[1] + ' ' + r[2] }; });
  }
  function typed(line, ms, cps) {
    line = String(line || ''); cps = cps || 40;
    if (!(ms > 0)) return '';
    return line.slice(0, Math.floor(ms * cps / 1000));
  }
  function throttle(fps) {
    var gap = 1000 / fps, last = -Infinity;
    return { due: function (t) { if (t - last >= gap) { last = t; return true; } return false; } };
  }

  // ---- the stand-in for DeskVision.createScan (#147): the same steps, timings, progress, desk plane and status lines
  function fallbackScan(opts) {
    opts = opts || {};
    var steps = opts.steps || ['left', 'right', 'up', 'down'], stepTimeout = opts.stepTimeoutMs || 2000, holdMs = opts.holdMs || 300, minStep = opts.minStepMs || 1200;
    var i = 0, stepAt = null, holdAt = null, completed = [], lines = [], said = {}, plane = { pitchDeg: 0, conf: 0 }, last = null;
    function say(key, text) {   // one line per fact; a changed fact replaces its line
      if (said[key] === text) return;
      var at = said[key] != null ? lines.indexOf(said[key]) : -1; said[key] = text;
      if (at >= 0) lines[at] = text; else { lines.push(text); if (lines.length > 4) lines.shift(); }
    }
    function update(inp) {
      inp = inp || {}; var t = inp.t || 0; last = inp;
      if (i >= steps.length) return;
      if (stepAt == null) stepAt = t;
      if (inp.light) say('light', '> sampling light… ' + (inp.light.level === 'good' ? 'ok' : inp.light.level));
      if (inp.featureCount) say('feat', '> tracking ' + Math.round(inp.featureCount / 50) * 50 + ' features');
      if (inp.mesh && inp.mesh.coverage != null) say('mesh', '> building mesh… ' + Math.round(inp.mesh.coverage * 4) * 25 + '%');
      var lower = inp.lowerThird || 0;
      plane = inp.lidDeg != null ? { pitchDeg: inp.lidDeg - 90, conf: Math.min(1, 0.3 + lower / 60) } : { pitchDeg: 0, conf: Math.min(0.3, lower / 100) };
      var dir = inp.motion && inp.motion.dir;
      if (dir === steps[i]) { if (holdAt == null) holdAt = t; } else holdAt = null;
      var held = holdAt != null && t - holdAt >= holdMs && t - stepAt >= minStep, timedOut = t - stepAt >= stepTimeout;
      if (held || timedOut) {
        completed.push({ step: steps[i], timedOut: !held });
        i++; stepAt = t; holdAt = null;
        if (i >= steps.length) say('done', '> room mapped');
      }
    }
    function state() {
      var now = last ? last.t : 0, sp = i >= steps.length ? 1 : stepAt == null ? 0 : Math.min(1, (now - stepAt) / stepTimeout);
      return { step: i >= steps.length ? 'done' : steps[i], stepProgress: sp, progress: Math.round(Math.min(100, (i + sp) / steps.length * 100)),
               completed: completed.slice(), deskPlane: plane, status: lines.slice() };
    }
    return { update: update, state: state };
  }

  // ---- the overlay
  function createOverlay(canvas, opts) {
    opts = opts || {};
    var ctx = canvas.getContext('2d'), reduced = !!opts.reducedMotion, dead = false;
    function fit(W, H, w, h) { var k = Math.max(W / w, H / h); return { k: k, x: (W - w * k) / 2, y: (H - h * k) / 2 }; }   // cover
    function paint(d) {
      if (dead || !d) return;
      var dpr = global.devicePixelRatio || 1, W = canvas.clientWidth || canvas.width, H = canvas.clientHeight || canvas.height;
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#05090B'; ctx.fillRect(0, 0, W, H);
      var w = d.w || 320, h = d.h || 240, f = fit(W, H, w, h);
      if (d.bitmap) { try { ctx.drawImage(d.bitmap, f.x, f.y, w * f.k, h * f.k); } catch (e) { /* a closed bitmap: skip */ } }
      ctx.fillStyle = 'rgba(0,0,0,0.42)'; ctx.fillRect(0, 0, W, H);   // the picture darkened by about 40%
      var R = Math.min(W, H) * 0.42, vg = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, R);   // and a little more where the prompt is
      vg.addColorStop(0, 'rgba(5,9,11,0.72)'); vg.addColorStop(0.6, 'rgba(5,9,11,0.45)'); vg.addColorStop(1, 'rgba(5,9,11,0)');
      ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
      var P = function (p) { return [f.x + p.x * f.k, f.y + p.y * f.k]; };
      var mesh = d.mesh;
      if (mesh && mesh.visited) {   // the cells already scanned stay faintly lit
        var cw = w / mesh.cols, ch = h / mesh.rows;
        ctx.fillStyle = 'rgba(95,212,232,0.07)';
        for (var r = 0; r < mesh.rows; r++) for (var c = 0; c < mesh.cols; c++) if (mesh.visited[r * mesh.cols + c]) ctx.fillRect(f.x + c * cw * f.k, f.y + r * ch * f.k, cw * f.k + 0.5, ch * f.k + 0.5);
      }
      var glow = reduced ? 0.6 : 0.55 + 0.3 * Math.sin((d.t || 0) / 500);
      if (mesh && mesh.triangles && mesh.triangles.length) {
        ctx.save();
        ctx.shadowColor = 'rgba(95,212,232,' + (0.8 * glow) + ')'; ctx.shadowBlur = 6;
        ctx.strokeStyle = 'rgba(95,212,232,0.55)'; ctx.lineWidth = 0.8;
        ctx.beginPath();
        mesh.triangles.forEach(function (T) {
          var a = mesh.vertices[T[0]], b = mesh.vertices[T[1]], c2 = mesh.vertices[T[2]]; if (!a || !b || !c2) return;
          var pa = P(a), pb = P(b), pc = P(c2);
          ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.lineTo(pc[0], pc[1]); ctx.closePath();
        });
        ctx.stroke();
        ctx.fillStyle = 'rgba(160,236,248,0.9)';
        mesh.vertices.forEach(function (v) { var p = P(v); ctx.fillRect(p[0] - 1, p[1] - 1, 2, 2); });
        ctx.restore();
      }
      (d.brackets || []).forEach(function (b) {   // a tracked point: four corners and its label
        var p = P(b), s = 14, l = 6;
        ctx.strokeStyle = 'rgba(160,236,248,0.95)'; ctx.lineWidth = 1.4; ctx.beginPath();
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (q) {
          var x = p[0] + q[0] * s, y = p[1] + q[1] * s;
          ctx.moveTo(x, y - q[1] * l); ctx.lineTo(x, y); ctx.lineTo(x - q[0] * l, y);
        });
        ctx.stroke();
        ctx.font = '10px ui-monospace, "SF Mono", Menlo, monospace'; ctx.fillStyle = 'rgba(160,236,248,0.95)';
        ctx.fillText(b.label + ' ' + Math.round(b.conf * 100) + '%', p[0] + s + 4, p[1] - s + 8);
      });
    }
    function project(points, w, h) {   // frame pixels -> canvas pixels (CSS), as paint draws them
      var W = canvas.clientWidth || canvas.width, H = canvas.clientHeight || canvas.height, f = fit(W, H, w || 320, h || 240);
      return (points || []).map(function (p) { return { x: f.x + p.x * f.k, y: f.y + p.y * f.k }; });
    }
    return { paint: paint, project: project, destroy: function () { dead = true; ctx.clearRect(0, 0, canvas.width, canvas.height); } };
  }
  // the 3-5 strongest tracked points, spread out, as bracket targets
  function brackets(tracks, max) {
    var good = (tracks || []).filter(function (t) { return t.ok !== false && num(t.x) && num(t.y); })
      .sort(function (a, b) { return (b.conf || 0) - (a.conf || 0); }), out = [];
    for (var i = 0; i < good.length && out.length < (max || 5); i++) {
      var t = good[i];
      if (out.every(function (o) { return Math.hypot(o.x - t.x, o.y - t.y) > 40; })) out.push({ x: t.x, y: t.y, conf: t.conf == null ? 1 : t.conf, label: 'P' + (out.length + 1) });
    }
    return out;
  }

  var RoomScanView = { hud: hud, typed: typed, throttle: throttle, PROMPTS: PROMPTS, fallbackScan: fallbackScan, createOverlay: createOverlay, brackets: brackets };
  if (typeof module !== 'undefined' && module.exports) module.exports = RoomScanView;
  else global.RoomScanView = RoomScanView;
})(typeof window !== 'undefined' ? window : globalThis);
