// #397: CI starts the built app hidden and checks that its window loads. With SCHEMATA_SMOKE=1, electron/main.js hands
// the window to electron/smoke.js, which waits for the page's load and its first paint (ready-to-show), probes the main
// UI and the renderer's app version, collects renderer errors, writes a JSON result to SCHEMATA_SMOKE_RESULT and quits
// 0, or 1 on a failure or after 60 s. scripts/check-app-smoke.js checks that result against package.json in the App
// build workflow. Without the flag nothing changes, and nothing in the packaged app sets it.
// Agents never launch Electron, so smoke.js is pure and is driven here with a fake window.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const smoke = () => require(path.join(ROOT, 'electron', 'smoke.js'));
const VERSION = require(path.join(ROOT, 'package.json')).version;

// a fake BrowserWindow: win.on/once (ready-to-show), win.webContents.on (did-finish-load, console-message, ...) and
// executeJavaScript answering with `probe`
function fakeWin(probe) {
  const win = new EventEmitter(), wc = new EventEmitter();
  wc.executeJavaScript = async () => (typeof probe === 'function' ? probe() : probe);
  win.webContents = wc;
  return win;
}
// run startCheck with fake timers; resolve with { code, result } once it exits
function run(win, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-smoke-'));
  const resultPath = path.join(dir, 'smoke.json');
  const timers = [];
  return new Promise((resolve) => {
    smoke().startCheck({
      win, version: VERSION, resultPath, settleMs: 0,
      // the 60 s timeout only fires when a test fires it; shorter ones (the settle after the probe) run right away
      setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); if (ms < 60000) setImmediate(fn); return { unref() {} }; },
      exit: (code) => { const result = JSON.parse(fs.readFileSync(resultPath, 'utf8')); fs.rmSync(dir, { recursive: true, force: true }); resolve({ code, result, timers }); },
      ...opts,
    });
    if (opts.drive) opts.drive(win, timers);
  });
}
const GOOD = { mainUi: true, bridge: 'object', version: VERSION, title: 'Schemata' };
const load = (win) => setImmediate(() => { win.webContents.emit('did-finish-load'); win.emit('ready-to-show'); });

test('smokeMode: only a non-empty SCHEMATA_SMOKE turns the check on (#397)', () => {
  const { smokeMode } = smoke();
  assert.equal(smokeMode({}), null);
  assert.equal(smokeMode({ SCHEMATA_SMOKE: '' }), null);
  assert.equal(smokeMode({ SCHEMATA_SMOKE: '1' }), '1');
  assert.equal(smokeMode({ SCHEMATA_SMOKE: 'desk' }), 'desk');
});

test('a window that loads, paints its main UI and reports package.json\'s version passes: result written, exit 0 (#397)', { timeout: 10000 }, async () => {
  const { code, result } = await run(fakeWin(GOOD), { drive: load });
  assert.equal(code, 0, JSON.stringify(result));
  assert.equal(result.ok, true);
  assert.equal(result.loaded, true);
  assert.equal(result.painted, true);
  assert.equal(result.mainUi, true);
  assert.equal(result.version, VERSION);
  assert.equal(result.expectedVersion, VERSION);
  assert.deepEqual(result.errors, []);
});

test('an uncaught renderer error fails the check (#397)', { timeout: 10000 }, async () => {
  const { code, result } = await run(fakeWin(GOOD), { drive: (win) => setImmediate(() => {
    win.webContents.emit('console-message', {}, 3, 'Uncaught Error: broken on purpose', 1, 'http://127.0.0.1/app.js');
    win.webContents.emit('console-message', {}, 1, 'just a log line', 2, 'http://127.0.0.1/app.js');   // not an error
    load(win);
  }) });
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /Uncaught Error: broken on purpose/);
});

test('a version that differs from package.json\'s fails the check (#397)', { timeout: 10000 }, async () => {
  const { code, result } = await run(fakeWin({ ...GOOD, version: '0.0.1' }), { drive: load });
  assert.equal(code, 1);
  assert.equal(result.version, '0.0.1');
  assert.ok(result.problems.some((p) => /version/.test(p)), result.problems);
});

test('a page that fails to load, a renderer that dies, or a missing main UI fails the check (#397)', { timeout: 10000 }, async () => {
  let r = await run(fakeWin(GOOD), { drive: (win) => setImmediate(() => win.webContents.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'http://127.0.0.1:1/')) });
  assert.equal(r.code, 1); assert.equal(r.result.loaded, false); assert.ok(r.result.problems.some((p) => /ERR_CONNECTION_REFUSED/.test(p)));
  r = await run(fakeWin(GOOD), { drive: (win) => setImmediate(() => win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 11 })) });
  assert.equal(r.code, 1); assert.ok(r.result.problems.some((p) => /crashed/.test(p)));
  r = await run(fakeWin({ ...GOOD, mainUi: false }), { drive: load });
  assert.equal(r.code, 1); assert.ok(r.result.problems.some((p) => /main UI/.test(p)));
});

test('nothing within 60 s: the result says it timed out, exit 1 (#397)', { timeout: 10000 }, async () => {
  const { code, result, timers } = await run(fakeWin(GOOD), { drive: (win, timers) => setImmediate(() => timers.find((t) => t.ms === 60000).fn()) });
  assert.equal(code, 1);
  assert.equal(result.timedOut, true);
  assert.equal(result.ok, false);
  assert.ok(timers.some((t) => t.ms === 60000));
});

test('main.js runs the check only with the flag, and the smoke run starts no camera helper (#397)', () => {
  const main = read('electron/main.js');
  // smoke.js is loaded and started in one place, behind the flag
  const starts = [...main.matchAll(/startCheck\(/g)];
  assert.equal(starts.length, 1, 'one startCheck call');
  const before = main.slice(Math.max(0, starts[0].index - 400), starts[0].index);
  assert.match(before, /if \(SMOKE_MODE === '1'\)/);
  assert.match(main, /const SMOKE_MODE = smokeMode\(process\.env\)/);
  assert.match(main, /require\('\.\/smoke'\)/);
  // the helper: cameraStart and deskviewFind return before running it in any launch check but the Desk View one
  for (const fn of ['cameraStart', 'deskviewFind']) {
    const body = main.slice(main.indexOf(`function ${fn}(`));
    const guard = body.search(/if \(SMOKE_MODE(?: && SMOKE_MODE !== 'desk'| === '1')\) return/);
    const runs = body.search(/spawn\(DESKVIEW|execFileSync\(DESKVIEW/);
    assert.ok(guard > 0 && guard < runs, `${fn} returns before it runs the helper`);
  }
});

test('nothing in the packaged app or its launchers sets SCHEMATA_SMOKE (#397)', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.doesNotMatch(JSON.stringify(pkg.build || {}), /SCHEMATA_SMOKE/);
  const sets = /process\.env\.SCHEMATA_SMOKE\s*=[^=]|SCHEMATA_SMOKE=\S/;
  const files = ['electron/main.js', 'electron/preload.js', 'electron/smoke.js']
    .concat(fs.readdirSync(path.join(ROOT, 'scripts')).filter((f) => /^(app-|install)/.test(f)).map((f) => 'scripts/' + f));
  for (const f of files) assert.doesNotMatch(read(f), sets, f);
  // the one file that sets it is CI's own launcher, which starts a built app for the check (#407)
  const setters = fs.readdirSync(path.join(ROOT, 'scripts')).filter((f) => sets.test(read('scripts/' + f)));
  assert.deepEqual(setters, ['ci-launch-check.sh']);
  // and the bundle check rejects an Info.plist that would set it (LSEnvironment)
  const { check } = require(path.join(ROOT, 'scripts', 'check-app-build.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-smoke-plist-'));
  try {
    const contents = path.join(dir, 'mac-arm64', 'Schemata.app', 'Contents');
    fs.mkdirSync(contents, { recursive: true });
    fs.writeFileSync(path.join(contents, 'Info.plist'), `<plist><dict><key>CFBundleShortVersionString</key><string>${VERSION}</string>`
      + '<key>LSEnvironment</key><dict><key>SCHEMATA_SMOKE</key><string>1</string></dict></dict></plist>');
    assert.ok(check(dir, { version: VERSION }).problems.some((p) => /SCHEMATA_SMOKE/.test(p)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('check-app-smoke: passes a good result, fails a bad or missing one, against package.json\'s version (#397)', () => {
  const { checkResult } = require(path.join(ROOT, 'scripts', 'check-app-smoke.js'));
  const good = { ok: true, loaded: true, painted: true, mainUi: true, version: VERSION, errors: [], problems: [] };
  assert.deepEqual(checkResult(good, VERSION), []);
  assert.ok(checkResult({ ...good, version: '9.9.9' }, VERSION).some((p) => /9\.9\.9/.test(p)));
  assert.ok(checkResult({ ...good, errors: ['Uncaught TypeError: x'] }, VERSION).some((p) => /Uncaught TypeError/.test(p)));
  assert.ok(checkResult({ ...good, loaded: false }, VERSION).length > 0);
  assert.ok(checkResult({ ...good, timedOut: true, ok: false }, VERSION).some((p) => /60 s|timed out/.test(p)));
  assert.ok(checkResult(null, VERSION).length > 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-smoke-cli-'));
  try {
    const f = path.join(dir, 'r.json');
    fs.writeFileSync(f, JSON.stringify(good));
    assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-app-smoke.js'), f]).status, 0);
    fs.writeFileSync(f, JSON.stringify({ ...good, errors: ['Uncaught Error: no'] }));
    assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-app-smoke.js'), f]).status, 1);
    assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-app-smoke.js'), path.join(dir, 'none.json')]).status, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the App build workflow starts the built app hidden with the flag and checks the result; it runs on renderer changes too (#397)', () => {
  const wf = yaml.load(read('.github/workflows/app-build.yml'));
  const paths = wf.on.pull_request.paths;
  for (const p of ['public/**', 'lib/**', 'electron/**', 'scripts/check-app-smoke.js']) assert.ok(paths.includes(p), p);
  const steps = wf.jobs['app-build'].steps;
  // the launch goes through CI's launcher (#407), which runs the app's executable with the flag and a result path
  const start = steps.findIndex((s) => /sh scripts\/ci-launch-check\.sh /.test(s.run || ''));
  assert.ok(start >= 0, 'a step that runs scripts/ci-launch-check.sh');
  const launcher = read('scripts/ci-launch-check.sh');
  assert.match(launcher, /SCHEMATA_SMOKE=1 SCHEMATA_SMOKE_RESULT="\$result" "\$app\/Contents\/MacOS\/\$exe"/);
  assert.ok(steps.slice(start).some((s) => /node scripts\/check-app-smoke\.js/.test(s.run || '')), 'then check-app-smoke');
  const check = steps.findIndex((s) => /check-app-build\.js/.test(s.run || ''));
  assert.ok(check >= 0 && check < start, 'after the bundle check');
  assert.deepEqual(wf.permissions, { contents: 'read' });
  assert.doesNotMatch(read('.github/workflows/app-build.yml'), /secrets\.|ANTHROPIC_API_KEY/);
});
