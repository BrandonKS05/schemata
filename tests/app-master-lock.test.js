// scripts/app-master.js takes its lock atomically and judges a held lock correctly (#270). The real script runs in a temp git repo with a copy of
// scripts/, a STUB app-quick.js (the "build": it only records, and sleeps so overlaps show) and a stub `npm`. The lock lives in that temp repo's
// .git (schemata-master.lock); the real .git, .git/schemata-apps and /Applications are never touched, and no app is built or opened.
// A --require preload (NODE_OPTIONS) is used to (a) widen the check-then-write window of the old code by pausing after any existsSync of the
// lock, and (b) make process.kill(pid, 0) throw EPERM for one pid, as a process of another user does.
// Assumed (no seam exists, so the temp repo is the seam): the lock is <git-common-dir>/schemata-master.lock containing the holder's pid; a
// holder that is another app-master process is recognised by "app-master" in its command line (ps); a second instance that finds a live holder
// prints "a build is running" (the existing message) and returns without building; the running instance may go again afterwards (AGAIN).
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
async function until(fn, ms = 6000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return fn(); }

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'master-lock-'));
  const genv = {}; for (const k of Object.keys(process.env)) if (!/^GIT_|^SCHEMATA_|^NODE_OPTIONS$/.test(k)) genv[k] = process.env[k];
  Object.assign(genv, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null' });
  const git = (...a) => { const r = spawnSync('git', a, { cwd: dir, env: genv, encoding: 'utf8' }); if (r.status !== 0) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout; };
  git('init', '-q'); git('checkout', '-q', '-B', 'main');
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}\n'); fs.writeFileSync(path.join(dir, 'README'), 'x\n');
  git('add', '.'); git('commit', '-q', '-m', 'init');
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(path.join(SCRIPTS, 'app-master.js'), path.join(dir, 'scripts', 'app-master.js'));
  const log = path.join(dir, 'builds.log'), bin = path.join(dir, 'bin');
  fs.writeFileSync(path.join(dir, 'scripts', 'app-quick.js'), `const fs=require('fs');const t0=Date.now();
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${700});
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({pid:process.ppid, t0, t1:Date.now()})+'\\n');\n`);
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\nmkdir -p node_modules\nexit 0\n'); fs.chmodSync(path.join(bin, 'npm'), 0o755);
  const preload = path.join(dir, 'preload.js');
  fs.writeFileSync(preload, `const fs=require('fs');const real=fs.existsSync;
fs.existsSync=function(p){const r=real.apply(this,arguments);if(String(p).endsWith('schemata-master.lock'))Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,400);return r;};
const kill=process.kill;process.kill=function(pid,sig){if((sig===0)&&process.env.EPERM_PID&&Number(pid)===Number(process.env.EPERM_PID)){throw Object.assign(new Error('operation not permitted'),{code:'EPERM'});}return kill.apply(this,arguments);};\n`);
  const lock = path.join(dir, '.git', 'schemata-master.lock'), again = path.join(dir, '.git', 'schemata-master.again');
  const kids = [];
  const run = (extraEnv = {}, { wide = false } = {}) => {
    const env = { ...genv, PATH: bin + ':' + process.env.PATH, ...extraEnv };
    if (wide || extraEnv.EPERM_PID) env.NODE_OPTIONS = '--require ' + preload;
    const out = { text: '' };
    const c = spawn(process.execPath, [path.join(dir, 'scripts', 'app-master.js'), '--no-open'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.on('data', (d) => { out.text += d; }); c.stderr.on('data', (d) => { out.text += d; });
    c.done = new Promise((r) => c.on('exit', (code) => r(code)));
    c.out = out; kids.push(c); return c;
  };
  const builds = () => { try { return fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const holder = (name, ...args) => {   // a live process whose command line is `node <dir>/.../<name> ...`
    const f = path.join(dir, 'holder', name); fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'setInterval(() => {}, 1000);\n');
    const c = spawn(process.execPath, [f, ...args], { stdio: 'ignore' }); kids.push(c); return c;
  };
  const done = () => { kids.forEach((k) => { try { process.kill(k.pid, 'SIGKILL'); } catch {} }); fs.rmSync(dir, { recursive: true, force: true }); };
  return { dir, lock, again, run, builds, holder, done };
}
// run once on its own, so the merge checkout exists before anything races
async function warm(s) { const c = s.run(); assert.equal(await c.done, 0, c.out.text); assert.equal(s.builds().length, 1, c.out.text); }

test('a single run builds once and removes its lock (#270 guard)', { skip: !posix }, async () => {
  const s = sandbox();
  try { await warm(s); assert.ok(!fs.existsSync(s.lock)); } finally { s.done(); }
});

test('two instances started together: only one proceeds, the other says a build is running (#270)', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    await warm(s);
    const a = s.run({}, { wide: true }), b = s.run({}, { wide: true });
    await Promise.all([a.done, b.done]);
    const told = [a, b].filter((c) => /a build is running/.test(c.out.text));
    assert.equal(told.length, 1, `exactly one instance must be turned away:\n--- a\n${a.out.text}\n--- b\n${b.out.text}`);
    const ranges = s.builds().slice(1).sort((x, y) => x.t0 - y.t0);
    for (let i = 1; i < ranges.length; i++) assert.ok(ranges[i].t0 >= ranges[i - 1].t1, 'two builds overlapped: ' + JSON.stringify(ranges));
  } finally { s.done(); }
});

test('a lock whose pid is dead is stale: the build goes ahead (#270 guard)', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    await warm(s);
    const dead = spawnSync(process.execPath, ['-e', '0']); // exited: its pid is gone
    fs.writeFileSync(s.lock, String(dead.pid || 999999));
    const c = s.run(); assert.equal(await c.done, 0, c.out.text);
    assert.equal(s.builds().length, 2, c.out.text);
  } finally { s.done(); }
});

test('a lock whose pid is alive but is not an app-master process (a reused pid) is stale: the build goes ahead (#270)', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    await warm(s);
    const other = s.holder('unrelated-thing.js');
    await sleep(150);
    fs.writeFileSync(s.lock, String(other.pid));
    const c = s.run(); assert.equal(await c.done, 0, c.out.text);
    assert.equal(s.builds().length, 2, 'the build was skipped for a lock held by an unrelated live pid:\n' + c.out.text);
  } finally { s.done(); }
});

test('a lock held by a live app-master process: this instance goes away and asks it to go again (#270 guard)', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    await warm(s);
    const h = s.holder('app-master.js');
    await sleep(150);
    fs.writeFileSync(s.lock, String(h.pid));
    const c = s.run(); assert.equal(await c.done, 0, c.out.text);
    assert.equal(s.builds().length, 1, 'it built although a build was running');
    assert.match(c.out.text, /a build is running/);
    assert.ok(fs.existsSync(s.again), 'it left the "go again" marker');
    assert.equal(fs.readFileSync(s.lock, 'utf8').trim(), String(h.pid), 'and did not touch the lock');
  } finally { s.done(); }
});

test('EPERM from kill(pid, 0) means the holder is alive, not gone: the lock is not stolen (#270)', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    await warm(s);
    const h = s.holder('app-master.js');   // alive and an app-master process, but another user's as far as kill() can tell
    await sleep(150);
    fs.writeFileSync(s.lock, String(h.pid));
    const c = s.run({ EPERM_PID: String(h.pid) }); assert.equal(await c.done, 0, c.out.text);
    assert.equal(s.builds().length, 1, 'the lock was stolen from a live holder:\n' + c.out.text);
    assert.match(c.out.text, /a build is running/);
    assert.equal(fs.readFileSync(s.lock, 'utf8').trim(), String(h.pid));
  } finally { s.done(); }
});
