// Where "Add part" puts a new part (public/freespot.js, #224). Pure geometry, no DOM.
// Assumed interface: FreeSpot.find(parts, segments, opts) -> { x, y }
//   parts: [{ x, y }] the part centres; segments: [{ x1, y1, x2, y2 }] the wires, in the same units; opts.width (default 16): a part's width.
//   The spot is on the 8-unit grid (multiples of 8), at least `width` from every part centre and every wire segment (distance to the segment, not
//   to its end points), at x >= 8 and y >= 8. It fills the drawing's own area first, row by row, and starts a new row below rather than going on
//   along one long row; an empty drawing gives { x: 20, y: 20 } as today. Module: global FreeSpot, also module.exports.
// Not covered: the real drawing's wire geometry coming from Schematic.render (app.js passes it in).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const FreeSpot = require('../public/freespot.js');

const segDist = (p, s) => {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - s.x1) * dx + (p.y - s.y1) * dy) / l2)) : 0;
  return Math.hypot(p.x - (s.x1 + t * dx), p.y - (s.y1 + t * dy));
};
// a small loop: a battery, a resistor, an LED and a ground on a rectangle of wires, 120 x 80 units
const base = () => ({
  parts: [{ x: 20, y: 40 }, { x: 60, y: 20 }, { x: 100, y: 40 }, { x: 60, y: 80 }],
  segs: [{ x1: 20, y1: 40, x2: 20, y2: 20 }, { x1: 20, y1: 20, x2: 60, y2: 20 }, { x1: 60, y1: 20, x2: 100, y2: 20 }, { x1: 100, y1: 20, x2: 100, y2: 40 },
    { x1: 100, y1: 40, x2: 100, y2: 80 }, { x1: 100, y1: 80, x2: 60, y2: 80 }, { x1: 60, y1: 80, x2: 20, y2: 80 }, { x1: 20, y1: 80, x2: 20, y2: 40 }],
});
const box = (pts) => ({ w: Math.max(...pts.map(p => p.x)) - Math.min(...pts.map(p => p.x)), h: Math.max(...pts.map(p => p.y)) - Math.min(...pts.map(p => p.y)) });

test('an empty drawing gives the corner as before', () => {
  assert.deepEqual(FreeSpot.find([], [], {}), { x: 20, y: 20 });
});

test('the spot is on the grid and inside the page', () => {
  const b = base(), s = FreeSpot.find(b.parts, b.segs, { width: 16 });
  assert.equal(s.x % 8, 0); assert.equal(s.y % 8, 0);
  assert.ok(s.x >= 8 && s.y >= 8);
});

test('the spot is at least a part-width from every wire segment and part', () => {
  const b = base(), s = FreeSpot.find(b.parts, b.segs, { width: 16 });
  b.segs.forEach(g => assert.ok(segDist(s, g) >= 16, `${JSON.stringify(s)} is ${segDist(s, g).toFixed(1)} from ${JSON.stringify(g)}`));
  b.parts.forEach(p => assert.ok(Math.hypot(p.x - s.x, p.y - s.y) >= 16));
});

test('a wire through the middle of the first free-looking place is avoided (a wire that is not at a part centre)', () => {
  const parts = [{ x: 20, y: 20 }, { x: 140, y: 20 }];
  const segs = [{ x1: 20, y1: 20, x2: 140, y2: 20 }];
  const s = FreeSpot.find(parts, segs, { width: 16 });
  assert.ok(segDist(s, segs[0]) >= 16, JSON.stringify(s));
});

test('30 consecutive adds never overlap a wire or each other', () => {
  const b = base(), parts = b.parts.slice(), added = [];
  for (let i = 0; i < 30; i++) {
    const s = FreeSpot.find(parts, b.segs, { width: 16 });
    b.segs.forEach(g => assert.ok(segDist(s, g) >= 16, `add ${i + 1} at ${JSON.stringify(s)} touches a wire`));
    parts.forEach(p => assert.ok(Math.hypot(p.x - s.x, p.y - s.y) >= 16, `add ${i + 1} at ${JSON.stringify(s)} overlaps a part`));
    parts.push(s); added.push(s);
  }
  assert.equal(new Set(added.map(p => p.x + ',' + p.y)).size, 30);
});

test('after 30 adds the drawing is within about twice its original size, in rows rather than one long row', () => {
  const b = base(), parts = b.parts.slice(), before = box(b.parts.concat(b.segs.flatMap(g => [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }])));
  for (let i = 0; i < 30; i++) parts.push(FreeSpot.find(parts, b.segs, { width: 16 }));
  const after = box(parts.concat(b.segs.flatMap(g => [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }])));
  assert.ok(after.w <= 2.2 * before.w && after.h <= 2.2 * before.h + 16, `from ${before.w}x${before.h} to ${after.w}x${after.h}`);
  assert.ok(after.w < 4 * after.h, 'not one long row');
});

test('new parts fill from the top-left of the free area, row after row', () => {
  const parts = [{ x: 20, y: 20 }], first = FreeSpot.find(parts, [], { width: 16 });
  parts.push(first);
  const second = FreeSpot.find(parts, [], { width: 16 });
  assert.ok(second.y >= first.y);
  assert.ok(Math.abs(second.x - first.x) >= 16 || Math.abs(second.y - first.y) >= 16);
});

test('the inputs are not changed, and the same input gives the same spot', () => {
  const b = base(), a = JSON.stringify(b);
  const s1 = FreeSpot.find(b.parts, b.segs, { width: 16 }), s2 = FreeSpot.find(b.parts, b.segs, { width: 16 });
  assert.equal(JSON.stringify(b), a);
  assert.deepEqual(s1, s2);
});

test('app.js asks FreeSpot, not its own scan, and passes the wire geometry', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const i = app.indexOf('function freeSpot');
  assert.ok(i >= 0);
  const body = app.slice(i, app.indexOf('function normRot', i));
  assert.ok(/FreeSpot\.find\(/.test(body));
  assert.ok(!/Math\.hypot\(c\.x - x, c\.y - y\) >= 14/.test(body), 'the old 14-unit scan is gone');
});
