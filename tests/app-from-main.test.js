// #199 review: one poller at a time by a kernel lock (flock on app-from-main.lock, held for the poller's life), a TERM
// handled at once, a pid file that is information only, and a kill command only for a verified poller.
// Runs the real scripts/app-from-main.sh from a temp .git/schemata-apps/ with a stub `git` that finds no origin/main, so
// it never builds anything: it only loops on its sleep.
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
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(fn, ms = 5000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return fn(); }

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poller-')), tools = path.join(dir, '.git', 'schemata-apps'), bin = path.join(dir, 'bin');
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true }); fs.mkdirSync(bin);
  for (const f of fs.readdirSync(SCRIPTS)) if (/\.(js|sh)$/.test(f)) fs.copyFileSync(path.join(SCRIPTS, f), path.join(dir, 'scripts', f));
  const genv = {}; for (const k of Object.keys(process.env)) if (!/^GIT_/.test(k)) genv[k] = process.env[k];
  spawnSync('git', ['init', '-q'], { cwd: dir, env: genv });
  fs.mkdirSync(tools, { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'app-from-main.sh'), path.join(tools, 'app-from-main.sh'));
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexit 1\n'); fs.chmodSync(path.join(bin, 'git'), 0o755);
  // SCHEMATA_POLLER_PARENT: a poller outliving this test process (a killed run) stops by itself (#391)
  const env = { ...genv, PATH: bin + ':' + process.env.PATH, SCHEMATA_POLLER_PARENT: String(process.pid) };
  const kids = [];
  const start = () => {
    const out = { text: '' };
    // a process group of its own: done() kills the poller and everything it started, and nothing else (#391)
    const c = spawn('sh', [path.join(tools, 'app-from-main.sh')], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    c.stdout.on('data', (d) => { out.text += d; }); c.stderr.on('data', (d) => { out.text += d; });
    c.done = new Promise((r) => c.on('exit', (code) => r(code)));
    c.out = out; kids.push(c); return c;
  };
  const extra = (p) => { kids.push(p); return p; };
  const hooks = (...a) => spawnSync(process.execPath, [path.join(dir, 'scripts', 'app-hooks.js'), ...a], { cwd: dir, env: genv, encoding: 'utf8' });
  const pidfile = path.join(tools, 'app-from-main.pid');
  const pidIs = (pid) => { try { return fs.readFileSync(pidfile, 'utf8').trim() === String(pid); } catch { return false; } };
  const done = () => {
    // only what this test started: each poller's own process group, and each extra process by its pid
    kids.forEach((k) => { try { process.kill(-k.pid, 'SIGKILL'); } catch {} try { process.kill(k.pid, 'SIGKILL'); } catch {} });
    kids.forEach((k) => { if (k.stdout) k.stdout.destroy(); if (k.stderr) k.stderr.destroy(); });
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  return { dir, tools, pidfile, pidIs, start, extra, hooks, done };
}

test('a TERM stops the poller at once, mid-sleep, and its pid file goes with it', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    const p = s.start();
    assert.ok(await until(() => s.pidIs(p.pid)), 'the poller wrote its pid');
    await sleep(300);
    process.kill(p.pid, 'SIGTERM');
    const code = await Promise.race([p.done, sleep(5000).then(() => 'timeout')]);
    assert.notEqual(code, 'timeout', 'it did not wait for the sleep to end');
    assert.ok(!fs.existsSync(s.pidfile), 'the pid file is removed');
  } finally { s.done(); }
});

test('a killed poller (even kill -9) frees the lock at once: the next one starts', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    const a = s.start();
    assert.ok(await until(() => s.pidIs(a.pid)));
    process.kill(a.pid, 'SIGKILL'); await a.done;
    const b = s.start();
    assert.ok(await until(() => s.pidIs(b.pid)), 'its sleep child did not keep the lock');
    assert.ok(alive(b.pid));
  } finally { s.done(); }
});

test('a second poller while one runs exits 0, naming the real one', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    const a = s.start();
    assert.ok(await until(() => s.pidIs(a.pid)));
    const b = s.start();
    assert.equal(await b.done, 0);
    assert.match(b.out.text, new RegExp('already running \\(pid ' + a.pid + '\\)'));
    assert.ok(alive(a.pid));
  } finally { s.done(); }
});

test('a stale pid file (a dead pid, or some other live program) does not stop a start, and that pid is never named', { skip: !posix }, async () => {
  const s = sandbox();
  const other = s.extra(spawn('sleep', ['60'], { stdio: 'ignore' }));
  try {
    for (const stale of [spawnSync('sh', ['-c', 'echo $$']).stdout.toString().trim(), String(other.pid)]) {
      fs.writeFileSync(s.pidfile, stale + '\n');
      const p = s.start();
      assert.ok(await until(() => s.pidIs(p.pid)), 'the poller took over the pid file');
      assert.ok(!new RegExp('kill ' + stale + '\\b').test(p.out.text), p.out.text);
      process.kill(p.pid, 'SIGTERM'); await p.done;
    }
    assert.ok(alive(other.pid), 'the unrelated process is untouched');
  } finally { s.done(); }
});

test('six started at once against a stale pid file leave exactly one running, twelve times over', { skip: !posix }, async () => {
  for (let round = 0; round < 12; round++) {
    const s = sandbox();
    try {
      fs.writeFileSync(s.pidfile, spawnSync('sh', ['-c', 'echo $$']).stdout.toString().trim() + '\n');
      const ps = Array.from({ length: 6 }, () => s.start());
      await until(() => ps.filter((p) => p.exitCode === null).length <= 1, 4000);
      await sleep(200);
      const running = ps.filter((p) => p.exitCode === null && alive(p.pid));
      assert.equal(running.length, 1, `round ${round}: ${running.length} running`);
      assert.ok(await until(() => s.pidIs(running[0].pid)), `round ${round}: the pid file names the one running`);
    } finally { s.done(); }
  }
});

test('app:hooks --remove: an editor with the script open is not the poller, and its pid is never named', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    assert.equal(s.hooks().status, 0);                          // installs the scripts (and the hook) into tools
    const a = s.start();
    assert.ok(await until(() => s.pidIs(a.pid)));
    const editor = s.extra(spawn('perl', ['-e', 'sleep 60', path.join(s.tools, 'app-from-main.sh')], { stdio: 'ignore' }));
    await sleep(100);
    fs.writeFileSync(s.pidfile, String(editor.pid) + '\n');     // the pid file now names the editor
    const r = s.hooks('--remove');
    const out = r.stdout + r.stderr;
    assert.equal(r.status, 0, out);
    assert.ok(fs.existsSync(path.join(s.tools, 'app-from-main.sh')), 'the running poller keeps its script');
    assert.match(out, /running/);
    assert.ok(!new RegExp('kill ' + editor.pid + '\\b').test(out), out);
    fs.writeFileSync(s.pidfile, String(a.pid) + '\n');          // the real poller's pid is named
    assert.match(s.hooks('--remove').stdout, new RegExp('kill ' + a.pid + '\\b'));
  } finally { s.done(); }
});

test('app:hooks --remove with no poller but a pid file naming some live program keeps the scripts and names no kill', { skip: !posix }, () => {
  const s = sandbox();
  const other = s.extra(spawn('sleep', ['60'], { stdio: 'ignore' }));
  try {
    assert.equal(s.hooks().status, 0);
    fs.writeFileSync(s.pidfile, String(other.pid) + '\n');
    const r = s.hooks('--remove');
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(s.tools, 'app-from-main.sh')), 'kept');
    assert.ok(!new RegExp('kill ' + other.pid + '\\b').test(r.stdout + r.stderr), r.stdout);
  } finally { s.done(); }
});
