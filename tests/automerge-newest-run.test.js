// #289: the gate judges only the newest run of each workflow on a pull request's head. When Automerge updates a branch,
// the push (made by github-actions) also starts pull_request runs that GitHub holds as completed/action_required;
// the checks Automerge then dispatches on the branch are newer runs of the same workflows. Counting the held runs
// would keep the pull request "not ready" for ever (seen live on #282 and #286).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'automerge-plan.js');
const plan = () => require(SCRIPT);
const am = () => fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'automerge.yml'), 'utf8');

// what #282's head had: three held pull_request runs, then the dispatched ones
const HELD_THEN_DISPATCHED = [
  { id: 47476091625, name: 'LaTeX exporter', status: 'completed', conclusion: 'success' },
  { id: 47476089396, name: 'SPICE export', status: 'completed', conclusion: 'success' },
  { id: 47476087132, name: 'Tests', status: 'completed', conclusion: 'success' },
  { id: 47476081779, name: 'SPICE export', status: 'completed', conclusion: 'action_required' },
  { id: 47476081836, name: 'LaTeX exporter', status: 'completed', conclusion: 'action_required' },
  { id: 47476081784, name: 'Tests', status: 'completed', conclusion: 'action_required' },
];

test('newest run per workflow: the held runs are superseded by the dispatched ones (#289)', () => {
  const { newestRuns } = plan();
  const out = newestRuns(HELD_THEN_DISPATCHED);
  assert.deepEqual(out.map((r) => r.id).sort(), [47476087132, 47476089396, 47476091625]);
  assert.ok(out.every((r) => r.conclusion === 'success'));
});

test('a newer red run is never hidden by an older green one (#289)', () => {
  const { newestRuns } = plan();
  const out = newestRuns([
    { id: 10, name: 'Tests', status: 'completed', conclusion: 'success' },
    { id: 20, name: 'Tests', status: 'completed', conclusion: 'failure' },
    { id: 30, name: 'SPICE export', status: 'in_progress', conclusion: null },
    { id: 5, name: 'SPICE export', status: 'completed', conclusion: 'success' },
  ]);
  const by = Object.fromEntries(out.map((r) => [r.name, r]));
  assert.equal(by.Tests.conclusion, 'failure');
  assert.equal(by['SPICE export'].status, 'in_progress', 'a newer run still going counts, not the older green one');
});

test('order of the input does not matter, ids decide; an empty list stays empty (#289)', () => {
  const { newestRuns } = plan();
  const rev = newestRuns(HELD_THEN_DISPATCHED.slice().reverse());
  assert.deepEqual(rev.map((r) => r.id).sort(), [47476087132, 47476089396, 47476091625]);
  assert.deepEqual(newestRuns([]), []);
});

test('the CLI reads runs as JSON on stdin and writes the newest per workflow as JSON (#289)', () => {
  const r = spawnSync(process.execPath, [SCRIPT, 'newest'], { input: JSON.stringify(HELD_THEN_DISPATCHED), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.length, 3);
  assert.ok(out.every((x) => x.conclusion === 'success'));
});

test('the gate passes its runs through it before judging them (#289)', () => {
  const src = am();
  // since #307 the runs go to automerge-plan.js judge, which keeps the newest of each workflow (newestRuns) and
  // compares the runs fetched with the count GitHub lists
  const gate = src.slice(src.indexOf('runs=$(gh api --paginate'), src.indexOf('# 2. merge'));
  assert.match(gate, /automerge-plan\.js judge/);
  assert.match(gate, /listed: \$listed/);
  const { judge } = plan();
  assert.equal(judge({ files: ['README.md'], runs: [{ id: 2, name: 'Tests', status: 'completed', conclusion: 'success' },
    { id: 1, name: 'Tests', status: 'completed', conclusion: 'action_required' }], listed: 2 }).checks, 'green');
  assert.equal(judge({ files: ['README.md'], runs: [{ id: 2, name: 'Tests', status: 'completed', conclusion: 'success' }], listed: 2 }).checks, 'unreadable');
  assert.match(src.split('\non:')[0], /newest run of each/i, 'the header says so');
});
