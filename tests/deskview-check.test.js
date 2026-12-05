'use strict';

// The Desk View helper check of `npm test` (selftest + seentest), run on its own with stub helpers, so no Vision, no
// swiftc and no timing is involved. Interface assumed for scripts/deskview-check.js (the implementer may adjust it,
// but then flags it on #160 rather than changing these tests):
//   node scripts/deskview-check.js            runs only the deskview step of scripts/test.js and exits 1 if a check fails
//   DESKVIEW_HELPER   path of the helper binary (default build/deskview)
//   DESKVIEW_SWIFT    path of the source it is compared with for staleness (default native/deskview.swift)
//   DESKVIEW_SKIP_BUILD=1   never build, just check what is at DESKVIEW_HELPER
//   DESKVIEW_BUILD_CMD      shell command run instead of `npm run build:deskview` when a build is needed; it gets
//                           DESKVIEW_OUT, the path it must write the binary to. The check builds to a temp path
//                           and renames it onto DESKVIEW_HELPER, so a running check never sees a half-written binary.
//   DESKVIEW_FORCE=1        run even where there is no macOS/swiftc (these tests must run on Linux CI)
// Each step prints "ok   <name>" or "FAIL <name>  (<detail>)", like scripts/test.js.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'deskview-check.js');
const GOOD = '{"type":"seen","page":[[0.4,0.6],[0.6,0.6],[0.6,0.8],[0.4,0.8]],"pageConf":0.9}';
const posix = process.platform !== 'win32';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dvcheck-'));
// A stub helper (a shell script). seentest prints `first` the first `quietCalls` times it runs, then GOOD (or nothing, if never).
const stub = (dir, { quietCalls = 0, alwaysQuiet = false } = {}) => {
  const file = path.join(dir, 'deskview'), counter = path.join(dir, 'seen-calls');
  fs.writeFileSync(counter, '0');
  fs.writeFileSync(file, `#!/bin/sh
case "$1" in
  selftest) echo '{"selftest":"pass"}' ;;
  seentest)
    n=$(cat "${counter}"); n=$((n+1)); echo $n > "${counter}"
    if [ ${alwaysQuiet ? 1 : 0} -eq 1 ] || [ $n -le ${quietCalls} ]; then exit 0; fi
    echo '${GOOD}' ;;
esac
`);
  fs.chmodSync(file, 0o755);
  return { file, calls: () => +fs.readFileSync(counter, 'utf8') };
};
const env = (extra) => Object.assign({}, process.env, { DESKVIEW_FORCE: '1', DESKVIEW_SKIP_BUILD: '1' }, extra);
const check = (extra) => { const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', timeout: 60000, env: env(extra) }); return { status: r.status, out: (r.stdout || '') + (r.stderr || '') }; };
const skip = posix ? {} : { skip: 'needs a POSIX shell for the stub helper' };

test('a working helper passes both checks', skip, () => {
  const dir = tmp(), h = stub(dir);
  const r = check({ DESKVIEW_HELPER: h.file });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /ok\s+deskview selftest/);
  assert.match(r.out, /ok\s+deskview seentest .*finds the page/);
  assert.doesNotMatch(r.out, /seentest retry/);
  assert.equal(h.calls(), 1);
});

test('seentest that prints nothing once is retried once, logs why, and passes', skip, () => {
  const dir = tmp(), h = stub(dir, { quietCalls: 1 });
  const r = check({ DESKVIEW_HELPER: h.file });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /seentest retry: \S+/);
  assert.equal(h.calls(), 2);
  assert.match(r.out, /ok\s+deskview seentest/);
});

test('a second failure still fails, after exactly one retry', skip, () => {
  const dir = tmp(), h = stub(dir, { alwaysQuiet: true });
  const r = check({ DESKVIEW_HELPER: h.file });
  assert.equal(r.status, 1, r.out);
  assert.equal(h.calls(), 2, 'one run and one retry, no more');
  assert.match(r.out, /seentest retry: /);
  assert.match(r.out, /FAIL\s+deskview seentest/);
});

test('with no binary it fails with a message naming the missing binary, not "no page in:"', skip, () => {
  const dir = tmp(), missing = path.join(dir, 'build', 'deskview');
  const r = check({ DESKVIEW_HELPER: missing });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /FAIL/);
  assert.ok(r.out.includes(missing) || /build\/deskview/.test(r.out), 'names the binary: ' + r.out);
  assert.match(r.out, /missing|not found|does not exist|no such/i);
  assert.doesNotMatch(r.out, /no page in:/);
});

test('when the build fails the message says the build failed and names the binary', skip, () => {
  const dir = tmp(), missing = path.join(dir, 'deskview');
  const r = check({ DESKVIEW_HELPER: missing, DESKVIEW_SKIP_BUILD: '', DESKVIEW_BUILD_CMD: 'echo compile error >&2; exit 1' });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /FAIL\s+build/i);
  assert.ok(r.out.includes(missing) || /deskview/.test(r.out));
  assert.match(r.out, /build failed|failed to build|build:deskview/i);
  assert.doesNotMatch(r.out, /no page in:/);
});

test('a stale binary whose rebuild fails is reported as stale, not as "no page in:"', skip, () => {
  const dir = tmp(), h = stub(dir, { alwaysQuiet: true }), swift = path.join(dir, 'deskview.swift');
  fs.writeFileSync(swift, '// source');
  const old = new Date(Date.now() - 3600e3), now = new Date();
  fs.utimesSync(h.file, old, old); fs.utimesSync(swift, now, now);
  const r = check({ DESKVIEW_HELPER: h.file, DESKVIEW_SWIFT: swift, DESKVIEW_SKIP_BUILD: '', DESKVIEW_BUILD_CMD: 'exit 1' });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /stale/i);
  assert.doesNotMatch(r.out, /no page in:/);
});

test('a stale binary is rebuilt to a temp path and renamed into place', skip, () => {
  const dir = tmp(), h = stub(dir), swift = path.join(dir, 'deskview.swift'), log = path.join(dir, 'out-path');
  fs.writeFileSync(swift, '// source');
  const old = new Date(Date.now() - 3600e3), now = new Date();
  fs.utimesSync(h.file, old, old); fs.utimesSync(swift, now, now);
  // the "build" copies a working stub to DESKVIEW_OUT and records where it was told to write
  const good = path.join(dir, 'good-stub'); fs.copyFileSync(h.file, good); fs.chmodSync(good, 0o755);
  const r = check({ DESKVIEW_HELPER: h.file, DESKVIEW_SWIFT: swift, DESKVIEW_SKIP_BUILD: '', DESKVIEW_BUILD_CMD: `echo "$DESKVIEW_OUT" > "${log}"; cp "${good}" "$DESKVIEW_OUT"; chmod +x "$DESKVIEW_OUT"` });
  assert.equal(r.status, 0, r.out);
  const out = fs.readFileSync(log, 'utf8').trim();
  assert.notEqual(path.resolve(out), path.resolve(h.file), 'the build writes to a temp path, not onto the binary');
  assert.ok(fs.statSync(h.file).mtimeMs >= fs.statSync(swift).mtimeMs, 'the new binary is newer than the source');
  assert.equal(fs.existsSync(out), false, 'the temp file was renamed away');
});

test('two checks at once in one checkout do not break each other', skip, async () => {
  const dir = tmp(), h = path.join(dir, 'deskview'), good = stub(tmp()), swift = path.join(dir, 'deskview.swift'), outs = path.join(dir, 'outs');
  fs.writeFileSync(swift, '// source');
  fs.mkdirSync(outs);
  // a slow build: it writes its binary only after half a second
  const build = `sleep 0.5; echo "$DESKVIEW_OUT" > "${outs}/$$"; cp "${good.file}" "$DESKVIEW_OUT"; chmod +x "$DESKVIEW_OUT"`;
  const one = () => new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT], { env: env({ DESKVIEW_HELPER: h, DESKVIEW_SWIFT: swift, DESKVIEW_SKIP_BUILD: '', DESKVIEW_BUILD_CMD: build }) });
    let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
    p.on('close', (status) => resolve({ status, out }));
  });
  const [a, b] = await Promise.all([one(), one()]);
  assert.equal(a.status, 0, a.out);
  assert.equal(b.status, 0, b.out);
  const paths = fs.readdirSync(outs).map(f => fs.readFileSync(path.join(outs, f), 'utf8').trim());
  assert.ok(paths.length >= 1);
  if (paths.length === 2) assert.notEqual(paths[0], paths[1], 'concurrent builds write to different temp files');
  paths.forEach(p => assert.notEqual(path.resolve(p), path.resolve(h)));
});
