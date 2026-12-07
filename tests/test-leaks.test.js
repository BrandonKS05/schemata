// #391: no test leaves a process running, and no test signals a process it did not start.
//   - No test file finds processes by name to signal them (the p-kill and kill-all tools): each kills only what it started, by pid or
//     by the process group it started (tests/helpers/poller-sandbox.js).
//   - npm test (scripts/test.js) gives the tests a TMPDIR of their own for the run; afterwards any process whose command
//     line still names that folder (a poller from a test that was killed before its cleanup, say) is listed, stopped and
//     counted as a failure. Only that run's folder is looked for, so another run's processes and the real poller (which
//     runs from the repository's .git) are never touched.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(path.join(dir, e.name)) : /\.js$/.test(e.name) ? [path.join(dir, e.name)] : []);
const NAMED = new RegExp('\\b(' + ['p' + 'kill', 'kill' + 'all'].join('|') + ')\\b');

test('no test finds processes by name to signal them (#391)', () => {
  const hits = files(path.join(ROOT, 'tests')).filter((f) => NAMED.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f));
  assert.deepEqual(hits, []);
});

test('strays lists the processes that name a folder, and stop ends exactly those (#391)', { skip: process.platform === 'win32', timeout: 30000 }, async () => {
  const { strays, stop } = require(path.join(ROOT, 'scripts', 'test-strays.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strays-'));
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'strays-other-'));
  const mine = spawn('sh', ['-c', 'sleep 60; :', path.join(dir, 'x')], { stdio: 'ignore', detached: true });
  const theirs = spawn('sh', ['-c', 'sleep 60; :', path.join(other, 'x')], { stdio: 'ignore', detached: true });
  try {
    await new Promise((r) => setTimeout(r, 200));
    const found = strays(dir);
    assert.deepEqual(found.map((p) => p.pid), [mine.pid], JSON.stringify(found));
    assert.match(found[0].command, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.deepEqual(strays(path.join(os.tmpdir(), 'strays-none-' + process.pid)), []);
    const gone = new Promise((r) => mine.on('exit', r));
    stop(found);
    await gone;
    assert.deepEqual(strays(dir), []);
    process.kill(theirs.pid, 0);   // the other folder's process is untouched (throws if it was killed)
  } finally {
    for (const c of [mine, theirs]) { try { process.kill(-c.pid, 'SIGKILL'); } catch (e) {} }
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true });
  }
});

test('npm test runs the tests with a TMPDIR of their own and fails on anything left running in it (#391)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'test.js'), 'utf8');
  assert.match(src, /mkdtempSync\(path\.join\(os\.tmpdir\(\), 'schemata-test-run-'\)\)/);
  assert.match(src, /TMPDIR: runTmp/);
  assert.match(src, /strays\(runTmp\)/);
  assert.match(src, /stop\(left\)/);
  assert.match(src, /step\('no process left running/);
});
