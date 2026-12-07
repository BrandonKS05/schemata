// LaTeX export draws a box part as a rectangle sized like the screen box (#386, follow-up to #379). Tests fail until core's OCaml change and a
// CI-built bundle land (#385/#394); that is expected.
// 1. exportGeometry: the extra-pin edge nodes (_box_pin_k, in the order of the extra pins p1, p2, ...) of 11-, 14- and 24-pin boxes sit on the
//    screen box's edge at all four rotations: in the box's own frame their distance from the centre along the pin axis is half the screen box
//    height, and their other coordinate is the pin's (the screen's stub starts there).
// 2. LaTeX (the bundle as the other LaTeX tests load it: LATEX_EXPORT_BUNDLE, else public/latex-export.js): a 14-pin box draws a
//    `(x0,y0) rectangle (x1,y1)` whose width and height are the screen box size x 0.18 cm per unit (within 0.01), at rotation 0 and 90; its
//    value label sits where the screen puts it relative to the box (label offset from the centre x 0.18, y flipped; within 0.02 cm); the id sits
//    inside the rectangle near its centre; and no `generic` bipole is drawn for the part.
//    TeX coordinates: x_tex = 0.18 (x - ox), y_tex = 0.18 (oy - y), where the origin (ox, oy) is what the exporter uses: the minimum x and
//    the maximum y over all component centres and wire points of the geometry (see texOrigin below). A box's drawn rectangle is centred on the box.
// 3. Guards: the LaTeX of the sample circuit, every non-box part type at four rotations, and a small series circuit is byte-for-byte what main
//    gives today (sha256 of the code, first 16 hex digits, snapshot taken on main 3453ff7). Boxes are not in the guard: every box part changes.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { COMPONENT_TYPES } = require('../lib/schema');
require('../public/schematic');
const { render, exportGeometry } = globalThis.Schematic;
const sample = require('../public/sample.json').circuit;

const bundle = process.env.LATEX_EXPORT_BUNDLE ? path.resolve(process.env.LATEX_EXPORT_BUNDLE) : path.resolve(__dirname, '../public/latex-export.js');
const sandbox = {};
vm.runInNewContext(fs.readFileSync(bundle, 'utf8'), sandbox, { filename: bundle });
const latex = (circuit) => { const r = JSON.parse(JSON.stringify(sandbox.LatexExport.generate(exportGeometry(circuit), true))); assert.equal(r.error, null); return r.code; };

const CX = 60, CY = 60, K = 0.18;
const c = (id, type, x, y, rotation = 0, value = '') => ({ id, type, x, y, rotation, value });
const w = (from, to) => ({ from, to, via: [] });
const names = (n) => ['1', '2'].concat(Array.from({ length: n - 2 }, (_, i) => 'p' + (i + 1)));
const box = (n, rotation = 0) => ({ components: [c('U1', 'ic', CX, CY, rotation, 'ne555'), c('Z1', 'resistor', 400, 400, 0, '1k')], wires: names(n).map((k) => w('U1.' + k, 'Z1.1')) });
// the exporter's origin (ocaml/latex.ml `origin`): min x and max y over every component centre and wire point in the geometry
function texOrigin(g) {
  const pts = g.components.map((p) => ({ x: p.x, y: p.y })).concat(g.wires.flatMap((wr) => wr.points));
  return { x: Math.min(...pts.map((p) => p.x)), y: Math.max(...pts.map((p) => p.y)) };
}
const local = (x, y, rotation) => ({ 0: { x, y }, 90: { x: y, y: -x }, 180: { x: -x, y: -y }, 270: { x: -y, y: x } }[rotation]);

function screen(n, rotation) {
  const d = box(n, rotation), r = render(d), g = exportGeometry(d);
  const group = r.svg.match(/<g class="comp" data-id="U1"[^>]*>[^]*?<\/g>/)[0];
  const rect = [...group.matchAll(/<rect x="[-\d.]+" y="[-\d.]+" width="([\d.]+)" height="([\d.]+)" fill="#fff"\/>/g)].at(-1);
  const pins = {};
  r.connections.forEach((k) => { for (const [key, p] of [[k.from, k.pts[0]], [k.to, k.pts.at(-1)]]) if (key.startsWith('U1.')) pins[key.slice(3)] = p; });
  return { d, g, box: { w: +rect[1] / 10, h: +rect[2] / 10 }, pins };
}

for (const n of [11, 14, 24]) for (const rotation of [0, 90, 180, 270]) {
  test(`${n} pins at rotation ${rotation}: the extra-pin edge nodes sit on the screen box edge, at the pin's own position along it (#386)`, () => {
    const s = screen(n, rotation);
    const nodes = s.g.components.filter((x) => /^_box_pin_/.test(x.id));
    assert.equal(nodes.length, n - 2);
    nodes.forEach((nd, i) => {
      const pin = s.pins['p' + (i + 1)], ln = local(nd.x - CX, nd.y - CY, rotation), lp = local(pin.x - CX, pin.y - CY, rotation);
      assert.ok(Math.abs(Math.abs(ln.y) - s.box.h / 2) < 1e-6, `p${i + 1}: the node is ${Math.abs(ln.y)} from the centre, the screen box edge is ${s.box.h / 2}`);
      assert.equal(Math.sign(ln.y), Math.sign(lp.y), `p${i + 1}: same side as its pin`);
      assert.ok(Math.abs(ln.x - lp.x) < 1e-6, `p${i + 1}: along the edge at ${ln.x}, the pin is at ${lp.x}`);
    });
  });
}

function rectangle(code) {
  const m = code.match(/\(([-\d.]+),\s*([-\d.]+)\)\s*rectangle\s*\(([-\d.]+),\s*([-\d.]+)\)/);
  assert.ok(m, 'a `rectangle` is drawn for the box part');
  const [x0, y0, x1, y1] = m.slice(1).map(Number);
  return { w: Math.abs(x1 - x0), h: Math.abs(y1 - y0), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
const nodeAt = (code, text) => {
  const m = code.match(new RegExp('at \\(([-\\d.]+),\\s*([-\\d.]+)\\)\\s*\\{' + text + '\\}'));
  assert.ok(m, 'a label {' + text + '}');
  return { x: +m[1], y: +m[2] };
};

for (const rotation of [0, 90]) {
  test(`LaTeX, 14-pin box at rotation ${rotation}: a rectangle as big as the screen box, no generic bipole, labels where the screen puts them (#386)`, () => {
    const s = screen(14, rotation), code = latex(s.d), rc = rectangle(code);
    const sw = (rotation % 180 ? s.box.h : s.box.w) * K, sh = (rotation % 180 ? s.box.w : s.box.h) * K;
    assert.ok(Math.abs(rc.w - sw) <= 0.01 && Math.abs(rc.h - sh) <= 0.01, `rectangle ${rc.w} x ${rc.h} cm, the screen box is ${sw} x ${sh}`);
    assert.ok(!/generic/.test(code), 'no generic bipole for the box');
    const o = texOrigin(s.g), toTex = (x, y) => ({ x: K * (x - o.x), y: K * (o.y - y) }), centre = toTex(CX, CY);
    assert.ok(Math.abs(rc.cx - centre.x) < 0.02 && Math.abs(rc.cy - centre.y) < 0.02, `centred on the part: ${rc.cx},${rc.cy}, expected ${centre.x},${centre.y}`);
    const lab = s.g.components[0].labels.find((l) => l.text === 'ne555'), want = toTex(lab.x, lab.y), got = nodeAt(code, 'ne555');
    assert.ok(Math.abs(got.x - want.x) <= 0.02 && Math.abs(got.y - want.y) <= 0.02, `value label at ${got.x},${got.y}, the screen puts it at ${want.x},${want.y}`);
    const id = nodeAt(code, 'U1');
    assert.ok(Math.abs(id.x - rc.cx) <= 0.25 && Math.abs(id.y - rc.cy) <= 0.25, `id at ${id.x},${id.y} near the box centre ${rc.cx},${rc.cy}`);
  });
}

// ---- guards: everything but boxes is byte-for-byte what main exports today
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
test('guard: the sample circuit exports unchanged (#386)', () => { assert.equal(sha(latex(sample)), '6c820624b7a37187'); });
test('guard: every non-box part type at each rotation exports unchanged (#386)', () => {
  const SNAP = { 0: 'a6bcd8e1076a8093', 90: '27c2a22639d5950e', 180: 'c80bfa6d45eb3651', 270: 'b536cda4ad363ee7' };
  const types = COMPONENT_TYPES.filter((t) => t !== 'other');
  for (const rot of [0, 90, 180, 270]) {
    const comps = types.map((t, i) => c(t + '1', t, 20 + (i % 6) * 30, 20 + Math.floor(i / 6) * 30, rot, 'test'));
    assert.equal(sha(latex({ components: comps, wires: [] })), SNAP[rot], 'rotation ' + rot);
  }
});
test('guard: a series circuit of two-pin parts exports unchanged (#386)', () => {
  const series = { components: [c('V1', 'battery', 20, 40, 90, '9V'), c('R1', 'resistor', 50, 20, 0, '1k'), c('C1', 'capacitor', 80, 40, 90, '100n'), c('G1', 'ground', 20, 70)],
    wires: [w('V1.1', 'R1.1'), w('R1.2', 'C1.1'), w('C1.2', 'G1.1'), w('V1.2', 'G1.1')] };
  assert.equal(sha(latex(series)), 'fb3c2ffda509d703');
});
