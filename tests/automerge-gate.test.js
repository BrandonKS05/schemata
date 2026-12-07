// #267: automerge merges only a pull request that already contains main's tip (otherwise it updates the branch and runs
// its checks again), runs the checks on main after each merge, and makes a red run on main visible as an issue.
// The decisions live in scripts/automerge-plan.js (the workflow runs it from a checkout of main); the rest is checked
// in the workflow's text.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const WF = path.join(ROOT, '.github', 'workflows');
const SCRIPT = path.join(ROOT, 'scripts', 'automerge-plan.js');
const plan = () => require(SCRIPT);
const cli = (args, input, env) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, input: input || '', encoding: 'utf8', env: Object.assign({}, process.env, env || {}) });
const automerge = () => fs.readFileSync(path.join(WF, 'automerge.yml'), 'utf8');

test('freshness: merge only when the head has every commit of main; update when behind; wait when unknown (#267)', () => {
  const { freshness } = plan();
  assert.equal(freshness(0), 'merge');
  assert.equal(freshness('0'), 'merge');
  assert.equal(freshness(1), 'update');
  assert.equal(freshness('12'), 'update');
  for (const x of [undefined, null, '', 'null', 'abc', -1, NaN]) assert.equal(freshness(x), 'wait', String(x));
  assert.equal(cli(['fresh', '0']).stdout.trim(), 'merge');
  assert.equal(cli(['fresh', '3']).stdout.trim(), 'update');
  assert.equal(cli(['fresh', '']).stdout.trim(), 'wait');
});

test('glob: GitHub path filters (** across folders, * within one, ! to exclude) (#267)', () => {
  const { matchPaths } = plan();
  assert.equal(matchPaths(['native/**'], 'native/a/b.swift'), true);
  assert.equal(matchPaths(['native/**'], 'nativex/a'), false);
  assert.equal(matchPaths(['scripts/test.js'], 'scripts/test.js'), true);
  assert.equal(matchPaths(['scripts/test.js'], 'scripts/test.jsx'), false);
  assert.equal(matchPaths(['public/*.js'], 'public/app.js'), true);
  assert.equal(matchPaths(['public/*.js'], 'public/x/app.js'), false);
  assert.equal(matchPaths(['docs/**', '!docs/keep.md'], 'docs/keep.md'), false);
  assert.equal(matchPaths(['a.b'], 'aXb'), false, 'a dot is a dot');
});

test('checks to run: Tests always; SPICE, the macOS helper and LaTeX only when their own path filters match (#267, #307)', () => {
  const { checksFor } = plan();
  assert.deepEqual(checksFor(['README.md']).sort(), ['tests.yml']);   // SPICE has a path filter since #307
  assert.ok(checksFor(['native/DeskView/main.swift']).includes('deskview-macos.yml'));
  assert.ok(checksFor(['scripts/test.js']).includes('deskview-macos.yml'));
  assert.ok(checksFor(['public/app.js']).includes('latex-export.yml'));
  assert.ok(!checksFor(['public/app.js']).includes('deskview-macos.yml'));
  assert.ok(!checksFor(['api/analyze.js']).includes('latex-export.yml'));
  // read from the workflows themselves: every check automerge waits for is a candidate, and each can be dispatched
  const am = automerge();
  for (const w of ['tests.yml', 'ngspice.yml', 'deskview-macos.yml', 'latex-export.yml']) {
    const src = fs.readFileSync(path.join(WF, w), 'utf8');
    const name = /^name:\s*['"]?(.+?)['"]?\s*$/m.exec(src)[1];
    assert.ok(am.includes(`'${name}'`), `automerge waits for ${name}`);
    assert.match(src, /^  workflow_dispatch:/m, `${w} can be dispatched`);
  }
  assert.deepEqual(cli(['checks'], 'README.md\nnative/x.swift\n').stdout.trim().split('\n').sort(), ['app-build.yml', 'deskview-macos.yml', 'tests.yml']);   // + App build (#383)
});

test('a red run on main becomes one issue: a stable title per workflow and commit, labelled infra (#267)', () => {
  const { redIssue } = plan();
  const r = redIssue({ name: 'Tests', sha: 'abcdef1234567890', url: 'https://github.com/o/r/actions/runs/1', event: 'workflow_dispatch' });
  assert.equal(r.title, 'main is red: Tests at abcdef1');
  assert.match(r.body, /https:\/\/github\.com\/o\/r\/actions\/runs\/1/);
  assert.match(r.body, /abcdef1234567890/);
  assert.deepEqual(r.labels, ['infra']);
  assert.equal(redIssue({ name: 'Tests', sha: 'abcdef1234567890', url: 'u', event: 'push' }).title, r.title, 'the same title, so a second report finds the first');
  const out = JSON.parse(cli(['red'], '', { RUN_NAME: 'SPICE export', RUN_SHA: '0123456789abcdef', RUN_URL: 'u', RUN_EVENT: 'push' }).stdout);
  assert.equal(out.title, 'main is red: SPICE export at 0123456');
});

test('the workflow checks freshness against main before merging, and updates a stale branch instead (#267)', () => {
  const am = automerge();
  assert.match(am, /compare\/main\.\.\./, 'uses the compare API against main');
  assert.match(am, /behind_by/);
  assert.match(am, /automerge-plan\.js fresh/);
  assert.match(am, /pulls\/\$n\/update-branch/, 'updates the branch with the update-branch API');
  assert.match(am, /expected_head_sha/, 'names the head it checked');
  // the update is a GITHUB_TOKEN push, which starts no workflow: the checks are dispatched on the branch
  assert.match(am, /gh workflow run "\$w" --ref "\$ref"/);
  // and the last look before the merge checks freshness again
  const last = am.slice(am.indexOf('the last look before merging'));
  assert.match(last.slice(0, last.indexOf('gh pr merge')), /behind_by/);
});

test('after each merge the checks run on main, and a red one on main opens an infra issue (#267, #307)', () => {
  const am = automerge();
  assert.match(am, /^      actions: write/m, 'actions: write (on the merge job) to dispatch workflows');
  const after = am.slice(am.indexOf('gh pr merge'));
  assert.match(after, /automerge-plan\.js checks/);
  assert.match(after, /start "\$n" main \$\(getf "\$n" files \| node scripts\/automerge-plan\.js checks\)/);
  // since #307 a step of the merge job, run when main can have gone red (tests/automerge-minutes.test.js); it looks at
  // the newest run on main of every check, not only the event's run
  const job = am.slice(am.indexOf('- name: Open an issue for each check whose newest run on main is red'));
  assert.ok(job.length > 0, 'a step for red runs on main');
  assert.match(job, /automerge-plan\.js all-checks/);
  assert.match(job, /actions\/workflows\/\$w\/runs\?branch=main/);   // #319: only this repository's main
  assert.match(job, /failure\|timed_out/);
  assert.match(job, /automerge-plan\.js red/);
  assert.match(job, /gh issue create/);
  assert.match(job, /--label infra/);
  assert.match(job, /gh issue list/, 'looks for the same open issue first');
  assert.deepEqual(cli(['all-checks']).stdout.trim().split('\n').sort(), ['app-build.yml', 'deskview-macos.yml', 'latex-export.yml', 'ngspice.yml', 'screenshots.yml', 'tests.yml', 'workflow-lint.yml']);   // + #299, + #380, + #383
});

test('scripts run from a checkout of main, never the pull request\'s code (#267)', () => {
  const am = automerge();
  const outs = [...am.matchAll(/uses: actions\/checkout@v\d+([\s\S]*?)(?=\n      - |\n  \S|$)/g)];
  assert.ok(outs.length >= 1);
  for (const o of outs) {
    assert.match(o[1], /ref: main/, 'checks out main');
    assert.match(o[1], /persist-credentials: false/);
  }
  assert.doesNotMatch(am, /head\.ref\s*}}|pull_request\.head\.sha|refs\/pull/, 'no checkout of the pull request');
});

test('the header says how freshness, the runs on main and red runs work (#267)', () => {
  const head = automerge().split('\non:')[0];
  assert.match(head, /up to date with main|contains main/i);
  assert.match(head, /update-branch|updates the branch/i);
  assert.match(head, /dispatch/i);
  assert.match(head, /main is red|red run/i);
  assert.doesNotMatch(head, /push-to-main Tests run does not happen/, 'the old note is replaced');
});
