// #337: a gate merge's second parent must be a commit on main. A pull request can add a workflow that calls the merges
// API with its own GITHUB_TOKEN: that merge is signed and authored by github-actions[bot] like the gate's own, but its
// second parent can be any commit (an owner's side branch nobody reviewed). The freshness compare (main...head), which
// the gate reads anyway, lists every commit the head has and main lacks: after the CLEAN review, any commit that is not
// on the branch's own first-parent line came in through a merge and must not be in that list. No extra API call.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const plan = () => require(path.join(ROOT, 'scripts', 'automerge-plan.js'));
const am = () => fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'automerge.yml'), 'utf8');

const RED = 'schemata-red[bot]';
const HIGH = ['ui', 'risk:high', 'automerge'];
const clean = [{ id: 2, user: { login: RED }, commit_id: 'rev', submitted_at: '2026-12-06T01:00:00Z', body: 'Verdict: CLEAN' }];
const merge = (sha, first, second) => ({ sha, verified: true, author: { login: 'github-actions[bot]' }, committer: { login: 'web-flow' }, parents: [{ sha: first }, { sha: second }] });
const plain = (sha, first, who = 'schemata-yellow[bot]') => ({ sha, verified: false, author: { login: who }, committer: { login: 'web-flow' }, parents: [{ sha: first }] });
// unmerged: the freshness compare main...head, {total, shas}: the head's commits that main lacks
const gate = (commits, head, unmerged) => plan().reviewGate({ labels: HIGH, head, reviews: clean,
  compare: { status: 'ahead', total_commits: commits.length, commits }, unmerged });

test('a signed merge that brought in a commit not on main is refused, and that commit is named (#337)', () => {
  // m1 merged an owner's side branch (s1 on top of rev's parent), not main
  const commits = [plain('s1', 'base', 'schemata-green[bot]'), merge('m1', 'rev', 's1')];
  const r = gate(commits, 'm1', { total: 3, shas: ['m1', 's1', 'rev'] });
  assert.equal(r.review, 'stale');
  assert.equal(r.commit, 's1');
  assert.match(r.why, /s1/);
  assert.match(r.why, /not on main/);
});

test('gate merges whose second parents are on main pass (the #288 and #254 shape) (#337)', () => {
  const commits = [plain('x1', 'base'), merge('m1', 'rev', 'x1'), plain('x2', 'x1'), merge('m2', 'm1', 'x2')];
  // main has x1 and x2: only the branch's own line (and its reviewed commits) are missing from main
  assert.equal(gate(commits, 'm2', { total: 3, shas: ['m2', 'm1', 'rev'] }).review, 'ok');
});

test('an incomplete or missing freshness compare is not trusted when anything came after the review (#337)', () => {
  const commits = [plain('x1', 'base'), merge('m1', 'rev', 'x1')];
  assert.equal(gate(commits, 'm1', { total: 400, shas: ['m1'] }).review, 'stale', 'more commits than the list holds');
  assert.equal(gate(commits, 'm1', undefined).review, 'stale', 'no freshness compare');
  // nothing after the review: nothing to check
  assert.equal(plan().reviewGate({ labels: HIGH, head: 'rev', reviews: clean, compare: { status: 'identical', commits: [] } }).review, 'ok');
});

test('the workflow reads the freshness compare once, for behind_by and the commits main lacks, and passes them on (#337)', () => {
  const s = am();
  const loop = s.slice(s.indexOf('# 1. look at every labelled pull request'), s.indexOf('# 2. merge'));
  assert.equal((loop.match(/compare\/main\.\.\.\$sha/g) || []).length, 1, 'one freshness compare per pull request');
  assert.match(loop, /behind=\$\(jq -r '\.behind_by \/\/ empty' <<<"\$fc"\)/);
  assert.match(loop, /unmerged: \$unmerged/);
  assert.match(loop, /\{total: \.total_commits, shas: \[\.commits\[\]\.sha\]\}/);
});
