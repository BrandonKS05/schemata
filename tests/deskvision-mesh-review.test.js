'use strict';

// Triangulation cases from the review of #155 (core's tests; test-writer's are in tests/deskvision-mesh.test.js):
// hull slivers, nearly collinear sets, far offsets, and eviction order.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const DV = require('../public/deskvision');

const lcg = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
// points on the convex hull, collinear boundary points included
const hullCount = (pts) => {
  const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y), lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) < 0) lo.pop(); lo.push(q); }
  for (const q of p.slice().reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) < 0) up.pop(); up.push(q); }
  return new Set(lo.concat(up).map(q => q.x + ',' + q.y)).size;
};
const expected = (pts) => 2 * pts.length - 2 - hullCount(pts);

test('random sets keep every hull triangle: 2n - 2 - h for 200 seeds', () => {
  for (let s = 1; s <= 200; s++) {
    const r = lcg(s), pts = Array.from({ length: 30 + (s % 50) }, () => ({ x: r() * 320, y: r() * 240 }));
    assert.equal(DV.delaunay(pts).length, expected(pts), 'seed ' + s);
  }
});

test('50 points on a line and one 0.001 off it make 49 triangles', () => {
  const pts = Array.from({ length: 50 }, (_, i) => ({ x: i * 2, y: 10 })).concat([{ x: 37, y: 10.001 }]);
  assert.equal(DV.delaunay(pts).length, 49);
});

test('100 points on a line and one 1 px off it use every point', () => {
  const pts = Array.from({ length: 100 }, (_, i) => ({ x: i * 3, y: 50 })).concat([{ x: 150, y: 51 }]);
  const tr = DV.delaunay(pts);
  assert.equal(tr.length, 99);
  assert.equal(new Set(tr.flat()).size, pts.length);
});

test('a far offset gives the same triangulation as at the origin', () => {
  const r = lcg(9), base = Array.from({ length: 200 }, () => ({ x: r() * 320, y: r() * 240 }));
  const key = (tr) => tr.map(t => t.slice().sort((a, b) => a - b).join(',')).sort().join(' ');
  assert.equal(key(DV.delaunay(base.map(p => ({ x: p.x + 1e6, y: p.y - 1e6 })))), key(DV.delaunay(base)));
});

test('past maxVertices the least recently refreshed cells go first', () => {
  const m = DV.createMesh({ w: 64, h: 64, cell: 16, maxVertices: 3 });
  m.add([{ x: 1, y: 1 }], 1);    // cell A
  m.add([{ x: 20, y: 1 }], 2);   // cell B
  m.add([{ x: 40, y: 1 }], 3);   // cell C
  m.add([{ x: 2, y: 2 }], 4);    // A again: now the newest
  m.add([{ x: 1, y: 20 }], 5);   // cell D: B, the oldest, goes
  const v = m.snapshot().vertices.map(p => p.x + ',' + p.y).sort();
  assert.deepEqual(v, ['1,20', '2,2', '40,1']);
  assert.equal(m.snapshot().coverage, 4 / 16);
});
