// #261: a hang fails fast and says where. Every CI job has its own timeout-minutes (GitHub's default is 6 hours), and
// the test runner gives each test a timeout, so a stuck test fails by name instead of the whole run being killed.
// The workflows are read by indentation (jobs: at column 0, each job at 2 spaces, its keys at 4): js-yaml is not a
// direct dependency.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const WF = path.join(ROOT, '.github', 'workflows');

// { jobId: [lines of that job] } for one workflow file
function jobs(text) {
  const out = {};
  let inJobs = false, cur = null;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) { inJobs = /^jobs:\s*(#.*)?$/.test(line); cur = null; continue; }
    if (!inJobs) continue;
    const m = /^  ([A-Za-z0-9_-]+):\s*(#.*)?$/.exec(line);
    if (m) { cur = m[1]; out[cur] = []; continue; }
    if (cur) out[cur].push(line);
  }
  return out;
}

test('the job reader finds jobs and their own keys, not nested ones (#261)', () => {
  const j = jobs('on:\n  push:\njobs:\n  a:\n    runs-on: x\n    timeout-minutes: 5\n  b:\n    steps:\n      - run: echo\n        timeout-minutes: 3\nenv:\n  c: 1\n');
  assert.deepEqual(Object.keys(j), ['a', 'b']);
  const has = (l) => l.some((x) => /^    timeout-minutes:\s*\d+\s*(#.*)?$/.test(x));
  assert.equal(has(j.a), true);
  assert.equal(has(j.b), false, 'a step-level timeout is not the job\'s');
});

test('every job in every workflow has a job-level timeout-minutes (#261)', () => {
  const files = fs.readdirSync(WF).filter((f) => /\.ya?ml$/.test(f));
  assert.ok(files.length > 0);
  const missing = [];
  for (const f of files) {
    const j = jobs(fs.readFileSync(path.join(WF, f), 'utf8'));
    assert.ok(Object.keys(j).length > 0, f + ' has no jobs');
    for (const [id, lines] of Object.entries(j)) {
      if (lines.some((l) => /^    uses:/.test(l))) continue;   // a reusable-workflow call cannot set timeout-minutes
      const t = lines.map((l) => /^    timeout-minutes:\s*(\d+)\s*(#.*)?$/.exec(l)).find(Boolean);
      if (!t) missing.push(f + ': ' + id);
      else assert.ok(+t[1] > 0 && +t[1] <= 60, `${f}: ${id} timeout-minutes ${t[1]}`);
    }
  }
  assert.deepEqual(missing, [], 'jobs with no timeout-minutes');
});

test('the test runner gives each test a timeout, so a hang fails by name (#261)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'test.js'), 'utf8');
  const m = /['"]--test-timeout=(\d+)['"]/.exec(src);
  assert.ok(m, 'scripts/test.js does not pass --test-timeout to node --test');
  const ms = +m[1];
  assert.ok(ms >= 10000 && ms < 300000, `--test-timeout=${ms}: under the run's own 300 s limit, and room for slow tests`);
  assert.match(src, /\[\s*'--test'\s*,\s*'--test-timeout=\d+'\s*\]|'--test-timeout=\d+'\s*,\s*'--test'|\['--test', '--test-timeout=/, 'passed with --test');
});
