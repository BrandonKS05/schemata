// A wire from a box part's pin leaves the pin straight outward (up for a top pin, down for a bottom pin, sideways for a side pin) for at least
// one grid step, and no segment passes through the inside of the box (#363, found while working on #345). Builds on #328/#342.
// Observed through render().connections[k].pts, the routed polyline of each wire (the entry point the routes come from; pts[0] is the first
// pin's end). Box U1 at (40,40) is 8 x 5 units (x 36..44, y 37.5..42.5) with pins: 1 left, 2 right, a top, b bottom (a and b are the extra
// pins, the first on the top edge and the second on the bottom, #328). Each of the 16 cases wires one of the four pins to R1.1 with R1 placed
// above, below, left and right of the box. Four helper wires (U1.a/b/1/2 to a far-away part) just make sure all four pins exist.
// Guard: the routes of two-pin parts are exactly what main routes today.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
const { render } = globalThis.Schematic;

const c = (id, type, x, y, value = '') => ({ id, type, x, y, rotation: 0, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const BOX = { x0: 36, x1: 44, y0: 37.5, y1: 42.5 };
const OUT = { a: { x: 0, y: -1 }, b: { x: 0, y: 1 }, 1: { x: -1, y: 0 }, 2: { x: 1, y: 0 } };
const TARGETS = { above: [40, 10], below: [40, 70], left: [10, 40], right: [70, 40] };

// does the segment p->q pass through the open inside of the box?
function crossesInside(p, q) {
  let t0 = 0, t1 = 1;
  for (const [a, d, lo, hi] of [[p.x, q.x - p.x, BOX.x0, BOX.x1], [p.y, q.y - p.y, BOX.y0, BOX.y1]]) {
    if (Math.abs(d) < 1e-12) { if (a <= lo + 1e-9 || a >= hi - 1e-9) return false; continue; }
    let s = (lo - a) / d, e = (hi - a) / d;
    if (s > e) [s, e] = [e, s];
    t0 = Math.max(t0, s); t1 = Math.min(t1, e);
  }
  return t1 - t0 > 1e-9;
}

function route(pin, target) {
  const [tx, ty] = TARGETS[target];
  const r = render({ components: [c('U1', 'ne555', 40, 40), c('R1', 'resistor', tx, ty, '1k'), c('Z1', 'resistor', 300, 300, '1k')],
    wires: [w('U1.a', 'Z1.1'), w('U1.b', 'Z1.1'), w('U1.1', 'Z1.2'), w('U1.2', 'Z1.2'), w('U1.' + pin, 'R1.1')] });
  const k = r.connections.find((x) => x.i === 4);
  assert.ok(k, 'the wire is routed');
  return k.fromPart === 'U1' ? k.pts : k.pts.slice().reverse();
}

for (const pin of ['a', 'b', '1', '2']) {
  for (const target of ['above', 'below', 'left', 'right']) {
    test(`pin ${pin} (${{ a: 'top', b: 'bottom', 1: 'left', 2: 'right' }[pin]}) to a target ${target}: leaves outward for a grid step, never crosses the box (#363)`, () => {
      const pts = route(pin, target), o = OUT[pin];
      const first = { x: pts[1].x - pts[0].x, y: pts[1].y - pts[0].y }, len = Math.abs(first.x) + Math.abs(first.y);
      assert.ok(first.x * o.y === 0 && first.y * o.x === 0, 'first segment is straight along the outward axis: ' + JSON.stringify(pts));
      assert.ok(first.x * o.x + first.y * o.y >= 1, 'goes outward at least one grid step (length ' + len + '): ' + JSON.stringify(pts));
      for (let i = 0; i + 1 < pts.length; i++) assert.ok(!crossesInside(pts[i], pts[i + 1]), `segment ${i} crosses the box: ${JSON.stringify(pts)}`);
    });
  }
}

test('guard: two-pin parts are routed exactly as on main (#363)', () => {
  const r = render({ components: [c('R1', 'resistor', 20, 20, '1k'), c('R2', 'resistor', 60, 40, '1k'), c('C1', 'capacitor', 40, 70, '1u'), c('R3', 'resistor', 100, 10, '1k')],
    wires: [w('R1.2', 'R2.1'), w('R2.2', 'C1.1'), w('C1.2', 'R3.1'), w('R1.1', 'C1.1')] });
  const P = (...a) => a.map(([x, y]) => ({ x, y }));
  assert.deepEqual(r.connections.map((k) => k.pts), [
    P([26, 20], [40, 20], [40, 40], [54, 40]), P([66, 40], [50, 40], [50, 70], [34, 70]),
    P([46, 70], [70, 70], [70, 10], [94, 10]), P([14, 20], [24, 20], [24, 70], [34, 70])]);
});
