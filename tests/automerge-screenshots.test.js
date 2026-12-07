// #380: Automerge knows the Screenshots check (#373). A pull request that touches public/ (or the screenshot script or
// its fixture) needs a green Screenshots run; others don't. A Screenshots run that finishes wakes the gate
// (workflow_run), and the gate can dispatch Screenshots on a branch whose checks never ran.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { runStep, STUB_TEST } = require('./helpers/automerge-stub');

const ROOT = path.join(__dirname, '..');
const WF = path.join(ROOT, '.github', 'workflows');
const plan = () => require(path.join(ROOT, 'scripts', 'automerge-plan.js'));
const LOW = ['automerge', 'risk:low'];
const green = (name) => ({ name, status: 'completed', conclusion: 'success' });
const UI = ['public/app.js'];

test('Screenshots is a check the plan knows, with its own path filter (#380)', () => {
  const { CHECKS, checksFor, requiredChecks } = plan();
  assert.ok(CHECKS.includes('screenshots.yml'));
  // api/analyze.js and lib/server.js since #456: the screenshot scripts load them (tests/screenshots-paths.test.js)
  for (const f of ['public/app.js', 'public/style.css', 'scripts/screenshots.js', 'tests/fixtures/desk-page.jpg', 'api/analyze.js', 'lib/server.js']) {
    assert.ok(checksFor([f]).includes('screenshots.yml'), f);
  }
  for (const f of ['lib/x.js', 'README.md', 'scripts/release-notes.js']) {
    assert.ok(!checksFor([f]).includes('screenshots.yml'), f);
  }
  assert.ok(requiredChecks(UI).includes('Screenshots'));
});

test('judge: a UI pull request is pending while Screenshots runs, green once it passes, red if it fails, unrun without it (#380)', () => {
  const { judge } = plan();
  const others = [{ id: 1, ...green('Tests') }, { id: 2, ...green('LaTeX exporter') }, { id: 4, ...green('App build') }];   // App build: #397
  const j = (shot) => judge({ files: UI, runs: shot ? [...others, { id: 3, name: 'Screenshots', ...shot }] : others, status: { state: 'pending', total: 0 } });
  assert.equal(j({ status: 'in_progress', conclusion: null }).checks, 'pending');
  assert.equal(j({ status: 'completed', conclusion: 'success' }).checks, 'green');
  assert.equal(j({ status: 'completed', conclusion: 'failure' }).checks, 'red');
  assert.deepEqual(j(null), { checks: 'unrun', kick: ['screenshots.yml'] });
  // a pull request that doesn't touch public/ needs no Screenshots run
  assert.equal(judge({ files: ['scripts/x.js'], runs: [{ id: 1, ...green('Tests') }], status: { state: 'pending', total: 0 } }).checks, 'green');
});

test('a finished Screenshots run wakes the gate; every check the plan knows is in its workflow_run list (#380)', () => {
  const am = yaml.load(fs.readFileSync(path.join(WF, 'automerge.yml'), 'utf8'));
  const on = am.on || am[true];
  const listed = on.workflow_run.workflows;
  assert.ok(listed.includes('Screenshots'));
  const { CHECKS } = plan();
  for (const w of CHECKS) {
    const name = yaml.load(fs.readFileSync(path.join(WF, w), 'utf8')).name;
    assert.ok(listed.includes(name), `${w} (${name}) wakes the gate`);
  }
});

test('Screenshots can be dispatched by the gate, read-only, and dispatched runs do not cancel each other (#380)', () => {
  const src = fs.readFileSync(path.join(WF, 'screenshots.yml'), 'utf8');
  const y = yaml.load(src);
  const on = y.on || y[true];
  assert.ok('workflow_dispatch' in on, 'workflow_dispatch');
  assert.ok(on.pull_request.paths.includes('public/**'), 'still on pull requests that touch public/');
  assert.deepEqual(y.permissions, { contents: 'read' });
  for (const j of Object.values(y.jobs)) assert.ok(!j.permissions || !Object.values(j.permissions).includes('write'));
  // the concurrency group names the branch for a dispatched run too (pull_request fields are empty then)
  const group = y.concurrency.group;
  assert.match(group, /github\.ref_name/, 'a dispatched run is grouped by its branch');
  assert.match(group, /github\.event_name == 'pull_request'/);
});

test('stub: a UI pull request whose Screenshots run finishes last waits, then merges on the run that it wakes (#380)', STUB_TEST, () => {
  const others = [green('Tests'), green('LaTeX exporter'), green('App build')];   // App build runs on public/ since #397
  const going = runStep({ prs: { 1: { labels: LOW, files: UI, runs: [...others, { name: 'Screenshots', status: 'in_progress', conclusion: null }] } } });
  assert.equal(going.code, 0, going.log);
  assert.match(going.log, /#1 @ \w+: .*checks pending/, going.log);
  assert.doesNotMatch(going.calls, /^pr merge 1 /m, 'no merge while Screenshots runs');
  assert.doesNotMatch(going.calls, /^workflow run screenshots\.yml/m, 'a running check is not started again');

  const done = runStep({ prs: { 1: { labels: LOW, files: UI, runs: [...others, green('Screenshots')] } } });
  assert.equal(done.code, 0, done.log);
  assert.match(done.log, /#1: every check is green, merging/, done.log);
  assert.match(done.calls, /^pr merge 1 /m);
});

test('stub: a red Screenshots run holds a UI pull request; a missing one is dispatched on its branch (#380)', STUB_TEST, () => {
  const others = [green('Tests'), green('LaTeX exporter')];
  const red = runStep({ prs: { 1: { labels: LOW, files: UI, runs: [...others, { name: 'Screenshots', status: 'completed', conclusion: 'failure' }] } } });
  assert.equal(red.code, 0, red.log);
  assert.match(red.log, /#1 @ \w+: .*checks red/, red.log);
  assert.doesNotMatch(red.calls, /^pr merge 1 /m);

  const none = runStep({ prs: { 1: { labels: LOW, files: UI, runs: others } } });
  assert.equal(none.code, 0, none.log);
  assert.match(none.calls, /^workflow run screenshots\.yml --ref issue-1$/m, none.log);
  assert.doesNotMatch(none.calls, /^pr merge 1 /m);

  // a pull request that doesn't touch public/ merges without one
  const plain = runStep({ prs: { 1: { labels: LOW, green: true } } });
  assert.match(plain.calls, /^pr merge 1 /m, plain.log);
  assert.doesNotMatch(plain.calls, /screenshots\.yml/);
});
