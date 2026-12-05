// app:hooks and the main-branch poller (#189). Everything runs in a temp git repository with a copy of scripts/: the real .git, the real
// .git/schemata-apps and /Applications are never touched, and no app is built, installed or opened.
// Assumed:
//   - the poller is scripts/app-from-main.sh or scripts/app-from-main.js (either; the test finds it);
//   - app:hooks copies it, and every script they require, into <git-common-dir>/schemata-apps/ with the others;
//   - "running" is shown by <tools>/app-from-main.pid holding a live pid; `app:hooks --remove` then either leaves the poller's script
//     in place, or prints (stdout or stderr) that the poller is running together with a stop command (launchctl, kill or "login item");
//   - with no live poller, --remove removes the tools folder as before;
//   - the poller's leading comment names /Applications/Schemata.app (not ~/Desktop), says how it is started and stopped, and the paths it
//     names under `.git/schemata-apps/` and `scripts/` exist in what app:hooks copies / in the repo.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync, execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const scriptsDir = path.join(root, 'scripts');
const poller = ['app-from-main.sh', 'app-from-main.js'].find(f => fs.existsSync(path.join(scriptsDir, f)));

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schemata-hooks-'));
  fs.mkdirSync(path.join(dir, 'scripts'));
  for (const f of fs.readdirSync(scriptsDir)) if (/\.(js|sh)$/.test(f)) fs.copyFileSync(path.join(scriptsDir, f), path.join(dir, 'scripts', f));
  const env = {}; for (const k of Object.keys(process.env)) if (!/^GIT_/.test(k)) env[k] = process.env[k];
  env.HOME = dir; env.GIT_CONFIG_GLOBAL = '/dev/null';
  execFileSync('git', ['init', '-q'], { cwd: dir, env });
  const run = (...args) => spawnSync(process.execPath, [path.join(dir, 'scripts', 'app-hooks.js'), ...args], { cwd: dir, env, encoding: 'utf8' });
  return { dir, tools: path.join(dir, '.git', 'schemata-apps'), run, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('the poller is in scripts/', () => {
  assert.ok(poller, 'scripts/app-from-main.sh or scripts/app-from-main.js exists');
});

test('app:hooks copies the poller with the other scripts', () => {
  assert.ok(poller, 'poller exists');
  const s = sandbox();
  try {
    const r = s.run();
    assert.equal(r.status, 0, r.stderr);
    for (const f of ['app-quick.js', 'app-master.js', 'appinstall.js', poller]) assert.ok(fs.existsSync(path.join(s.tools, f)), `${f} copied`);
    assert.equal(fs.readFileSync(path.join(s.tools, poller), 'utf8'), fs.readFileSync(path.join(scriptsDir, poller), 'utf8'));
  } finally { s.done(); }
});

test('every script the hook and the poller need is among the copies', () => {
  assert.ok(poller, 'poller exists');
  const s = sandbox();
  try {
    assert.equal(s.run().status, 0);
    const have = new Set(fs.readdirSync(s.tools));
    const hook = fs.readFileSync(path.join(s.dir, '.git', 'hooks', 'post-commit'), 'utf8');
    for (const m of hook.matchAll(/\$tools\/([\w.-]+\.(?:js|sh))/g)) assert.ok(have.has(m[1]), `the hook runs ${m[1]}`);
    for (const f of [...have].filter(x => x.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(s.tools, f), 'utf8');
      for (const m of src.matchAll(/require\(['"]\.\/([\w.-]+?)(\.js)?['"]\)/g)) assert.ok(have.has(m[1] + '.js'), `${f} requires ${m[1]}`);
    }
    const body = fs.readFileSync(path.join(s.tools, poller), 'utf8');
    for (const m of body.matchAll(/\b(app-[\w-]+\.(?:js|sh)|appinstall\.js)\b/g)) assert.ok(have.has(m[1]), `the poller names ${m[1]}`);
  } finally { s.done(); }
});

test('--remove with no poller running removes the tools folder as before', () => {
  const s = sandbox();
  try {
    assert.equal(s.run().status, 0);
    assert.equal(s.run('--remove').status, 0);
    assert.ok(!fs.existsSync(s.tools));
  } finally { s.done(); }
});

test('--remove does not silently delete a running poller\'s script', async () => {
  assert.ok(poller, 'poller exists');
  const s = sandbox();
  const sleeper = spawn('sleep', ['60'], { stdio: 'ignore' });
  try {
    assert.equal(s.run().status, 0);
    fs.writeFileSync(path.join(s.tools, 'app-from-main.pid'), String(sleeper.pid) + '\n');
    const r = s.run('--remove');
    const out = (r.stdout || '') + (r.stderr || '');
    const kept = fs.existsSync(path.join(s.tools, poller));
    const warned = /running/i.test(out) && /(launchctl|kill|login item)/i.test(out);
    assert.ok(kept || warned, `the script was deleted without a warning. Output: ${out}`);
  } finally { sleeper.kill(); s.done(); }
});

const header = () => {
  const text = fs.readFileSync(path.join(scriptsDir, poller), 'utf8').split('\n');
  const lead = [];
  for (const l of text) { if (/^#!/.test(l)) continue; if (/^\s*(#|\/\/|\*|\/\*)/.test(l) || !l.trim()) lead.push(l); else break; }
  return lead.join('\n');
};

test('the poller\'s header names the real target and how it is started and stopped', () => {
  assert.ok(poller, 'poller exists');
  const h = header();
  assert.ok(h.includes('/Applications/Schemata.app'), 'names /Applications/Schemata.app');
  assert.ok(!/Desktop\/Schemata\.app/.test(h), 'no ~/Desktop/Schemata.app');
  assert.ok(/launchd|launchctl|login item/i.test(h), 'says how it is started (launchd label or login item)');
  assert.ok(/launchctl\s+(bootout|unload|remove|stop)|kill\b|stop/i.test(h), 'says how it is stopped');
});

test('the header\'s paths match the code', () => {
  assert.ok(poller, 'poller exists');
  const h = header();
  const body = fs.readFileSync(path.join(scriptsDir, poller), 'utf8').replace(h, '');
  assert.ok(/\/Applications/.test(body), 'the code builds into /Applications');
  assert.ok(!/Desktop\/Schemata\.app/.test(body));
  const hooks = fs.readFileSync(path.join(scriptsDir, 'app-hooks.js'), 'utf8');
  for (const m of h.matchAll(/scripts\/([\w.-]+\.(?:js|sh))/g)) assert.ok(fs.existsSync(path.join(scriptsDir, m[1])), `scripts/${m[1]} exists`);
  for (const m of h.matchAll(/\.git\/schemata-apps\/([\w.-]+\.(?:js|sh))/g)) assert.ok(fs.existsSync(path.join(scriptsDir, m[1])) || hooks.includes(m[1]), `${m[1]} is installed by app:hooks`);
  if (/schemata-apps\.log/.test(h)) assert.ok(/schemata-apps\.log/.test(hooks + body), 'the log named in the header is the one the code writes');
});
