'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { COMPONENT_TYPES } = require('../../lib/schema');
require('../../public/schematic');
const { render, exportGeometry, PINS } = globalThis.Schematic;
const sample = require('../../public/sample.json').circuit;

function component(id, type, x, y, rotation = 0, value = '') {
  return { id, type, x, y, rotation, value, notes: '' };
}

function wire(from, to, via = []) {
  return { from, to, via };
}

function pinAt(geometry, ref) {
  return geometry.components[ref.component].pins.find(pin => pin.name === ref.pin);
}

function point(pin) {
  return { x: pin.x, y: pin.y };
}

function checkWireEndpoints(geometry) {
  for (const w of geometry.wires) {
    assert.deepEqual(w.points[0], point(pinAt(geometry, w.from)));
    assert.deepEqual(w.points.at(-1), point(pinAt(geometry, w.to)));
  }
}

function svgWirePaths(svg) {
  return [...svg.matchAll(/<polyline class="wire" data-w="\d+" points="([^"]+)"/g)]
    .map(match => match[1].split(' ').map(pair => pair.split(',').map(Number)));
}

function svgCoordinates(points) {
  return points.map(({ x, y }) => [Math.round(x * 1000) / 100, Math.round(y * 1000) / 100]);
}

test('sample export matches the actual rendered wire paths and pin identities', () => {
  const geometry = exportGeometry(sample);
  assert.equal(geometry.components.length, 6);
  assert.equal(geometry.wires.length, 6);
  assert.deepEqual(geometry.warnings, []);
  assert.deepEqual(geometry.wires[0].from, { component: 0, pin: '1' });
  assert.deepEqual(point(pinAt(geometry, geometry.wires[0].from)), { x: 14, y: 26 });
  assert.deepEqual(geometry.connectionDots, [{ x: 44, y: 50 }]);
  checkWireEndpoints(geometry);
  assert.deepEqual(geometry.wires.map(w => svgCoordinates(w.points)), svgWirePaths(render(sample).svg));
});

test('all 31 types and four rotations expose the renderer pin geometry', () => {
  assert.equal(COMPONENT_TYPES.length, 31);
  assert.deepEqual([...COMPONENT_TYPES].sort(), Object.keys(PINS).sort());
  const components = COMPONENT_TYPES.flatMap((type, i) => [0, 90, 180, 270]
    .map(rotation => component(`${type}-${rotation}`, type, i * 20, rotation / 90 * 20, rotation, 'test')));
  const geometry = exportGeometry({ components, wires: [] });
  assert.equal(geometry.components.length, 124);
  for (const c of geometry.components) {
    assert.deepEqual(c.pins.map(p => p.name), Object.keys(PINS[c.type]));
    for (const p of c.pins) {
      const local = PINS[c.type][p.name];
      const offsets = [[local.x, local.y], [-local.y, local.x], [-local.x, -local.y], [local.y, -local.x]];
      const [dx, dy] = offsets[c.rotation / 90];
      assert.equal(p.x, c.x + dx);
      assert.equal(p.y, c.y + dy);
    }
  }
});

test('aliases, rotation normalization, waypoints, and invalid wire diagnostics', () => {
  const circuit = {
    components: [component('U1', 'opamp', 20, 20, -90), component('Q1', 'pnp', 50, 30, 91), component('P1', 'potentiometer', 30, 50)],
    wires: [wire('u1.IN-', 'Q1.collector', [{ x: 40, y: 12 }]), wire('Q1.emitter', 'P1.tap'), wire('U1.fake', 'Q1.base'), wire('P1.w', 'P1.3')],
  };
  const geometry = exportGeometry(circuit);
  assert.equal(geometry.components[0].rotation, 270);
  assert.equal(geometry.components[1].rotation, 90);
  assert.deepEqual(geometry.wires.map(w => [w.from.pin, w.to.pin]), [['inn', 'c'], ['e', 'w']]);
  assert.ok(geometry.wires[0].points.some(p => p.x === 40 && p.y === 12));
  assert.equal(geometry.warnings.length, 1);
  assert.match(geometry.warnings[0], /unknown pin/);
  checkWireEndpoints(geometry);
  assert.deepEqual(geometry.wires.map(w => svgCoordinates(w.points)), svgWirePaths(render(circuit).svg));
});

test('component labels remain separate from optional handwritten annotations', () => {
  const circuit = {
    components: [component('R_1', 'resistor', 20, 20, 90, '330 Ω'), component('GND', 'ground', 30, 30)],
    wires: [],
    labels: [{ text: 'V_out = 5% & 2 µF', x: 20, y: 10, size: 1.5 }, { text: '', x: 0, y: 0 }],
  };
  const geometry = exportGeometry(circuit);
  assert.deepEqual(geometry.components[0].labels, [
    { text: 'R_1', x: 24.4, y: 19.2, size: 2.6, anchor: 'start', bold: true },
    { text: '330 Ω', x: 24.4, y: 22.4, size: 2.4, anchor: 'start', bold: false },
  ]);
  assert.deepEqual(geometry.components[1].labels, []);
  assert.equal(geometry.labels.length, 1);
  assert.equal(geometry.labels[0].text, circuit.labels[0].text);
  assert.equal(geometry.labels[0].bold, true);
});

test('warnings for fallback components and ambiguous IDs, with stable numeric references', () => {
  const circuit = {
    components: [component('X%1', 'unknown-kind', 0, 0), component('x%1', 'resistor', 20, 10), component('J1', 'junction', 40, 10)],
    wires: [wire('X%1.2', 'J1')],
  };
  const geometry = exportGeometry(circuit);
  assert.equal(geometry.components[0].type, 'other');
  assert.equal(geometry.components[0].labels[0].text, 'unknown-kind');
  assert.deepEqual(geometry.wires[0].from, { component: 1, pin: '2' });
  assert.equal(geometry.warnings.length, 2);
  checkWireEndpoints(geometry);
});

test('export is read-only, deterministic, and does not alter ordinary rendering', () => {
  const circuit = JSON.parse(JSON.stringify(sample));
  const before = JSON.stringify(circuit);
  const normal = render(circuit);
  const exported = render(circuit, { exportGeometry: true });
  const { geometry, ...ordinary } = exported;
  assert.deepEqual(ordinary, normal);
  assert.deepEqual(geometry, exportGeometry(circuit));
  geometry.components[0].pins[0].x = 1000;
  assert.equal(JSON.stringify(circuit), before);
  assert.deepEqual(render(circuit), normal);
  assert.deepEqual(exportGeometry(null), { components: [], wires: [], connectionDots: [], labels: [], warnings: [] });
});
