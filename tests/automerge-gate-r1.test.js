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
  assert.deepEqual(merge, { contents: 'write', 'pull-requests': 'write', issues: 'write', actions: 'write', statuses: 'read' });
  const red = perms(job('main-red'));
  assert.deepEqual(red, { contents: 'read', issues: 'write', actions: 'read' }, 'main-red: read its checkout, read runs, open issues');
});

test('main-red reports a workflow only when its newest run on main, of any status, is completed and red (#271)', () => {
  const j = job('main-red');
  assert.match(j, /gh run list --workflow "\$w" --branch main --limit 1 --json/);
  assert.doesNotMatch(j, /--status completed/, 'a newer run in progress or queued must hide an older red one');
  assert.match(j, /status=.*\.status/);
  assert.match(j, /\[ "\$status" != completed \]/);
});

test('main-red finds an earlier issue for the same workflow and commit in any state, so a closed one is not reopened as new (#271)', () => {
  const j = job('main-red');
  assert.match(j, /gh issue list --state all/);
  assert.match(j, /in:title/);
  assert.doesNotMatch(j, /gh issue list --state open/);
});

test('a schedule runs the gate too, so a pull request whose checks finished without an event is not stranded (#271)', () => {
  const on = am().split('\non:')[1].split('\npermissions:')[0];
  const m = /\n  schedule:\n    - cron: '([^']+)'/.exec(on);
  assert.ok(m, 'a schedule trigger');
  const minutes = m[1].split(' ')[0];
  assert.match(minutes, /^\*\/(5|10|15|20|30)$/, 'every few minutes: ' + m[1]);
  assert.match(am().split('\non:')[0], /schedule/i, 'the header says so');
});

test('every check that applies to the pull request must have run on its head, not only Tests (#271)', () => {
  const { requiredChecks } = plan();
  assert.deepEqual(requiredChecks(['README.md']).sort(), ['SPICE export', 'Tests']);
  assert.deepEqual(requiredChecks(['native/x.swift', 'public/app.js']).sort(), ['Desk helper (macOS)', 'LaTeX exporter', 'SPICE export', 'Tests']);
  const out = spawnSync(process.execPath, [SCRIPT, 'required'], { input: 'native/x.swift\n', encoding: 'utf8' }).stdout.trim().split('\n').sort();
  assert.deepEqual(out, ['Desk helper (macOS)', 'SPICE export', 'Tests']);
  const m = job('merge');
  assert.match(m, /automerge-plan\.js required/);
  assert.match(m, /missing/, 'names the required checks with no run on the head');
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
