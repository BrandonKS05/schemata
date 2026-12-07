'use strict';

// Review of #342 (#328; core's tests, test-writer's are in tests/box-part-pins.test.js): a box with pins beyond 1 and 2 exports to LaTeX
// (the exporter knows a box by its side pins only, so each other pin goes out as a node on the box's edge with a stub to the pin, and a
// warning says so), and a part wired only through a box is named in the "only through" warning.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { render, exportGeometry } = globalThis.Schematic;
const { solve } = globalThis.Simulate;

// the checked-in bundle: CI checks it is byte for byte the one the OCaml source builds
const sandbox = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/latex-export.js'), 'utf8'), sandbox);
const generate = (circuit) => JSON.parse(JSON.stringify(sandbox.LatexExport.generate(exportGeometry(circuit), true)));

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
// #328's repro: 9 V to U1.8 and U1.4, U1.1 to ground, U1.3 through 1 k to ground
const repro = (rotation = 0, type = 'ne555') => ({ components: [c('V1', 'battery', 10, 30, '9V', 90), c('U1', type, 40, 30, '', rotation), c('R1', 'resistor', 70, 10, '1k'), c('G', 'ground', 10, 50)],
  wires: [w('V1.1', 'U1.8'), w('V1.1', 'U1.4'), w('U1.1', 'G.1'), w('V1.2', 'G.1'), w('U1.3', 'R1.1'), w('R1.2', 'G.1')] });

test('the 555 repro exports to LaTeX at every rotation, with every wire drawn and one "not exported exactly" warning', () => {
  for (const rot of [0, 90, 180, 270]) {
    const r = generate(repro(rot));
    assert.equal(r.error, null, `rotation ${rot}: ${r.error}`);
    assert.match(r.code, /\\draw\[fill=white\] \([-\d.]+,[-\d.]+\) rectangle /);   // the box as a rectangle since #386
    // the battery and resistor are one \draw each; the box two leads (pins 1 and 2) besides its filled rectangle
    assert.equal((r.code.match(/\\draw \(/g) || []).length - 4, 6, `rotation ${rot}: six wires besides the three parts`);
    const notes = r.warnings.filter((x) => /not exported exactly/.test(x));
    assert.equal(notes.length, 1, JSON.stringify(r.warnings));
    assert.match(notes[0], /^U1: pins 3, 4, 8 /);
  }
});

test('each wire to an extra box pin starts on the box edge and runs to where the pin is drawn', () => {
  const g = exportGeometry(repro());
  const nodes = g.components.filter((x) => x.type === 'node' && /^_box_pin_/.test(x.id));
  assert.equal(nodes.length, 3);
  const box = g.components.find((x) => x.id === 'U1');
  assert.deepEqual(box.pins.map((p) => p.name).sort(), ['1', '2'], 'the box itself keeps its two side pins');
  for (const wire of g.wires.filter((x) => nodes.includes(g.components[x.from.component]) || nodes.includes(g.components[x.to.component]))) {
    const end = nodes.includes(g.components[wire.from.component]) ? wire.from : wire.to;
    const pts = end === wire.from ? wire.points : wire.points.slice().reverse();
    const n = g.components[end.component];
    assert.deepEqual([pts[0].x, pts[0].y], [n.x, n.y], 'the wire starts at the node');
    assert.ok(Math.abs(pts[0].y - box.y) <= 2.5 + 1e-9 && Math.abs(pts[0].x - box.x) <= 4, 'the node is on the box');   // on its edge since #386
  }
});

test('boxes with named pins, and with only pins 1 and 2, still export; a box with only 1 and 2 gets no such warning', () => {
  const named = generate({ components: [c('U1', 'ic', 40, 30), c('R1', 'resistor', 70, 10, '1k'), c('R2', 'resistor', 70, 50, '1k')],
    wires: [w('U1.vcc', 'R1.1'), w('U1.out', 'R2.1'), w('U1.1', 'R1.2'), w('U1.__proto__', 'R2.2')] });
  assert.equal(named.error, null);
  assert.ok(named.warnings.some((x) => /^U1: pins vcc, out, __proto__ /.test(x)), JSON.stringify(named.warnings));
  const plain = generate({ components: [c('U1', 'ic', 40, 30), c('R1', 'resistor', 70, 10, '1k')], wires: [w('U1.1', 'R1.1'), w('U1.2', 'R1.2')] });
  assert.equal(plain.error, null);
  assert.deepEqual(plain.warnings.filter((x) => /not exported exactly/.test(x)), []);
});

test('a part wired only through the box is named: R1 between U1.3 and U1.7 (the repro\'s R1 also has its own ground wire)', () => {
  const s = solve(render({ components: [c('V1', 'battery', 10, 30, '9V', 90), c('U1', 'ne555', 40, 30), c('R1', 'resistor', 70, 10, '1k'), c('G', 'ground', 10, 50)],
    wires: [w('V1.1', 'U1.8'), w('V1.1', 'U1.4'), w('U1.1', 'G.1'), w('V1.2', 'G.1'), w('U1.3', 'R1.1'), w('R1.2', 'U1.7')] }));
  const hits = s.warnings.filter((x) => /only through/.test(x));
  assert.deepEqual(hits, ['R1 connects only through U1, which isn’t simulated, so it reads nothing']);
  assert.deepEqual(solve(render(repro())).warnings.filter((x) => /only through/.test(x)), [], 'the repro\'s R1 reaches ground on its own');
});
