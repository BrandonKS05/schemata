'use strict';
// What the Team stats workflow does with a regenerated README (#97): it never pushes to main. It opens one PR from the
// team-stats branch (labelled infra, risk:low, automerge), or updates the one already open, or does nothing.
// The stats PR's own merge starts the workflow again; its subject tells it to stop there, so it never loops.
//   CHANGED=1|0 EXISTING_PR=<n or empty> HEAD_SUBJECT=<subject> node scripts/team-pr.js   → prints the action
const BRANCH = 'team-stats', TITLE = 'README: team stats', LABELS = ['infra', 'risk:low', 'automerge'];

function decideTeamPr({ changed, existingPr, headSubject } = {}) {
  const base = { branch: BRANCH, title: TITLE, labels: LABELS.slice() };
  if (String(headSubject || '').startsWith(TITLE)) return { action: 'none', ...base };
  if (!changed) return { action: 'none', ...base };
  return { action: existingPr ? 'update' : 'create', ...base };
}

module.exports = { decideTeamPr, BRANCH, TITLE, LABELS };

if (require.main === module) {
  const e = process.env;
  console.log(decideTeamPr({ changed: e.CHANGED === '1', existingPr: e.EXISTING_PR ? Number(e.EXISTING_PR) : null, headSubject: e.HEAD_SUBJECT }).action);
}
