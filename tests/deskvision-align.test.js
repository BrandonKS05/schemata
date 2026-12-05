'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const DV = () => {
  const m = require('../public/deskvision');
  return m && typeof m === 'object' && Object.keys(m).length ? m : globalThis.DeskVision;
};
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);

// quads: 4 points in 0..1 desk-picture coordinates
const rect = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const ZONE = rect(0.2, 0.2, 0.6, 0.6);                   // side 0.4
const shifted = (dx, dy) => rect(0.2 + dx, 0.2 + dy, 0.6 + dx, 0.6 + dy);
const input = (t, o = {}) => Object.assign({ t, camera: true, angle: 90, page: ZONE, zone: ZONE, light: { mean: 120, level: 'good' } }, o);
// feed the same input at 100 ms steps from t0 to t1 (inclusive); returns the last state
const run = (al, t0, t1, o = () => ({})) => { for (let t = t0; t <= t1; t += 100) al.update(input(t, o(t))); return al.state(); };
// a fresh aligner that has seen n updates of one input
const after = (n, o = {}, opts) => { const al = DV().createAlign(opts); for (let i = 0; i < n; i++) al.update(input(i * 100, o)); return al.state(); };

// ---- angle ----
test('the default ideal range is 85 to 95: inside it the angle check passes with a good-angle hint', () => {
  for (const a of [85, 88, 90, 95]) {
    const s = after(5, { angle: a });
    assert.equal(s.checks.angle, true, a + '°');
    assert.equal(s.hint, 'Good angle', a + '°');
    assert.equal(s.angleProgress, 1, a + '°');
  }
  for (const a of [84, 96, 70, 120]) assert.equal(after(5, { angle: a }).checks.angle, false, a + '°');
});

test('a custom ideal range is used', () => {
  assert.equal(after(5, { angle: 98 }, { ideal: [80, 100] }).checks.angle, true);
  assert.equal(after(5, { angle: 90 }, { ideal: [100, 110] }).checks.angle, false);
});

test('angle and angleText show the degrees', () => {
  const s = after(3, { angle: 97 });
  assert.equal(s.angle, 97);
  assert.equal(s.angleText, '97°');
  assert.equal(after(3, { angle: 90 }).angleText, '90°');
});

test('too upright or too far back: the hint says which way to tilt', () => {
  assert.match(after(5, { angle: 100 }).hint, /Tilt toward you a little/);   // the screen leans back
  assert.match(after(5, { angle: 120 }).hint, /Tilt toward you a little/);
  assert.match(after(5, { angle: 80 }).hint, /Tilt back a little/);
  assert.match(after(5, { angle: 60 }).hint, /Tilt back a little/);
});

test('angleProgress is 1 inside the range and falls linearly to 0 at 30 degrees outside it', () => {
  for (const [a, p] of [[85, 1], [90, 1], [95, 1], [110, 0.5], [125, 0], [140, 0], [70, 0.5], [55, 0], [30, 0], [97, 1 - 2 / 30], [80, 1 - 5 / 30], [100, 1 - 5 / 30]]) {
    near(after(3, { angle: a }).angleProgress, p, 1e-6, 'angleProgress at ' + a);
  }
  near(after(3, { angle: 105 }, { ideal: [80, 100] }).angleProgress, 1 - 5 / 30, 1e-6, 'with a custom range');
});

test('no lid sensor (angle null): the angle check passes with "Screen angle unavailable"', () => {
  const s = after(5, { angle: null });
  assert.equal(s.checks.angle, true);
  assert.equal(s.hint, 'Screen angle unavailable');
  assert.ok(s.angleProgress >= 0 && s.angleProgress <= 1);
});

test('with no lid sensor the flow still locks', () => {
  const al = DV().createAlign();
  const s = run(al, 0, 2000, () => ({ angle: null }));
  assert.equal(s.locked, true);
});

test('distanceCm is the camera height above the desk: 19.5 cm times the sine of the lid angle', () => {
  // the lid hinge sits on the desk and the camera is 19.5 cm up the screen: height = 19.5 * sin(angle)
  for (const a of [90, 120, 60, 45]) near(after(3, { angle: a }).distanceCm, 19.5 * Math.sin(a * Math.PI / 180), 0.2, 'height at ' + a);
  near(after(3, { angle: 90 }).distanceCm, 19.5, 0.1, 'upright screen');
});

// ---- the paper: smoothed like pageLook ----
test('paper is accepted after 3 hits in a row', () => {
  const al = DV().createAlign();
  al.update(input(0)); assert.equal(al.state().checks.paper, false, '1 hit');
  al.update(input(100)); assert.equal(al.state().checks.paper, false, '2 hits');
  al.update(input(200)); assert.equal(al.state().checks.paper, true, '3 hits');
});

test('a miss resets the hit count: two hits, a miss, and one hit is not enough', () => {
  const al = DV().createAlign();
  al.update(input(0)); al.update(input(100));
  al.update(input(200, { page: null }));
  al.update(input(300));
  assert.equal(al.state().checks.paper, false);
  al.update(input(400)); al.update(input(500));
  assert.equal(al.state().checks.paper, true);
});

test('an accepted paper is dropped only after 6 misses in a row', () => {
  const al = DV().createAlign();
  for (let i = 0; i < 3; i++) al.update(input(i * 100));
  for (let i = 0; i < 5; i++) { al.update(input(300 + i * 100, { page: null })); assert.equal(al.state().checks.paper, true, 'after ' + (i + 1) + ' misses'); }
  al.update(input(800, { page: null }));
  assert.equal(al.state().checks.paper, false, 'after 6 misses');
  // a hit in the middle of the misses starts the count again
  const b = DV().createAlign();
  for (let i = 0; i < 3; i++) b.update(input(i * 100));
  for (let i = 0; i < 5; i++) b.update(input(300 + i * 100, { page: null }));
  b.update(input(800));
  for (let i = 0; i < 5; i++) b.update(input(900 + i * 100, { page: null }));
  assert.equal(b.state().checks.paper, true);
});

test('paper.conf is the share of hits over the last 10 updates', () => {
  const al = DV().createAlign();
  for (let i = 0; i < 4; i++) al.update(input(i * 100));
  for (let i = 4; i < 10; i++) al.update(input(i * 100, { page: null }));
  near(al.state().paper.conf, 0.4, 1e-9, '4 hits in 10');
  for (let i = 10; i < 20; i++) al.update(input(i * 100));
  near(al.state().paper.conf, 1, 1e-9, '10 hits in the last 10');
  for (let i = 20; i < 25; i++) al.update(input(i * 100, { page: null }));
  near(al.state().paper.conf, 0.5, 1e-9, '5 hits in the last 10');
});

// ---- coverage ----
test('coverage is the share of the zone the paper covers', () => {
  const cov = (page) => after(6, { page }).coverage;
  near(cov(ZONE), 1, 1e-9, 'same quad');
  near(cov(rect(0.1, 0.1, 0.7, 0.7)), 1, 1e-9, 'a bigger page covers the zone');
  near(cov(shifted(0.2, 0.2)), 0.25, 1e-9, 'offset by half a side in both directions');
  near(cov(shifted(0.2, 0)), 0.5, 1e-9, 'offset by half a side along x');
  near(cov(shifted(0, -0.1)), 0.75, 1e-9, 'offset by a quarter side');
  near(cov(rect(0.2, 0.2, 0.4, 0.4)), 0.25, 1e-9, 'a quarter of the zone');
  near(cov(shifted(0.6, 0)), 0, 1e-9, 'far apart');
  near(cov(shifted(0.4, 0)), 0, 1e-9, 'touching only');
});

test('coverage does not depend on the order the page corners come in', () => {
  const page = shifted(0.2, 0.2);
  near(after(6, { page: page.slice().reverse() }).coverage, 0.25, 1e-9, 'reversed');
  near(after(6, { page: [page[2], page[3], page[0], page[1]] }).coverage, 0.25, 1e-9, 'rotated');
  near(after(6, { page: shifted(0.2, 0.2), zone: ZONE.slice().reverse() }).coverage, 0.25, 1e-9, 'reversed zone');
});

test('coverage of a tilted quad is the area of the intersection over the area of the zone', () => {
  // a diamond (corners on the zone edges' midpoints) has half the area of the zone and lies inside it
  const diamond = [{ x: 0.4, y: 0.2 }, { x: 0.6, y: 0.4 }, { x: 0.4, y: 0.6 }, { x: 0.2, y: 0.4 }];
  near(after(6, { page: diamond }).coverage, 0.5, 1e-9, 'diamond inside the zone');
});

test('the paper check needs the paper accepted and at least 80% of the zone covered', () => {
  assert.equal(after(6, { page: ZONE }).checks.paper, true);
  assert.equal(after(6, { page: shifted(0.04, 0) }).checks.paper, true, '90% covered');   // 0.36 / 0.40
  assert.equal(after(6, { page: shifted(0.1, 0) }).checks.paper, false, '75% covered');
  assert.equal(after(6, { page: shifted(0.2, 0.2) }).checks.paper, false, '25% covered');
  assert.equal(after(6, { page: null }).checks.paper, false, 'no paper');
});

test('with no paper the hint asks for it to be placed in the outline', () => {
  assert.equal(after(6, { page: null }).hint, 'Place the paper in the outline');
});

// ---- the camera ----
test('the camera check follows the camera flag', () => {
  assert.equal(after(6, { camera: true }).checks.camera, true);
  assert.equal(after(6, { camera: false }).checks.camera, false);
});

// ---- the lock ----
test('everything holding for 1 s locks it; not before', () => {
  const al = DV().createAlign();
  let s = run(al, 0, 1100);   // all checks first true at 200 ms (3rd hit), so 1 s of that is at 1200 ms
  assert.equal(s.locked, false, 'not yet at 1.1 s');
  s = run(al, 1200, 1500);
  assert.equal(s.locked, true);
  assert.ok(s.lockedAt >= 1000 && s.lockedAt <= 1500, 'lockedAt ' + s.lockedAt);
  assert.deepEqual(Object.values(s.checks), [true, true, true]);
});

test('a different stableMs is used', () => {
  const al = DV().createAlign({ stableMs: 300 });
  assert.equal(run(al, 0, 300).locked, false, 'the paper only counts from the 3rd hit at 200 ms');
  assert.equal(run(al, 400, 700).locked, true);
});

test('a flicker of any check before the lock resets the timer', () => {
  const al = DV().createAlign();
  run(al, 0, 600);
  al.update(input(700, { angle: 120 }));      // one bad frame
  assert.equal(al.state().locked, false);
  let s = run(al, 800, 1700);                  // good again from 800 ms: a full second would be 1800 ms
  assert.equal(s.locked, false, 'the earlier stable time does not count');
  s = run(al, 1800, 2100);
  assert.equal(s.locked, true);
  assert.ok(s.lockedAt >= 1700, 'lockedAt ' + s.lockedAt);
});

test('a flicker of the camera resets the timer too', () => {
  const al = DV().createAlign();
  run(al, 0, 900);
  al.update(input(1000, { camera: false }));
  const s = run(al, 1100, 1900);
  assert.equal(s.locked, false);
  assert.equal(run(al, 2000, 2300).locked, true);
});

test('once locked it stays locked, with the same lockedAt, whatever comes next', () => {
  const al = DV().createAlign();
  const locked = run(al, 0, 1600);
  assert.equal(locked.locked, true);
  const at = locked.lockedAt;
  const s = run(al, 1700, 4000, () => ({ camera: false, angle: 150, page: null }));
  assert.equal(s.locked, true);
  assert.equal(s.lockedAt, at);
  assert.equal(s.checks.camera, false, 'the checks themselves still show the truth');
});

test('before the lock, lockedAt is null or missing and locked is false', () => {
  const s = after(3);
  assert.equal(s.locked, false);
  assert.ok(s.lockedAt == null);
});
