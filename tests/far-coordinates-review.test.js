'use strict';

// Review of #375 (#357; core's tests, test-writer's are in tests/far-coordinates.test.js): far coordinates are pulled in once by
// normalize(), so the stored circuit is sane; far parts each get their own slot; far wire bend points and net labels are handled.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
const { render } = globalThis.Schematic;

const R = (id, x, y) => ({ id, type: 'resistor', x, y, rotation: 0, value: '1k' });
const scan = (circuit) => normalize({ kind: 'schematic', circuit });

test('normalize() stores the pulled-in coordinates, says so, and render() then has nothing left to move', () => {
  const r = scan({ components: [R('R1', 20, 20), R('R2', 1e9, 20), R('R3', 60, 20)], wires: [{ from: 'R1.2', to: 'R3.1' }] });
  const r2 = r.circuit.components.find((c) => c.id === 'R2');
  assert.ok(r2.x >= -100 && r2.x <= 160, 'stored R2.x ' + r2.x);
  assert.match(r2.unclear, /far outside the page/);
  assert.ok(r.analysis.warnings.some((w) => /R2/.test(w) && /moved/i.test(w)), JSON.stringify(r.analysis.warnings));
  // a 10-unit drag from the stored position stays next to the rest (the app moves from the stored numbers)
  const dragged = Object.assign({}, r2, { x: r2.x + 10 });
  const d = render({ components: r.circuit.components.map((c) => (c.id === 'R2' ? dragged : c)), wires: r.circuit.wires });
  assert.equal(d.parts.find((p) => p.id === 'R2').x, r2.x + 10);
  assert.ok(!d.problems.some((l) => /far outside/.test(l)), JSON.stringify(d.problems));
});

test('25 parts far out in one direction each get their own slot along the edge', () => {
  const comps = [R('R1', 20, 20), R('R2', 60, 20)];
  for (let i = 0; i < 25; i++) comps.push(R('F' + i, 1e9, 20));
  const r = scan({ components: comps, wires: [] }).circuit.components;
  const spots = r.filter((c) => c.id.startsWith('F')).map((c) => c.x + ',' + c.y);
  assert.equal(new Set(spots).size, 25, spots.join(' '));
  for (const c of r) assert.ok(c.x >= -100 && c.x <= 2000 && c.y >= -100 && c.y <= 2000, c.id + ' at ' + c.x + ',' + c.y);
  // and no two closer than 8 units on both axes, the in-range parts included
  for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
    assert.ok(Math.abs(r[i].x - r[j].x) >= 8 || Math.abs(r[i].y - r[j].y) >= 8, `${r[i].id} and ${r[j].id} overlap`);
  }
});

test('a far wire bend point is dropped and a far net label pulled in, both said', () => {
  const r = scan({ components: [R('R1', 20, 20), R('R2', 60, 20)], wires: [{ from: 'R1.2', to: 'R2.1', via: [{ x: 5e9, y: 3 }, { x: 40, y: 30 }] }], labels: [{ text: 'VCC', x: -1e7, y: 10 }] });
  assert.deepEqual(r.circuit.wires[0].via, [{ x: 40, y: 30 }]);
  const l = r.circuit.labels[0];
  assert.ok(l.x >= -100 && l.x <= 2000, 'label at ' + l.x);
  assert.ok(r.analysis.warnings.some((w) => /VCC/.test(w) && /bend point/.test(w)), JSON.stringify(r.analysis.warnings));
  // render() does the same for a circuit that did not come through normalize()
  const d = render({ components: [R('R1', 20, 20), R('R2', 60, 20)], wires: [{ from: 'R1.2', to: 'R2.1', via: [{ x: 5e9, y: 3 }] }], labels: [{ text: 'VCC', x: -1e7, y: 10 }] });
  assert.ok(d.width < 5000, 'width ' + d.width);
  assert.ok(d.problems.some((p) => /bend point/.test(p) && /VCC/.test(p)), JSON.stringify(d.problems));
});
