// #307: Automerge spends few Actions minutes. It updates at most one pull request per run (a merge queue of length 1),
// main-red is a step that runs only when main can have gone red, the schedule is hourly, the checks on main after a
// merge follow their path filters (SPICE export has one now), the checks cancel duplicate runs of one branch, and Team
// stats runs once per merge instead of once per Automerge run.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'automerge-plan.js');
const plan = () => require(SCRIPT);
const wf = (f) => fs.readFileSync(path.join(ROOT, '.github', 'workflows', f), 'utf8');
const cli = (args, input) => spawnSync(process.execPath, [SCRIPT, ...args], { input, encoding: 'utf8' });

// ---- judging one head's runs -------------------------------------------------------------------------------------
const run = (id, name, status, conclusion, extra = {}) => ({ id, name, status, conclusion, ...extra });

test('judge: every required check newest and green is green (#307)', () => {
  const { judge } = plan();
  const j = judge({ files: ['README.md'], runs: [run(2, 'Tests', 'completed', 'success'), run(1, 'Tests', 'completed', 'action_required')], listed: 2 });
  assert.equal(j.checks, 'green');
  assert.deepEqual(j.kick, []);
});

test('judge: a newest run still going is pending; a real failure is red (#307)', () => {
  const { judge } = plan();
  assert.equal(judge({ files: ['README.md'], runs: [run(1, 'Tests', 'in_progress', null)], listed: 1 }).checks, 'pending');
  assert.equal(judge({ files: ['README.md'], runs: [run(1, 'Tests', 'completed', 'failure')], listed: 1 }).checks, 'red');
  assert.equal(judge({ files: ['README.md'], runs: [run(1, 'Tests', 'completed', 'cancelled')], listed: 1 }).checks, 'red');
});

test('judge: a check that never ran (missing, held for approval, or never given a runner) is "unrun", with the files to dispatch (#307)', () => {
  const { judge } = plan();
  // public/simulate.js and public/app.js: Tests, SPICE export and the LaTeX exporter apply
  const j = judge({
    files: ['public/simulate.js', 'public/app.js'],
    runs: [run(3, 'Tests', 'completed', 'success'), run(2, 'SPICE export', 'completed', 'action_required'),
      run(1, 'LaTeX exporter', 'completed', 'failure', { never_started: true })],
    listed: 3,
  });
  assert.equal(j.checks, 'unrun');
  // + Screenshots for public/ (#380), + App build, whose launch check runs the page (#397)
  assert.deepEqual(j.kick.sort(), ['app-build.yml', 'latex-export.yml', 'ngspice.yml', 'screenshots.yml']);
  const none = judge({ files: ['README.md'], runs: [], listed: 0 });
  assert.equal(none.checks, 'unrun');
  assert.deepEqual(none.kick, ['tests.yml']);
});

test('judge: a real failure outranks a check that never ran; one still going outranks both (#307)', () => {
  const { judge } = plan();
  const files = ['public/simulate.js'];
  assert.equal(judge({ files, runs: [run(1, 'Tests', 'completed', 'failure'), run(2, 'SPICE export', 'completed', 'action_required')], listed: 2 }).checks, 'red');
  assert.equal(judge({ files, runs: [run(1, 'Tests', 'in_progress', null), run(2, 'SPICE export', 'completed', 'failure')], listed: 2 }).checks, 'pending');
});

test('judge: not every run read, or a commit status not success, is not green (#307)', () => {
  const { judge } = plan();
  const runs = [run(1, 'Tests', 'completed', 'success')];
  assert.equal(judge({ files: ['README.md'], runs, listed: 2 }).checks, 'unreadable');
  assert.equal(judge({ files: ['README.md'], runs, listed: 1, status: { state: 'pending', total: 1 } }).checks, 'pending');
  assert.equal(judge({ files: ['README.md'], runs, listed: 1, status: { state: 'failure', total: 1 } }).checks, 'red');
  assert.equal(judge({ files: ['README.md'], runs, listed: 1, status: { state: 'pending', total: 0 } }).checks, 'green');
});

// ---- picking what to do -----------------------------------------------------------------------------------------
const pr = (n, fresh, checks, mergeable = 'MERGEABLE') => ({ n, fresh, checks, mergeable, kick: checks === 'unrun' ? ['tests.yml'] : [] });

test('pick merge: the oldest fresh pull request whose checks are green, never a conflicting one (#307)', () => {
  const { pick } = plan();
  const prs = [pr(9, 'merge', 'green'), pr(3, 'merge', 'green', 'CONFLICTING'), pr(5, 'update', 'green'), pr(7, 'merge', 'green')];
  assert.deepEqual(pick(prs, 'merge'), { action: 'merge', n: 7 });
  assert.deepEqual(pick([pr(4, 'merge', 'pending')], 'merge'), { action: 'none' });
});

test('pick update after a merge: the oldest other pull request whose checks are green or never ran; the rest wait (#307)', () => {
  const { pick } = plan();
  const prs = [pr(10, 'merge', 'green'), pr(4, 'update', 'red'), pr(6, 'update', 'pending'), pr(8, 'update', 'unrun'), pr(12, 'update', 'green')];
  assert.deepEqual(pick(prs, 'update', { merged: 10 }), { action: 'update', n: 8 });
  // a fresh one that was green before the merge is behind now, and first in line when it is the oldest
  assert.deepEqual(pick([pr(2, 'merge', 'green'), pr(5, 'merge', 'green')], 'update', { merged: 2 }), { action: 'update', n: 5 });
});

test('pick update with no merge: at most one in flight; a fresh one still checking holds the queue (#307)', () => {
  const { pick } = plan();
  assert.deepEqual(pick([pr(3, 'update', 'green'), pr(5, 'merge', 'pending')], 'update'), { action: 'wait', n: 5 });
  assert.deepEqual(pick([pr(3, 'update', 'green'), pr(5, 'merge', 'unrun')], 'update'), { action: 'kick', n: 5 }, 'its checks never ran: start them');
  assert.deepEqual(pick([pr(5, 'merge', 'red'), pr(7, 'update', 'pending'), pr(9, 'update', 'green')], 'update'), { action: 'update', n: 9 });
  assert.deepEqual(pick([pr(5, 'merge', 'red'), pr(7, 'update', 'red')], 'update'), { action: 'none' });
  assert.deepEqual(pick([pr(4, 'update', 'green', 'CONFLICTING'), pr(6, 'update', 'unrun')], 'update'), { action: 'update', n: 6 });
});

test('pick ignores what it cannot judge: freshness "wait" and unreadable runs (#307)', () => {
  const { pick } = plan();
  assert.deepEqual(pick([pr(2, 'wait', 'green'), pr(3, 'update', 'unreadable'), pr(4, 'update', 'green')], 'update'), { action: 'update', n: 4 });
});

test('a backlog drains one merge per check cycle: every run merges one and updates the next (#307)', () => {
  const { pick } = plan();
  // five labelled pull requests, all behind main, checks green on their old heads
  let prs = [11, 12, 13, 14, 15].map((n) => pr(n, 'update', 'green'));
  const merged = [];
  for (let cycle = 0; cycle < 12 && prs.length; cycle++) {
    const m = pick(prs, 'merge');
    if (m.action === 'merge') { merged.push(m.n); prs = prs.filter((p) => p.n !== m.n).map((p) => ({ ...p, fresh: 'update' })); }
    const u = pick(prs, 'update', m.action === 'merge' ? { merged: m.n } : {});
    const updates = u.action === 'update' ? 1 : 0;
    assert.ok(updates <= 1);
    if (u.action === 'update') prs = prs.map((p) => (p.n === u.n ? { ...p, fresh: 'merge', checks: 'green' } : p)); // its checks pass
  }
  assert.deepEqual(merged, [11, 12, 13, 14, 15], 'oldest first, one per cycle');
});

test('the CLI: judge and pick read JSON on stdin (#307)', () => {
  const j = JSON.parse(cli(['judge'], JSON.stringify({ files: ['README.md'], runs: [run(1, 'Tests', 'completed', 'success')], listed: 1 })).stdout);
  assert.equal(j.checks, 'green');
  const p = JSON.parse(cli(['pick', 'merge'], JSON.stringify([pr(4, 'merge', 'green')])).stdout);
  assert.deepEqual(p, { action: 'merge', n: 4 });
  const q = spawnSync(process.execPath, [SCRIPT, 'pick', 'update'], { input: JSON.stringify([pr(4, 'merge', 'green'), pr(6, 'update', 'green')]), encoding: 'utf8', env: { ...process.env, MERGED: '4' } });
  assert.deepEqual(JSON.parse(q.stdout), { action: 'update', n: 6 });
});

// ---- the workflows ----------------------------------------------------------------------------------------------
const am = () => wf('automerge.yml');
const jobsOf = (text) => [...text.split('\njobs:\n')[1].matchAll(/^  ([\w-]+):\s*$/gm)].map((m) => m[1]);

test('Automerge: one job; main-red is a step that runs only on the schedule, by hand, or on a run on main (#307)', () => {
  const s = am();
  assert.deepEqual(jobsOf(s), ['merge']);
  const step = s.slice(s.indexOf('- name: Open an issue for each check whose newest run on main is red'));
  assert.ok(step.length > 0);
  const iff = /\n\s+if: (.+)\n/.exec(s.slice(s.lastIndexOf('\n      - ', s.indexOf('Open an issue for each check'))))?.[1] || '';
  assert.match(iff, /github\.event_name == 'schedule'/);
  assert.match(iff, /github\.event_name == 'workflow_dispatch'/);
  assert.match(iff, /github\.event\.workflow_run\.head_branch == 'main'/);
});

test('Automerge: hourly schedule, no run per push, and a check run starts it only when it can matter (#307)', () => {
  const s = am();
  const on = s.split('\non:\n')[1].split('\npermissions:')[0];
  assert.match(on, /\n  schedule:\n    - cron: '0 \* \* \* \*'/);
  assert.doesNotMatch(on, /synchronize/, 'a push leaves checks running: their completion is the event that matters');
  // GitHub refuses pull_request_target on public repositories by default (every such run failed at startup once the
  // repository went public), and a write-token workflow started by pull request events is best avoided there
  assert.doesNotMatch(on, /pull_request_target/);
  assert.match(s.split('\non:')[0], /gh workflow run Automerge/, 'the header says how to start it after labelling');
  const jobIf = /\n  merge:\n(?:    .*\n)*?    if: (.+)\n/.exec(s)?.[1] || '';
  assert.match(jobIf, /github\.event_name != 'workflow_run'/);
  assert.match(jobIf, /workflow_run\.conclusion == 'success'/, 'a green check on a branch can make it mergeable');
  assert.match(jobIf, /head_branch == 'main'/, 'a red one on main is reported');
});

test('Automerge: the merge step asks automerge-plan to pick, updates at most one, and waits for the checks it started (#307)', () => {
  const s = am();
  assert.match(s, /automerge-plan\.js judge/);
  assert.match(s, /automerge-plan\.js pick merge/);
  assert.match(s, /automerge-plan\.js pick update/);
  assert.equal((s.match(/pulls\/\$\w+\/update-branch/g) || []).length, 1, 'one place updates a branch');
  assert.match(s, /start "\$n" main .*"Team stats"/, 'Team stats is started on main after a merge');
  assert.match(s, /runner_id/, 'runs that never got a runner are told apart from real failures');
});

test('SPICE export has a path filter, so it runs (and is required) only for what it checks (#307)', () => {
  const { checksFor, prPaths } = plan();
  const paths = prPaths(wf('ngspice.yml'));
  assert.ok(Array.isArray(paths));
  for (const p of ['public/simulate.js', 'public/schematic.js', 'scripts/ngspice-check.js', '.github/workflows/ngspice.yml']) assert.ok(paths.includes(p), p);
  assert.deepEqual(checksFor(['README.md']), ['tests.yml']);
  assert.ok(checksFor(['public/simulate.js']).includes('ngspice.yml'));
  assert.ok(checksFor(['scripts/ngspice-check.js']).includes('ngspice.yml'));
  assert.match(wf('ngspice.yml'), /\n  push:\n    branches: \[main\]\n    paths:/, 'on main too');
});

test('the checks cancel an older run of the same branch, whether it came from a pull request or a dispatch (#307)', () => {
  for (const f of ['tests.yml', 'ngspice.yml', 'latex-export.yml', 'deskview-macos.yml']) {
    const c = wf(f).split('\nconcurrency:\n')[1] || '';
    // the branch, with its repository since #319 (tests/automerge-forks.test.js checks which runs share a group)
    assert.match(c, /^  group: \$\{\{ github\.workflow \}\}-\$\{\{ .*github\.head_ref.*github\.ref_name.* \}\}/m, f);
    assert.match(c, /^  cancel-in-progress: true/m, f);
  }
});

test('Team stats: started by Automerge after a merge (and on push to main), not by every Automerge run (#307)', () => {
  const s = wf('team-stats.yml');
  const on = s.split('\non:\n')[1].split('\npermissions:')[0];
  assert.doesNotMatch(on, /workflow_run/);
  assert.match(on, /workflow_dispatch/);
  assert.match(on, /push:\n    branches: \[main\]/);
});
