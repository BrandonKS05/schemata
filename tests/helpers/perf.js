'use strict';
// Timing checks that survive a busy machine (#340, after #166).
//
// A wall-clock time on a shared machine measures the machine as much as the code: when several `npm test` runs share
// the CPUs, every sample is slow, and a median of slow samples is still slow (#166's median of 9 read 10x the limit
// with 4 npm test runs in parallel). So `budget` times the code against a fixed reference workload run in between its
// samples. Load slows both, and their ratio stays about the same. The ratio times REF_MS (what the reference takes on
// the machine the limits were set on) is the code's time on that machine, and that is what is compared with the limit.
// A machine that is simply slower (a CI runner) is slower at both, too.
// Each run of the code is paired with the reference runs just before and just after it, which see the same moment's
// load; the median of those per-run ratios is used. (Medians or minimums of each side taken separately come from
// different moments, and under heavy load they can be far apart.)
//
// SCHEMATA_PERF=1: the old strict check, the plain median wall-clock time against the limit itself.
// SCHEMATA_PERF_LOG=1: print each measurement to stderr.
const assert = require('node:assert/strict');

const STRICT = process.env.SCHEMATA_PERF === '1';
const LOG = process.env.SCHEMATA_PERF_LOG === '1';
// The reference workload's median on the machine the limits were set on (an Apple-silicon Mac, idle): set from
// `node tests/helpers/perf.js calibrate`. A different machine does not need a different value: only the ratio matters.
const REF_MS = 1.2;
// Load still moves the ratio a little: memory-bound code suffers more from a busy machine than the reference does.
// The allowance above the limit by default; measured with 4 npm test runs in parallel (see #340).
const SLACK = 2;

const now = () => process.hrtime.bigint();
const ms = (t0) => Number(process.hrtime.bigint() - t0) / 1e6;
const median = (xs) => { const s = xs.slice().sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

// The reference: image-like work (a box blur over a 320x240 frame and an integer hash), the same kind of memory and
// arithmetic as the code it is compared with, fixed in size.
const REF_W = 320, REF_H = 240;
const refSrc = new Float32Array(REF_W * REF_H).map((_, i) => (Math.imul(i, 2654435761) >>> 24));
const refDst = new Float32Array(REF_W * REF_H);
let refSink = 0;
function ref() {
  for (let pass = 0; pass < 6; pass++) {
    for (let y = 0; y < REF_H; y++) {
      const row = y * REF_W;
      let acc = refSrc[row] * 3 + refSrc[row + 1] + refSrc[row + 2];
      for (let x = 0; x < REF_W; x++) {
        refDst[row + x] = acc / 5;
        acc += refSrc[row + Math.min(x + 3, REF_W - 1)] - refSrc[row + Math.max(x - 2, 0)];
      }
    }
  }
  let h = 0;
  for (let i = 0; i < REF_W * REF_H; i++) h = Math.imul(h ^ (refDst[i] | 0), 16777619);
  refSink ^= h;
}

// Runs the reference, fn, the reference, fn, ... after a warm-up, so each fn run sits between two reference runs. The
// reference is repeated to take about as long as fn, so a slow moment for one is a slow moment for the other.
function measure(fn, { runs = 9, warm = 2 } = {}) {
  for (let i = 0; i < warm; i++) { fn(); ref(); }
  let t0 = now(); fn(); const guess = ms(t0);
  t0 = now(); ref(); const refGuess = Math.max(ms(t0), 0.01);
  const reps = Math.max(1, Math.min(200, Math.round(guess / refGuess)));
  const refRun = () => { const t = now(); for (let k = 0; k < reps; k++) ref(); return ms(t) / reps; };
  const fnTimes = [], refTimes = [], ratios = [];
  let before = refRun();
  for (let i = 0; i < runs; i++) {
    t0 = now(); fn(); const f = ms(t0);
    const after = refRun();
    fnTimes.push(f); refTimes.push(after); ratios.push(f / ((before + after) / 2));
    before = after;
  }
  const fnMs = median(fnTimes), refMs = median(refTimes);
  return { fnMs, refMs, fnMedian: fnMs, refMedian: refMs, ratio: median(ratios), scaledMs: median(ratios) * REF_MS };
}

// Asserts that fn takes at most limitMs on the reference machine (with SLACK by default; the plain wall-clock median
// against limitMs itself with SCHEMATA_PERF=1). Returns the measurement.
function budget(fn, limitMs, { runs = 9, warm = 2, what = 'it' } = {}) {
  const m = measure(fn, { runs, warm });
  const allowed = STRICT ? limitMs : limitMs * SLACK;
  const got = STRICT ? m.fnMs : m.scaledMs;   // strict: #166's plain wall-clock median
  if (LOG) process.stderr.write(`perf ${what}: ${m.fnMs.toFixed(2)} ms wall, reference ${m.refMs.toFixed(2)} ms -> ${m.scaledMs.toFixed(2)} ms on the reference machine (limit ${limitMs}, allowed ${allowed}; median ratio ${m.ratio.toFixed(3)})\n`);
  assert.ok(got <= allowed, `${what}: ${got.toFixed(1)} ms > ${allowed} ms (${STRICT ? 'strict: wall-clock median' :
    `median ${m.fnMs.toFixed(1)} ms wall against a reference of ${m.refMs.toFixed(2)} ms, ${REF_MS} ms on the reference machine; limit ${limitMs} ms x ${SLACK}`})`);
  return m;
}

// A stopwatch for a hard stop (not a measurement): elapsed() returns a function giving the ms since it was called.
const elapsed = () => { const t0 = now(); return () => ms(t0); };

module.exports = { budget, elapsed, measure, median, ref, REF_MS, SLACK, STRICT };

if (require.main === module && process.argv[2] === 'calibrate') {
  for (let i = 0; i < 20; i++) ref();
  const t = [];
  for (let i = 0; i < 101; i++) { const t0 = now(); ref(); t.push(ms(t0)); }
  t.sort((a, b) => a - b);
  console.log(`reference: min ${t[0].toFixed(3)} ms, median ${t[50].toFixed(3)} ms, p90 ${t[90].toFixed(3)} ms (REF_MS is ${REF_MS})`);
}
