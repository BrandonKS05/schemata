'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const DV = () => {
  const m = require('../public/deskvision');
  return m && typeof m === 'object' && Object.keys(m).length ? m : globalThis.DeskVision;
};
const lcg = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const randomPoints = (n, seed, w = 320, h = 240) => { const r = lcg(seed); return Array.from({ length: n }, () => ({ x: r() * w, y: r() * h })); };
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

const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
const area = (a, b, c) => Math.abs(cross(a, b, c)) / 2;
// strict convex hull vertices (collinear points on a hull edge are not vertices)
const hullSize = (pts) => {
  const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y), half = (arr) => { const h = []; for (const q of arr) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  return half(p).length + half(p.slice().reverse()).length;
};
// the circle through three points: { cx, cy, r }
const circumcircle = (a, b, c) => {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  const ux = ((a.x ** 2 + a.y ** 2) * (b.y - c.y) + (b.x ** 2 + b.y ** 2) * (c.y - a.y) + (c.x ** 2 + c.y ** 2) * (a.y - b.y)) / d;
  const uy = ((a.x ** 2 + a.y ** 2) * (c.x - b.x) + (b.x ** 2 + b.y ** 2) * (a.x - c.x) + (c.x ** 2 + c.y ** 2) * (b.x - a.x)) / d;
  return { cx: ux, cy: uy, r: Math.hypot(a.x - ux, a.y - uy) };
};

// ---- delaunay ----
test('delaunay of random points: valid triples, empty circumcircles, and 2n - 2 - h triangles', () => {
  for (const [n, seed] of [[12, 1], [60, 2], [200, 3]]) {
    const pts = randomPoints(n, seed);
    const tris = DV().delaunay(pts);
    assert.ok(Array.isArray(tris));
    for (const t of tris) {
      assert.equal(t.length, 3);
      assert.equal(new Set(t).size, 3, 'three different vertices');
      t.forEach(i => assert.ok(Number.isInteger(i) && i >= 0 && i < n));
    }
    assert.equal(tris.length, 2 * n - 2 - hullSize(pts), `n = ${n}`);
    for (const t of tris) {
      const [a, b, c] = t.map(i => pts[i]), k = circumcircle(a, b, c);
      pts.forEach((p, i) => {
        if (t.includes(i)) return;
        assert.ok(Math.hypot(p.x - k.cx, p.y - k.cy) >= k.r - 1e-6 * Math.max(1, k.r), `point ${i} is inside the circumcircle of ${t}`);
      });
    }
  }
});

test('delaunay triangles do not overlap: their areas add up to the convex hull area', () => {
  const pts = randomPoints(80, 7);
  const tris = DV().delaunay(pts);
  const sum = tris.reduce((s, t) => s + area(pts[t[0]], pts[t[1]], pts[t[2]]), 0);
  const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (arr) => { const h = []; for (const q of arr) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  const hull = half(p).concat(half(p.slice().reverse()));
  let hullArea = 0;
  for (let i = 0; i < hull.length; i++) { const a = hull[i], b = hull[(i + 1) % hull.length]; hullArea += a.x * b.y - b.x * a.y; }
  assert.ok(Math.abs(sum - Math.abs(hullArea) / 2) < 1e-6 * sum, `${sum} vs ${Math.abs(hullArea) / 2}`);
});

test('delaunay of three points in general position is one triangle', () => {
  const t = DV().delaunay([{ x: 0, y: 0 }, { x: 10, y: 1 }, { x: 3, y: 8 }]);
  assert.equal(t.length, 1);
  assert.deepEqual(t[0].slice().sort(), [0, 1, 2]);
});

test('delaunay gives [] for fewer than 3 points and for collinear points', () => {
  assert.deepEqual(DV().delaunay([]), []);
  assert.deepEqual(DV().delaunay([{ x: 1, y: 1 }]), []);
  assert.deepEqual(DV().delaunay([{ x: 1, y: 1 }, { x: 5, y: 2 }]), []);
  assert.deepEqual(DV().delaunay([0, 1, 2, 3, 4].map(i => ({ x: i * 10, y: 5 }))), []);
  assert.deepEqual(DV().delaunay([0, 1, 2, 3].map(i => ({ x: 7, y: i * 3 }))), []);
  assert.deepEqual(DV().delaunay([0, 1, 2, 3, 4, 5].map(i => ({ x: i * 4, y: i * 2 }))), []);
});

test('delaunay does not crash on duplicate points and still triangulates the rest', () => {
  const base = randomPoints(30, 9);
  const pts = base.concat(base.slice(0, 10), [base[0], base[0]]);
  let tris;
  assert.doesNotThrow(() => { tris = DV().delaunay(pts); });
  assert.ok(Array.isArray(tris) && tris.length > 0);
  for (const t of tris) {
    t.forEach(i => assert.ok(Number.isInteger(i) && i >= 0 && i < pts.length));
    assert.ok(area(pts[t[0]], pts[t[1]], pts[t[2]]) > 0, 'no zero-area triangle');
  }
  assert.doesNotThrow(() => DV().delaunay([{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 }]));
  assert.deepEqual(DV().delaunay([{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 }]), []);
});

test('delaunay of a 5x5 grid covers the square exactly, with 2n - 2 - b triangles (b boundary points)', () => {
  const pts = []; for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) pts.push({ x: x * 10, y: y * 10 });
  const tris = DV().delaunay(pts);
  assert.equal(tris.length, 2 * 25 - 2 - 16);
  const sum = tris.reduce((s, t) => s + area(pts[t[0]], pts[t[1]], pts[t[2]]), 0);
  assert.ok(Math.abs(sum - 40 * 40) < 1e-9, 'total area ' + sum);
});

test('600 points triangulate within 40 ms (4x by default)', () => {
  const pts = randomPoints(600, 5);
  within(() => DV().delaunay(pts), 40);
});

// ---- createMesh ----
const cellOf = (x, y, cell = 16, cols = 20) => Math.floor(y / cell) * cols + Math.floor(x / cell);

test('a new mesh is empty, with a visited map of (w / cell) x (h / cell) cells', () => {
  const m = DV().createMesh({ w: 320, h: 240, cell: 16 });
  const s = m.snapshot();
  assert.equal(s.vertices.length, 0);
  assert.deepEqual(s.triangles, []);
  assert.equal(s.coverage, 0);
  assert.ok(s.visited instanceof Uint8Array);
  assert.equal(s.visited.length, 20 * 15);
  assert.ok(s.visited.every(v => v === 0));
});

test('add merges points, and coverage is the share of cells ever visited', () => {
  const m = DV().createMesh({ w: 320, h: 240, cell: 16 });
  m.add([{ x: 8, y: 8 }, { x: 40, y: 8 }, { x: 8, y: 40 }], 100);
  const s = m.snapshot();
  assert.equal(s.vertices.length, 3);
  assert.equal(s.triangles.length, 1);
  assert.deepEqual(s.triangles[0].slice().sort(), [0, 1, 2]);
  near(s.coverage, 3 / 300, 1e-9);
  assert.equal(s.visited[cellOf(8, 8)], 1);
  assert.equal(s.visited[cellOf(40, 8)], 1);
  assert.equal(s.visited[cellOf(8, 40)], 1);
  assert.equal(s.visited.reduce((a, v) => a + (v ? 1 : 0), 0), 3);
});

test('at most one vertex per cell: more points in the same cell do not add vertices or coverage', () => {
  const m = DV().createMesh({ w: 320, h: 240, cell: 16 });
  m.add([{ x: 3, y: 3 }, { x: 5, y: 9 }, { x: 14, y: 14 }], 1);
  assert.equal(m.snapshot().vertices.length, 1);
  m.add([{ x: 10, y: 10 }], 2);
  const s = m.snapshot();
  assert.equal(s.vertices.length, 1);
  near(s.coverage, 1 / 300, 1e-9);
});

test('past maxVertices the oldest vertices are dropped, but their cells stay visited', () => {
  const m = DV().createMesh({ w: 320, h: 240, cell: 16, maxVertices: 5 });
  for (let i = 0; i < 8; i++) m.add([{ x: 8 + 16 * i, y: 8 }], 10 * (i + 1));   // eight different cells, oldest first
  const s = m.snapshot();
  assert.equal(s.vertices.length, 5);
  const xs = s.vertices.map(v => v.x).sort((a, b) => a - b);
  assert.deepEqual(xs, [8 + 16 * 3, 8 + 16 * 4, 8 + 16 * 5, 8 + 16 * 6, 8 + 16 * 7], 'the five newest remain');
  near(s.coverage, 8 / 300, 1e-9);
  for (let i = 0; i < 8; i++) assert.equal(s.visited[cellOf(8 + 16 * i, 8)], 1, 'cell ' + i + ' stays visited');
  s.triangles.forEach(t => t.forEach(i => assert.ok(i >= 0 && i < s.vertices.length)));
});

test('the default maxVertices is 600', () => {
  const m = DV().createMesh({ w: 1600, h: 1600, cell: 16 });   // 10 000 cells
  const r = lcg(3), pts = [];
  for (let i = 0; i < 900; i++) pts.push({ x: (i % 100) * 16 + 8, y: Math.floor(i / 100) * 16 + 8 });
  m.add(pts, 1);
  assert.equal(m.snapshot().vertices.length, 600);
  assert.ok(r() >= 0);
});

test('triangles index the snapshot vertices and the mesh grows as scanning goes on', () => {
  const m = DV().createMesh({ w: 320, h: 240, cell: 16 });
  const all = randomPoints(120, 4);
  let last = 0;
  for (let i = 0; i < 120; i += 20) {
    m.add(all.slice(i, i + 20), i * 66);
    const s = m.snapshot();
    assert.ok(s.coverage >= last, 'coverage never goes down');
    assert.ok(s.coverage >= 0 && s.coverage <= 1);
    last = s.coverage;
    s.triangles.forEach(t => { assert.equal(t.length, 3); t.forEach(k => assert.ok(k >= 0 && k < s.vertices.length)); });
    assert.equal(s.visited.length, 300);
  }
  assert.ok(last > 0.2);
  assert.ok(m.snapshot().triangles.length > 20);
});

test('the mesh stays quick: 600 vertices add and snapshot within 60 ms (4x by default)', () => {
  const pts = randomPoints(600, 6);
  within(() => { const m = DV().createMesh({ w: 320, h: 240, cell: 8 }); m.add(pts, 1); m.snapshot(); }, 60);
});

function near(a, b, tol, msg) { assert.ok(Math.abs(a - b) <= tol, `${msg || ''}: ${a} is not within ${tol} of ${b}`); }
