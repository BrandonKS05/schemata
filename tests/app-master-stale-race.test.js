// #270: breaking a stale lock is safe when several app-master runs find it at once. Each removes the stale lock only
// under LOCK.break and only while it still names the same dead pid, so one run can never delete the fresh lock another
// has just taken: builds never overlap. The real script runs in a temp git repo with a stub app-quick.js (records its
// start and end, and sleeps) and a stub npm; the real .git and /Applications are never touched.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const SCRIPTS = path.join(__dirname, '..', 'scripts');
const posix = process.platform !== 'win32';

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'master-stale-'));
  const env = {}; for (const k of Object.keys(process.env)) if (!/^GIT_|^SCHEMATA_|^NODE_OPTIONS$/.test(k)) env[k] = process.env[k];
  Object.assign(env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null' });
  const git = (...a) => { const r = spawnSync('git', a, { cwd: dir, env, encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); };
  git('init', '-q'); git('checkout', '-q', '-B', 'main');
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}\n'); git('add', '.'); git('commit', '-q', '-m', 'init');
  fs.mkdirSync(path.join(dir, 'scripts')); fs.mkdirSync(path.join(dir, 'bin'));
  fs.copyFileSync(path.join(SCRIPTS, 'app-master.js'), path.join(dir, 'scripts', 'app-master.js'));
  const log = path.join(dir, 'builds.log');
  fs.writeFileSync(path.join(dir, 'scripts', 'app-quick.js'), `const t0=Date.now();Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,300);
require('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({t0, t1:Date.now()})+'\\n');\n`);
  fs.writeFileSync(path.join(dir, 'bin', 'npm'), '#!/bin/sh\nmkdir -p node_modules\nexit 0\n'); fs.chmodSync(path.join(dir, 'bin', 'npm'), 0o755);
  env.PATH = path.join(dir, 'bin') + ':' + process.env.PATH;
  const run = () => { const c = spawn(process.execPath, [path.join(dir, 'scripts', 'app-master.js'), '--no-open'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] }); c.text = ''; c.stdout.on('data', (d) => { c.text += d; }); c.stderr.on('data', (d) => { c.text += d; }); c.done = new Promise((r) => c.on('exit', r)); return c; };
  const builds = () => { try { return fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  return { dir, run, builds, lock: path.join(dir, '.git', 'schemata-master.lock'), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('four runs that find the same stale lock at once never build at the same time, and leave no lock behind (#270)', { skip: !posix }, async () => {
  for (let round = 0; round < 3; round++) {
    const s = sandbox();
    try {
      const warm = s.run(); assert.equal(await warm.done, 0, warm.text);   // the merge checkout exists before the race
      const before = s.builds().length;
      const dead = spawnSync(process.execPath, ['-e', '0']).pid || 999999;
      fs.writeFileSync(s.lock, String(dead));
      const cs = [s.run(), s.run(), s.run(), s.run()];
      const codes = await Promise.all(cs.map((c) => c.done));
      assert.deepEqual(codes, [0, 0, 0, 0], cs.map((c) => c.text).join('\n---\n'));
      const ranges = s.builds().slice(before).sort((a, b) => a.t0 - b.t0);
      assert.ok(ranges.length >= 1, `round ${round}: something built`);
      for (let i = 1; i < ranges.length; i++) assert.ok(ranges[i].t0 >= ranges[i - 1].t1, `round ${round}: builds overlapped: ${JSON.stringify(ranges)}`);
      assert.ok(!fs.existsSync(s.lock), `round ${round}: the lock is released`);
      assert.ok(!fs.existsSync(s.lock + '.break'), `round ${round}: the break file is gone`);
    } finally { s.done(); }
  }
});
