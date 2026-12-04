'use strict';
// The master build is the real app, Schemata.app: main with every agent's branch merged in. The agents keep their
// own apps ("Schemata (<branch>)"). Run by hand it installs at once; the commit hook passes --when-closed, so an app
// that is open is updated once it is quit, never restarted under you. It never touches main, the agents' branches or
// their checkouts: the merging happens in a checkout of its own, .claude/worktrees/_master, on a detached HEAD
// (no branch is created or moved), started over from main every time.
//   - Branches: every local `worktree-*` branch, or SCHEMATA_MASTER_BRANCHES="a b c".
//   - A branch that does not merge cleanly is left out and named, with its conflicting files; the rest still go in.
//   - Committed work only: what an agent has not committed yet is not in its branch.
//   - Runs one at a time: started while a build runs, it asks that run to go again when it is done and returns.
//   npm run app:master   [--no-open]
// The report of the last run is .claude/worktrees/_master/.master-report.json; scripts/app-hooks.js runs this after
// every commit.
const { execFileSync, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Run from a git hook, the environment carries GIT_DIR, GIT_INDEX_FILE and the like for the checkout that committed.
// Left in, every git command below would act on that checkout instead of the merge checkout: it would detach its
// HEAD and merge into it. Each command finds its repository from its own folder instead.
Object.keys(process.env).forEach((k) => { if (/^GIT_/.test(k)) delete process.env[k]; });
const HERE = process.env.SCHEMATA_FROM || path.join(__dirname, '..');   // any checkout of the repository
const git = (cwd, a, opts) => String(execFileSync('git', a, Object.assign({ cwd, env: Object.assign({}, process.env, { SCHEMATA_MASTER_RUN: '1' }) }, opts || {})) || '').trim();
const COMMON = path.resolve(HERE, git(HERE, ['rev-parse', '--git-common-dir']));
const REPO = path.dirname(COMMON);
const MASTER = path.join(REPO, '.claude', 'worktrees', '_master');
const LOCK = path.join(COMMON, 'schemata-master.lock'), AGAIN = path.join(COMMON, 'schemata-master.again');
const log = (m) => console.log(`master: ${m}`);

function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return false; } }
function takeLock() {
  if (fs.existsSync(LOCK)) {
    const pid = Number(fs.readFileSync(LOCK, 'utf8'));
    if (pid && alive(pid)) { fs.writeFileSync(AGAIN, String(Date.now())); log(`a build is running (pid ${pid}); it will go again when done`); return false; }
  }
  fs.writeFileSync(LOCK, String(process.pid));
  return true;
}

function branches() {
  const want = (process.env.SCHEMATA_MASTER_BRANCHES || '').split(/\s+/).filter(Boolean);
  if (want.length) return want;
  return git(REPO, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/worktree-*']).split('\n').filter((b) => b && b !== 'worktree-_master');
}

function prepare() {
  if (!fs.existsSync(path.join(MASTER, '.git'))) {
    log(`making the merge checkout at ${path.relative(REPO, MASTER)}`);
    git(REPO, ['worktree', 'add', '--detach', MASTER, 'main'], { stdio: 'inherit' });
  }
  try { git(MASTER, ['merge', '--abort'], { stdio: 'ignore' }); } catch (e) {}
  git(MASTER, ['checkout', '--detach', '--force', 'main'], { stdio: 'ignore' });
  git(MASTER, ['reset', '--hard', 'main'], { stdio: 'ignore' });
  git(MASTER, ['clean', '-fd', '-e', 'node_modules', '-e', 'dist', '-e', 'build/deskview'], { stdio: 'ignore' });
}

function merge() {
  const report = { at: new Date().toISOString(), main: git(MASTER, ['rev-parse', '--short', 'HEAD']), merged: [], skipped: [] };
  for (const b of branches()) {
    const tip = git(MASTER, ['rev-parse', '--short', b]);
    const r = spawnSync('git', ['merge', '--no-ff', '--no-edit', '-m', `master: merge ${b}`, b], { cwd: MASTER, env: Object.assign({}, process.env, { SCHEMATA_MASTER_RUN: '1' }) });
    if (r.status === 0) { report.merged.push(`${b} @ ${tip}`); continue; }
    let files = [];
    try { files = git(MASTER, ['diff', '--name-only', '--diff-filter=U']).split('\n').filter(Boolean); } catch (e) {}
    try { git(MASTER, ['merge', '--abort'], { stdio: 'ignore' }); } catch (e) { git(MASTER, ['reset', '--hard'], { stdio: 'ignore' }); }
    report.skipped.push({ branch: `${b} @ ${tip}`, conflicts: files });
  }
  return report;
}

// Dependencies of the merged checkout, installed again only when its lockfile changes.
function deps() {
  const lock = path.join(MASTER, 'package-lock.json'), mark = path.join(MASTER, 'node_modules', '.lock-hash');
  const hash = crypto.createHash('sha256').update(fs.readFileSync(lock)).digest('hex');
  if (fs.existsSync(mark) && fs.readFileSync(mark, 'utf8') === hash) return;
  log('installing dependencies');
  execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: MASTER, stdio: 'inherit' });
  fs.writeFileSync(mark, hash);
}

function once() {
  prepare();
  const report = merge();
  fs.writeFileSync(path.join(MASTER, '.master-report.json'), JSON.stringify(report, null, 2) + '\n');
  log(`main ${report.main} + ${report.merged.length} branch(es): ${report.merged.join(', ') || 'none'}`);
  report.skipped.forEach((s) => log(`LEFT OUT ${s.branch}: conflicts in ${s.conflicts.join(', ') || '(unknown files)'}`));
  deps();
  const env = Object.assign({}, process.env, { SCHEMATA_ROOT: MASTER, SCHEMATA_REAL: '1' });
  execFileSync('node', [path.join(__dirname, 'app-quick.js')].concat(process.argv.slice(2)), { stdio: 'inherit', env });
}

if (takeLock()) {
  try {
    do { fs.rmSync(AGAIN, { force: true }); once(); } while (fs.existsSync(AGAIN));
  } catch (e) { console.error('master: ' + (e && e.message || e)); process.exitCode = 1; }
  finally { fs.rmSync(LOCK, { force: true }); }
}
