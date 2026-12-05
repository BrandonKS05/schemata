'use strict';

// Room Scan case from the review of #159 (core's tests; test-writer's are in tests/deskvision-scan.test.js):
// a direction match that breaks mid-step must not pull the progress back.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const DV = require('../public/deskvision');

const quiet = { dir: null, dx: 0, dy: 0, mag: 0 };
const moving = (dir) => ({ dir, dx: 2, dy: 0, mag: 2 });
const input = (t, motion) => ({ t, motion, light: { mean: 120, level: 'good' }, sharpness: 80, featureCount: 150, mesh: { vertices: [], triangles: [], coverage: 0.3 } });

test('progress and stepProgress never go back when a match breaks mid-step', () => {
  const scan = DV.createScan();
  let p = 0, sp = 0, step = scan.state().step;
  // match the step from the start, break it at 500 ms, match again at 800 ms, break at 1100 ms, and so on
  for (let t = 0; t <= 9000; t += 50) {
    const on = Math.floor(t / 300) % 2 === 0;
    scan.update(input(t, on ? moving(scan.state().step) : quiet));
    const s = scan.state();
    assert.ok(s.progress >= p, `progress ${s.progress} after ${p} at ${t} ms`);
    if (s.step === step) assert.ok(s.stepProgress >= sp, `stepProgress ${s.stepProgress} after ${sp} at ${t} ms`);
    p = s.progress; sp = s.stepProgress; step = s.step;
  }
  assert.equal(p, 100);
});

test('the review case: matching then dropping in the first step keeps the bar where it was', () => {
  const scan = DV.createScan();
  for (let t = 0; t <= 300; t += 50) scan.update(input(t, moving('left')));
  const before = scan.state().progress;
  scan.update(input(350, quiet));
  assert.ok(scan.state().progress >= before, `${scan.state().progress} after ${before}`);
});
