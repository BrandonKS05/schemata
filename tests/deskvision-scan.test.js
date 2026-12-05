'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const DV = () => {
  const m = require('../public/deskvision');
  return m && typeof m === 'object' && Object.keys(m).length ? m : globalThis.DeskVision;
};
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} is not within ${tol} of ${b}`);

const done = (st) => st.completed.map(({ step, timedOut }) => ({ step, timedOut }));
const FRAME = 1000 / 15;   // 15 fps
const quiet = { dir: null, dx: 0, dy: 0, mag: 0 };
const moving = (dir) => ({ dir, dx: 2, dy: 0, mag: 2 });
// one scripted input; fields not given are sensible defaults
const input = (t, o = {}) => Object.assign({ t, motion: quiet, light: { mean: 120, level: 'good' }, sharpness: 80, featureCount: 150, mesh: { vertices: [], triangles: [], coverage: 0.3 } }, o);

// Drive a scan at 15 fps on a fake clock. `motionFor(state, t)` gives the motion for that frame; returns { scan, t, ticks }.
const drive = (scan, motionFor, maxMs = 20000, extra = () => ({})) => {
  let t = 0, n = 0;
  for (; t <= maxMs; t += FRAME, n++) {
    const st = scan.state();
    scan.update(input(Math.round(t), Object.assign({ motion: motionFor(st, t) }, extra(st, t))));
    if (scan.state().step === 'done') break;
  }
  return { t: Math.round(t), ticks: n };
};

test('a new scan starts on the first step with nothing done', () => {
  const s = DV().createScan().state();
  assert.equal(s.step, 'left');
  assert.equal(s.progress, 0);
  assert.equal(s.stepProgress, 0);
  assert.deepEqual(s.completed, []);
  assert.ok(Array.isArray(s.status) && s.status.length <= 4);
  assert.ok(s.deskPlane && 'pitchDeg' in s.deskPlane && 'conf' in s.deskPlane);
});

test('the steps are left, right, up, down by default, and the option changes them', () => {
  const a = DV().createScan();
  drive(a, (st) => moving(st.step));
  assert.deepEqual(a.state().completed.map(c => c.step), ['left', 'right', 'up', 'down']);
  const b = DV().createScan({ steps: ['up', 'down'] });
  assert.equal(b.state().step, 'up');
  drive(b, (st) => moving(st.step));
  assert.deepEqual(b.state().completed.map(c => c.step), ['up', 'down']);
  assert.equal(b.state().step, 'done');
});

test('matching motion at 15 fps finishes all four steps in between 4.8 s and 10 s, none timed out', () => {
  const scan = DV().createScan();
  const { t } = drive(scan, (st) => moving(st.step));
  const s = scan.state();
  assert.equal(s.step, 'done');
  assert.ok(t >= 4 * 1200 - 100, 'not before 4 x minStepMs: ' + t);
  assert.ok(t < 10000, 'under 10 s: ' + t);
  assert.equal(s.completed.length, 4);
  s.completed.forEach(c => assert.equal(c.timedOut, false, c.step));
  assert.equal(s.progress, 100);
});

test('a step does not complete before minStepMs even when the motion matches from the start', () => {
  const scan = DV().createScan();
  for (let t = 0; t <= 1000; t += 100) scan.update(input(t, { motion: moving('left') }));
  assert.equal(scan.state().step, 'left', 'still on the first step at 1.0 s');
  assert.deepEqual(scan.state().completed, []);
  for (let t = 1100; t <= 1700; t += 100) scan.update(input(t, { motion: moving('left') }));
  assert.equal(scan.state().step, 'right', 'moved on soon after 1.2 s');
  assert.deepEqual(done(scan.state()), [{ step: 'left', timedOut: false }]);
});

test('motion in the wrong direction does not complete a step; it times out at 2 s', () => {
  const scan = DV().createScan();
  for (let t = 0; t <= 1900; t += 100) scan.update(input(t, { motion: moving('right') }));
  assert.equal(scan.state().step, 'left', 'wrong way, not done yet');
  for (let t = 2000; t <= 2300; t += 100) scan.update(input(t, { motion: moving('right') }));
  assert.equal(scan.state().step, 'right');
  assert.deepEqual(done(scan.state()), [{ step: 'left', timedOut: true }]);
});

test('motion that is not held for holdMs in a row does not complete the step (a flicker resets the hold)', () => {
  // after minStepMs, 200 ms of match then a gap of 100 ms, over and over: never 300 ms in a row
  const s2 = DV().createScan();
  for (let t = 0; t <= 1900; t += 100) s2.update(input(t, { motion: t >= 1200 && (t / 100) % 3 !== 0 ? moving('left') : quiet }));
  assert.equal(s2.state().step, 'left', 'matches of 200 ms with a gap never hold 300 ms');
  s2.update(input(2000)); s2.update(input(2100));
  assert.deepEqual(done(s2.state()), [{ step: 'left', timedOut: true }]);
});

test('inputs with no motion at all finish by the four timeouts, all timed out', () => {
  const scan = DV().createScan();
  const { t } = drive(scan, () => quiet);
  const s = scan.state();
  assert.equal(s.step, 'done');
  assert.ok(t >= 4 * 2000 - 100 && t <= 4 * 2000 + 400, 'about 8 s: ' + t);
  assert.equal(s.completed.length, 4);
  s.completed.forEach(c => assert.equal(c.timedOut, true, c.step));
  assert.equal(s.progress, 100);
});

test('the timeouts and holds can be changed', () => {
  const scan = DV().createScan({ steps: ['left'], stepTimeoutMs: 500, holdMs: 100, minStepMs: 200 });
  for (let t = 0; t <= 600; t += 50) scan.update(input(t));
  assert.equal(scan.state().step, 'done');
  assert.deepEqual(done(scan.state()), [{ step: 'left', timedOut: true }]);
  const quick = DV().createScan({ steps: ['left'], stepTimeoutMs: 5000, holdMs: 100, minStepMs: 200 });
  for (let t = 0; t <= 400; t += 50) quick.update(input(t, { motion: moving('left') }));
  assert.deepEqual(done(quick.state()), [{ step: 'left', timedOut: false }]);
});

test('progress runs from 0 to 100 and never goes backwards; stepProgress stays within 0..1', () => {
  const scan = DV().createScan();
  let last = 0;
  for (let t = 0; t <= 9000; t += FRAME) {
    scan.update(input(Math.round(t)));
    const s = scan.state();
    assert.ok(s.progress >= last, `progress ${s.progress} after ${last}`);
    assert.ok(s.progress >= 0 && s.progress <= 100);
    assert.ok(s.stepProgress >= 0 && s.stepProgress <= 1);
    last = s.progress;
  }
  assert.equal(last, 100);
  // halfway through the first step of four, overall progress is below 25
  const half = DV().createScan();
  for (let t = 0; t <= 1000; t += 100) half.update(input(t));
  assert.ok(half.state().progress < 25 && half.state().progress > 0);
  assert.ok(half.state().stepProgress > 0.2 && half.state().stepProgress < 1);
});

test('once done the scan stays done, whatever comes in', () => {
  const scan = DV().createScan();
  drive(scan, () => quiet);
  const before = JSON.stringify(scan.state().completed);
  for (let t = 9000; t < 10000; t += 100) scan.update(input(t, { motion: moving('up') }));
  assert.equal(scan.state().step, 'done');
  assert.equal(JSON.stringify(scan.state().completed), before);
});

test('status keeps at most four lines, each added once when its fact first appears', () => {
  const scan = DV().createScan();
  for (let i = 0; i < 40; i++) scan.update(input(i * 66, { featureCount: 214, mesh: { vertices: [], triangles: [], coverage: 0.62 } }));
  const s = scan.state().status;
  assert.ok(s.length >= 1 && s.length <= 4, JSON.stringify(s));
  assert.equal(new Set(s).size, s.length, 'no repeated line');
  assert.ok(s.some(x => /tracking 214 features/.test(x)), JSON.stringify(s));
  assert.ok(s.some(x => /light/.test(x)), JSON.stringify(s));
  assert.ok(s.some(x => /mesh/.test(x) && /62%/.test(x)), JSON.stringify(s));
  s.forEach(x => assert.match(x, /^> /));
});

test('status reports a change of a meaningful size, and holds only the four most recent lines', () => {
  const scan = DV().createScan();
  const seen = [];
  for (let i = 0; i < 90; i++) {
    scan.update(input(i * 66, { featureCount: 50 + i * 4, mesh: { vertices: [], triangles: [], coverage: Math.min(1, i / 60) } }));
    const s = scan.state().status;
    assert.ok(s.length <= 4);
    for (const line of s) if (!seen.includes(line)) seen.push(line);
  }
  assert.ok(seen.length > 4, 'new lines came as the numbers moved: ' + seen.length);
  assert.ok(seen.length < 60, 'but not one for every frame: ' + seen.length);
  scan.state().status.forEach(x => assert.ok(seen.includes(x)));
  assert.ok(scan.state().status.includes(seen[seen.length - 1]), 'the newest line is kept');
});

test('dim light is reported in the status lines', () => {
  const scan = DV().createScan();
  scan.update(input(0, { light: { mean: 20, level: 'dim' } }));
  assert.ok(scan.state().status.some(x => /light/.test(x)));
});

test('deskPlane takes its pitch from the lid angle: lidDeg - 90', () => {
  for (const [lid, pitch] of [[90, 0], [100, 10], [75, -15], [120, 30]]) {
    const scan = DV().createScan();
    scan.update(input(0, { lidDeg: lid }));
    near(scan.state().deskPlane.pitchDeg, pitch, 1e-9, 'pitch for lid ' + lid);
  }
});

test('deskPlane conf is within 0..1, and at most 0.3 without a lid angle however good the rest is', () => {
  const scan = DV().createScan();
  for (let i = 0; i < 60; i++) scan.update(input(i * 66, { featureCount: 300, mesh: { vertices: [], triangles: [], coverage: 0.9 } }));
  const c = scan.state().deskPlane.conf;
  assert.ok(c >= 0 && c <= 0.3, 'conf without lidDeg: ' + c);
  const withLid = DV().createScan();
  for (let i = 0; i < 60; i++) withLid.update(input(i * 66, { lidDeg: 95, featureCount: 300 }));
  const c2 = withLid.state().deskPlane.conf;
  assert.ok(c2 >= 0 && c2 <= 1, 'conf with lidDeg: ' + c2);
});
