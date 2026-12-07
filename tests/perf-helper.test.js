'use strict';
// #340: the shared timing helper. Under load a function within its limit still passes, and a function 10x over still
// fails; the timing tests use the helper instead of their own wall-clock copies.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const perf = () => require('./helpers/perf');
// A function that costs `k` reference workloads: on the reference machine it takes k x REF_MS.
const costs = (k) => () => { for (let i = 0; i < k; i++) perf().ref(); };
// n busy processes for the duration of fn: the load of other npm test runs on the same machine.
async function underLoad(n, fn) {
  const kids = Array.from({ length: n }, () => spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore' }));
  await new Promise((r) => setTimeout(r, 200));
  try { return fn(); } finally { for (const k of kids) k.kill('SIGKILL'); }
}

test('a function at its limit passes, and one 10x over its limit fails (#340)', () => {
  const { budget, REF_MS } = perf();
  const limit = 10 * REF_MS;
  budget(costs(10), limit, { what: 'at the limit' });
  assert.throws(() => budget(costs(100), limit, { what: '10x over', runs: 3, warm: 0 }), /10x over: .* ms > /);
});

test('under the load of 4 busy processes the same two answers hold (#340)', async () => {
  const { budget, REF_MS } = perf();
  const limit = 10 * REF_MS;
  await underLoad(4, () => {
    budget(costs(10), limit, { what: 'at the limit, loaded' });
    assert.throws(() => budget(costs(100), limit, { what: '10x over, loaded', runs: 3, warm: 0 }), /10x over, loaded/);
  });
});

test('a real limit: delaunay passes its 40 ms, and fails a limit 16x under its own time (#340, #448)', () => {
  const { budget, STRICT } = perf();
  const m = require('../public/deskvision');
  const DV = m && typeof m === 'object' && Object.keys(m).length ? m : globalThis.DeskVision;
  let s = 5 >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const pts = Array.from({ length: 600 }, () => ({ x: r() * 320, y: r() * 240 }));
  const at = budget(() => DV.delaunay(pts), 40, { what: 'delaunay' });
  // delaunay takes about 12 ms, so "x10 against 40 ms" was only 1.5x over the 2x allowance and could pass (#448, CI run
  // 47751913819). A limit 16x under its own measured time is 8x over the allowance on any runner.
  const took = STRICT ? at.fnMs : at.scaledMs;
  assert.throws(() => budget(() => DV.delaunay(pts), took / 16, { what: 'delaunay over a limit 16x under it', runs: 3, warm: 0 }), /delaunay over a limit 16x under it/);
});

test('the timing tests use the shared helper, not their own wall-clock copies (#340)', () => {
  for (const f of ['deskvision-mesh', 'deskvision-flow', 'deskvision-metrics', 'streamtaps-incremental', 'extract-json-review']) {
    const s = fs.readFileSync(path.join(__dirname, f + '.test.js'), 'utf8');
    assert.match(s, /require\('\.\/helpers\/perf'\)/, f);
    assert.doesNotMatch(s, /const within = |hrtime|Date\.now\(\)/, f + ' still times itself');
  }
});
