// #177 review round 1: no push or Tests dispatch when team-stats already has the same README, and a stable table.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { decideTeamPr } = require('../scripts/team-pr.js');
const { renderTeam, buildStats } = require('../scripts/team.js');

test('same README already on team-stats with its PR open: no push, no dispatch', () => {
  assert.equal(decideTeamPr({ changed: true, existingPr: 31, headSubject: 'Fix (#5)', branchSame: true }).action, 'none');
});

test('a different README on team-stats still updates the open PR', () => {
  assert.equal(decideTeamPr({ changed: true, existingPr: 31, headSubject: 'Fix (#5)', branchSame: false }).action, 'update');
});

test('the CLI passes BRANCH_SAME through', () => {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'team-pr.js')], {
    env: { PATH: process.env.PATH, CHANGED: '1', EXISTING_PR: '31', HEAD_SUBJECT: 'Fix (#5)', BRANCH_SAME: '1' }, encoding: 'utf8',
  });
  assert.equal(r.stdout.trim(), 'none');
});

test('the same data renders byte for byte the same, with no times in it', () => {
  const data = { contributors: [{ login: 'schemata-red[bot]', type: 'Bot', contributions: 3 }],
    pulls: [{ user: { login: 'schemata-red[bot]' }, merged_at: '2026-12-02T23:59:59Z' }] };
  const a = renderTeam(buildStats(data)), b = renderTeam(buildStats(JSON.parse(JSON.stringify(data))));
  assert.equal(a, b);
  assert.ok(!/\d{2}:\d{2}/.test(a), 'no time of day');
});

test('the workflow compares with team-stats, passes BRANCH_SAME, and is started by Automerge only after a merge (#307)', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'team-stats.yml'), 'utf8');
  assert.ok(/BRANCH_SAME=/.test(yml));
  assert.ok(/cmp -s/.test(yml));
  // #307: no longer a workflow_run of every Automerge run; Automerge dispatches it after each merge
  assert.ok(!/workflow_run/.test(yml.split('\npermissions:')[0]));
  assert.ok(/"Team stats"/.test(fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'automerge.yml'), 'utf8')));
  assert.ok(/cancel-in-progress: false/.test(yml));
  const dispatch = yml.indexOf('gh workflow run'), none = yml.indexOf('[ "$action" = none ] && exit 0');
  assert.ok(none > 0 && dispatch > none, 'the dispatch comes after the "none" exit');
});
