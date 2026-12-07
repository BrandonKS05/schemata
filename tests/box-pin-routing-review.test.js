'use strict';

// Review of #370 (#363; core's tests, test-writer's are in tests/box-pin-routing.test.js). Box U1 (a 555, drawn as a box) at (40,40):
// body x 36..44, y 37.5..42.5; pin tips at x 34 / 46 (pins 1, 2) and y 34 / 46 (extra pins a on top, b at the bottom).
// 1. no route goes back along itself; 2. routes keep a unit clear of the pin tips (besides each end's own stub);
// 3. wires of different nets never share a line near the box; and no wire runs through the box's value text.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
const { render } = globalThis.Schematic;

const TIPS = { x0: 33, x1: 47, y0: 33, y1: 47 };   // pin tips and a unit around them
function crosses(p, q, B) {
  let t0 = 0, t1 = 1;
  for (const [a, d, lo, hi] of [[p.x, q.x - p.x, B.x0, B.x1], [p.y, q.y - p.y, B.y0, B.y1]]) {
    if (Math.abs(d) < 1e-12) { if (a <= lo + 1e-9 || a >= hi - 1e-9) return false; continue; }
    let s = (lo - a) / d, e = (hi - a) / d;
    if (s > e) [s, e] = [e, s];
    t0 = Math.max(t0, s); t1 = Math.min(t1, e);
  }
  return t1 - t0 > 1e-9;
}
function reverses(pts) {
  for (let i = 0; i + 2 < pts.length; i++) {
    const d1x = pts[i + 1].x - pts[i].x, d1y = pts[i + 1].y - pts[i].y, d2x = pts[i + 2].x - pts[i + 1].x, d2y = pts[i + 2].y - pts[i + 1].y;
    if (Math.abs(d1x * d2y - d1y * d2x) < 1e-9 && d1x * d2x + d1y * d2y < 0) return true;
  }
  return false;
}
function overlapNearBox(A, B) {
  for (let i = 0; i + 1 < A.length; i++) for (let j = 0; j + 1 < B.length; j++) {
    const [p, q, r, s] = [A[i], A[i + 1], B[j], B[j + 1]];
    for (const [k, o] of [['y', 'x'], ['x', 'y']]) {
      if (p[k] !== q[k] || r[k] !== s[k] || Math.abs(p[k] - r[k]) > 0.01 || Math.abs(p[k] - 40) > 16) continue;
      const lo = Math.max(Math.min(p[o], q[o]), Math.min(r[o], s[o])), hi = Math.min(Math.max(p[o], q[o]), Math.max(r[o], s[o]));
      if (hi - lo > 0.5 && Math.abs((lo + hi) / 2 - 40) < 16) return true;
    }
  }
  return false;
}
const draw = (rotation, wires, extra = []) => render({ components: [{ id: 'U1', type: 'ne555', x: 40, y: 40, rotation }, ...extra], wires });
const R = (id, x, y) => ({ id, type: 'resistor', x, y, rotation: 0, value: '1k' });
const NEAR = [[40, 10], [40, 70], [10, 40], [70, 40], [44, 80], [20, 20], [46, 52], [34, 52], [56, 30], [30, 30], [40, 56], [24, 40]];

test('1. no route goes back over its own stub, for every pin, rotation and nearby target', () => {
  for (const rot of [0, 90, 180, 270]) for (const pin of ['a', 'b', '1', '2']) for (const [x, y] of NEAR) {
    const r = draw(rot, [{ from: 'U1.a', to: 'Z1.1' }, { from: 'U1.b', to: 'Z1.2' }, { from: 'U1.' + pin, to: 'R1.1' }], [R('R1', x, y), R('Z1', 300, 300)]);
    for (const k of r.connections) assert.ok(!reverses(k.pts), `rotation ${rot}, U1.${pin} to (${x},${y}): ${JSON.stringify(k.pts)}`);
  }
  // the reviewer's cases: a left pin to a part on the far side, a bottom pin to a part just below and right
  const a = draw(0, [{ from: 'U1.1', to: 'R1.1' }], [R('R1', 40, 70)]), b = draw(0, [{ from: 'U1.a', to: 'Z1.1' }, { from: 'U1.b', to: 'R1.1' }], [R('R1', 52, 46), R('Z1', 300, 300)]);
  assert.ok(!reverses(a.connections[0].pts), JSON.stringify(a.connections[0].pts));
  assert.ok(!reverses(b.connections[1].pts), JSON.stringify(b.connections[1].pts));
});

test('2. past its own stub, a route keeps a unit clear of the pin tips (no lane along a top or bottom lead)', () => {
  for (const pin of ['a', 'b', '1', '2']) for (const [x, y] of [[40, 10], [40, 70], [10, 40], [70, 40], [20, 20], [44, 80]]) {
    const r = draw(0, [{ from: 'U1.a', to: 'Z1.1' }, { from: 'U1.b', to: 'Z1.2' }, { from: 'U1.' + pin, to: 'R1.1' }], [R('R1', x, y), R('Z1', 300, 300)]);
    for (const k of r.connections) for (let i = 1; i + 1 < k.pts.length; i++) assert.ok(!crosses(k.pts[i], k.pts[i + 1], TIPS), `U1.${pin} to (${x},${y}): segment ${i} of ${JSON.stringify(k.pts)}`);
  }
});

test('3. detours of different nets take their own lanes: no two share a line near the box', () => {
  for (const rot of [0, 90, 180, 270]) for (const far of [[300, 300], [40, -200], [-200, 40], [40, 300]]) {
    const parts = [R('Z1', far[0], far[1]), R('Z2', far[0] + 30, far[1] + 30), R('Z3', far[0] - 30, far[1] + 60), R('Z4', far[0] + 60, far[1] - 30)];
    const r = draw(rot, [{ from: 'U1.a', to: 'Z1.1' }, { from: 'U1.b', to: 'Z2.1' }, { from: 'U1.1', to: 'Z3.1' }, { from: 'U1.2', to: 'Z4.1' }], parts);
    const ks = r.connections;
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) assert.ok(!overlapNearBox(ks[i].pts, ks[j].pts), `rotation ${rot}, far ${far}: ${JSON.stringify(ks[i].pts)} and ${JSON.stringify(ks[j].pts)}`);
  }
});

test('no wire runs through the box\'s value text (past its top-right corner, #379)', () => {
  for (const rot of [0, 90, 180, 270]) for (const pin of ['a', 'b', '1', '2']) for (const [x, y] of [[40, 10], [40, 70], [10, 40], [70, 40], [20, 60], [60, 20]]) {
    const v = rot % 180 !== 0, text = v ? { x0: 43, x1: 50.2, y0: 33, y1: 36 } : { x0: 44.5, x1: 51.7, y0: 34.5, y1: 37.5 };   // the value past the top-right corner (#379)
    const r = draw(rot, [{ from: 'U1.a', to: 'Z1.1' }, { from: 'U1.b', to: 'Z1.2' }, { from: 'U1.' + pin, to: 'R1.1' }], [R('R1', x, y), R('Z1', 300, 300)]);
    for (const k of r.connections) for (let i = 0; i + 1 < k.pts.length; i++) assert.ok(!crosses(k.pts[i], k.pts[i + 1], text), `rotation ${rot}, U1.${pin} to (${x},${y}): ${JSON.stringify(k.pts)}`);
  }
});
