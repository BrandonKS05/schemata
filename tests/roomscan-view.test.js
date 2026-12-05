// Room Scan helpers (public/roomscan-view.js, #150): hud(state), typed(line, ms, cps = 40), throttle(fps).due(t).
// hud's input is a hand-made scan state shaped like DeskVision.createScan's state() plus the live numbers it is fed:
//   { light: {mean, level}, sharpness, featureCount, motion: {dx, dy, mag, dir}, mesh: {vertices, triangles}, fps,
//     progress (0-100), deskPlane: {pitchDeg, conf} }
// Assumed: hud returns the eight rows in the order of the issue, with keys lux, sharp, feat, motion, mesh, fps, scan, plane,
// and each row's `text` is the whole string ("LUX 142 good"). The minus sign is U+2212, as in the issue.
// Assumed: the module is the global RoomScanView; module.exports is either it or has it as .RoomScanView.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const mod = require('../public/roomscan-view.js');
const V = mod.RoomScanView || mod;

const base = () => ({
  light: { mean: 142.2, level: 'good' }, sharpness: 317.6, featureCount: 214,
  motion: { dx: -2.4, dy: 0.1, mag: 2.44, dir: 'left' }, mesh: { vertices: 180, triangles: 320 },
  fps: 15, progress: 62, deskPlane: { pitchDeg: -2.6, conf: 0.7 },
});
const texts = (s) => V.hud(s).map(r => r.text);

test('hud: the example line for each value, in order', () => {
  assert.deepEqual(texts(base()), ['LUX 142 good', 'SHARP 318', 'FEAT 214', 'MOTION ← 2.4px', 'MESH 180v 320t', 'FPS 15', 'SCAN 62%', 'PLANE −3° 0.7']);
});

test('hud: rows are {key, label, text} with unique keys', () => {
  const rows = V.hud(base());
  assert.deepEqual(rows.map(r => r.key), ['lux', 'sharp', 'feat', 'motion', 'mesh', 'fps', 'scan', 'plane']);
  rows.forEach(r => { assert.equal(typeof r.label, 'string'); assert.ok(r.label.length > 0); assert.equal(typeof r.text, 'string'); });
});

test('hud: light level words and the other motion arrows', () => {
  const lux = (mean, level) => { const s = base(); s.light = { mean, level }; return texts(s)[0]; };
  assert.equal(lux(30, 'dim'), 'LUX 30 dim');
  assert.equal(lux(230.4, 'bright'), 'LUX 230 bright');
  const mot = (dir, mag) => { const s = base(); s.motion = { dx: 0, dy: 0, mag, dir }; return texts(s)[3]; };
  assert.equal(mot('right', 1), 'MOTION → 1.0px');
  assert.equal(mot('up', 3.14), 'MOTION ↑ 3.1px');
  assert.equal(mot('down', 0.8), 'MOTION ↓ 0.8px');
});

test('hud: no motion direction still gives a MOTION row with no arrow', () => {
  const s = base(); s.motion = { dx: 0, dy: 0, mag: 0.2, dir: null };
  const t = texts(s)[3];
  assert.ok(t.startsWith('MOTION'));
  assert.ok(!/[←→↑↓]/.test(t), t);
});

test('hud: numbers round, and a positive pitch has no plus sign or minus sign', () => {
  const s = base();
  s.sharpness = 0.4; s.featureCount = 0; s.progress = 100; s.fps = 14.6; s.mesh = { vertices: 0, triangles: 0 }; s.deskPlane = { pitchDeg: 4.4, conf: 0.25 };
  assert.deepEqual(texts(s), ['LUX 142 good', 'SHARP 0', 'FEAT 0', 'MOTION ← 2.4px', 'MESH 0v 0t', 'FPS 15', 'SCAN 100%', 'PLANE 4° 0.3']);
});

test('hud: shows only real values; a missing deskPlane or mesh does not throw', () => {
  const s = base(); delete s.deskPlane; delete s.mesh;
  assert.doesNotThrow(() => V.hud(s));
  V.hud(s).forEach(r => assert.ok(!/NaN|undefined|null/.test(r.text), r.text));
});

test('typed: reveals cps characters per second, 40 by default', () => {
  assert.equal(V.typed('> sampling light… ok', 0), '');
  assert.equal(V.typed('> sampling light… ok', 25), '>');
  assert.equal(V.typed('> sampling light… ok', 100), '> sa');
  assert.equal(V.typed('abcdef', 150), 'abcdef');
});

test('typed: a custom rate, the whole line when time is up, and nothing for negative time', () => {
  assert.equal(V.typed('abcdefghij', 300, 10), 'abc');
  assert.equal(V.typed('abc', 1e6), 'abc');
  assert.equal(V.typed('abc', -50), '');
  assert.equal(V.typed('', 100), '');
});

test('throttle: the first call is due, then not until 1000/fps ms have passed', () => {
  const t = V.throttle(15);
  assert.equal(t.due(1000), true);
  assert.equal(t.due(1030), false);
  assert.equal(t.due(1066), false);
  assert.equal(t.due(1067), true);
  assert.equal(t.due(1100), false, 'counted from the call that was due');
  assert.equal(t.due(1200), true);
});

test('throttle: 1 fps, and repeated asks at the same time are not due', () => {
  const t = V.throttle(1);
  assert.equal(t.due(0), true);
  assert.equal(t.due(0), false);
  assert.equal(t.due(999), false);
  assert.equal(t.due(1000), true);
});

test('wiring: roomscan-view.js loads before app.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const a = html.indexOf('src="/roomscan-view.js"');
  assert.ok(a > 0 && a < html.indexOf('src="/app.js"'));
});
