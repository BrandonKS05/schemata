'use strict';
// #339 round 1: a failed freshness compare must skip that one pull request, not stop the queue run for all of them.
// gh prints its error as JSON on stdout and exits 1; `|| echo '{}'` appended a second document, `unmerged` became
// "null\nnull", --argjson refused it, and under set -e the whole run ended. This runs the real merge step under bash with
// a stub `gh` on PATH: #1 (risk:high) gets a failing compare, #2 a good one.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const yaml = require('js-yaml');
const step = () => yaml.load(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'automerge.yml'), 'utf8')).jobs.merge.steps
  .find((s) => /look at every labelled pull request/.test(s.run || '')).run;

const SHA = { 1: 'a'.repeat(40), 2: 'b'.repeat(40) };
// compare: what the stub answers for #1's freshness compare: [stdout, exit code]
function stubGh(dir, compare1) {
  const pr = (n, labels) => ({ number: n, state: 'open', draft: false, changed_files: 1,
    head: { sha: SHA[n], ref: 'issue-' + n, repo: { full_name: 'o/r' } }, labels: labels.map((name) => ({ name })) });
  const answers = {
    'pulls/1': pr(1, ['core', 'automerge', 'risk:high']),
    'pulls/2': pr(2, ['ui', 'automerge', 'risk:low']),
  };
  const src = `#!/usr/bin/env node
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(path.join(dir, 'calls.log'))}, a.join(' ') + '\\n');
const ANS = ${JSON.stringify(answers)}, SHA = ${JSON.stringify(SHA)}, C1 = ${JSON.stringify(compare1)};
const jqAt = a.indexOf('--jq'), jq = jqAt >= 0 ? a[jqAt + 1] : null;
const out = (v, code = 0) => {
  let s = typeof v === 'string' ? v : JSON.stringify(v);
  if (jq && code === 0) s = execFileSync('jq', ['-r', jq], { input: s }).toString();
  process.stdout.write(s.endsWith('\\n') ? s : s + '\\n');
  process.exit(code);
};
if (a[0] === 'pr' && a[1] === 'list') out([{ number: 1 }, { number: 2 }]);
if (a[0] === 'pr' && a[1] === 'view') out({ mergeable: 'MERGEABLE' });
if (a[0] === 'workflow') out('');
if (a[0] === 'api') {
  const p = a.find((x, i) => i > 0 && !x.startsWith('-') && a[i - 1] !== '--jq' && a[i - 1] !== '-f' && a[i - 1] !== '-X').replace(/^repos\\/o\\/r\\//, '');
  if (ANS[p]) out(ANS[p]);
  if (/^pulls\\/\\d+\\/files/.test(p)) out([{ filename: 'lib/x.js' }]);
  if (/^pulls\\/\\d+\\/reviews/.test(p)) out([]);
  if (p === 'compare/main...' + SHA[1]) out(C1[0], C1[1]);
  if (p.startsWith('compare/main...')) out({ behind_by: 0, total_commits: 1, commits: [{ sha: p.slice(15) }] });
  if (/^actions\\/runs\\?.*per_page=1$/.test(p)) out({ total_count: 0 });
  if (p.startsWith('actions/runs?')) out({ workflow_runs: [] });
  if (/^commits\\/.*\\/status$/.test(p)) out({ state: 'success', total_count: 0 });
}
out('{}');
`;
  fs.writeFileSync(path.join(dir, 'gh'), src, { mode: 0o755 });
}

function run(compare1) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automerge-stub-'));
  try {
    stubGh(dir, compare1);
    const r = spawnSync('bash', ['-c', step()], { cwd: ROOT, encoding: 'utf8', timeout: 60000,
      env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH, GH_REPO: 'o/r', SELF: 'Automerge', GH_TOKEN: 'stub' } });
    return { code: r.status, log: r.stdout + r.stderr, calls: fs.readFileSync(path.join(dir, 'calls.log'), 'utf8') };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('a compare call that fails skips that pull request, and the run goes on to the next one (#339 round 1)', () => {
  const r = run(['{"message":"Server Error","documentation_url":"https://docs.github.com","status":"502"}', 1]);
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1: could not compare it with main/);
  assert.match(r.log, /#2 @ bbbbbbb: 0 behind main/, 'the next pull request was looked at');
  assert.doesNotMatch(r.calls, /pulls\/1\/reviews/, '#1 is skipped at the compare, before its review is read');
});

test('a compare answer that is not a comparison (exit 0) is skipped the same way (#339 round 1)', () => {
  for (const bad of ['not json', '{"message":"Not Found"}', '']) {
    const r = run([bad, 0]);
    assert.equal(r.code, 0, JSON.stringify(bad) + '\n' + r.log);
    assert.match(r.log, /#1: could not compare it with main/, JSON.stringify(bad));
    assert.match(r.log, /#2 @ bbbbbbb/, JSON.stringify(bad));
  }
});

test('a good compare still goes through (the stub itself works) (#339 round 1)', () => {
  const r = run([JSON.stringify({ behind_by: 0, total_commits: 1, commits: [{ sha: SHA[1] }] }), 0]);
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1 @ aaaaaaa: 0 behind main/);
  assert.match(r.log, /#1: risk:high, no CLEAN review/);
  assert.match(r.log, /#2 @ bbbbbbb/);
});
