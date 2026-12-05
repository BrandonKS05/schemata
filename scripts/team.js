'use strict';
// README "Team" section (#97): one row per agent, from the GitHub API. GitHub's Contributors sidebar hides bot accounts,
// so the agents' work shows here instead. The pure parts (buildStats, renderTeam, applyTeam) are tested in
// tests/team.test.js; the CLI fetches the data with `gh api` (GITHUB_TOKEN only) and rewrites README.md in place:
//   node scripts/team.js            update README.md; prints "changed" or "unchanged"
//   node scripts/team.js --print    print the table only
const AGENTS = [
  { color: 'red', role: 'ceo' },
  { color: 'purple', role: 'test-writer' },
  { color: 'green', role: 'ui' },
  { color: 'orange', role: 'core' },
  { color: 'yellow', role: 'infra' },
];
const START = '<!-- team:start -->', END = '<!-- team:end -->';
const DOT = { red: '🔴', purple: '🟣', green: '🟢', orange: '🟠', yellow: '🟡' };
const login = (color) => `schemata-${color}[bot]`;

function buildStats({ contributors = [], pulls = [] } = {}) {
  return {
    agents: AGENTS.map(({ color }) => {
      const c = contributors.find((x) => x && x.login === login(color));
      const merged = pulls.filter((p) => p && p.merged_at && p.user && p.user.login === login(color));
      const last = merged.map((p) => p.merged_at).sort().pop();
      return { color, commits: c ? c.contributions || 0 : 0, prs: merged.length, last: last ? last.slice(0, 10) : null };
    }),
  };
}

function renderTeam({ agents = [] } = {}) {
  const rows = AGENTS.map(({ color, role }) => {
    const a = agents.find((x) => x && x.color === color) || {};
    return `| ${DOT[color]} ${color} | ${role} | schemata-${color} | ${a.commits || 0} | ${a.prs || 0} | ${a.last || '—'} |`;
  });
  return ['| colour | role | GitHub App | commits on main | PRs merged | last activity |',
    '| --- | --- | --- | ---: | ---: | --- |', ...rows].join('\n');
}

function applyTeam(text, markdown) {
  const a = text.indexOf(START), b = text.indexOf(END);
  if (a < 0 || b < 0 || b < a) throw new Error(`README.md needs ${START} and then ${END}`);
  return text.slice(0, a + START.length) + '\n' + markdown.trim() + '\n' + text.slice(b);
}

module.exports = { AGENTS, buildStats, renderTeam, applyTeam };

if (require.main === module) {
  const { execFileSync } = require('child_process');
  const fs = require('fs');
  const path = require('path');
  const repo = process.env.GH_REPO || process.env.GITHUB_REPOSITORY;
  const api = (p) => JSON.parse(execFileSync('gh', ['api', '--paginate', '--slurp', p], { maxBuffer: 64 << 20 }).toString()).flat();
  const stats = buildStats({
    contributors: api(`repos/${repo}/contributors?per_page=100&anon=0`),
    pulls: api(`repos/${repo}/pulls?state=closed&base=main&per_page=100`),
  });
  const md = renderTeam(stats);
  if (process.argv.includes('--print')) { console.log(md); process.exit(0); }
  const file = path.join(__dirname, '..', 'README.md');
  const before = fs.readFileSync(file, 'utf8'), after = applyTeam(before, md);
  if (after !== before) fs.writeFileSync(file, after);
  console.log(after !== before ? 'changed' : 'unchanged');
}
