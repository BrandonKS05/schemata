// The scan-to-desk morph (#152). Based on the branch of PR #162. No DOM, no app: pure functions and the app.js source.
// Assumed interface:
//   deskscene-view.js (module.exports is AlignView, so these are properties of it, as well as globals):
//     AlignView.morph(fromPts, toPts, k) -> new array of {x, y}, one per fromPts entry. k is clamped to 0..1; linear in k (no easing here).
//       k=0 gives fromPts, k=1 gives toPts; from-points beyond toPts.length go to the nearest to-point; no to-points: from stays put.
//       Inputs are not changed.
//     AlignView.mixColor(k) -> a CSS colour, '#rrggbb' or 'rgb(r, g, b)': cyan at k=0 and the app's amber (#E3AE55) at k=1.
//   setupflow.js: SetupFlow.create({ checksOk, reducedMotion, morph: true }): with `morph`, 'scan-done' goes scan -> 'morph', and
//     'morph-done' goes morph -> 'align'. Without it nothing changes (tests/setupflow.test.js stands). With reducedMotion the morph
//     is skipped (scan-done goes straight to align) or is at most 200 ms.
//     SetupFlow.morphMs(reducedMotion) -> the length of the morph in ms: 600..1200 normally, 0..200 with reduced motion.
//     In 'morph': skip works (done, reason 'skip'); start-anyway, enter, align-locked and lock-shown do nothing; morph-done outside
//     'morph' does nothing.
//   app.js (#202): draws the morph through AlignView.morphFrame, no longer morph/mixColor. It runs the flow with morph on, waits SetupFlow.morphMs, dispatches 'morph-done', and then focuses #sfTitle (the heading).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const AlignView = require('../public/deskscene-view.js');
const SetupFlow = require('../public/setupflow.js');
const { morph, mixColor } = AlignView;

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
const P = (x, y) => ({ x, y });

test('morph: k=0 is the from points and k=1 the to points', () => {
  const from = [P(0, 0), P(10, 0), P(5, 8)], to = [P(100, 50), P(110, 50), P(105, 58)];
  assert.deepEqual(morph(from, to, 0), from);
  assert.deepEqual(morph(from, to, 1), to);
});

test('morph: in between each point is on the straight line to its target', () => {
  const r = morph([P(0, 0), P(10, 10)], [P(10, 20), P(30, 10)], 0.5);
  near(r[0].x, 5, 'x0'); near(r[0].y, 10, 'y0'); near(r[1].x, 20, 'x1'); near(r[1].y, 10, 'y1');
  const q = morph([P(0, 0)], [P(8, 4)], 0.25);
  near(q[0].x, 2, 'qx'); near(q[0].y, 1, 'qy');
});

test('morph: k outside 0..1 is clamped', () => {
  const from = [P(0, 0)], to = [P(4, 4)];
  assert.deepEqual(morph(from, to, -3), from);
  assert.deepEqual(morph(from, to, 7), to);
});

test('morph: extra from points collapse to the nearest target', () => {
  const from = [P(0, 0), P(9, 9), P(1, 1), P(10, 10)], to = [P(0, 0), P(10, 10)];
  const end = morph(from, to, 1);
  assert.equal(end.length, from.length);
  assert.deepEqual(end[0], P(0, 0)); assert.deepEqual(end[1], P(10, 10));
  assert.deepEqual(end[2], P(0, 0), 'the extra point near the origin goes to the origin target');
  assert.deepEqual(end[3], P(10, 10));
  assert.deepEqual(morph(from, to, 0), from);
});

test('morph: more targets than points is fine, and empty inputs do not throw', () => {
  assert.equal(morph([P(1, 1)], [P(5, 5), P(6, 6), P(7, 7)], 1).length, 1);
  assert.deepEqual(morph([], [P(1, 1)], 0.5), []);
  assert.deepEqual(morph([P(2, 3)], [], 1), [P(2, 3)]);
  assert.deepEqual(morph([], [], 0.5), []);
});

test('morph: inputs are left alone and every output number is finite', () => {
  const from = [P(0, 0), P(3, 4)], to = [P(9, 9)];
  const a = JSON.stringify(from), b = JSON.stringify(to);
  const r = morph(from, to, 0.3);
  assert.equal(JSON.stringify(from), a); assert.equal(JSON.stringify(to), b);
  r.forEach(p => { assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y)); });
});

const rgb = (c) => {
  let m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  if (m) return [1, 2, 3].map(i => parseInt(m[i], 16));
  m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(c);
  assert.ok(m, 'a colour I can read: ' + c);
  return [1, 2, 3].map(i => Number(m[i]));
};

test('mixColor: cyan at 0, the app\'s amber at 1', () => {
  const [r0, g0, b0] = rgb(mixColor(0)), [r1, g1, b1] = rgb(mixColor(1));
  assert.ok(r0 < 100 && g0 > 180 && b0 > 180, `cyan: ${[r0, g0, b0]}`);
  assert.deepEqual([r1, g1, b1], [0xE3, 0xAE, 0x55], 'amber is #E3AE55');
});

test('mixColor: moves steadily from one to the other and clamps', () => {
  let prev = rgb(mixColor(0));
  for (let k = 0.1; k <= 1.0001; k += 0.1) {
    const c = rgb(mixColor(Math.min(1, k)));
    assert.ok(c[0] >= prev[0] - 1 && c[2] <= prev[2] + 1, `red rises and blue falls: ${prev} -> ${c}`);
    prev = c;
  }
  assert.deepEqual(rgb(mixColor(-1)), rgb(mixColor(0)));
  assert.deepEqual(rgb(mixColor(5)), rgb(mixColor(1)));
});

// ---- the flow ----
const scanned = (opts) => { const f = SetupFlow.create(Object.assign({ checksOk: () => true, morph: true }, opts)); f.dispatch('camera-ok'); f.dispatch('scan-done'); return f; };

test('flow: with morph on, scan-done goes through the morph phase before align', () => {
  const f = scanned();
  assert.equal(f.state().phase, 'morph');
  f.dispatch('morph-done');
  assert.equal(f.state().phase, 'align');
});

test('flow: the morph lasts about 600 to 1200 ms', () => {
  const ms = SetupFlow.morphMs(false);
  assert.ok(ms >= 600 && ms <= 1200, String(ms));
});

test('flow: with reduced motion the morph is skipped or instant', () => {
  assert.ok(SetupFlow.morphMs(true) >= 0 && SetupFlow.morphMs(true) <= 200);
  const f = scanned({ reducedMotion: true });
  assert.ok(['align', 'morph'].includes(f.state().phase));
  if (f.state().phase === 'morph') { f.dispatch('morph-done'); assert.equal(f.state().phase, 'align'); }
});

test('flow: Skip during the morph finishes the set-up with reason skip', () => {
  const f = scanned();
  assert.equal(f.state().phase, 'morph');
  f.dispatch('skip');
  assert.deepEqual([f.state().phase, f.state().reason], ['done', 'skip']);
  f.dispatch('morph-done');
  assert.equal(f.state().phase, 'done', 'a late morph-done changes nothing');
});

test('flow: during the morph start-anyway, Return, lock and lock-shown do nothing', () => {
  const f = scanned();
  ['start-anyway', 'enter', 'align-locked', 'lock-shown'].forEach(e => f.dispatch(e));
  assert.deepEqual([f.state().phase, f.state().reason], ['morph', null]);
});

test('flow: morph-done outside the morph does nothing', () => {
  const f = SetupFlow.create({ checksOk: () => true, morph: true });
  f.dispatch('morph-done');
  assert.equal(f.state().phase, 'scan');
  f.dispatch('scan-done');
  assert.equal(f.state().phase, 'morph');
  f.dispatch('morph-done'); f.dispatch('morph-done');
  assert.equal(f.state().phase, 'align');
});

test('flow: without the morph option the flow is as before (scan-done goes straight to align)', () => {
  const f = SetupFlow.create({ checksOk: () => true });
  f.dispatch('scan-done');
  assert.equal(f.state().phase, 'align');
});

test('flow: the morph path reaches done through lock like the old one', () => {
  const f = scanned();
  f.dispatch('morph-done'); f.dispatch('align-locked'); f.dispatch('lock-shown');
  assert.deepEqual([f.state().phase, f.state().reason], ['done', 'locked']);
});

// ---- app.js wiring, read as text ----
test('app.js runs the morph for SetupFlow.morphMs and then moves focus to the heading', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(/morph:\s*true/.test(app), 'the flow is created with morph on');
  assert.ok(/SetupFlow\.morphMs\(/.test(app), 'the length comes from SetupFlow.morphMs');
  const i = app.indexOf("'morph-done'");
  assert.ok(i >= 0, "app.js dispatches 'morph-done'");
  assert.ok(/sfTitle\.focus\(/.test(app.slice(i, i + 1500)), 'the alignment heading takes focus after the morph');
  assert.ok(/AlignView\.morphFrame\(/.test(app), 'the scan\'s points are drawn through AlignView.morphFrame (#202)');
});

test('app.js draws no console errors of its own on the morph path', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const i = app.indexOf("'morph-done'");
  assert.ok(i >= 0);
  assert.ok(!/console\.error\(/.test(app.slice(Math.max(0, i - 1500), i + 1500)));
});
