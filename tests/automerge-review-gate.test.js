// #320: Automerge merges a risk:high pull request only if its newest automated review (posted as schemata-red[bot])
// says "Verdict: CLEAN" and nothing but the gate's own update-branch merges landed after the commit that review saw.
// #298 merged an owner's conflict refresh that no reviewer had seen. The repository is public: a review from anyone
// else, whatever it says, does not count. Also: main-red looks past the first page of runs on main.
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

const RED = 'schemata-red[bot]';
const review = (id, user, commit, verdict, at) => ({ id, user: { login: user }, commit_id: commit, submitted_at: at,
  body: `Automated review (independent reviewer agent), round ${id}.\n\nVerdict: ${verdict}\n\nDetails.` });
// The compare API lists every commit the head has and the reviewed commit lacks, main's own commits included (they come
// in through each merge of main). Only the branch's own line counts: first parents from the head back to the reviewed
// commit. Seen live on #298 and #282, where main's commits showed up after the CLEAN review.
const botMerge = (sha, first, second = 'main-tip') => ({ sha, verified: true, author: { login: 'github-actions[bot]' }, committer: { login: 'web-flow' }, parents: [{ sha: first }, { sha: second }] });
const ownerCommit = (sha, first) => ({ sha, author: { login: 'schemata-green[bot]' }, committer: { login: 'schemata-green[bot]' }, parents: [{ sha: first }] });
const ownerMerge = (sha, first, second = 'main-tip') => ({ sha, author: { login: 'schemata-green[bot]' }, committer: { login: 'schemata-green[bot]' }, parents: [{ sha: first }, { sha: second }] });
const mainCommit = (sha, first) => ({ sha, author: { login: 'schemata-yellow[bot]' }, committer: { login: 'web-flow' }, parents: [{ sha: first }] });
const HIGH = ['ui', 'risk:high', 'automerge'];

test('the newest CLEAN review by schemata-red[bot] names the commit to compare from (#320)', () => {
  const { reviewCommit } = plan();
  const reviews = [review(1, RED, 'aaa', 'ISSUES', '2026-12-05T05:50:09Z'), review(2, RED, 'bbb', 'CLEAN', '2026-12-05T05:53:40Z'),
    { id: 3, user: { login: 'schemata-yellow[bot]' }, commit_id: 'bbb', submitted_at: '2026-12-05T05:52:12Z', body: '' }];
  assert.equal(reviewCommit(reviews), 'bbb');
  assert.equal(reviewCommit([review(1, RED, 'aaa', 'ISSUES', 't1')]), '', 'no CLEAN review');
  assert.equal(reviewCommit([review(1, 'someone', 'aaa', 'CLEAN', 't1')]), '', 'a CLEAN from anyone else does not count');
  assert.equal(reviewCommit([review(1, RED, 'aaa', 'CLEAN', '2026-12-05T01:00:00Z'), review(2, RED, 'bbb', 'ISSUES', '2026-12-05T02:00:00Z')]), '',
    'the newest automated verdict is what counts: ISSUES after a CLEAN is not clean');
});

test('clean at the head: merged (#320)', () => {
  const { reviewGate } = plan();
  const r = reviewGate({ labels: HIGH, head: 'head1', reviews: [review(2, RED, 'head1', 'CLEAN', 't2')], compare: { status: 'identical', commits: [] } });
  assert.equal(r.review, 'ok');
});

test('only the gate\'s update-branch merges after the CLEAN review: merged (#320)', () => {
  const { reviewGate } = plan();
  // main's commits came in through the gate's merges: they are not the branch's own, and do not count
  const commits = [mainCommit('x1', 'base'), botMerge('m1', 'rev', 'x1'), mainCommit('x2', 'x1'), botMerge('m2', 'm1', 'x2')];
  const r = reviewGate({ labels: HIGH, head: 'm2', reviews: [review(2, RED, 'rev', 'CLEAN', 't2')], compare: { status: 'ahead', total_commits: 4, commits },
    unmerged: { total: 3, shas: ['m2', 'm1', 'rev'] } });   // #337: main has x1 and x2
  assert.equal(r.review, 'ok');
});

test('an owner commit after the CLEAN review: not merged, and the commit is named (#320)', () => {
  const { reviewGate } = plan();
  const r = reviewGate({ labels: HIGH, head: 'm2', reviews: [review(2, RED, 'rev', 'CLEAN', 't2')],
    compare: { status: 'ahead', commits: [botMerge('m1', 'rev'), ownerCommit('abc1234def', 'm1'), botMerge('m2', 'abc1234def')] } });
  assert.equal(r.review, 'stale');
  assert.equal(r.commit, 'abc1234def');
  assert.match(r.why, /abc1234/);
  assert.match(r.why, /schemata-green\[bot\]/);
  // a commit that only claims to be the bot's, but is not a merge GitHub made (one parent, not committed by web-flow)
  const forged = { sha: 'f00', author: { login: 'github-actions[bot]' }, committer: { login: 'schemata-green[bot]' }, parents: [{ sha: 'rev' }] };
  assert.equal(reviewGate({ labels: HIGH, head: 'f00', reviews: [review(2, RED, 'rev', 'CLEAN', 't2')], compare: { status: 'ahead', commits: [forged] } }).review, 'stale');
  // the #298 shape: the owner merged main in by hand (a conflict refresh) after the CLEAN review
  const refresh = reviewGate({ labels: HIGH, head: 'r1', reviews: [review(2, RED, 'rev', 'CLEAN', 't2')],
    compare: { status: 'ahead', commits: [mainCommit('x1', 'base'), ownerMerge('r1', 'rev', 'x1')] } });
  assert.equal(refresh.review, 'stale');
  assert.equal(refresh.commit, 'r1');
  // a history that does not lead back to the reviewed commit along first parents is not trusted
  assert.equal(reviewGate({ labels: HIGH, head: 'm9', reviews: [review(2, RED, 'rev', 'CLEAN', 't2')],
    compare: { status: 'ahead', commits: [botMerge('m9', 'elsewhere')] } }).review, 'stale');
});

test('the head no longer contains the reviewed commit (a force push): not merged (#320)', () => {
  const { reviewGate } = plan();
  for (const status of ['diverged', 'behind']) {
    assert.equal(reviewGate({ labels: HIGH, head: 'h', reviews: [review(2, RED, 'rev', 'CLEAN', 't2')], compare: { status, commits: [] } }).review, 'stale', status);
  }
  assert.equal(reviewGate({ labels: HIGH, head: 'h', reviews: [review(2, RED, 'rev', 'CLEAN', 't2')], compare: null }).review, 'stale', 'compare unreadable');
});

test('a risk:high pull request with no CLEAN review: not merged (#320)', () => {
  const { reviewGate } = plan();
  assert.equal(reviewGate({ labels: HIGH, reviews: [], compare: null }).review, 'none');
  assert.equal(reviewGate({ labels: HIGH, reviews: [review(1, RED, 'x', 'ISSUES', 't1')], compare: null }).review, 'none');
});

test('risk:low and unlabelled-risk pull requests are not affected (#320)', () => {
  const { reviewGate } = plan();
  assert.equal(reviewGate({ labels: ['infra', 'risk:low', 'automerge'], reviews: [], compare: null }).review, 'ok');
  assert.equal(reviewGate({ labels: ['automerge'], reviews: [], compare: null }).review, 'ok');
});

test('pick neither merges nor updates a pull request whose review gate failed; the others go on (#320)', () => {
  const { pick } = plan();
  const p = (n, fresh, checks, review) => ({ n, fresh, checks, mergeable: 'MERGEABLE', kick: [], ...(review ? { review } : {}) });
  assert.deepEqual(pick([p(3, 'merge', 'green', 'stale'), p(5, 'merge', 'green', 'ok')], 'merge'), { action: 'merge', n: 5 });
  assert.deepEqual(pick([p(3, 'update', 'green', 'none'), p(7, 'update', 'green')], 'update'), { action: 'update', n: 7 });
  assert.deepEqual(pick([p(3, 'merge', 'pending', 'stale'), p(7, 'update', 'green')], 'update'), { action: 'update', n: 7 }, 'it does not hold the queue');
  assert.deepEqual(pick([p(3, 'merge', 'green', 'stale')], 'merge'), { action: 'none' });
});

test('the CLI: review-commit and review read JSON on stdin (#320)', () => {
  const c = spawnSync(process.execPath, [SCRIPT, 'review-commit'], { input: JSON.stringify([review(2, RED, 'bbb', 'CLEAN', 't2')]), encoding: 'utf8' });
  assert.equal(c.stdout.trim(), 'bbb');
  const g = spawnSync(process.execPath, [SCRIPT, 'review'], { input: JSON.stringify({ labels: HIGH, head: 'c0ffee1', reviews: [review(2, RED, 'bbb', 'CLEAN', 't2')], compare: { status: 'ahead', commits: [ownerCommit('c0ffee1', 'bbb')] } }), encoding: 'utf8' });
  assert.equal(JSON.parse(g.stdout).review, 'stale');
});

test('the workflow: for risk:high only, at most two calls (reviews, compare), and a refused one is named and skipped (#320)', () => {
  const s = am();
  const loop = s.slice(s.indexOf('# 1. look at every labelled pull request'), s.indexOf('# 2. merge'));
  assert.match(loop, /index\("risk:high"\)/);
  assert.match(loop, /pulls\/\$n\/reviews\?per_page=100/);   // every page since #332 round 1
  assert.match(loop, /automerge-plan\.js review-commit/);
  assert.match(loop, /compare\/\$\w+\.\.\.\$sha/);
  assert.match(loop, /automerge-plan\.js review\b/);
  assert.equal((loop.match(/gh api [^\n]*pulls\/\$n\/reviews/g) || []).length, 1);
  assert.match(loop, /review: \$rv\.review/, 'the verdict goes into the record pick reads');
  assert.match(s.split('\non:')[0], /Verdict: CLEAN/, 'the header says so');
});

test('main-red looks past the first page of runs on main (#320, round 2 note on #319)', () => {
  const s = am();
  const step = s.slice(s.indexOf('- name: Open an issue for each check whose newest run on main is red'));
  assert.match(step, /for page in /);
  assert.match(step, /runs\?branch=main&per_page=100&page=\$page/);
});
