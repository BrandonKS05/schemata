// #199 review round 1: the poller stops at once on TERM, ignores a pid file whose pid is not a poller, and two starts at
// once give one poller. Runs the real scripts/app-from-main.sh from a temp .git/schemata-apps/ with a stub `git` that
// finds no origin/main, so it never builds anything: it only loops on its sleep.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const SRC = path.join(__dirname, '..', 'scripts', 'app-from-main.sh');
const posix = process.platform !== 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(fn, ms = 5000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return fn(); }

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poller-')), tools = path.join(dir, '.git', 'schemata-apps'), bin = path.join(dir, 'bin');
  fs.mkdirSync(tools, { recursive: true }); fs.mkdirSync(bin);
  fs.copyFileSync(SRC, path.join(tools, 'app-from-main.sh'));
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexit 1\n'); fs.chmodSync(path.join(bin, 'git'), 0o755);
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH };
  const kids = [];
  const start = () => {
    const out = { text: '' };
    const c = spawn('sh', [path.join(tools, 'app-from-main.sh')], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.on('data', (d) => { out.text += d; }); c.stderr.on('data', (d) => { out.text += d; });
    c.done = new Promise((r) => c.on('exit', (code) => r(code)));
    c.out = out; kids.push(c); return c;
  };
  const pidfile = path.join(tools, 'app-from-main.pid');
  // TERM first (the poller kills its sleep), then the sleeps of any that were killed harder, then whatever is left
  const done = () => {
    kids.forEach((k) => { spawnSync('pkill', ['-TERM', '-P', String(k.pid)]); try { process.kill(k.pid, 'SIGKILL'); } catch {} });
    spawnSync('pkill', ['-KILL', '-f', tools]);
    kids.forEach((k) => { k.stdout.destroy(); k.stderr.destroy(); });
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { dir, tools, pidfile, start, done };
}

test('a TERM stops the poller at once, mid-sleep, and its pid file goes with it', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    const p = s.start();
    assert.ok(await until(() => fs.existsSync(s.pidfile) && fs.readFileSync(s.pidfile, 'utf8').trim() === String(p.pid)), 'the poller wrote its pid');
    await sleep(300);                                   // inside its 120 s sleep now
    const t = Date.now();
    process.kill(p.pid, 'SIGTERM');
    const code = await Promise.race([p.done, sleep(5000).then(() => 'timeout')]);
    assert.notEqual(code, 'timeout', 'it did not wait for the sleep to end');
    assert.ok(Date.now() - t < 5000);
    assert.ok(!fs.existsSync(s.pidfile), 'the pid file is removed');
  } finally { s.done(); }
});

test('a pid file holding some other live program is stale: the poller starts, and never says to kill that pid', { skip: !posix }, async () => {
  const s = sandbox();
  const other = spawn('sleep', ['60'], { stdio: 'ignore' });
  try {
    fs.writeFileSync(s.pidfile, String(other.pid) + '\n');
    const p = s.start();
    assert.ok(await until(() => fs.existsSync(s.pidfile) && fs.readFileSync(s.pidfile, 'utf8').trim() === String(p.pid)), 'the poller took over the stale pid file');
    assert.ok(alive(p.pid));
    assert.ok(!new RegExp('kill ' + other.pid).test(p.out.text), p.out.text);
    assert.ok(alive(other.pid), 'the unrelated process is untouched');
  } finally { other.kill(); s.done(); }
});

test('a pid file of a process that is gone is stale too', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    const gone = spawnSync('sh', ['-c', 'echo $$']).stdout.toString().trim();
    fs.writeFileSync(s.pidfile, gone + '\n');
    const p = s.start();
    assert.ok(await until(() => fs.existsSync(s.pidfile) && fs.readFileSync(s.pidfile, 'utf8').trim() === String(p.pid)));
  } finally { s.done(); }
});

test('a pid file naming a live program that is not a poller: --remove keeps the scripts and names no kill', { skip: !posix }, () => {
  const s = sandbox();
  const other = spawn('sleep', ['60'], { stdio: 'ignore' });
  try {
    const scripts = path.join(s.dir, 'scripts');
    fs.mkdirSync(scripts);
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'scripts'))) if (/\.(js|sh)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', 'scripts', f), path.join(scripts, f));
    spawnSync('git', ['init', '-q'], { cwd: s.dir });
    const env = {}; for (const k of Object.keys(process.env)) if (!/^GIT_/.test(k)) env[k] = process.env[k];
    const hooks = (...a) => spawnSync(process.execPath, [path.join(scripts, 'app-hooks.js'), ...a], { cwd: s.dir, env, encoding: 'utf8' });
    assert.equal(hooks().status, 0);
    fs.writeFileSync(s.pidfile, String(other.pid) + '\n');
    const r = hooks('--remove');
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(s.tools, 'app-from-main.sh')), 'kept');
    assert.ok(!new RegExp('kill ' + other.pid).test(r.stdout + r.stderr), r.stdout);
  } finally { other.kill(); s.done(); }
});

test('a second poller while one runs exits, naming the real one', { skip: !posix }, async () => {
  const s = sandbox();
  try {
    const a = s.start();
    assert.ok(await until(() => fs.existsSync(s.pidfile)));
    const b = s.start();
    assert.equal(await b.done, 0);
    assert.match(b.out.text, new RegExp('already running \\(pid ' + a.pid + '\\)'));
    assert.ok(alive(a.pid));
  } finally { s.done(); }
});

test('several started at the same moment leave exactly one running', { skip: !posix }, async () => {
  for (let round = 0; round < 3; round++) {
    const s = sandbox();
    try {
      const ps = [s.start(), s.start(), s.start(), s.start()];
      await sleep(1500);
      const running = ps.filter((p) => p.exitCode === null && alive(p.pid));
      assert.equal(running.length, 1, `round ${round}: ${running.length} running`);
      assert.equal(fs.readFileSync(s.pidfile, 'utf8').trim(), String(running[0].pid));
    } finally { s.done(); }
  }
});
