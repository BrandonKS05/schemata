// The main-branch poller must never build from a stale local main (#266). Runs the real scripts/app-from-main.sh against temp git repos (an
// origin, a clone with `main` checked out, a second clone that pushes) with a STUB scripts/app-master.js that only records what main is
// when it is asked to build, and a stub `sleep` so ticks are fractions of a second. Nothing is built, installed or opened; the real .git,
// .git/schemata-apps and /Applications are never touched. Needs git, perl and sh.
// Assumed: the build is the `node "$tools/app-master.js"` call; "built from main" means local `main` is the fetched origin/main commit at the
// time it runs; when main cannot be advanced the poller prints one line matching /main is behind origin\/main \(.+\); not building/ (it may
// repeat it on each retry), builds nothing, and tries again on the next tick once the tree allows it.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const SCRIPTS = path.join(__dirname, '..', 'scripts');
const posix = process.platform !== 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return fn(); }

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-main-'));
  const genv = {}; for (const k of Object.keys(process.env)) if (!/^GIT_/.test(k)) genv[k] = process.env[k];
  Object.assign(genv, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null' });
  const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, env: genv, encoding: 'utf8' }); if (r.status !== 0) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim(); };
  const origin = path.join(dir, 'origin.git'), repo = path.join(dir, 'repo'), other = path.join(dir, 'other');
  git(dir, 'init', '-q', '--bare', origin); git(origin, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(dir, 'clone', '-q', origin, other); git(other, 'checkout', '-q', '-B', 'main');
  fs.writeFileSync(path.join(other, 'f.txt'), 'one\n'); git(other, 'add', '.'); git(other, 'commit', '-q', '-m', 'A'); git(other, 'push', '-q', '-u', 'origin', 'main');
  const A = git(other, 'rev-parse', 'HEAD');
  git(dir, 'clone', '-q', origin, repo); git(repo, 'checkout', '-q', 'main');
  fs.writeFileSync(path.join(other, 'f.txt'), 'two\n'); git(other, 'commit', '-q', '-am', 'B'); git(other, 'push', '-q', 'origin', 'main');
  const B = git(other, 'rev-parse', 'HEAD');
  const tools = path.join(repo, '.git', 'schemata-apps'), bin = path.join(dir, 'bin'), buildLog = path.join(dir, 'builds.log');
  fs.mkdirSync(tools, { recursive: true }); fs.mkdirSync(bin);
  fs.copyFileSync(path.join(SCRIPTS, 'app-from-main.sh'), path.join(tools, 'app-from-main.sh'));
  // the stub build: records which commit `main` is at, in the checkout it was told to build from
  fs.writeFileSync(path.join(tools, 'app-master.js'), `const {execFileSync}=require('child_process');const from=process.env.SCHEMATA_FROM;
const main=execFileSync('git',['rev-parse','main'],{cwd:from,encoding:'utf8'}).trim();
require('fs').appendFileSync(${JSON.stringify(buildLog)}, JSON.stringify({main, branches: process.env.SCHEMATA_MASTER_BRANCHES})+'\\n');\n`);
  fs.writeFileSync(path.join(bin, 'sleep'), '#!/bin/sh\nexec /bin/sleep 0.3\n'); fs.chmodSync(path.join(bin, 'sleep'), 0o755);
  // SCHEMATA_POLLER_PARENT: a poller outliving this test process (a killed run) stops by itself (#391)
  const env = { ...genv, PATH: bin + ':' + process.env.PATH, SCHEMATA_POLLER_PARENT: String(process.pid) };
  const kids = [], out = { text: '' };
  const start = () => {
    const c = spawn('sh', [path.join(tools, 'app-from-main.sh')], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    c.exited = new Promise((r) => c.on('exit', r));
    c.stdout.on('data', (d) => { out.text += d; }); c.stderr.on('data', (d) => { out.text += d; });
    kids.push(c); return c;
  };
  const builds = () => { try { return fs.readFileSync(buildLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  // stop the poller and everything it started (its process group; nothing is found by name, #391), wait until all of
  // them are gone, and only then remove the directory: a git or sleep child still writing into it made rmSync fail with ENOTEMPTY
  const gone = () => spawnSync('pgrep', ['-f', dir]).status !== 0;
  const done = async () => {
    kids.forEach((k) => { try { process.kill(-k.pid, 'SIGKILL'); } catch {} try { process.kill(k.pid, 'SIGKILL'); } catch {} });
    await Promise.all(kids.map((k) => (k.exitCode !== null || k.signalCode ? null : Promise.race([k.exited, sleep(3000)]))));
    await until(gone, 5000);
    kids.forEach((k) => { k.stdout.destroy(); k.stderr.destroy(); });
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  return { dir, repo, A, B, git: (...a) => git(repo, ...a), start, builds, out, done };
}

test('a dirty checked-out main that the incoming commit touches: nothing is built, one line says why (#266)', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    fs.writeFileSync(path.join(s.repo, 'f.txt'), 'my local edit\n');   // the fast-forward to B would overwrite this
    s.start();
    assert.ok(await until(() => /not building/.test(s.out.text)), 'no explanation was printed:\n' + s.out.text);
    await sleep(1200);   // several ticks
    assert.deepEqual(s.builds(), [], 'it built from a stale main: ' + JSON.stringify(s.builds()));
    assert.match(s.out.text, /main is behind origin\/main \(.+\); not building/);
    assert.equal(s.git('rev-parse', 'main'), s.A, 'the local edit was left alone and main not moved');
    assert.equal(fs.readFileSync(path.join(s.repo, 'f.txt'), 'utf8'), 'my local edit\n');
  } finally { await s.done(); }
});

test('the failed tick is retried: once the tree allows it, main advances and that commit is built, once (#266)', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    fs.writeFileSync(path.join(s.repo, 'f.txt'), 'my local edit\n');
    s.start();
    assert.ok(await until(() => /not building/.test(s.out.text)), s.out.text);
    s.git('checkout', '--', 'f.txt');   // the edit is dropped
    assert.ok(await until(() => s.builds().length >= 1), 'no retry built anything:\n' + s.out.text);
    assert.equal(s.builds()[0].main, s.B, 'built from main at the fetched commit');
    await sleep(1000);
    assert.equal(s.builds().length, 1, 'the same commit is not built again');
  } finally { await s.done(); }
});

test('a clean checked-out main is fast-forwarded and built once, as before (#266 guard)', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    s.start();
    assert.ok(await until(() => s.builds().length >= 1), s.out.text);
    assert.equal(s.builds()[0].main, s.B);
    assert.equal(s.builds()[0].branches, 'main');
    await sleep(1000);
    assert.equal(s.builds().length, 1);
    assert.doesNotMatch(s.out.text, /not building/);
  } finally { await s.done(); }
});

test('with another branch checked out, main is moved to origin/main and built (#266 guard)', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    s.git('checkout', '-q', '-b', 'side');
    fs.writeFileSync(path.join(s.repo, 'f.txt'), 'edit on the side branch\n');   // dirty, but main is not checked out here
    s.start();
    assert.ok(await until(() => s.builds().length >= 1), s.out.text);
    assert.equal(s.builds()[0].main, s.B);
    assert.doesNotMatch(s.out.text, /not building/);
  } finally { await s.done(); }
});
