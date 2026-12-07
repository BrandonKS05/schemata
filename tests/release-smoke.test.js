// #407: before a release gets its files, the release workflow checks the app users install. In the read-only build
// job it mounts the built DMG read-only, checks the app in it (check-app-build, version = the tag), starts it hidden
// with SCHEMATA_SMOKE=1 (scripts/ci-launch-check.sh, the runner the App build workflow uses too) and checks the result
// (check-app-smoke). Only then is the artifact uploaded; the jobs that write wait for the build job and run no repo
// code. The runner is tested here with a fake .app whose executable is a shell script: nothing real is launched.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');
const { elapsed } = require('./helpers/perf');

const ROOT = path.join(__dirname, '..');
const WF = path.join(ROOT, '.github', 'workflows');
const release = () => yaml.load(fs.readFileSync(path.join(WF, 'release.yml'), 'utf8'));
const VERSION = require(path.join(ROOT, 'package.json')).version;
const RUNNER = path.join(ROOT, 'scripts', 'ci-launch-check.sh');

const at = (steps, pred, what) => { const i = steps.findIndex(pred); assert.ok(i >= 0, what); return i; };
const runs = (re) => (s) => re.test(s.run || '');

test('the build job: build, mount the DMG read-only, check its app against the tag, start it hidden, check the result, unmount, then upload (#407)', () => {
  const steps = release().jobs.build.steps;
  const build = at(steps, runs(/npm run build:mac/), 'the build');
  const mount = at(steps, runs(/hdiutil attach[^\n]*-readonly/), 'hdiutil attach -readonly');
  const appCheck = at(steps, runs(/node scripts\/check-app-build\.js [^\n]*--version "\$\{TAG#v\}"/), 'check-app-build with the tag\'s version');
  const smoke = at(steps, runs(/sh scripts\/ci-launch-check\.sh /), 'the hidden launch');
  const result = at(steps, runs(/node scripts\/check-app-smoke\.js /), 'check-app-smoke');
  const detach = at(steps, runs(/hdiutil detach/), 'hdiutil detach');
  const upload = at(steps, (s) => /^actions\/upload-artifact@/.test(s.uses || '') && s.with && s.with.name === 'mac-app', 'the mac-app upload');
  assert.ok(build < mount && mount < appCheck && appCheck < smoke && smoke < result && result < upload, 'build → mount → check → smoke → result → upload');
  assert.ok(detach > result, 'unmounted after the check');
  assert.match(String(steps[detach].if), /always\(\)/, 'unmounted even on a failure');
  assert.equal(steps[upload].if, undefined, 'the upload runs only when every step before it passed');
  // the launch has the flag in its own step only
  const smokeStep = steps[smoke];
  assert.equal(smokeStep.env && smokeStep.env.SCHEMATA_SMOKE, undefined, 'the runner sets the flag itself, for the app only');
  assert.doesNotMatch(fs.readFileSync(path.join(WF, 'release.yml'), 'utf8').replace(/#.*$/gm, ''), /SCHEMATA_SMOKE=/);
});

test('permissions: the build job reads; the jobs that write wait for it and run no repo code (#407)', () => {
  const { jobs, permissions } = release();
  assert.deepEqual(permissions, { contents: 'read' });
  assert.deepEqual(jobs.build.permissions, { contents: 'read' });
  for (const name of ['upload', 'notes']) {
    const j = jobs[name];
    assert.equal(j.permissions.contents, 'write', name);
    const needs = [].concat(j.needs);
    assert.ok(needs.includes('build'), `${name} waits for the build job's checks`);
    for (const s of j.steps) {
      assert.ok(!s.uses || /^actions\/download-artifact@/.test(s.uses), `${name} uses only download-artifact: ${s.uses}`);
      assert.doesNotMatch(s.run || '', /\bnode\b|\bnpm\b|\bnpx\b|scripts\//, `${name} runs no repo code`);
    }
  }
});

test('the App build workflow uses the same runner (#407)', () => {
  const src = fs.readFileSync(path.join(WF, 'app-build.yml'), 'utf8');
  assert.match(src, /sh scripts\/ci-launch-check\.sh /);
});

// a fake Schemata.app whose executable is a shell script `body`
function fakeApp(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-smoke-'));
  const app = path.join(dir, 'Schemata.app'), macos = path.join(app, 'Contents', 'MacOS');
  fs.mkdirSync(macos, { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), '<plist><dict><key>CFBundleExecutable</key><string>Schemata</string>'
    + `<key>CFBundleShortVersionString</key><string>${VERSION}</string></dict></plist>`);
  fs.writeFileSync(path.join(macos, 'Schemata'), '#!/bin/sh\n' + body + '\n', { mode: 0o755 });
  return { dir, app, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('ci-launch-check.sh starts the app\'s executable with the flag and the result path, and prints its log (#407)', { skip: process.platform === 'win32' }, () => {
  const a = fakeApp('echo "flag=$SCHEMATA_SMOKE"; printf \'{"ok":true}\' > "$SCHEMATA_SMOKE_RESULT"; exit 0');
  try {
    const result = path.join(a.dir, 'smoke.json'), log = path.join(a.dir, 'smoke.log');
    // the timeout (#477): a run whose output something still holds fails here by name, not at the file's 60 s limit
    const r = spawnSync('sh', [RUNNER, a.app, result, log], { encoding: 'utf8', timeout: 20000, env: { ...process.env, SCHEMATA_SMOKE: '' } });
    assert.equal(r.error, undefined, 'the run ended by itself');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /flag=1/);
    assert.match(r.stdout, /the app exited with 0/);
    assert.equal(fs.readFileSync(result, 'utf8'), '{"ok":true}');
    assert.match(fs.readFileSync(log, 'utf8'), /flag=1/);
  } finally { a.done(); }
});

test('ci-launch-check.sh: an app that never quits is killed by the watchdog, and the run still ends (#407)', { skip: process.platform === 'win32', timeout: 30000 }, () => {
  const a = fakeApp('exec sleep 60');
  try {
    const took = elapsed();   // a hard stop, not a measurement (tests/helpers/perf.js)
    const r = spawnSync('sh', [RUNNER, a.app, path.join(a.dir, 'smoke.json'), path.join(a.dir, 'smoke.log')],
      { encoding: 'utf8', timeout: 20000, env: { ...process.env, SCHEMATA_SMOKE_WATCHDOG: '1' } });
    assert.equal(r.error, undefined, 'the run ended by itself');
    assert.ok(took() < 15000, 'ended by the watchdog');
    assert.equal(r.status, 0);
    assert.match(r.stdout, /the app exited with 137|killed/);
    assert.equal(fs.existsSync(path.join(a.dir, 'smoke.json')), false, 'no result: check-app-smoke will fail on that');
  } finally { a.done(); }
});

test('check-app-build --version: the app\'s version against a tag; the DMG\'s Applications link is not searched (#407)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-dmg-'));
  try {
    // a mounted DMG: Schemata.app and a link to /Applications-like folder holding another app
    const other = path.join(tmp, 'elsewhere'); fs.mkdirSync(path.join(other, 'Other.app'), { recursive: true });
    const vol = path.join(tmp, 'vol'); fs.mkdirSync(vol);
    fs.symlinkSync(other, path.join(vol, 'Applications'));
    const contents = path.join(vol, 'Schemata.app', 'Contents');
    fs.mkdirSync(path.join(contents, 'Resources', 'app', 'public'), { recursive: true });
    fs.mkdirSync(path.join(contents, 'Resources', 'app', 'electron'), { recursive: true });
    for (const f of ['public/index.html', 'electron/main.js', 'electron/smoke.js']) fs.writeFileSync(path.join(contents, 'Resources', 'app', f), '');
    fs.writeFileSync(path.join(contents, 'Info.plist'), '<plist><dict><key>CFBundleShortVersionString</key><string>1.3.0</string></dict></plist>');
    const { findApps } = require(path.join(ROOT, 'scripts', 'check-app-build.js'));
    assert.deepEqual(findApps(vol).map((p) => path.basename(p)), ['Schemata.app']);
    const cli = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-app-build.js'), vol, ...args], { encoding: 'utf8' });
    assert.equal(cli('--version', '1.3.0').status, 0);
    assert.equal(cli('--version', 'v1.3.0').status, 0, 'a tag\'s leading v is dropped');
    const bad = cli('--version', '1.3.1');
    assert.equal(bad.status, 1);
    assert.match(bad.stdout + bad.stderr, /1\.3\.0.*1\.3\.1|1\.3\.1.*1\.3\.0/);
    assert.equal(cli('--version').status, 2, 'usage');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('no check can be skipped past: no continue-on-error in the build job or on any upload step (#407)', () => {
  const jobs = release().jobs;
  assert.equal(jobs.build['continue-on-error'], undefined, 'the build job itself');
  for (const s of jobs.build.steps) assert.equal(s['continue-on-error'], undefined, 'build step: ' + (s.name || s.uses || s.run));
  for (const [id, job] of Object.entries(jobs)) {
    for (const s of job.steps || []) {
      if (/upload-artifact|gh release upload/.test((s.uses || '') + ' ' + (s.run || ''))) assert.equal(s['continue-on-error'], undefined, `${id}: ${s.name || s.uses}`);
    }
    if (id === 'upload') assert.equal(job['continue-on-error'], undefined, 'the upload job itself');
  }
});
