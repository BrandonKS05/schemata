// #267 review round 1 (#271): least privilege per job, a red main reported once per workflow and commit even after
// its issue is closed, never for a run that a newer one supersedes, a schedule so an updated pull request is never
// stranded, every check that applies to a pull request required on its head, and GitHub's `?` and `+` in path filters.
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
// a job's text: from "  <id>:" to the next job or the end
const job = (id) => { const s = am(), i = s.indexOf('\n  ' + id + ':\n'); const rest = s.slice(i + 1); const j = rest.slice(3).search(/\n  [a-z][\w-]*:\n/); return j < 0 ? rest : rest.slice(0, j + 3); };
// a job's permissions block as { key: value }
function perms(text) {
  const m = /\n    permissions:\n((?:      [\w-]+: [\w-]+.*\n)+)/.exec(text);
  if (!m) return null;
  return Object.fromEntries(m[1].trim().split('\n').map((l) => l.trim().split(/:\s*/)).map(([k, v]) => [k, v.split(/\s/)[0]]));
}

test('no workflow-level grant: permissions: {} at the top, and each job asks for its own (#271)', () => {
  const head = am().split('\njobs:')[0];
  assert.match(head, /^permissions: \{\}\s*(#.*)?$/m);
  assert.doesNotMatch(head, /^  (contents|actions|issues|pull-requests|statuses): /m, 'nothing granted to every job');
  const merge = perms(job('merge'));
  // statuses: write since #444: the automerge/checks status on a head it brought up to date, and nothing wider
  assert.deepEqual(merge, { contents: 'write', 'pull-requests': 'write', issues: 'write', actions: 'write', statuses: 'write' });
  // main-red is a step of the merge job since #307: one job, so one set of grants
  assert.deepEqual(am().split('\njobs:\n')[1].match(/^  [\w-]+:\s*$/gm), ['  merge:']);
});

const redStep = () => am().slice(am().indexOf('- name: Open an issue for each check whose newest run on main is red'));
test('main-red reports a workflow only when its newest run on main, of any status, is completed and red (#271)', () => {
  const j = redStep();
  // since #319 through the API, keeping only this repository's pushes and dispatches (tests/automerge-forks.test.js)
  assert.match(j, /actions\/workflows\/\$w\/runs\?branch=main/);
  assert.doesNotMatch(j, /--status completed/, 'a newer run in progress or queued must hide an older red one');
  assert.match(j, /status=.*\.status/);
  assert.match(j, /\[ "\$status" != completed \]/);
});

test('main-red finds an earlier issue for the same workflow and commit in any state, so a closed one is not reopened as new (#271)', () => {
  const j = redStep();
  assert.match(j, /gh issue list --state all/);
  assert.match(j, /in:title/);
  assert.doesNotMatch(j, /gh issue list --state open/);
});

test('a schedule runs the gate too, so a pull request whose checks finished without an event is not stranded (#271)', () => {
  const on = am().split('\non:')[1].split('\npermissions:')[0];
  const m = /\n  schedule:\n    - cron: '([^']+)'/.exec(on);
  assert.ok(m, 'a schedule trigger');
  const minutes = m[1].split(' ')[0];
  // hourly since #307: the queue moves on workflow_run events, and the schedule is the fallback
  assert.match(m[1], /^0 \* \* \* \*$/, 'hourly: ' + m[1]);
  assert.match(am().split('\non:')[0], /schedule/i, 'the header says so');
});

test('every check that applies to the pull request must have run on its head, not only Tests (#271)', () => {
  const { requiredChecks } = plan();
  // SPICE export applies only to what it checks since #307
  assert.deepEqual(requiredChecks(['README.md']).sort(), ['Tests']);
  assert.deepEqual(requiredChecks(['native/x.swift', 'public/app.js', 'public/simulate.js']).sort(), ['App build', 'Desk helper (macOS)', 'LaTeX exporter', 'SPICE export', 'Screenshots', 'Tests']);
  const out = spawnSync(process.execPath, [SCRIPT, 'required'], { input: 'native/x.swift\n', encoding: 'utf8' }).stdout.trim().split('\n').sort();
  assert.deepEqual(out, ['App build', 'Desk helper (macOS)', 'Tests']);   // + App build (#383)
  // since #307 automerge-plan.js judge checks them: a required check with no run is "unrun" (tests in automerge-minutes)
  assert.equal(plan().judge({ files: ['native/x.swift'], runs: [{ id: 1, name: 'Tests', status: 'completed', conclusion: 'success' }], listed: 1 }).checks, 'unrun');
  assert.match(job('merge'), /automerge-plan\.js judge/);
});

test('path filters: ? and + apply to the preceding character, as GitHub documents; [] is a character class (#271)', () => {
  const { matchPaths } = plan();
  assert.equal(matchPaths(['a?b.js'], 'ab.js'), true, '? : zero of the a');
  assert.equal(matchPaths(['xa?b.js'], 'xab.js'), true, '? : one a');
  assert.equal(matchPaths(['xa?b.js'], 'xaab.js'), false, '? : not two');
  assert.equal(matchPaths(['xa?b.js'], 'xcb.js'), false, '? is not "any character"');
  assert.equal(matchPaths(['a+.txt'], 'aaa.txt'), true);
  assert.equal(matchPaths(['a+.txt'], '.txt'), false);
  assert.equal(matchPaths(['v[12].md'], 'v2.md'), true);
  assert.equal(matchPaths(['v[12].md'], 'v3.md'), false);
  assert.equal(matchPaths(['native/**'], 'native/a/b'), true, 'still');
});
