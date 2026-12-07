'use strict';
// #448: tests/perf-helper.test.js shows that code over its limit fails, and that needs only a few runs: a function
// 10x over is over on every run. Its over-limit checks ("10x over", "delaunay x10") give budget at most 3 runs and no
// warm-up, so they can't drift back to the default 9 + 2 (which made the file take about 62 s). The at-limit checks
// keep the defaults: those are the ones whose answer depends on the median.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, 'perf-helper.test.js'), 'utf8');

// every budget(...) call: its text up to the closing "})" of its options, and its `what`
function budgetCalls(src) {
  const out = [];
  const re = /budget\(/g;
  let m;
  while ((m = re.exec(src))) {
    let depth = 0, i = m.index + 'budget'.length;
    for (; i < src.length; i++) {
      if (src[i] === '(') depth++;
      else if (src[i] === ')' && --depth === 0) break;
    }
    const text = src.slice(m.index, i + 1);
    const what = (/what:\s*'([^']*)'/.exec(text) || [])[1];
    if (what) out.push({ text, what });
  }
  return out;
}

test('the over-limit checks run budget at most 3 times with no warm-up; the at-limit ones keep the defaults (#448)', () => {
  const calls = budgetCalls(SRC);
  const over = calls.filter((c) => /over|x10/.test(c.what));
  const atLimit = calls.filter((c) => !/over|x10/.test(c.what));
  assert.deepEqual(over.map((c) => c.what).sort(), ['10x over', '10x over, loaded', 'delaunay over a limit 16x under it'].sort(), 'the over-limit checks');
  for (const c of over) {
    const runs = Number((/runs:\s*(\d+)/.exec(c.text) || [])[1]);
    const warm = Number((/warm:\s*(\d+)/.exec(c.text) || [])[1]);
    assert.ok(runs >= 1 && runs <= 3, `${c.what}: runs ${runs || 'default (9)'}, want at most 3`);
    assert.equal(warm, 0, `${c.what}: warm ${Number.isNaN(warm) ? 'default (2)' : warm}, want 0`);
  }
  assert.ok(atLimit.length >= 3, 'the at-limit checks are still there');
  for (const c of atLimit) assert.doesNotMatch(c.text, /runs:|warm:/, `${c.what}: keeps budget's defaults`);
});

// #448 follow-up: "delaunay x10" was never 10x over its 40 ms: delaunay takes about 12 ms, so x10 was about 3x the limit,
// 1.5x the 2x allowance, and on CI (run 47751913819) it passed. Its over-limit check now sets the limit from delaunay's
// own measured time, 16x under it: 8x over the allowance on any runner, and one delaunay a run, so still fast.
test('the delaunay over-limit check sets its limit 16x under delaunay\'s own measured time (#448)', () => {
  const c = budgetCalls(SRC).find((x) => x.what === 'delaunay over a limit 16x under it');
  assert.ok(c, 'the check is there');
  assert.match(c.text, /budget\(\(\) => DV\.delaunay\(pts\), took \/ 16,/, 'one delaunay against a limit of its own time / 16');
  assert.match(SRC, /const took = .*\.(scaledMs|fnMs)/, 'took comes from the passing check\'s measurement');
});
