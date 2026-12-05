// #224 round 1: clearance counts each part's whole box (symbol plus its name and value text), and rows widen toward the
// paper's shape so many adds do not grow the drawing tall.
// Assumed (on top of tests/freespot.test.js): a part may carry box: { x0, y0, x1, y1 } (absolute, drawing units) covering its
// symbol and labels; opts.box = { x0, y0, x1, y1 } is the new part's own box relative to its centre; opts.gap (default 2) is the
// space kept between boxes and from wires; opts.aspect (default 1.5) is the width / height the rows grow toward.
// The new part's box (grown by gap) overlaps no part box and crosses no wire segment. Not covered: the boxes app.js measures
// from the rendered drawing (checked headless in the PR).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const FreeSpot = require('../public/freespot.js');

const at = (s, b) => ({ x0: s.x + b.x0, y0: s.y + b.y0, x1: s.x + b.x1, y1: s.y + b.y1 });
const overlap = (a, b, g = 0) => a.x0 < b.x1 + g && b.x0 < a.x1 + g && a.y0 < b.y1 + g && b.y0 < a.y1 + g;
const crosses = (r, s) => {   // does segment s pass through rectangle r?
  let t0 = 0, t1 = 1; const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  for (const [p, q] of [[-dx, s.x1 - r.x0], [dx, r.x1 - s.x1], [-dy, s.y1 - r.y0], [dy, r.y1 - s.y1]]) {
    if (p === 0) { if (q < 0) return false; } else { const t = q / p; if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; } }
  }
  return true;
};
// the base loop of tests/freespot.test.js, each part with a box: its symbol plus a value label under it
const BOX = { x0: -8, y0: -6, x1: 8, y1: 10 };
const base = () => ({
  parts: [{ x: 20, y: 40 }, { x: 60, y: 20 }, { x: 100, y: 40 }, { x: 60, y: 80 }].map(p => ({ ...p, box: at(p, BOX) })),
  segs: [{ x1: 20, y1: 40, x2: 20, y2: 20 }, { x1: 20, y1: 20, x2: 60, y2: 20 }, { x1: 60, y1: 20, x2: 100, y2: 20 }, { x1: 100, y1: 20, x2: 100, y2: 40 },
    { x1: 100, y1: 40, x2: 100, y2: 80 }, { x1: 100, y1: 80, x2: 60, y2: 80 }, { x1: 60, y1: 80, x2: 20, y2: 80 }, { x1: 20, y1: 80, x2: 20, y2: 40 }],
});

test('a wide label beside a part is kept clear (the old centre rule would land on it)', () => {
  // one part whose value text runs 40 units to its right
  const parts = [{ x: 20, y: 20, box: { x0: 12, y0: 14, x1: 64, y1: 26 } }];
  const s = FreeSpot.find(parts, [], { width: 16, box: { x0: -6, y0: -6, x1: 6, y1: 6 } });
  assert.ok(!overlap(at(s, { x0: -6, y0: -6, x1: 6, y1: 6 }), parts[0].box), JSON.stringify(s));
});

test('the new part\'s own label is kept clear of the parts too', () => {
  const parts = [{ x: 40, y: 40, box: { x0: 32, y0: 34, x1: 48, y1: 46 } }];
  const own = { x0: -8, y0: -6, x1: 8, y1: 30 };   // a tall label under it
  const s = FreeSpot.find(parts, [], { width: 16, box: own });
  assert.ok(!overlap(at(s, own), parts[0].box), JSON.stringify(s));
});

test('the new part\'s box crosses no wire', () => {
  const segs = [{ x1: 8, y1: 30, x2: 200, y2: 30 }];
  const own = { x0: -8, y0: -6, x1: 8, y1: 20 };
  const s = FreeSpot.find([{ x: 20, y: 20, box: { x0: 12, y0: 14, x1: 28, y1: 26 } }], segs, { width: 16, box: own });
  assert.ok(!crosses(at(s, own), segs[0]), JSON.stringify(s));
});

test('30 adds with boxes: no two boxes touch, no box crosses a wire, and the drawing stays within 2.2x both ways', () => {
  const b = base(), parts = b.parts.slice(), boxes = parts.map(p => p.box);
  const all = () => boxes.concat(b.segs.map(g => ({ x0: Math.min(g.x1, g.x2), y0: Math.min(g.y1, g.y2), x1: Math.max(g.x1, g.x2), y1: Math.max(g.y1, g.y2) })));
  const size = (bs) => ({ w: Math.max(...bs.map(r => r.x1)) - Math.min(...bs.map(r => r.x0)), h: Math.max(...bs.map(r => r.y1)) - Math.min(...bs.map(r => r.y0)) });
  const before = size(all());
  for (let i = 0; i < 30; i++) {
    const s = FreeSpot.find(parts, b.segs, { width: 16, box: BOX });
    const r = at(s, BOX);
    boxes.forEach((o, j) => assert.ok(!overlap(r, o), `add ${i + 1} at ${JSON.stringify(s)} overlaps box ${j}`));
    b.segs.forEach(g => assert.ok(!crosses(r, g), `add ${i + 1} at ${JSON.stringify(s)} crosses a wire`));
    parts.push({ ...s, box: r }); boxes.push(r);
  }
  const after = size(all());
  assert.ok(after.w <= 2.2 * before.w && after.h <= 2.2 * before.h, `from ${before.w}x${before.h} to ${after.w}x${after.h}`);
});

test('rows grow toward the given aspect: a wide paper gives wide rows', () => {
  const run = (aspect) => {
    const b = base(), parts = b.parts.slice();
    for (let i = 0; i < 30; i++) { const s = FreeSpot.find(parts, b.segs, { width: 16, box: BOX, aspect }); parts.push({ ...s, box: at(s, BOX) }); }
    const xs = parts.map(p => p.x), ys = parts.map(p => p.y);
    return (Math.max(...xs) - Math.min(...xs)) / (Math.max(...ys) - Math.min(...ys));
  };
  assert.ok(run(2.5) > run(1), `aspect 2.5 gives ${run(2.5).toFixed(2)}, aspect 1 gives ${run(1).toFixed(2)}`);
});
