// #429: the Team stats workflow when GitHub Actions may not open pull requests (the repository setting is off).
// The workflow step's own script (read from team-stats.yml) runs under bash in a sandbox: a local bare repository as
// origin, a stand-in scripts/team.js, and a stubbed gh that logs its calls and refuses `gh pr create` the way GitHub
// does. Nothing reaches GitHub.
//   - Refused: team-stats keeps the pushed README, the job summary has the compare link, the step exits 0, and no
//     labels or Tests dispatch follow (there is no PR to gate).
//   - Another create failure still fails the step.
//   - A PR already open is updated as before: push, labels, Tests dispatched; no create.
//   - team-stats already holding this README and no PR: no push, one create attempt (refused: summary, exit 0).
//   - team-stats already holding this README and a PR open: nothing at all.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..');
const REFUSED = 'pull request create failed: GraphQL: GitHub Actions is not permitted to create or approve pull requests (createPullRequest)';
const skip = process.platform === 'win32' || spawnSync('bash', ['--version']).status !== 0;

function stepScript() {
  const wf = yaml.load(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'team-stats.yml'), 'utf8'));
  const step = wf.jobs.team.steps.find((s) => /scripts\/team-pr\.js/.test(s.run || ''));
  assert.ok(step, 'the step that runs team-pr.js');
  return step.run;
}

const README = (table) => `# Schemata\n\nText.\n\n<!-- team:start -->\n${table}\n<!-- team:end -->\n`;
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

// a sandbox: origin with main (README with table "old") and, if branchTable is given, team-stats with that table; a
// shallow clone of main as the job's checkout; a stub gh. Runs the step with team.js writing table `next`.
function run({ next = 'new', branchTable = null, pr = '', create = 'refuse' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-stats-'));
  try {
    const seed = path.join(dir, 'seed'), origin = path.join(dir, 'origin.git'), work = path.join(dir, 'work'), bin = path.join(dir, 'bin');
    fs.mkdirSync(path.join(seed, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(seed, 'README.md'), README('old'));
    fs.copyFileSync(path.join(ROOT, 'scripts', 'team-pr.js'), path.join(seed, 'scripts', 'team-pr.js'));
    // the stand-in for the API-reading team.js: writes the table it is given, says whether README changed
    fs.writeFileSync(path.join(seed, 'scripts', 'team.js'), `const fs = require('fs');
const was = fs.readFileSync('README.md', 'utf8'), now = was.replace(/<!-- team:start -->\\n[^]*?\\n<!-- team:end -->/, '<!-- team:start -->\\n' + process.env.TEAM_TABLE + '\\n<!-- team:end -->');
fs.writeFileSync('README.md', now); console.log(now === was ? 'unchanged' : 'changed');\n`);
    git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
    git(seed, 'init', '-q', '-b', 'main'); git(seed, 'add', '-A'); git(seed, 'commit', '-q', '-m', 'Fix a thing (#5)');
    git(seed, 'remote', 'add', 'origin', origin); git(seed, 'push', '-q', 'origin', 'main');
    if (branchTable != null) {
      git(seed, 'checkout', '-q', '-b', 'team-stats');
      fs.writeFileSync(path.join(seed, 'README.md'), README(branchTable));
      git(seed, 'commit', '-q', '-am', 'README: team stats'); git(seed, 'push', '-q', 'origin', 'team-stats');
    }
    git(dir, 'clone', '-q', '--depth', '1', '-b', 'main', 'file://' + origin, work);
    const before = branchTable != null ? git(dir, '--git-dir', origin, 'rev-parse', 'team-stats') : null;
    fs.mkdirSync(bin);
    const log = path.join(dir, 'gh.log');
    fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh
echo "$*" >> "${log}"
case "$1 $2" in
  "pr list") printf '%s\\n' "$GH_STUB_PR" ;;
  "pr create")
    case "$GH_STUB_CREATE" in
      ok) echo "https://github.com/o/r/pull/77"; echo 77 > "${dir}/pr" ;;
      refuse) echo "${REFUSED}" >&2; exit 1 ;;
      *) echo "HTTP 502: Bad Gateway" >&2; exit 1 ;;
    esac ;;
esac
exit 0
`, { mode: 0o755 });
    const summary = path.join(dir, 'summary.md');
    const r = spawnSync('bash', ['-c', stepScript()], {
      cwd: work, encoding: 'utf8',
      env: { PATH: bin + path.delimiter + process.env.PATH, HOME: dir, GH_TOKEN: 'x', GH_REPO: 'o/r', GITHUB_SERVER_URL: 'https://github.com',
             GITHUB_STEP_SUMMARY: summary, TEAM_TABLE: next, GH_STUB_PR: pr, GH_STUB_CREATE: create,
             GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(dir, 'gitconfig') },
    });
    const after = spawnSync('git', ['--git-dir', origin, 'rev-parse', '--verify', '-q', 'team-stats'], { encoding: 'utf8' }).stdout.trim() || null;
    const branchReadme = after ? git(dir, '--git-dir', origin, 'show', 'team-stats:README.md') : null;
    return { status: r.status, out: r.stdout + r.stderr, before, after, branchReadme,
             calls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [],
             summary: fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : '' };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const called = (r, re) => r.calls.some((c) => re.test(c));

test('PR create refused: team-stats keeps the README, the summary links the compare page, exit 0, no labels or dispatch (#429)', { skip, timeout: 30000 }, () => {
  const r = run({ next: 'new', create: 'refuse' });
  assert.equal(r.status, 0, r.out);
  assert.ok(r.after, 'team-stats pushed');
  assert.match(r.branchReadme, /<!-- team:start -->\nnew\n/);
  assert.ok(called(r, /^pr create/), 'it tried');
  assert.ok(!called(r, /^pr edit/), 'no labels: there is no PR');
  assert.ok(!called(r, /^workflow run/), 'no Tests dispatch: there is no PR');
  assert.match(r.summary, /https:\/\/github\.com\/o\/r\/compare\/main\.\.\.team-stats/);
  assert.match(r.summary, /not permitted|may not open/i);
});

test('another PR create failure still fails the step (#429)', { skip, timeout: 30000 }, () => {
  const r = run({ next: 'new', create: 'fail' });
  assert.notEqual(r.status, 0, r.out);
  assert.match(r.out, /502/);
});

test('a PR already open is updated as before: push, labels, Tests dispatched, no create (#429)', { skip, timeout: 30000 }, () => {
  const r = run({ next: 'new', branchTable: 'older', pr: '31' });
  assert.equal(r.status, 0, r.out);
  assert.notEqual(r.after, r.before, 'pushed');
  assert.match(r.branchReadme, /\nnew\n/);
  assert.ok(!called(r, /^pr create/));
  assert.ok(called(r, /^pr edit 31 .*--add-label automerge/));
  assert.ok(called(r, /^workflow run tests\.yml --ref team-stats/));
});

test('team-stats already has this README and no PR: no push, one create attempt; refused, it ends green (#429)', { skip, timeout: 30000 }, () => {
  const r = run({ next: 'new', branchTable: 'new', create: 'refuse' });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.after, r.before, 'no push: the branch already holds it');
  assert.equal(r.calls.filter((c) => /^pr create/.test(c)).length, 1);
  assert.ok(!called(r, /^workflow run/), 'no Tests run when nothing changed');
  assert.match(r.summary, /compare\/main\.\.\.team-stats/);
});

test('team-stats already has this README and no PR, and the create works: labels and Tests, still no push (#429)', { skip, timeout: 30000 }, () => {
  const r = run({ next: 'new', branchTable: 'new', create: 'ok' });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.after, r.before);
  assert.ok(called(r, /^pr edit .*--add-label automerge/));
  assert.ok(called(r, /^workflow run tests\.yml --ref team-stats/));
});

test('team-stats already has this README and its PR is open: nothing at all (#429)', { skip, timeout: 30000 }, () => {
  const r = run({ next: 'new', branchTable: 'new', pr: '31' });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.after, r.before);
  assert.deepEqual(r.calls.filter((c) => !/^pr list/.test(c)), [], 'no gh writes');
});

test('decideTeamPr: team-stats already holds the README and no PR is open: open one without pushing (#429)', () => {
  const { decideTeamPr } = require(path.join(ROOT, 'scripts', 'team-pr.js'));
  assert.equal(decideTeamPr({ changed: true, existingPr: null, headSubject: 'Fix (#5)', branchSame: true }).action, 'open');
  assert.equal(decideTeamPr({ changed: true, existingPr: null, headSubject: 'Fix (#5)', branchSame: false }).action, 'create');
});
