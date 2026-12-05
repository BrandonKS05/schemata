// README Team section (scripts/team.js, scripts/team-pr.js, #97). No network, no secrets.
// Assumed interface:
//   renderTeam({ agents: [{ color, commits, prs, last }] }) -> markdown table (no markers). The five agents always appear, in the
//     CLAUDE.md order red, purple, green, orange, yellow (ceo, test-writer, ui, core, infra), whatever the input order; role and
//     GitHub App ("schemata-<color>") come from the module, not the input. A missing agent gets 0, 0 and "—".
//     Columns: colour | role | GitHub App | commits on main | PRs merged | last activity.
//   buildStats({ contributors, pulls }) -> { agents: [...] } from GitHub API data: contributors = GET /contributors
//     ([{ login: 'schemata-red[bot]', type: 'Bot', contributions }]), pulls = merged PRs ([{ user: { login }, merged_at }]);
//     last = latest merged_at as YYYY-MM-DD. People and other bots are ignored.
//   applyTeam(readmeText, markdown) -> readmeText with the text between <!-- team:start --> and <!-- team:end --> replaced; throws if
//     a marker is missing; applying the same markdown twice gives the same text.
//   decideTeamPr({ changed, existingPr, headSubject }) -> { action: 'none' | 'create' | 'update', branch, title, labels }
//     A headSubject starting with the stats PR's own title means its merge triggered the run: action 'none'.
//     (existingPr: number of the open team-stats PR or null; headSubject: the subject of the commit that triggered the run).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { renderTeam, buildStats, applyTeam } = require('../scripts/team.js');
const { decideTeamPr } = require('../scripts/team-pr.js');

const root = path.join(__dirname, '..');
const cells = (line) => line.split('|').slice(1, -1).map(s => s.trim());
const rowsOf = (md) => md.split('\n').filter(l => /^\|/.test(l) && !/^\|\s*:?-{2,}/.test(l)).map(cells);
const dataRows = (md) => rowsOf(md).slice(1);   // after the header row

const full = { agents: [
  { color: 'yellow', commits: 5, prs: 2, last: '2026-11-30' }, { color: 'red', commits: 40, prs: 12, last: '2026-12-03' },
  { color: 'green', commits: 22, prs: 9, last: '2026-12-01' }, { color: 'purple', commits: 0, prs: 0, last: null },
  { color: 'orange', commits: 17, prs: 8, last: '2026-12-02' },
] };

test('renderTeam: a header and five rows in the fixed order, whatever the input order', () => {
  const md = renderTeam(full);
  assert.equal(rowsOf(md).length, 6);
  const rows = dataRows(md);
  assert.deepEqual(rows.map(r => r[1]), ['ceo', 'test-writer', 'ui', 'core', 'infra']);
  assert.deepEqual(rows.map(r => r[2]), ['schemata-red', 'schemata-purple', 'schemata-green', 'schemata-orange', 'schemata-yellow']);
  ['red', 'purple', 'green', 'orange', 'yellow'].forEach((c, i) => assert.ok(new RegExp(c, 'i').test(rows[i][0]), rows[i][0]));
});

test('renderTeam: commits, PRs and last activity land in their columns', () => {
  const rows = dataRows(renderTeam(full));
  assert.deepEqual(rows[0].slice(3), ['40', '12', '2026-12-03']);
  assert.deepEqual(rows[2].slice(3), ['22', '9', '2026-12-01']);
  assert.deepEqual(rows[4].slice(3), ['5', '2', '2026-11-30']);
});

test('renderTeam: zero counts print 0 and no last activity prints a dash', () => {
  const rows = dataRows(renderTeam(full));
  assert.deepEqual(rows[1].slice(3), ['0', '0', '—']);
});

test('renderTeam: a missing agent still gets its row, with zeros', () => {
  const md = renderTeam({ agents: [{ color: 'red', commits: 3, prs: 1, last: '2026-12-01' }] });
  const rows = dataRows(md);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[3].slice(1), ['core', 'schemata-orange', '0', '0', '—']);
  assert.deepEqual(renderTeam({ agents: [] }).split('\n').filter(l => /^\|/.test(l)).length, 7);
});

test('renderTeam: same input, same output, and an unknown colour is ignored', () => {
  assert.equal(renderTeam(full), renderTeam(JSON.parse(JSON.stringify(full))));
  const extra = { agents: full.agents.concat([{ color: 'teal', commits: 1, prs: 1, last: '2026-01-01' }]) };
  assert.equal(renderTeam(extra), renderTeam(full));
});

test('buildStats: commits from contributors, PRs and last activity from merged pulls, bots only', () => {
  const stats = buildStats({
    contributors: [
      { login: 'schemata-red[bot]', type: 'Bot', contributions: 40 }, { login: 'BrandonKS05', type: 'User', contributions: 90 },
      { login: 'schemata-green[bot]', type: 'Bot', contributions: 22 }, { login: 'dependabot[bot]', type: 'Bot', contributions: 4 },
    ],
    pulls: [
      { user: { login: 'schemata-green[bot]' }, merged_at: '2026-12-01T10:00:00Z' }, { user: { login: 'schemata-green[bot]' }, merged_at: '2026-11-20T10:00:00Z' },
      { user: { login: 'schemata-green[bot]' }, merged_at: null }, { user: { login: 'BrandonKS05' }, merged_at: '2026-12-03T10:00:00Z' },
      { user: { login: 'schemata-red[bot]' }, merged_at: '2026-12-02T23:59:59Z' },
    ],
  });
  const get = (c) => stats.agents.find(a => a.color === c);
  assert.deepEqual([get('green').commits, get('green').prs, get('green').last], [22, 2, '2026-12-01']);
  assert.deepEqual([get('red').commits, get('red').prs, get('red').last], [40, 1, '2026-12-02']);
  const md = dataRows(renderTeam(stats));
  assert.deepEqual(md[1].slice(3), ['0', '0', '—'], 'purple has nothing');
  assert.ok(!JSON.stringify(stats).includes('BrandonKS05'), 'people are not agents');
});

const README = 'intro\n\n<!-- team:start -->\nold\n<!-- team:end -->\n\noutro\n';
test('applyTeam: replaces only what is between the markers', () => {
  const out = applyTeam(README, '| a |\n| b |');
  assert.equal(out, 'intro\n\n<!-- team:start -->\n| a |\n| b |\n<!-- team:end -->\n\noutro\n');
});

test('applyTeam: the same markdown twice gives the same text (no change, no diff)', () => {
  const once = applyTeam(README, renderTeam(full));
  assert.equal(applyTeam(once, renderTeam(full)), once);
  assert.notEqual(applyTeam(once, renderTeam({ agents: [] })), once);
});

test('applyTeam: a missing marker is an error, not a silent no-op', () => {
  assert.throws(() => applyTeam('no markers here', 'x'));
  assert.throws(() => applyTeam('<!-- team:start -->\nonly the start', 'x'));
});

test('README.md has both markers, start before end, and a table between them', () => {
  const r = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const a = r.indexOf('<!-- team:start -->'), b = r.indexOf('<!-- team:end -->');
  assert.ok(a >= 0 && b > a);
  assert.ok(/^\|.*\|$/m.test(r.slice(a, b)), 'a table sits between the markers');
});

test('decideTeamPr: nothing changed opens nothing, even with a PR already open', () => {
  assert.equal(decideTeamPr({ changed: false, existingPr: null, headSubject: 'Fix a thing (#5)' }).action, 'none');
  assert.equal(decideTeamPr({ changed: false, existingPr: 31, headSubject: 'Fix a thing (#5)' }).action, 'none');
});

test('decideTeamPr: changed with no open PR creates one on team-stats with the title and labels', () => {
  const d = decideTeamPr({ changed: true, existingPr: null, headSubject: 'Fix a thing (#5)' });
  assert.equal(d.action, 'create');
  assert.equal(d.branch, 'team-stats');
  assert.equal(d.title, 'README: team stats');
  assert.deepEqual([...d.labels].sort(), ['automerge', 'infra', 'risk:low']);
});

test('decideTeamPr: changed with a PR already open updates that one, never a second', () => {
  const d = decideTeamPr({ changed: true, existingPr: 31, headSubject: 'Fix a thing (#5)' });
  assert.equal(d.action, 'update');
  assert.equal(d.branch, 'team-stats');
});

test('decideTeamPr: the stats PR merging does not start another (no loop)', () => {
  for (const s of ['README: team stats (#31)', 'README: team stats']) {
    assert.equal(decideTeamPr({ changed: true, existingPr: null, headSubject: s }).action, 'none', s);
  }
});

test('the workflow runs on push to main and by hand, never pushes to main, opens or updates a PR, and has no [skip ci]', () => {
  const dir = path.join(root, '.github', 'workflows');
  const f = fs.readdirSync(dir).find(n => /team/i.test(n) || fs.readFileSync(path.join(dir, n), 'utf8').includes('team-stats'));
  assert.ok(f, 'a workflow for the team section exists');
  const yml = fs.readFileSync(path.join(dir, f), 'utf8');
  assert.ok(/workflow_dispatch/.test(yml));
  assert.ok(/push:\s*\n\s*branches:\s*\[?\s*main/.test(yml), 'on push to main');
  assert.ok(!yml.includes('[skip ci]'), 'the stats PR needs CI to run, or automerge never fires');
  assert.ok(/gh pr (create|edit)|pulls/.test(yml), 'it creates or updates a PR (gh pr create/edit or the API)');
  assert.ok(yml.includes('team-stats'));
  assert.ok(/scripts\/team\.js/.test(yml) && /scripts\/team-pr\.js/.test(yml), 'the workflow calls the scripts');
  assert.ok(!/git push[^\n]*(origin\s+)?(HEAD:)?(refs\/heads\/)?main\b/.test(yml), 'no direct push to main');
  assert.ok(!/secrets\.(?!GITHUB_TOKEN)/.test(yml), 'no secret but GITHUB_TOKEN');
});
