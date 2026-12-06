// Coordinates far out of range are pulled in next to the rest of the drawing, with one problems line naming the parts (#357).
// Sane range: -100..1000 grid units (the LaTeX exporter refuses spans over about 1100). A part outside it is moved to the edge of the rest of the drawing (assumed: within 100 units of the
// in-range parts' bounding box), so the drawing does not shrink to nothing and LaTeX stays under TeX's limit.
// Assumed: ONE problems line names every moved part id (and says something about position/range: /position|range|coordinate|moved|far/i);
// it is observed in render().problems, the pulled-in position in render().parts[i].x/y, and the size in width/height and exportGeometry.
// Strings ("30") are already read as numbers; NaN/null get the default: those stay as they are (guards).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
const { render, exportGeometry } = globalThis.Schematic;

const c = (id, x, y, type = 'resistor') => ({ id, type, x, y, rotation: 0, value: '1k', notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const LINE = /position|range|coordinate|moved|far/i;
const part = (r, id) => r.parts.find((p) => p.id === id);

test('one far-out part: pulled in near the rest, the drawing keeps its size, and one problems line names it (#357)', () => {
  const r = render({ components: [c('R1', 20, 20), c('R2', 1e9, 20), c('R3', 60, 20)], wires: [w('R1.2', 'R3.1')] });
  const p = part(r, 'R2');
  assert.ok(p.x >= -100 && p.x <= 1000 && p.x <= 60 + 100, 'R2.x ' + p.x);
  assert.ok(r.width < 5000 && r.height < 5000, `size ${r.width} x ${r.height}`);
  const lines = r.problems.filter((l) => /R2/.test(l) && LINE.test(l));
  assert.equal(lines.length, 1, JSON.stringify(r.problems));
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
});

test('several far-out parts, any direction: one line naming all of them (#357)', () => {
  const r = render({ components: [c('R1', 20, 20), c('R2', -5e6, 20), c('R3', 40, 3e8), c('R4', 1e12, -1e12)], wires: [] });
  for (const id of ['R2', 'R3', 'R4']) { const p = part(r, id); assert.ok(p.x >= -100 && p.x <= 1000 && p.y >= -100 && p.y <= 1000, `${id} at ${p.x},${p.y}`); }
  assert.deepEqual(part(r, 'R1').x, 20);
  const lines = r.problems.filter((l) => LINE.test(l));
  assert.equal(lines.length, 1, JSON.stringify(r.problems));
  for (const id of ['R2', 'R3', 'R4']) assert.ok(lines[0].includes(id), id + ' in ' + lines[0]);
  assert.ok(!lines[0].includes('R1'));
});

test('the LaTeX geometry stays inside TeX\'s range (#357)', () => {
  const g = exportGeometry({ components: [c('R1', 20, 20), c('R2', 1e9, 20)], wires: [w('R1.2', 'R2.1')] });
  const nums = [];
  (function walk(o) { if (typeof o === 'number') nums.push(o); else if (o && typeof o === 'object') Object.values(o).forEach(walk); })(g.components);
  assert.ok(nums.length > 0);
  assert.ok(nums.every((n) => Math.abs(n) < 5000), 'largest coordinate ' + Math.max(...nums.map(Math.abs)));
});

test('guards: parts inside the range (edges included), numeric strings, and null/NaN are untouched, with no range line (#357)', () => {
  const r = render({ components: [c('R1', -100, 20), c('R2', 1000, 1000), c('R3', '30', 20), c('R4', NaN, null)], wires: [] });
  assert.equal(part(r, 'R1').x, -100);
  assert.equal(part(r, 'R2').x, 1000);
  assert.equal(part(r, 'R2').y, 1000);
  assert.equal(part(r, 'R3').x, 30);
  assert.ok(!r.problems.some((l) => LINE.test(l)), JSON.stringify(r.problems));
});

test('just outside the range is moved: x = 1001 and x = -101 get the one problems line (#357)', () => {
  const r = render({ components: [c('R1', 20, 20), c('R2', 1001, 20), c('R3', -101, 20)], wires: [] });
  for (const id of ['R2', 'R3']) { const p = part(r, id); assert.ok(p.x >= -100 && p.x <= 1000, `${id}.x ${p.x}`); }
  const lines = r.problems.filter((l) => LINE.test(l));
  assert.equal(lines.length, 1, JSON.stringify(r.problems));
  assert.ok(lines[0].includes('R2') && lines[0].includes('R3'), lines[0]);
});
