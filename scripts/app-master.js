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

// The lock (#270): LOCK holds the pid of the app-master run that is building. It is created atomically (an exclusive
// create, 'wx'), so two runs started together cannot both take it. A lock is held while its pid is alive (EPERM from
// kill(pid, 0) means alive: another user's process) and is an app-master process (ps), so a dead pid, or a pid the
// system has since given to something else, is stale. A stale lock is broken under a second exclusive file
// (LOCK.break) that re-reads the lock first, so one run breaking it can never delete the fresh lock another just took.
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function isMaster(pid) {
  try { return /app-master/.test(String(execFileSync('ps', ['-p', String(pid), '-o', 'command='], { stdio: ['ignore', 'pipe', 'ignore'] }))); }
  catch (e) { return false; }
}
const held = (pid) => pid > 0 && pid !== process.pid && alive(pid) && isMaster(pid);
// the pid in LOCK: null when there is no lock; a lock just created may not have its pid yet, so an empty one is read
// again for a moment before it counts as empty (0)
function lockPid() {
  for (let i = 0; i < 10; i++) {
    let text;
    try { text = fs.readFileSync(LOCK, 'utf8').trim(); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    if (text) return Number(text) || 0;
    nap(50);
  }
  return 0;
}
const create = () => { try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } };
function busy(pid) { fs.writeFileSync(AGAIN, String(Date.now())); log(`a build is running (pid ${pid}); it will go again when done`); return false; }
function takeLock() {
  for (let tries = 0; tries < 5; tries++) {
    if (create()) return true;
    const pid = lockPid();
    if (pid === null) continue;                    // released meanwhile: try again
    if (held(pid)) return busy(pid);
    // stale: break it, but only under LOCK.break, and only if it still names the same stale pid
    const brk = LOCK + '.break';
    try { if (Date.now() - fs.statSync(brk).mtimeMs > 10000) fs.rmSync(brk, { force: true }); } catch (e) {}   // a breaker that died
    let mine = false;
    try { fs.writeFileSync(brk, String(process.pid), { flag: 'wx' }); mine = true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (!mine) { nap(100); continue; }            // another run is breaking it: look again
    try {
      const now = lockPid();
      if (now !== null && now !== pid && held(now)) return busy(now);
      if (now === pid) fs.rmSync(LOCK, { force: true });
      if (create()) return true;
    } finally { fs.rmSync(brk, { force: true }); }
  }
  const pid = lockPid();
  return busy(pid || '?');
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
