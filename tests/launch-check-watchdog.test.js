'use strict';
// #477: scripts/ci-launch-check.sh's watchdog was a subshell that napped in a `sleep` and killed that sleep from a TERM
// trap. When the app exited at once, the TERM could reach the subshell before it had recorded the nap's pid (or reach
// the nap before it had started), and the sleep outlived the run, holding the caller's output for the whole watchdog
// time: tests/release-smoke.test.js then timed out as a file (CI run 47755762347). The watchdog is now one process
// that the script's main shell starts and stops itself, so there is no hand-off to race.
// The apps here are fakes (a link to `true`, a shell script, an idle node): nothing real is launched.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const RUNNER = path.join(ROOT, 'scripts', 'ci-launch-check.sh');
const { strays } = require(path.join(ROOT, 'scripts', 'test-strays.js'));
const posix = process.platform !== 'win32';
const TRUE = ['/usr/bin/true', '/bin/true'].find((f) => fs.existsSync(f));

// a fake Schemata.app: its executable is a link to `link`, or a shell script `body`
function fakeApp({ body, link }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'launch-watchdog-')));
  const app = path.join(dir, 'Schemata.app'), macos = path.join(app, 'Contents', 'MacOS');
  fs.mkdirSync(macos, { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), '<plist><dict><key>CFBundleExecutable</key><string>Schemata</string></dict></plist>');
  if (link) fs.symlinkSync(link, path.join(macos, 'Schemata'));
  else fs.writeFileSync(path.join(macos, 'Schemata'), '#!/bin/sh\n' + body + '\n', { mode: 0o755 });
  return { dir, app, result: path.join(dir, 'smoke.json'), log: path.join(dir, 'smoke.log'),
    done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
// the runner on a fake app; the timeout is a hard stop, so a run whose output something still holds fails by name
const launch = (a, env = {}, timeout = 20000) => spawnSync('sh', [RUNNER, a.app, a.result, a.log],
  { encoding: 'utf8', timeout, env: { ...process.env, SCHEMATA_SMOKE: '', ...env } });

test('the watchdog is one process the main shell starts and stops itself: no subshell, trap or sleep (#477)', () => {
  const src = fs.readFileSync(RUNNER, 'utf8').replace(/^\s*#.*$/gm, '');
  assert.doesNotMatch(src, /\btrap\b/, 'no trap: nothing to run in a half-started shell');
  assert.doesNotMatch(src, /\bsleep\b/, 'no sleep: nothing that can outlive the watchdog');
  assert.doesNotMatch(src, /^\s*\(\s*$|\)\s*&\s*$/m, 'no subshell in the background');
  const app = src.indexOf('pid=$!'), dog = src.search(/^watchdog=\$!$/m), wait = src.indexOf('wait "$pid"');
  assert.ok(app >= 0 && dog > app && wait > dog, 'the app starts, then the watchdog, recorded by the main shell, then the wait');
  const kill = src.indexOf('kill "$watchdog"'), reap = src.indexOf('wait "$watchdog"');
  assert.ok(kill > wait && reap > kill, 'once the app has ended the watchdog is stopped, and waited for before anything is printed');
});

test('an app that exits at once: the run ends and leaves nothing running, 60 times in a row (#477)', { skip: !posix || !TRUE, timeout: 120000 }, () => {
  const a = fakeApp({ link: TRUE });   // the fastest app there is: its exit lands on the watchdog's start
  try {
    for (let i = 0; i < 60; i++) {
      const r = launch(a, { SCHEMATA_SMOKE_WATCHDOG: '30' }, 10000);
      assert.equal(r.error, undefined, `run ${i + 1}: something outlived the run and held its output`);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /the app exited with 0/);
    }
    assert.deepEqual(strays(a.dir), [], 'no watchdog left behind');
  } finally { a.done(); }
});

test('an app that never quits is killed after the watchdog time, the log says so, and nothing is left running (#477)', { skip: !posix, timeout: 60000 }, () => {
  // an idle node that names its own path, so a survivor would be seen
  const a = fakeApp({ body: `exec ${JSON.stringify(process.execPath)} -e 'setInterval(() => {}, 1000)' "$0"` });
  try {
    const r = launch(a, { SCHEMATA_SMOKE_WATCHDOG: '1' });
    assert.equal(r.error, undefined, 'ended by the watchdog');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /the watchdog killed the app after 1 s/);
    assert.match(r.stdout, /the app exited with 137/);
    assert.equal(fs.existsSync(a.result), false, 'no result: check-app-smoke fails on that');
    assert.deepEqual(strays(a.dir), [], 'neither the app nor the watchdog is left');
  } finally { a.done(); }
});

test('a watchdog time that is not a whole number of seconds from 1 to a day falls back to 90 s (#477)', { skip: !posix, timeout: 60000 }, () => {
  for (const bad of ['0', 'soon', '99999999999']) {
    const a = fakeApp({ body: 'sleep 1; echo finished' });   // longer than a watchdog that fires at once
    try {
      const r = launch(a, { SCHEMATA_SMOKE_WATCHDOG: bad });
      assert.equal(r.error, undefined, bad);
      assert.match(r.stdout, /finished/, `${bad}: the app ran to its end`);
      assert.match(r.stdout, /the app exited with 0/, bad);
      assert.doesNotMatch(r.stdout, /watchdog killed/, bad);
      assert.deepEqual(strays(a.dir), [], bad);
    } finally { a.done(); }
  }
});

test('without node for the watchdog it says so and starts nothing (#477)', { skip: !posix, timeout: 30000 }, () => {
  const a = fakeApp({ body: 'printf started > "$SCHEMATA_SMOKE_RESULT"' });
  try {
    // a PATH with only what the script itself needs, and no node
    const bin = path.join(a.dir, 'bin');
    fs.mkdirSync(bin);
    for (const tool of ['sh', 'sed', 'rm', 'cat']) {
      const at = spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim();
      assert.ok(at, tool);
      fs.symlinkSync(at, path.join(bin, tool));
    }
    const r = launch(a, { PATH: bin });
    assert.equal(r.error, undefined);
    assert.equal(r.status, 0, 'still 0: check-app-smoke decides, and fails on the missing result');
    assert.match(r.stdout + r.stderr, /::error::[^\n]*node/);
    assert.equal(fs.existsSync(a.result), false, 'the app was not started without a watchdog');
  } finally { a.done(); }
});
