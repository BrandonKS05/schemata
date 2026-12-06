// #320 review round 1 (#332): a "gate merge" is trusted only if GitHub signed it. Author and committer logins come
// from the commit's emails, so a push can claim github-actions[bot] and web-flow; such a commit's second parent could
// carry an owner's side branch that the first-parent walk never visits. GitHub signs the merges its API makes
// (verification.verified, reason "valid": seen on 8ca0911, the update-branch merge on #282), and an owner's push is
// unsigned (6443c01 on #298). Also: the workflow keeps `verified` in its projection, and reads every page of reviews.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const plan = () => require(path.join(ROOT, 'scripts', 'automerge-plan.js'));
const am = () => fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'automerge.yml'), 'utf8');

const RED = 'schemata-red[bot]';
const HIGH = ['core', 'risk:high', 'automerge'];
const clean = [{ id: 2, user: { login: RED }, commit_id: 'rev', submitted_at: '2026-12-06T01:00:00Z', body: 'Automated review (independent reviewer agent), round 2.\n\nVerdict: CLEAN\n' }];
const merge = (sha, first, second, verified) => ({ sha, verified, author: { login: 'github-actions[bot]' }, committer: { login: 'web-flow' },
  parents: [{ sha: first }, { sha: second }] });
const gate = (commits, head) => plan().reviewGate({ labels: HIGH, head, reviews: clean, compare: { status: 'ahead', total_commits: commits.length, commits } });

test('a "gate merge" GitHub did not sign is refused, and named (#332 round 1)', () => {
  const r = gate([merge('m1', 'rev', 'side-branch', false)], 'm1');
  assert.equal(r.review, 'stale');
  assert.equal(r.commit, 'm1');
  assert.match(r.why, /not signed|unsigned|verified/i);
  assert.equal(gate([merge('m1', 'rev', 'side-branch', undefined)], 'm1').review, 'stale', 'no verification field: not trusted');
});

test('a signed gate merge is accepted (#332 round 1)', () => {
  assert.equal(gate([merge('m1', 'rev', 'main-tip', true)], 'm1').review, 'ok');
  assert.equal(gate([merge('m1', 'rev', 'x', true), merge('m2', 'm1', 'y', true)], 'm2').review, 'ok');
  // one unsigned among signed ones is enough to refuse
  assert.equal(gate([merge('m1', 'rev', 'x', true), merge('m2', 'm1', 'y', false)], 'm2').review, 'stale');
});

test('the workflow keeps verification.verified in what it passes to the gate (#332 round 1)', () => {
  const s = am();
  const loop = s.slice(s.indexOf('# 1. look at every labelled pull request'), s.indexOf('# 2. merge'));
  const proj = /compare\/\$rc\.\.\.\$sha"[^\n]*\n[^\n]*\n?[^\n]*commits: \[\.commits\[\] \| \{([^\n]*)\}\]/.exec(loop);
  assert.ok(proj, 'the compare projection');
  assert.match(proj[1], /verified: \.commit\.verification\.verified/);
});

test('every page of reviews is read, so the newest verdict is never on an unread page (#332 round 1)', () => {
  const s = am();
  assert.match(s, /gh api --paginate "repos\/\$GH_REPO\/pulls\/\$n\/reviews\?per_page=100" \| jq -s 'add \/\/ \[\]'/);
});
