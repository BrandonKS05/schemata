'use strict';
// Runs one stubbed Automerge step for tests/helpers/automerge-stub.js (#457), so runStep can stay synchronous:
//   node stub-watchdog.js <config.json>    config: { dir, script, cwd, env, callLimitMs, stepTimeoutMs }
// The step runs under bash in a process group of its own. Each stubbed gh call marks itself in <dir>/inflight/<pid>
// while it runs; a call still marked callLimitMs after it was first seen has stalled. On a stall, on the step's own
// limit, and when the step ends, the whole group is killed, so nothing the step started (the stub, or its jq) is left.
// Writes { code, out, stalled, timedOut } to <dir>/result.json.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const conf = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const inflight = path.join(conf.dir, 'inflight');
fs.mkdirSync(inflight, { recursive: true });

let out = '', stalled = null, timedOut = false, done = false;
const child = spawn('bash', ['-c', conf.script], { cwd: conf.cwd, env: conf.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.on('data', (d) => { out += d; });
child.stderr.on('data', (d) => { out += d; });

const killGroup = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { /* already gone */ } };
const watched = new Map();   // inflight file -> its timer
const look = setInterval(() => {
  let names = [];
  try { names = fs.readdirSync(inflight); } catch (e) { return; }
  for (const f of names) {
    if (watched.has(f)) continue;
    watched.set(f, setTimeout(() => {
      let line = null;
      try { line = fs.readFileSync(path.join(inflight, f), 'utf8'); } catch (e) { return; }   // it finished in time
      if (stalled || done) return;
      stalled = line;
      out += `\nstalled: a stubbed call ran past ${conf.callLimitMs} ms: ${line}\n`;
      killGroup();
    }, conf.callLimitMs));
  }
}, 100);
const stepLimit = setTimeout(() => {
  if (done) return;
  timedOut = true;
  out += `\nthe step ran past ${conf.stepTimeoutMs} ms\n`;
  killGroup();
}, conf.stepTimeoutMs);

// once bash exits, kill what it left behind: a stray holding its output open would otherwise keep 'close' from coming
child.on('exit', () => { done = true; killGroup(); });
child.on('close', (code, signal) => {
  done = true;
  clearInterval(look); clearTimeout(stepLimit);
  for (const t of watched.values()) clearTimeout(t);
  fs.writeFileSync(path.join(conf.dir, 'result.json'), JSON.stringify({ code: code === null ? (signal ? 137 : 1) : code, out, stalled, timedOut }));
});
