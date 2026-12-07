'use strict';
// A temp git repository for the main-branch poller (#391): scripts/ copied in, the poller in .git/schemata-apps/, and a
// `git` on PATH that fails (so the poller only loops and never builds). Every process a test starts here is started in
// a process group of its own (detached), and done() kills exactly those groups, then waits until they are gone: no test
// signals anything it did not start, and nothing is found by name.
// Each poller is also told its parent (SCHEMATA_POLLER_PARENT = this test process) and naps 1 s, so if this process dies
// before done() runs (a killed test run), the poller sees it within a second or two and exits by itself.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const SCRIPTS = path.join(__dirname, '..', '..', 'scripts');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const groupAlive = (pgid) => { try { process.kill(-pgid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) return false; await wait(50); } return true; }

function sandbox(prefix = 'poller-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const git = path.join(dir, '.git'), tools = path.join(git, 'schemata-apps'), bin = path.join(dir, 'bin');
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true }); fs.mkdirSync(bin);
  for (const f of fs.readdirSync(SCRIPTS)) if (/\.(js|sh)$/.test(f)) fs.copyFileSync(path.join(SCRIPTS, f), path.join(dir, 'scripts', f));
  const genv = {}; for (const k of Object.keys(process.env)) if (!/^GIT_/.test(k)) genv[k] = process.env[k];
  spawnSync('git', ['init', '-q'], { cwd: dir, env: genv });
  fs.mkdirSync(tools, { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'app-from-main.sh'), path.join(tools, 'app-from-main.sh'));
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexit 1\n'); fs.chmodSync(path.join(bin, 'git'), 0o755);
  const env = { ...genv, PATH: bin + ':' + process.env.PATH, SCHEMATA_POLLER_PARENT: String(process.pid), SCHEMATA_POLLER_NAP: '1' };
  const groups = new Set();
  const log = path.join(git, 'schemata-apps.log');
  const pidfile = path.join(tools, 'app-from-main.pid');
  // start the poller (or any command) in a group of its own
  const start = (cmd = 'sh', args = [path.join(tools, 'app-from-main.sh')], extraEnv = {}) => {
    const c = spawn(cmd, args, { cwd: dir, env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    const out = { text: '' };
    c.stdout.on('data', (d) => { out.text += d; }); c.stderr.on('data', (d) => { out.text += d; });
    c.exited = new Promise((r) => c.on('exit', (code, signal) => r({ code, signal })));
    c.out = out; groups.add(c.pid); return c;
  };
  // a group this test started some other way (e.g. app-hooks.js --poller, whose detached child leads its own group)
  const adopt = (pgid) => { if (pgid) groups.add(Number(pgid)); };
  const node = (args, extraEnv = {}) => spawnSync(process.execPath, args, { cwd: dir, env: { ...genv, SCHEMATA_POLLER_PARENT: String(process.pid), SCHEMATA_POLLER_NAP: '1', ...extraEnv }, encoding: 'utf8' });
  const logText = () => { try { return fs.readFileSync(log, 'utf8'); } catch (e) { return ''; } };
  const done = async () => {
    for (const g of groups) { try { process.kill(-g, 'SIGKILL'); } catch (e) {} }
    await until(() => [...groups].every((g) => !groupAlive(g)), 5000);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  return { dir, git, tools, bin, env, log, pidfile, start, adopt, node, logText, done, groups };
}

module.exports = { sandbox, alive, groupAlive, until, wait };
