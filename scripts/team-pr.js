'use strict';
// What the Team stats workflow does with a regenerated README (#97): it never pushes to main. It opens one PR from the
// team-stats branch (labelled infra, risk:low, automerge), or updates the one already open, or does nothing.
// The stats PR's own merge starts the workflow again; its subject tells it to stop there, so it never loops.
// branchSame: team-stats already holds this exact README. Then an open PR is left alone (no push, no new Tests
// dispatch, which would cancel the run in flight and could starve the PR of a green run forever); with no PR open,
// 'open': open one from the branch as it is, without pushing it again (#429: while Actions may not open PRs, every
// run would otherwise force-push the same README).
//   CHANGED=1|0 EXISTING_PR=<n or empty> HEAD_SUBJECT=<subject> BRANCH_SAME=1|0 node scripts/team-pr.js
//   → prints the action: none | create (push, open a PR) | update (push) | open (open a PR, no push)
const BRANCH = 'team-stats', TITLE = 'README: team stats', LABELS = ['infra', 'risk:low', 'automerge'];

function decideTeamPr({ changed, existingPr, headSubject, branchSame } = {}) {
  const base = { branch: BRANCH, title: TITLE, labels: LABELS.slice() };
  if (String(headSubject || '').startsWith(TITLE)) return { action: 'none', ...base };
  if (!changed) return { action: 'none', ...base };
  if (existingPr && branchSame) return { action: 'none', ...base };
  if (branchSame) return { action: 'open', ...base };
  return { action: existingPr ? 'update' : 'create', ...base };
}

module.exports = { decideTeamPr, BRANCH, TITLE, LABELS };

if (require.main === module) {
  const e = process.env;
  console.log(decideTeamPr({ changed: e.CHANGED === '1', existingPr: e.EXISTING_PR ? Number(e.EXISTING_PR) : null, headSubject: e.HEAD_SUBJECT, branchSame: e.BRANCH_SAME === '1' }).action);
}
