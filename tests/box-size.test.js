// A box part's size grows with its pin count, its pins are spread evenly, its labels stay clear of the pin leads and of each other at all four
// rotations, and the LaTeX geometry matches the screen (#379). Builds on #328/#342 (pins) and #363/#370 (routing).
// Observed: the box size from the white rect of the part's <g data-id> in render().svg (10 px per grid unit); each pin's position from the
// routed wire's end on that pin (render().connections[k].pts, as in tests/box-pin-routing.test.js); the label boxes from exportGeometry
// components[i].labels (x, y centre, text, size; approximated as text.length * size * 0.6 wide and `size` high) and the id text drawn inside the
// box (about 0.64 em a letter, size min(2.2, across / (len * 0.64)), across 7.4 at 0/180 and 4.4 at 90/270 as in SYM.other).
// Pin layout (#328): pins "1" and "2" on the left and right; the extra pins, in order first used, fill the top edge first (ceil(extra/2) of
// them) and then the bottom.
// Sizes: with k pins on its most crowded edge a box needs at least 2k units along that edge (pitch 2, 1 from each corner: 2(k-1)+2), and never
// less than today's 8 x 5, so up to 10 pins in all (4 on an edge) stay at 8 x 5. A bigger box is only required to be at least as large as that
// and (for sanity) at most 6 units larger than the need.
// LaTeX: ocaml/latex.ml draws a box part as a fixed-size circuitikz generic bipole about 2.3 units tall, so the extra-pin edge nodes
// exportGeometry adds sit at 1.15 from the centre (the LaTeX box edge) whatever the screen size (no exported constant: documented here as
// LATEX_BOX_HALF; matching the screen edge needs the OCaml change in #386, which is blocked). The wires' pin points must equal the screen routes
// after the stub, and the edge nodes sit on the LaTeX box edge.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
const { render, exportGeometry } = globalThis.Schematic;

const CX = 60, CY = 60;
const c = (id, type, x, y, rotation = 0, value = '') => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const names = (n) => ['1', '2'].concat(Array.from({ length: n - 2 }, (_, i) => 'p' + (i + 1)));
const doc = (n, rotation = 0) => ({ components: [c('U1', 'ic', CX, CY, rotation, 'ne555'), c('Z1', 'resistor', 400, 400, 0, '1k')], wires: names(n).map((k) => w('U1.' + k, 'Z1.1')) });

function layout(n, rotation = 0) {
  const d = doc(n, rotation), r = render(d), g = exportGeometry(d);
  const group = r.svg.match(/<g class="comp" data-id="U1"[^>]*>[^]*?<\/g>/)[0];
  const rects = [...group.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="#fff"\/>/g)];
  assert.ok(rects.length, 'the box rect is in the drawing');
  const box = { w: +rects.at(-1)[3] / 10, h: +rects.at(-1)[4] / 10 };   // unrotated size
  const pins = {};
  r.connections.forEach((k) => { const ends = [[k.from, k.pts[0]], [k.to, k.pts.at(-1)]]; for (const [key, p] of ends) if (key.startsWith('U1.')) pins[key.slice(3)] = { x: p.x, y: p.y }; });
  return { d, r, g, box, pins, rotation };
}
// pin position relative to the centre, un-rotated back to the box's own frame
function local(p, rotation) {
  const x = p.x - CX, y = p.y - CY;
  return { 0: { x, y }, 90: { x: y, y: -x }, 180: { x: -x, y: -y }, 270: { x: -y, y: x } }[rotation];
}
const topAndBottom = (n) => { const extra = n - 2, top = Math.ceil(extra / 2); return { top: names(n).slice(2, 2 + top), bottom: names(n).slice(2 + top) }; };
const need = (n) => Math.max(...[topAndBottom(n).top.length, topAndBottom(n).bottom.length, 0].map((k) => 2 * k));

test('sizes for 2, 4, 8, 14 and 16 pins: each crowded edge fits its pins at pitch 2 and is never smaller than 8 x 5 (#379)', () => {
  const widths = {};
  for (const n of [2, 4, 8, 14, 16]) {
    const { box } = layout(n);
    widths[n] = box.w;
    assert.ok(box.w >= Math.max(8, need(n)) - 1e-9, `${n} pins: width ${box.w} < ${Math.max(8, need(n))}`);
    assert.ok(box.w <= Math.max(8, need(n)) + 6, `${n} pins: width ${box.w} is far bigger than needed`);
    assert.ok(box.h >= 5 - 1e-9, `${n} pins: height ${box.h}`);
  }
  assert.ok(widths[14] > 8 && widths[16] >= widths[14], JSON.stringify(widths));
});

test('guard: up to 10 pins stay at today\'s 8 x 5 box (#379)', () => {
  for (const n of [2, 4, 8, 10]) { const { box } = layout(n); assert.deepEqual([box.w, box.h], [8, 5], n + ' pins'); }
});

test('pins are spread evenly along each edge: pitch at least 2, at least 1 from each corner (#379)', () => {
  for (const n of [8, 14, 16]) {
    const { box, pins } = layout(n), { top, bottom } = topAndBottom(n);
    for (const row of [top, bottom]) {
      const xs = row.map((k) => local(pins[k], 0).x).sort((a, b) => a - b);
      xs.forEach((x) => assert.ok(x >= -box.w / 2 + 1 - 1e-9 && x <= box.w / 2 - 1 + 1e-9, `${n} pins: ${x} is within 1 of a corner of a ${box.w} wide box`));
      for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 2 - 1e-9, `${n} pins: pitch ${xs[i] - xs[i - 1]}`);
      for (let i = 2; i < xs.length; i++) assert.ok(Math.abs((xs[i] - xs[i - 1]) - (xs[1] - xs[0])) < 1e-6, `${n} pins: uneven spacing ${xs}`);
    }
  }
});

test('guard: today\'s pin counts keep today\'s pin positions (#379)', () => {
  const expectX = { 4: { p1: 0, p2: 0 }, 8: { p1: -3, p2: 0, p3: 3, p4: -3, p5: 0, p6: 3 }, 10: { p1: -3, p2: -1, p3: 1, p4: 3, p5: -3, p6: -1, p7: 1, p8: 3 } };
  for (const n of [4, 8, 10]) {
    const { pins } = layout(n);
    for (const [k, x] of Object.entries(expectX[n])) {
      const p = local(pins[k], 0);
      assert.ok(Math.abs(p.x - x) < 1e-6, `${n} pins: ${k} at x ${p.x}, was ${x}`);
      assert.equal(Math.abs(p.y), 6, `${n} pins: ${k} at y ${p.y}`);
    }
  }
});

// -- labels against leads, at all four rotations
const overlap = (a, b) => a.x0 < b.x1 - 1e-9 && b.x0 < a.x1 - 1e-9 && a.y0 < b.y1 - 1e-9 && b.y0 < a.y1 - 1e-9;
function leads(L) {   // each pin's lead: from the pin to the nearest point of the rotated box, as a (thin) rect
  const hw = (L.rotation % 180 ? L.box.h : L.box.w) / 2, hh = (L.rotation % 180 ? L.box.w : L.box.h) / 2;
  return Object.values(L.pins).map((p) => {
    const x = Math.max(CX - hw, Math.min(CX + hw, p.x)), y = Math.max(CY - hh, Math.min(CY + hh, p.y));
    return { x0: Math.min(x, p.x), x1: Math.max(x, p.x), y0: Math.min(y, p.y), y1: Math.max(y, p.y) };
  });
}
function labelBoxes(L) {
  const lb = L.g.components[0].labels.map((l) => { const wd = String(l.text).length * l.size * 0.6; return { x0: l.x - wd / 2, x1: l.x + wd / 2, y0: l.y - l.size / 2, y1: l.y + l.size / 2, what: 'label ' + l.text }; });
  const across = L.rotation % 180 ? 4.4 : 7.4, fs = Math.min(2.2, across / (2 * 0.64)), idw = 2 * fs * 0.64;
  return { labels: lb, id: { x0: CX - idw / 2, x1: CX + idw / 2, y0: CY - fs / 2, y1: CY + fs / 2, what: 'id U1' } };
}
for (const n of [2, 8, 14]) {
  for (const rotation of [0, 90, 180, 270]) {
    test(`${n} pins at rotation ${rotation}: the labels cross no pin lead and do not overlap each other (#379)`, () => {
      const L = layout(n, rotation), { labels, id } = labelBoxes(L);
      assert.ok(labels.length > 0, 'the value label is drawn');
      for (const lab of labels) {
        leads(L).forEach((ld, i) => assert.ok(!overlap(lab, ld), `${lab.what} crosses lead ${i}: ${JSON.stringify([lab, ld])}`));
        assert.ok(!overlap(lab, id), `${lab.what} overlaps the id`);
      }
      for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) assert.ok(!overlap(labels[i], labels[j]), 'labels overlap each other');
    });
  }
}

const LATEX_BOX_HALF = 1.15;
test('LaTeX geometry: the wires end on the same pin points as the screen, and the extra-pin edge nodes sit on the LaTeX box edge (#379)', () => {
  for (const n of [8, 14]) for (const rotation of [0, 90]) {
    const L = layout(n, rotation), hh = LATEX_BOX_HALF;
    L.r.connections.forEach((k, i) => {
      const gp = L.g.wires[i].points, sp = k.pts;
      assert.deepEqual(gp.slice(-sp.length).map((p) => [p.x, p.y]), sp.map((p) => [p.x, p.y]), `wire ${i}: same route as the screen after the stub`);
    });
    const nodes = L.g.components.filter((x) => /^_box_pin_/.test(x.id));
    assert.equal(nodes.length, n - 2);
    for (const nd of nodes) {
      const off = rotation % 180 ? Math.abs(nd.x - CX) : Math.abs(nd.y - CY);
      assert.ok(Math.abs(off - hh) < 1e-6, `${n} pins at ${rotation}: edge node ${nd.id} is ${off} from the centre, the LaTeX box edge is ${hh}`);
    }
  }
});
