// The scan-to-desk morph in three phases (#202). Based on branch issue-152-morph-cleanup (PR #186, not merged to main yet).
// Pure functions, no DOM. Assumed interface, in public/deskscene-view.js as AlignView.morphFrame:
//   AlignView.morphFrame(k, from, to, opts?) -> { points, edges, wire, color, glow, edgeAlpha, wireReveal }
//     k        0..1 (clamped). opts: { reducedMotion, center } (center defaults to the centroid of to.points).
//     from     { points: [{x, y}], edges: [[i, j]] }  the scan mesh (vertices and triangle edges)
//     to       { points: [{x, y}], edges: [[i, j]] }  the desk wireframe (vertices and segments)
//     points   one {x, y, alpha} per from.points entry, same order. Point i has a target iff i < to.points.length (its target is to.points[i]);
//              the others have no target.
//     edges    the scan-mesh segments drawn right now: [{a: {x, y}, b: {x, y}}] following the moving points, only those with edgeAlpha > 0.02,
//              thinned if need be so that edges.length + wire.length <= 150
//     wire     the desk wireframe segments drawn right now: [{a, b}] (a, b are to.points entries), none while wireReveal is 0
//     edgeAlpha  1 at k=0, 0 from k=0.35 on, falling steadily in between
//     wireReveal 0 up to k=0.75, then up to 1 at k=1 (stroke-dash fraction of each wire segment), steadily
//     glow     > 0 throughout
//     color    CSS 'rgb(...)', '#rrggbb' or 'hsl(...)'
//   Phase 1, k 0..0.35: every point is pulled straight toward `center` (eased, so radial and never toward its own target); the mesh edges fade.
//   Phase 2, k 0.35..0.75: point i goes from where it was at k=0.35 to its target along easeInOutCubic of (k-0.35)/0.4; points without a
//     target fade out (alpha 1 at k=0.35, 0 at k=0.75). Phase 3, k 0.75..1: the wireframe reveals; nothing else moves.
//   k=1: points at their targets (alpha 1 with a target, 0 without), no mesh edges, wire = every to.edges segment, color = the amber #E3AE55.
//   reducedMotion: a cross-fade only: points stay where they are in `from`, edgeAlpha = 1 - k, wireReveal = k, the same 150 cap, same end state.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const AlignView = require('../public/deskscene-view.js');
const { morphFrame } = AlignView;

// a fixed scan mesh: 220 points, about 880 edges; a desk wireframe: 40 points, 50 segments
let seed = 12345;
const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const from = { points: [], edges: [] };
for (let i = 0; i < 220; i++) from.points.push({ x: 20 + rnd() * 600, y: 20 + rnd() * 360 });
for (let i = 0; i < 220; i++) for (const d of [1, 2, 3, 7]) from.edges.push([i, (i + d) % 220]);
const to = { points: [], edges: [] };
for (let i = 0; i < 40; i++) to.points.push({ x: 200 + (i % 8) * 30, y: 150 + Math.floor(i / 8) * 25 });
for (let i = 0; i < 40; i++) { to.edges.push([i, (i + 1) % 40]); if (i < 10) to.edges.push([i, i + 30]); }
const center = { x: to.points.reduce((s, p) => s + p.x, 0) / 40, y: to.points.reduce((s, p) => s + p.y, 0) / 40 };

const F = (k, o) => morphFrame(k, from, to, o);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);
const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
const KS = [0, 0.05, 0.1, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1];

test('the frame has the documented shape, and one point per scan point', () => {
  const f = F(0.5);
  for (const key of ['points', 'edges', 'wire', 'color', 'glow', 'edgeAlpha', 'wireReveal']) assert.ok(key in f, key);
  assert.equal(f.points.length, from.points.length);
  f.points.forEach(p => { assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && p.alpha >= 0 && p.alpha <= 1); });
});

test('k=0 is the scan as it was: points where they are, mesh fully drawn', () => {
  const f = F(0);
  f.points.forEach((p, i) => { near(p.x, from.points[i].x, 'x'); near(p.y, from.points[i].y, 'y'); assert.equal(p.alpha, 1); });
  assert.equal(f.edgeAlpha, 1);
  assert.equal(f.wireReveal, 0);
  assert.equal(f.wire.length, 0);
});

test('k is clamped and the inputs are not changed', () => {
  const a = JSON.stringify(from), b = JSON.stringify(to);
  assert.deepEqual(F(-2), F(0));
  assert.deepEqual(F(9), F(1));
  F(0.5); assert.equal(JSON.stringify(from), a); assert.equal(JSON.stringify(to), b);
});

test('phase 1: the mesh edges are gone by k=0.35, falling steadily', () => {
  assert.ok(F(0.35).edgeAlpha <= 0.01);
  assert.equal(F(0.35).edges.length, 0);
  let prev = 2;
  for (const k of KS) { const a = F(k).edgeAlpha; assert.ok(a <= prev + 1e-9, `edgeAlpha at ${k}`); prev = a; if (k >= 0.35) assert.ok(a <= 0.01); }
  const mid = F(0.175).edgeAlpha;
  assert.ok(mid > 0.05 && mid < 0.95, 'half way through the fade it is half way: ' + mid);
});

test('phase 1: points are pulled toward the centre in straight radial lines, never toward their own targets', () => {
  const start = from.points, end = F(0.35).points;
  start.forEach((p, i) => {
    const r0 = dist(p, center);
    let prev = r0;
    for (const k of [0.05, 0.1, 0.2, 0.3, 0.35]) {
      const q = F(k).points[i], r = dist(q, center);
      assert.ok(r <= prev + 1e-6, `point ${i} keeps moving inward at ${k}`);
      prev = r;
      // on the segment from its start to the centre: (q - c) is a positive multiple of (p - c)
      const cross = (q.x - center.x) * (p.y - center.y) - (q.y - center.y) * (p.x - center.x);
      assert.ok(Math.abs(cross) < 1e-6 * (1 + r0 * r0), `point ${i} stays on its ray to the centre at ${k}`);
    }
  });
  const m0 = start.reduce((s, p) => s + dist(p, center), 0) / start.length, m1 = end.reduce((s, p) => s + dist(p, center), 0) / end.length;
  assert.ok(m1 <= 0.5 * m0, `the points have collapsed: ${m0} -> ${m1}`);
});

test('phase 1: the pull is eased, so it starts gently', () => {
  const p0 = from.points[0], r0 = dist(p0, center), r1 = dist(F(0.0875).points[0], center);   // a quarter of the way through phase 1
  assert.ok(r0 - r1 < 0.25 * (r0 - dist(F(0.35).points[0], center)), 'less than a quarter of the pull is done a quarter of the way in');
});

test('phase 2: points travel along easeInOutCubic from where they were at 0.35 to their targets', () => {
  const p35 = F(0.35).points;
  for (const [k, u] of [[0.45, 0.25], [0.55, 0.5], [0.65, 0.75]]) {
    const f = F(k);
    for (let i = 0; i < to.points.length; i += 7) {
      near(f.points[i].x, p35[i].x + (to.points[i].x - p35[i].x) * ease(u), `x at ${k}`);
      near(f.points[i].y, p35[i].y + (to.points[i].y - p35[i].y) * ease(u), `y at ${k}`);
    }
  }
  const e = F(0.75).points;
  for (let i = 0; i < to.points.length; i++) { near(e[i].x, to.points[i].x, 'lands x'); near(e[i].y, to.points[i].y, 'lands y'); }
});

test('phase 2: points with a target stay fully visible; points without one fade out by 0.75', () => {
  const n = to.points.length;
  assert.equal(F(0.35).points[n + 5].alpha, 1);
  for (const k of [0.4, 0.55, 0.7, 0.75, 1]) assert.equal(F(k).points[3].alpha, 1, `targeted point at ${k}`);
  let prev = 2;
  for (const k of [0.35, 0.45, 0.55, 0.65, 0.75]) { const a = F(k).points[n + 5].alpha; assert.ok(a <= prev + 1e-9); prev = a; }
  assert.ok(F(0.75).points[n + 5].alpha <= 0.01);
  assert.ok(F(1).points[n + 5].alpha <= 0.01);
  assert.ok(F(0.55).points[n + 5].alpha > 0.05 && F(0.55).points[n + 5].alpha < 0.95, 'half way it is half faded');
});

test('phase 3: the wireframe reveals from 0.75 to 1 and not before', () => {
  for (const k of [0, 0.2, 0.5, 0.75]) { assert.equal(F(k).wireReveal, 0, `at ${k}`); assert.equal(F(k).wire.length, 0); }
  assert.equal(F(1).wireReveal, 1);
  let prev = 0;
  for (const k of [0.8, 0.85, 0.9, 0.95, 1]) { const r = F(k).wireReveal; assert.ok(r > prev, `reveal rises at ${k}`); prev = r; assert.ok(F(k).wire.length > 0); }
  assert.ok(F(0.875).wireReveal > 0.2 && F(0.875).wireReveal < 0.8);
});

test('at k=1 the frame is the first align frame: points on targets, full wireframe, amber, no mesh', () => {
  const f = F(1);
  to.points.forEach((p, i) => { near(f.points[i].x, p.x, 'x'); near(f.points[i].y, p.y, 'y'); assert.equal(f.points[i].alpha, 1); });
  assert.equal(f.edges.length, 0);
  assert.equal(f.edgeAlpha, 0);
  assert.equal(f.wire.length, to.edges.length);
  f.wire.forEach((s, n) => { assert.deepEqual(s.a, to.points[to.edges[n][0]]); assert.deepEqual(s.b, to.points[to.edges[n][1]]); });
  assert.deepEqual(toRgb(f.color), [227, 174, 85]);
  assert.equal(f.glow > 0, true);
});

function toRgb(c) {
  let m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  if (m) return [1, 2, 3].map(i => parseInt(m[i], 16));
  m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(c);
  if (m) return [1, 2, 3].map(i => Math.round(Number(m[i])));
  m = /^hsla?\(\s*([\d.]+)(?:deg)?[,\s]+([\d.]+)%[,\s]+([\d.]+)%/i.exec(c);
  assert.ok(m, 'a colour I can read (rgb, #hex or hsl): ' + c);
  const h = Number(m[1]) / 60, s = Number(m[2]) / 100, l = Number(m[3]) / 100, ch = (1 - Math.abs(2 * l - 1)) * s, x = ch * (1 - Math.abs(h % 2 - 1));
  const [r, g, b] = [[ch, x, 0], [x, ch, 0], [0, ch, x], [0, x, ch], [x, 0, ch], [ch, 0, x]][Math.floor(h) % 6];
  const mm = l - ch / 2;
  return [r + mm, g + mm, b + mm].map(v => Math.round(v * 255));
}

test('colour: cyan at the start', () => {
  const [r, , b] = toRgb(F(0).color);
  assert.ok(r < 120 && b > 150, F(0).color);
});

test('colour: through a bright mid-tone, never grey, at every step', () => {
  for (const k of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
    const [r, g, b] = toRgb(F(k).color), mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    assert.ok((mx - mn) / 255 >= 0.3, `chroma at ${k}: ${F(k).color}`);
    const l = (mx + mn) / 2 / 255;
    assert.ok(l >= 0.4 && l <= 0.85, `lightness at ${k}: ${l.toFixed(2)}`);
  }
});

test('glow stays on throughout', () => {
  for (const k of KS) assert.ok(F(k).glow > 0, `glow at ${k}`);
});

test('no more than about 150 visible segments at 25%, 50% and 75%', () => {
  for (const k of [0.25, 0.5, 0.75]) {
    const f = F(k);
    assert.ok(f.edges.length + f.wire.length <= 150, `${k}: ${f.edges.length} mesh + ${f.wire.length} wire`);
  }
  for (const k of KS.filter(x => x > 0)) { const f = F(k); assert.ok(f.edges.length + f.wire.length <= 150, `at ${k}`); }
  assert.ok(F(0.25).edges.length > 0, 'the fading mesh is still drawn at 25%');
});

test('mesh segments follow the moving points', () => {
  const f = F(0.25), e = f.edges[0];
  const hit = (q) => f.points.some(p => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6);
  assert.ok(hit(e.a) && hit(e.b));
});

test('reduced motion is a short cross-fade: nothing travels', () => {
  const o = { reducedMotion: true };
  for (const k of [0, 0.25, 0.5, 0.75]) {
    const f = F(k, o);
    f.points.forEach((p, i) => { near(p.x, from.points[i].x, 'x'); near(p.y, from.points[i].y, 'y'); });
    near(f.edgeAlpha, 1 - k, `edgeAlpha at ${k}`);
    near(f.wireReveal, k, `wireReveal at ${k}`);
    assert.ok(f.edges.length + f.wire.length <= 150, `cap at ${k}`);
  }
  const end = F(1, o);
  assert.equal(end.edges.length, 0);
  assert.equal(end.wire.length, to.edges.length);
  assert.deepEqual(toRgb(end.color), [227, 174, 85]);
  assert.ok(end.points.slice(to.points.length).every(p => p.alpha <= 0.01));
});

test('the total time is still 600-1200 ms, and 150 ms-ish with reduced motion', () => {
  const SetupFlow = require('../public/setupflow.js');
  assert.ok(SetupFlow.morphMs(false) >= 600 && SetupFlow.morphMs(false) <= 1200);
  assert.ok(SetupFlow.morphMs(true) <= 200);
});
