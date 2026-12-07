'use strict';
// #444: a pull request Automerge brings up to date must not look stuck. That head's pull_request runs are held for
// approval (action_required: a push made with GITHUB_TOKEN starts none), and the runs Automerge dispatches instead
// don't show as the pull request's checks. So, after a refresh, Automerge:
//   - comments once on the pull request: what it did, which checks it started, and not to push to re-run CI;
//   - sets the commit status automerge/checks on the new head: pending, then success or failure as it judges the head.
// The judge leaves its own context out of the commit status, so the gate never waits on itself.
// Runs the real merge step with a stub gh (tests/helpers/automerge-stub.js) and canned API answers.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runStep, STUB_TEST } = require('./helpers/automerge-stub');
const plan = require('../scripts/automerge-plan.js');

const LOW = ['core', 'automerge', 'risk:low'];
const A = 'a'.repeat(40), C = 'c'.repeat(40);
const OWN = 'automerge/checks';
const own = (state) => ({ context: OWN, state });
const raw = (statuses) => ({ state: statuses.length ? 'pending' : 'pending', total_count: statuses.length, statuses });
// the calls that set a commit status: { sha, state, context, description }
const statusPosts = (calls) => calls.split('\n').filter((l) => /statuses\/[0-9a-f]{40}/.test(l)).map((l) => ({
  sha: /statuses\/([0-9a-f]{40})/.exec(l)[1], state: (/state=(\w+)/.exec(l) || [])[1], context: (/context=(\S+)/.exec(l) || [])[1],
  description: (/description=(.*?)(?: -f |$)/.exec(l) || [])[1] || '' }));

test('status: the judge leaves out Automerge\'s own context, and recomputes the combined state (#444)', () => {
  assert.deepEqual(plan.commitStatus(raw([own('pending')])), { state: 'success', total: 0, own: 'pending' });
  assert.deepEqual(plan.commitStatus(raw([own('failure')])), { state: 'success', total: 0, own: 'failure' });
  assert.deepEqual(plan.commitStatus(raw([])), { state: 'success', total: 0, own: null });
  assert.deepEqual(plan.commitStatus(raw([own('success'), { context: 'ci/x', state: 'pending' }])), { state: 'pending', total: 1, own: 'success' });
  assert.deepEqual(plan.commitStatus(raw([{ context: 'ci/x', state: 'success' }, { context: 'ci/y', state: 'error' }])), { state: 'failure', total: 2, own: null });
  assert.deepEqual(plan.commitStatus(raw([{ context: 'ci/x', state: 'success' }])), { state: 'success', total: 1, own: null });
  // what the judge makes of it: our own pending status alone does not hold a green head
  const runs = [{ id: 1, name: 'Tests', status: 'completed', conclusion: 'success' }];
  assert.equal(plan.judge({ files: ['scripts/x.js'], runs, status: plan.commitStatus(raw([own('pending')])) }).checks, 'green');
  assert.equal(plan.judge({ files: ['scripts/x.js'], runs, status: plan.commitStatus(raw([{ context: 'ci/x', state: 'pending' }])) }).checks, 'pending');
});

test('ownState: the automerge/checks state for each judgement (#444)', () => {
  assert.equal(plan.ownState('green'), 'success');
  assert.equal(plan.ownState('red'), 'failure');
  assert.equal(plan.ownState('pending'), 'pending');
  assert.equal(plan.ownState('unrun'), 'pending');
  assert.equal(plan.ownState('unreadable'), null, 'nothing is said on a head it could not read');
});

test('a refresh comments once and marks the new head pending, with the checks it started (#444)', STUB_TEST, () => {
  const r = runStep({ prs: { 1: { labels: LOW, green: true, behind: 2 } } });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1: branch updated to ccccccc/, r.log);
  const comments = r.calls.split('\n').filter((l) => /^pr comment 1 /.test(l));
  assert.equal(comments.length, 1, r.calls);
  const body = comments[0];
  assert.match(body, /up to date with main at ccccccc/);
  assert.match(body, /tests\.yml|Tests/, 'names the checks it started');
  assert.match(body, /action_required/);
  assert.match(body, /automerge\/checks/);
  assert.match(body, /push/i, 'says not to push to re-run CI');
  assert.match(body, /new review/, 'says why: a push after the review needs a new one');
  const posts = statusPosts(r.calls);
  assert.deepEqual(posts.map((p) => [p.sha, p.state, p.context]), [[C, 'pending', OWN]], r.calls);
  assert.ok(posts[0].description.length > 0 && posts[0].description.length <= 140, 'GitHub caps a status description at 140');
  assert.match(r.log, /#1: marked ccccccc automerge\/checks pending/, r.log);
});

test('a refreshed head with held pull_request runs and green dispatched runs is green: marked success, then merged (#444)', STUB_TEST, () => {
  // what #426 looked like at 1e1ef5c: the pull_request run held, Automerge's dispatched run newer and green
  const runs = [{ name: 'Tests', status: 'completed', conclusion: 'action_required', event: 'pull_request' },
                { name: 'Tests', status: 'completed', conclusion: 'success', event: 'workflow_dispatch' }];
  const r = runStep({ prs: { 1: { labels: LOW, runs, status: raw([own('pending')]) } } });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1 @ aaaaaaa: 0 behind main \(merge\), checks green/, r.log);
  assert.match(r.log, /#1: every check is green, merging/, r.log);
  assert.match(r.calls, /^pr merge 1 /m);
  const posts = statusPosts(r.calls);
  assert.deepEqual(posts.map((p) => [p.sha, p.state, p.context]), [[A, 'success', OWN]], r.calls);
  // the status is set before the merge
  const lines = r.calls.split('\n');
  assert.ok(lines.findIndex((l) => /statuses\//.test(l)) < lines.findIndex((l) => /^pr merge 1 /.test(l)));
});

test('a refreshed head whose dispatched check failed is marked failure, and not merged (#444)', STUB_TEST, () => {
  const runs = [{ name: 'Tests', status: 'completed', conclusion: 'action_required' }, { name: 'Tests', status: 'completed', conclusion: 'failure' }];
  const r = runStep({ prs: { 1: { labels: LOW, runs, status: raw([own('pending')]) } } });
  assert.equal(r.code, 0, r.log);
  assert.doesNotMatch(r.calls, /^pr merge/m);
  assert.deepEqual(statusPosts(r.calls).map((p) => [p.sha, p.state]), [[A, 'failure']], r.calls);
});

test('its own status already right: no second post; a head it never refreshed gets none (#444)', STUB_TEST, () => {
  const going = [{ name: 'Tests', status: 'in_progress', conclusion: null }];
  const same = runStep({ prs: { 1: { labels: LOW, runs: going, status: raw([own('pending')]) } } });
  assert.equal(same.code, 0, same.log);
  assert.deepEqual(statusPosts(same.calls), [], 'already pending: nothing posted');
  const plain = runStep({ prs: { 1: { labels: LOW, green: true } } });
  assert.equal(plain.code, 0, plain.log);
  assert.match(plain.calls, /^pr merge 1 /m);
  assert.deepEqual(statusPosts(plain.calls), [], 'an owner\'s head with its own pull_request checks needs no status from Automerge');
  assert.doesNotMatch(plain.calls, /^pr comment/m);
});

test('another context still pending holds the merge; our own pending one does not (#444)', STUB_TEST, () => {
  const r = runStep({ prs: { 1: { labels: LOW, green: true, status: raw([own('pending'), { context: 'ci/x', state: 'pending' }]) } } });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /checks pending/, r.log);
  assert.doesNotMatch(r.calls, /^pr merge/m);
});

test('a status or comment the API refuses is a warning, not a failed run, and the merge still happens (#444)', STUB_TEST, () => {
  const runs = [{ name: 'Tests', status: 'completed', conclusion: 'success' }];
  const r = runStep({ prs: { 1: { labels: LOW, runs, status: raw([own('pending')]) } }, fail: [{ call: /statuses\// }] });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /::warning::#1: could not set automerge\/checks/, r.log);
  assert.match(r.calls, /^pr merge 1 /m);
  const u = runStep({ prs: { 1: { labels: LOW, green: true, behind: 2 } }, fail: [{ call: /^pr comment/ }, { call: /statuses\// }] });
  assert.equal(u.code, 0, u.log);
  assert.match(u.log, /#1: branch updated to ccccccc/);
  assert.match(u.log, /::warning::#1: could not comment/, u.log);
});
