'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

// ---- synthetic grayscale frames: { w, h, data: Uint8Array } (a small helper, repeated per test file on purpose) ----
const DV = () => {
  const m = require('../public/deskvision');
  return m && typeof m === 'object' && Object.keys(m).length ? m : globalThis.DeskVision;
};
const frame = (w, h, f) => { const data = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = f(x, y); return { w, h, data }; };
const flat = (w, h, v) => frame(w, h, () => v);
const gradient = (w, h) => frame(w, h, (x) => Math.round(255 * x / (w - 1)));
const checker = (w, h, s, lo = 40, hi = 215) => frame(w, h, (x, y) => ((Math.floor(x / s) + Math.floor(y / s)) & 1 ? hi : lo));
const boxBlur = (f, k) => {   // k x k mean, edges clamped
  const r = (k - 1) / 2;
  return frame(f.w, f.h, (x, y) => {
    let s = 0, n = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = Math.min(f.w - 1, Math.max(0, x + dx)), yy = Math.min(f.h - 1, Math.max(0, y + dy));
      s += f.data[yy * f.w + xx]; n++;
    }
    return Math.round(s / n);
  });
};
const lcg = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
// Seeded noise blurred once (3x3). The scene is bigger than the frame, so a shifted frame is still full of texture:
// texture(w, h, seed, ox, oy) shows the same scene moved by (+ox, +oy) pixels.
const texture = (w, h, seed, ox = 0, oy = 0) => {
  const pad = 24, W = w + 2 * pad, H = h + 2 * pad, rnd = lcg(seed);
  const big = frame(W, H, () => Math.floor(rnd() * 256));
  const blur = boxBlur(big, 3);
  return frame(w, h, (x, y) => blur.data[(y + pad - oy) * W + (x + pad - ox)]);
};

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);
const median = (xs) => { const s = xs.slice().sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
// Timing: one wall-clock sample is meaningless on a shared machine, so warm up, take the median of 9 runs, and compare
// it with the budget: 4x the real limit by default (still catches an O(n^2) or a per-pixel allocation storm), the real
// limit itself with SCHEMATA_PERF=1.
const STRICT = process.env.SCHEMATA_PERF === '1';
const within = (fn, limitMs) => {
  fn(); fn();   // warm-up
  const times = [];
  for (let i = 0; i < 9; i++) { const t0 = process.hrtime.bigint(); fn(); times.push(Number(process.hrtime.bigint() - t0) / 1e6); }
  times.sort((a, b) => a - b);
  const median = times[4], budget = STRICT ? limitMs : limitMs * 4;
  assert.ok(median <= budget, `median ${median.toFixed(1)} ms > ${budget} ms (${STRICT ? 'strict' : 'default'})`);
};

// ---- features ----
test('features finds nothing on a flat frame', () => {
  assert.deepEqual(DV().features(flat(160, 120, 100)), []);
  assert.deepEqual(DV().features(flat(160, 120, 0), { max: 50 }), []);
});

test('features is deterministic and returns {x, y, score} strongest first', () => {
  const f = texture(160, 120, 11);
  const a = DV().features(f), b = DV().features(f);
  assert.deepEqual(a, b);
  assert.ok(a.length > 0, 'a textured frame has corners');
  for (const p of a) { assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.score)); assert.ok(p.x >= 0 && p.x < f.w && p.y >= 0 && p.y < f.h); }
  for (let i = 1; i < a.length; i++) assert.ok(a[i - 1].score >= a[i].score, 'sorted by score, strongest first');
});

test('features returns at most max points (300 by default)', () => {
  const f = texture(320, 240, 12);
  assert.ok(DV().features(f).length <= 300);
  const ten = DV().features(f, { max: 10 });
  assert.ok(ten.length > 0 && ten.length <= 10);
  // the best 10 are the first 10 of the longer list
  const all = DV().features(f, { max: 100 });
  assert.deepEqual(ten.map(p => p.score), all.slice(0, ten.length).map(p => p.score));
});

test('features finds the inner corners of a checkerboard to within 2 px', () => {
  const S = 16, f = checker(320, 240, S);
  const corners = [];
  for (let cx = S; cx < 320; cx += S) for (let cy = S; cy < 240; cy += S) corners.push({ x: cx, y: cy });   // 19 x 14 inner corners
  const pts = DV().features(f, { max: 400 });
  const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  // 4 sub-pixel conventions are all within 2 px of the line crossing, so measure to the crossing and to the pixel centre of its corner
  const near2 = (p, q) => d(p, q) <= 2 || d(p, { x: q.x - 0.5, y: q.y - 0.5 }) <= 2;
  const found = corners.filter(q => pts.some(p => near2(p, q))).length;
  assert.ok(found >= 0.9 * corners.length, `${found} of ${corners.length} inner corners found`);
  const onCorner = pts.filter(p => corners.some(q => near2(p, q))).length;
  assert.ok(onCorner >= 0.9 * pts.length, `${onCorner} of ${pts.length} features are at a corner`);
});

// ---- track ----
test('track follows a textured frame shifted by (+3, -2): the median of the ok tracks is within 0.5 px', () => {
  const prev = texture(320, 240, 21), next = texture(320, 240, 21, 3, -2);
  const pts = DV().features(prev, { max: 150 });
  assert.ok(pts.length >= 30, 'enough points to track: ' + pts.length);
  const tr = DV().track(prev, next, pts);
  assert.equal(tr.length, pts.length);
  const ok = tr.filter(t => t.ok);
  assert.ok(ok.length >= 0.5 * pts.length, `${ok.length} of ${pts.length} tracked`);
  near(median(ok.map(t => t.dx)), 3, 0.5, 'median dx');
  near(median(ok.map(t => t.dy)), -2, 0.5, 'median dy');
});

test('track returns one entry per point, in the same order, with x and y of the point', () => {
  const prev = texture(200, 150, 22), next = texture(200, 150, 22, 1, 1);
  const pts = [{ x: 100, y: 75 }, { x: 40, y: 30 }, { x: 150, y: 100 }, { x: 60, y: 120 }];
  const tr = DV().track(prev, next, pts);
  assert.equal(tr.length, 4);
  tr.forEach((t, i) => { near(t.x, pts[i].x, 1e-9, 'x of ' + i); near(t.y, pts[i].y, 1e-9, 'y of ' + i); assert.equal(typeof t.ok, 'boolean'); });
});

test('track follows an identical frame with no motion', () => {
  const f = texture(200, 150, 23);
  const pts = DV().features(f, { max: 60 });
  const ok = DV().track(f, f, pts).filter(t => t.ok);
  assert.ok(ok.length >= 0.5 * pts.length);
  near(median(ok.map(t => t.dx)), 0, 0.1, 'dx');
  near(median(ok.map(t => t.dy)), 0, 0.1, 'dy');
});

test('track marks points near the border not ok', () => {
  const prev = texture(200, 150, 24), next = texture(200, 150, 24, 2, 0);
  const tr = DV().track(prev, next, [{ x: 1, y: 75 }, { x: 198, y: 75 }, { x: 100, y: 1 }, { x: 100, y: 148 }, { x: 0, y: 0 }]);
  assert.equal(tr.length, 5);
  tr.forEach((t, i) => assert.equal(t.ok, false, 'border point ' + i));
});

test('track marks points in a flat area not ok', () => {
  const a = flat(200, 150, 90), b = flat(200, 150, 90);
  const tr = DV().track(a, b, [{ x: 100, y: 75 }, { x: 50, y: 50 }, { x: 150, y: 100 }]);
  tr.forEach((t, i) => assert.equal(t.ok, false, 'flat point ' + i));
  // texture on the left half only: a point in the flat right half is not ok, one in the texture is
  const left = (seed, ox) => { const t = texture(200, 150, seed, ox, 0); return frame(200, 150, (x, y) => (x < 100 ? t.data[y * 200 + x] : 90)); };
  const r = DV().track(left(25, 0), left(25, 2), [{ x: 160, y: 75 }, { x: 50, y: 75 }]);
  assert.equal(r[0].ok, false);
});

test('each ok track carries a conf between 0 and 1', () => {
  const prev = texture(200, 150, 26), next = texture(200, 150, 26, 2, 1);
  const tr = DV().track(prev, next, DV().features(prev, { max: 50 }));
  const ok = tr.filter(t => t.ok);
  assert.ok(ok.length > 0);
  ok.forEach(t => assert.ok(t.conf >= 0 && t.conf <= 1, 'conf ' + t.conf));
});

// ---- motion ----
const oks = (dx, dy, n = 9) => Array.from({ length: n }, (_, i) => ({ x: 10 + i, y: 10, dx, dy, ok: true, conf: 0.9 }));

test('motion reports how the camera turned in the mirrored set-up picture: dx > 0 is left, dy > 0 is up', () => {
  assert.equal(DV().motion(oks(2, 0)).dir, 'left');
  assert.equal(DV().motion(oks(-2, 0)).dir, 'right');
  assert.equal(DV().motion(oks(0, 2)).dir, 'up');
  assert.equal(DV().motion(oks(0, -2)).dir, 'down');
});

test('motion with mirrored: false flips the horizontal sign only', () => {
  const o = { mirrored: false };
  assert.equal(DV().motion(oks(2, 0), o).dir, 'right');
  assert.equal(DV().motion(oks(-2, 0), o).dir, 'left');
  assert.equal(DV().motion(oks(0, 2), o).dir, 'up');
  assert.equal(DV().motion(oks(0, -2), o).dir, 'down');
  assert.equal(DV().motion(oks(2, 0), { mirrored: true }).dir, 'left');
});

test('motion returns the median dx, dy and magnitude of the ok tracks, ignoring the rest', () => {
  const tracks = oks(3, -2, 7).concat([{ x: 1, y: 1, dx: 90, dy: 90, ok: true, conf: 0.5 }, { x: 2, y: 1, dx: -80, dy: 70, ok: true, conf: 0.5 }],
    [{ x: 3, y: 1, dx: 500, dy: 500, ok: false, conf: 0 }, { x: 4, y: 1, dx: 500, dy: 500, ok: false, conf: 0 }, { x: 5, y: 1, dx: 500, dy: 500, ok: false, conf: 0 }]);
  const m = DV().motion(tracks);
  near(m.dx, 3, 1e-9, 'dx'); near(m.dy, -2, 1e-9, 'dy');
  near(m.mag, Math.hypot(3, 2), 1e-9, 'mag');
  assert.equal(m.dir, 'left');   // the larger axis is horizontal
});

test('motion has no direction under 0.75 px, and for no tracks', () => {
  assert.equal(DV().motion(oks(0.5, 0)).dir, null);
  assert.equal(DV().motion(oks(0.3, 0.4)).dir, null);    // mag 0.5
  assert.equal(DV().motion(oks(0, 0)).dir, null);
  assert.notEqual(DV().motion(oks(1, 0)).dir, null);
  const none = DV().motion([]);
  assert.equal(none.dir, null); assert.equal(none.mag, 0);
  const allBad = DV().motion([{ x: 1, y: 1, dx: 9, dy: 9, ok: false, conf: 0 }]);
  assert.equal(allBad.dir, null); assert.equal(allBad.mag, 0);
});

test('features, track and motion read a real shift: (+3, -2) is left, a shift of dy +3 is up', () => {
  const prev = texture(320, 240, 31);
  const left = DV().motion(DV().track(prev, texture(320, 240, 31, 3, -2), DV().features(prev, { max: 150 })));
  assert.equal(left.dir, 'left');
  near(left.dx, 3, 0.5, 'dx'); near(left.dy, -2, 0.5, 'dy');
  const up = DV().motion(DV().track(prev, texture(320, 240, 31, 0, 3), DV().features(prev, { max: 150 })));
  assert.equal(up.dir, 'up');
  const right = DV().motion(DV().track(prev, texture(320, 240, 31, -3, 0), DV().features(prev, { max: 150 })));
  assert.equal(right.dir, 'right');
  const still = DV().motion(DV().track(prev, texture(320, 240, 31), DV().features(prev, { max: 150 })));
  assert.equal(still.dir, null);
});

test('features + track + motion run within 50 ms (4x by default) on 320x240 with 300 points', () => {
  const prev = texture(320, 240, 41), next = texture(320, 240, 41, 2, -1);
  within(() => DV().motion(DV().track(prev, next, DV().features(prev, { max: 300 }))), 50);
});
