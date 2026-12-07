// #408: timing tests that a busy machine can't fail, and flaky tests made visible.
//   - Guard: a test times code only through tests/helpers/perf.js (budget, measure, elapsed). Outside it, no test file
//     reads hrtime, and an elapsed Date.now()/performance.now() appears only as a polling wait's deadline: a loop's
//     condition (`while (Date.now() - t < ms)`, `for (...; Date.now() - t < ms; ...)`), or an `if` that leaves the wait
//     with `return` or `break`. Anything else on elapsed time is a budget: an assert, a comparison that counts, and an
//     `if (elapsed > ms) throw` too, even one whose message says "never showed". A wait that should fail when its
//     deadline passes puts the deadline in the loop's condition and throws after the loop, or reads perf.js's
//     elapsed() stopwatch, so the guard never has to tell a timeout message from a budget.
//   - npm test writes a JSON report (scripts/test-report.js, a node --test reporter): the slowest 20 tests and every
//     failure, each with file, name and duration. The Tests workflow uploads it for 14 days.
//   - scripts/flaky.js (read-only, gh run list/view): tests that failed on one run and passed on a re-run of the same
//     commit, from the last 30 Tests runs.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? (e.name === 'fixtures' ? [] : files(path.join(dir, e.name))) : /\.(c|m)?js$/.test(e.name) ? [path.join(dir, e.name)] : []);

// the lines of a file that time code by hand
function rawTiming(src) {
  const hits = [];
  src.split('\n').forEach((line, i) => {
    // code only: string literals and (roughly) regex literals out, then the comment
    const code = line.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""').replace(/([(,=:!&|?]\s*)\/(?:\\.|[^/\n])+\/[gimsuy]*/g, '$1/x/').replace(/\/\/.*$/, '');
    // the polling deadlines taken out (a loop's condition; an if that leaves with return or break), whatever is left
    // on elapsed time is a budget
    const NOW = '(?:Date\\.now\\(\\)|performance\\.now\\(\\))\\s*-\\s*[\\w$.]+';
    const deadlines = new RegExp([
      `\\bwhile\\s*\\(\\s*${NOW}\\s*<=?\\s*[\\w$.]+\\s*\\)`,
      `;\\s*${NOW}\\s*<=?\\s*[\\w$.]+\\s*;`,
      `\\bif\\s*\\(\\s*${NOW}\\s*>=?\\s*[\\w$.]+\\s*\\)\\s*(?:\\{\\s*)?(?:return|break)\\b`,
    ].join('|'), 'g');
    const left = code.replace(deadlines, ' ');
    if (/\bhrtime\b/.test(code)) hits.push(i + 1);
    else if (/(Date\.now\(\)|performance\.now\(\))\s*-\s*[A-Za-z_$][\w$.]*/.test(left)) hits.push(i + 1);
  });
  return hits;
}

test('the guard\'s rule: hrtime and elapsed times outside a polling loop are raw timing; a deadline loop is not (#408)', () => {
  assert.deepEqual(rawTiming('const t = process.hrtime.bigint(); f(); const d = Number(process.hrtime.bigint() - t);'), [1]);
  assert.deepEqual(rawTiming('const t0 = Date.now(); f(); assert.ok(Date.now() - t0 < 50);'), [1]);
  assert.deepEqual(rawTiming('const t = performance.now(); f(); const ms = performance.now() - t;'), [1]);
  assert.deepEqual(rawTiming('async function until(fn, ms) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; } }'), []);
  assert.deepEqual(rawTiming('const old = new Date(Date.now() - 3600e3);'), [], 'a timestamp in the past is not a measurement');
  assert.deepEqual(rawTiming('// Date.now() - t0 in a comment'), []);
  assert.deepEqual(rawTiming('async function until(fn, ms) { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) return false; await wait(50); } }'), [],
    'a deadline that gives up is not a measurement');
  assert.deepEqual(rawTiming("assert.doesNotMatch(s, /const within = |hrtime|Date\\.now\\(\\)/, 'still times itself');"), [], 'a pattern that looks for timing is not timing');
  assert.deepEqual(rawTiming("rawTiming('const t = process.hrtime.bigint();')"), [], 'nor is a string');
  assert.deepEqual(rawTiming('if (Date.now() - t0 > 50) slow++;'), [1], 'a comparison that counts is');
  // #423 round 1: a throw on elapsed time is a budget
  assert.deepEqual(rawTiming("if (Date.now() - t > 50) throw new Error('slow');"), [1], 'a throw on elapsed time is a budget');
  assert.deepEqual(rawTiming('assert(Date.now() - t < 50);'), [1], 'so is an assert');
  assert.deepEqual(rawTiming('if (performance.now() - t > budget) throw new Error(budget);'), [1], 'with performance.now() too');
  assert.deepEqual(rawTiming("while (Date.now() - t0 < 5000) { if (seen()) break; await wait(50); }"), [], 'a while-loop poll with a deadline is not');
  assert.deepEqual(rawTiming("for (const t0 = Date.now(); Date.now() - t0 < 20000; await wait(150)) { if (ok()) return; }"), [], 'nor a for-loop poll');
  // a poll that gives up with a "never showed" error: the deadline in the loop's condition and the throw after it is
  // a timeout; the throw on elapsed time itself is a budget, whatever its message (see the header)
  assert.deepEqual(rawTiming("for (const t0 = Date.now(); Date.now() - t0 < 20000; await wait(150)) { if (ok()) return; }\nthrow new Error('never showed');"), []);
  assert.deepEqual(rawTiming("while (!ok()) { if (Date.now() - t0 > 20000) throw new Error('never showed'); await wait(150); }"), [1]);
  assert.deepEqual(rawTiming('while (Date.now() - t < ms) { } assert.ok(Date.now() - t0 < 50);'), [1], 'a deadline beside a budget hides nothing');
});

test('no test times code by hand: only through tests/helpers/perf.js (#408)', () => {
  const hits = files(path.join(ROOT, 'tests'))
    .filter((f) => path.relative(ROOT, f) !== path.join('tests', 'helpers', 'perf.js'))
    .flatMap((f) => rawTiming(fs.readFileSync(f, 'utf8')).map((n) => `${path.relative(ROOT, f)}:${n}`));
  assert.deepEqual(hits, []);
});

// ---- the report
// a nested node --test that inherits NODE_TEST_CONTEXT reports to this run instead of to its own reporters
const noTestContext = () => { const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; return env; };
function runWithReport(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-report-'));
  try {
    fs.writeFileSync(path.join(dir, 'sample.test.js'), body);
    const out = path.join(dir, 'report.json');
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=' + path.join(ROOT, 'scripts', 'test-report.js'), '--test-reporter-destination=' + out,
      path.join(dir, 'sample.test.js')], { encoding: 'utf8', cwd: dir, env: noTestContext() });
    return { status: r.status, report: JSON.parse(fs.readFileSync(out, 'utf8')) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('the report: the slowest tests and every failure, with file, name and duration (#408)', { timeout: 60000 }, () => {
  const { status, report } = runWithReport(`const { test } = require('node:test'); const assert = require('node:assert');
test('quick', () => {});
test('slow', async () => { await new Promise((r) => setTimeout(r, 300)); });
test('broken', () => { assert.equal(1, 2); });
`);
  assert.equal(status, 1);
  assert.ok(Array.isArray(report.slowest) && Array.isArray(report.failures));
  assert.equal(report.slowest[0].name, 'slow');
  assert.ok(report.slowest[0].ms >= 250, JSON.stringify(report.slowest[0]));
  assert.match(report.slowest[0].file, /sample\.test\.js$/);
  assert.equal(report.failures.length, 1);
  assert.equal(report.failures[0].name, 'broken');
  assert.match(report.failures[0].file, /sample\.test\.js$/);
  assert.equal(typeof report.failures[0].ms, 'number');
  assert.match(report.failures[0].error, /1 !?==? 2|equal/, "the assertion's message");
  assert.equal(report.counts.pass, 2);
  assert.equal(report.counts.fail, 1);
});

test('the report keeps at most the 20 slowest (#408)', () => {
  const { summarize } = require(path.join(ROOT, 'scripts', 'test-report.js'));
  const events = Array.from({ length: 30 }, (_, i) => ({ type: 'test:pass', data: { name: 't' + i, file: '/x.test.js', nesting: 0, details: { duration_ms: i } } }));
  events.push({ type: 'test:pass', data: { name: 'a suite', file: '/x.test.js', nesting: 0, details: { duration_ms: 999, type: 'suite' } } });
  const r = summarize(events);
  assert.equal(r.slowest.length, 20);
  assert.equal(r.slowest[0].name, 't29');
  assert.ok(!r.slowest.some((t) => t.name === 'a suite'), 'suites are not tests');
});

test('npm test writes the report, and the Tests workflow uploads it for 14 days (#408)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'test.js'), 'utf8');
  assert.match(src, /--test-reporter=spec/);
  assert.match(src, /test-report\.js/);
  assert.match(src, /SCHEMATA_TEST_REPORT/);
  const wf = yaml.load(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'tests.yml'), 'utf8'));
  const steps = Object.values(wf.jobs).flatMap((j) => j.steps);
  const run = steps.find((s) => /npm test/.test(s.run || ''));
  assert.ok(run && run.env && run.env.SCHEMATA_TEST_REPORT, 'npm test is told where to write it');
  const up = steps.find((s) => /^actions\/upload-artifact@/.test(s.uses || '') && s.with && /^test-report/.test(s.with.name));   // test-report-<shard> since #471
  assert.ok(up, 'a test-report artifact');
  assert.match(String(up.if), /always\(\)/);
  assert.equal(up.with['retention-days'], 14);
});

// ---- flaky.js
test('flaky: failures in a run, read from its log (#408)', () => {
  const { failedFromLog } = require(path.join(ROOT, 'scripts', 'flaky.js'));
  const log = [
    'npm-test\tRun npm test\t2026-12-06T10:00:00.0Z ✔ a fine test (3.2ms)',
    'npm-test\tRun npm test\t2026-12-06T10:00:01.0Z ✖ each is quick (#352) (812.5ms)',
    'npm-test\tRun npm test\t2026-12-06T10:00:02.0Z ✖ failing tests:',
    'npm-test\tRun npm test\t2026-12-06T10:00:03.0Z ✖ each is quick (#352) (812.5ms)',
    'npm-test\tRun npm test\t2026-12-06T10:00:04.0Z   ✖ a nested one (1ms)',
  ].join('\n');
  assert.deepEqual(failedFromLog(log), ['each is quick (#352)', 'a nested one']);
});

test('flaky: a test that failed on one attempt and passed on a later run of the same commit (#408)', () => {
  const { flakes } = require(path.join(ROOT, 'scripts', 'flaky.js'));
  // attempts: [{ run, attempt, sha, conclusion, failed: [names] }]
  const attempts = [
    { run: 1, attempt: 1, sha: 'aaa', branch: 'issue-1', conclusion: 'failure', failed: ['each is quick (#352)'] },
    { run: 1, attempt: 2, sha: 'aaa', branch: 'issue-1', conclusion: 'success', failed: [] },
    { run: 2, attempt: 1, sha: 'bbb', branch: 'main', conclusion: 'failure', failed: ['really broken'] },   // never passed
    { run: 3, attempt: 1, sha: 'ccc', branch: 'issue-2', conclusion: 'failure', failed: ['firstSentence (#368)'] },
    { run: 4, attempt: 1, sha: 'ccc', branch: 'issue-2', conclusion: 'success', failed: [] },               // another run, same commit
  ];
  const f = flakes(attempts);
  assert.deepEqual(f.map((x) => x.test).sort(), ['each is quick (#352)', 'firstSentence (#368)']);
  const q = f.find((x) => x.test === 'each is quick (#352)');
  assert.deepEqual({ sha: q.sha, failedIn: q.failedIn, passedIn: q.passedIn }, { sha: 'aaa', failedIn: ['1#1'], passedIn: ['1#2'] });
});

test('flaky.js reads only: gh run list and gh run view / gh api GETs, no writes (#408)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'flaky.js'), 'utf8');
  assert.match(src, /'run', 'list'/);
  assert.match(src, /'run', 'view'/);
  assert.doesNotMatch(src, /agent-gh|'(create|edit|delete|rerun|cancel|merge|comment|upload)'|--method|-X\b|'POST'|'PATCH'|'DELETE'/);
  assert.match(src, /-L', '30'|limit = 30|LIMIT = 30/);
});
