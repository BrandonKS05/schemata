// #383: an unsigned macOS app build check on pull requests that touch the desktop build. The bundle checker
// (scripts/check-app-build.js) is tested on fake .app folders here; the workflow's shape and the gate's wiring are read
// from the files, and the gate's real merge step is run with the stub harness (tests/helpers/automerge-stub.js).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');
const { runStep, STUB_TEST } = require('./helpers/automerge-stub');

const ROOT = path.join(__dirname, '..');
const WF = path.join(ROOT, '.github', 'workflows');
const checker = () => require(path.join(ROOT, 'scripts', 'check-app-build.js'));
const plan = () => require(path.join(ROOT, 'scripts', 'automerge-plan.js'));
const VERSION = require(path.join(ROOT, 'package.json')).version;

const plist = (v) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>Schemata</string>
  <key>CFBundleShortVersionString</key>
  <string>${v}</string>
  <key>CFBundleVersion</key>
  <string>${v}</string>
</dict>
</plist>
`;
// a fake build output folder: out/mac-arm64/Schemata.app with an Info.plist and the given app files, unpacked
function fakeApp({ version = VERSION, files = ['public/index.html', 'electron/main.js', 'electron/smoke.js'], asar = false } = {}) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'app-build-'));
  const contents = path.join(out, 'mac-arm64', 'Schemata.app', 'Contents');
  fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
  if (version !== null) fs.writeFileSync(path.join(contents, 'Info.plist'), plist(version));
  const res = path.join(contents, 'Resources');
  const src = asar ? path.join(out, 'asar-src') : path.join(res, 'app');
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true }); fs.writeFileSync(path.join(src, f), '// ' + f + '\n'); }
  fs.mkdirSync(res, { recursive: true });
  return { out, src, res, done: () => fs.rmSync(out, { recursive: true, force: true }) };
}

test('the checker passes a built app: Info.plist version is package.json\'s, the app files are in Resources/app (#383)', () => {
  const a = fakeApp();
  try {
    const r = checker().check(a.out, { version: VERSION });
    assert.deepEqual(r.problems, []);
    assert.match(r.app, /Schemata\.app$/);
    assert.equal(r.packaging, 'folder');
  } finally { a.done(); }
});

test('the checker names what is wrong: no .app, no Info.plist, another version, a missing file (#383)', () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'app-build-'));
  try { assert.match(checker().check(empty, { version: VERSION }).problems.join('\n'), /no \.app/); } finally { fs.rmSync(empty, { recursive: true }); }
  const noPlist = fakeApp({ version: null });
  try { assert.match(checker().check(noPlist.out, { version: VERSION }).problems.join('\n'), /Info\.plist/); } finally { noPlist.done(); }
  const other = fakeApp({ version: '0.0.1' });
  try { assert.match(checker().check(other.out, { version: VERSION }).problems.join('\n'), new RegExp(`0\\.0\\.1.*${VERSION.replace(/\./g, '\\.')}`)); } finally { other.done(); }
  const missing = fakeApp({ files: ['public/index.html', 'electron/smoke.js'] });
  try {
    const p = checker().check(missing.out, { version: VERSION }).problems;
    assert.equal(p.length, 1);
    assert.match(p[0], /electron\/main\.js/);
  } finally { missing.done(); }
  const neither = fakeApp({ files: [] });
  try {
    fs.rmSync(path.join(neither.res, 'app'), { recursive: true, force: true });
    assert.match(checker().check(neither.out, { version: VERSION }).problems.join('\n'), /neither .*app\.asar.*app/);
  } finally { neither.done(); }
});

test('with asar on, the checker reads app.asar\'s listing (#383)', async () => {
  const asar = require('@electron/asar');
  const good = fakeApp({ asar: true });
  try {
    await asar.createPackage(good.src, path.join(good.res, 'app.asar'));
    const r = checker().check(good.out, { version: VERSION });
    assert.deepEqual(r.problems, []);
    assert.equal(r.packaging, 'asar');
  } finally { good.done(); }
  const bad = fakeApp({ asar: true, files: ['electron/main.js'] });
  try {
    await asar.createPackage(bad.src, path.join(bad.res, 'app.asar'));
    assert.match(checker().check(bad.out, { version: VERSION }).problems.join('\n'), /app\.asar.*public\/index\.html/);
  } finally { bad.done(); }
});

test('the checker\'s command line exits 1 on a problem and reads the version from package.json (#383)', () => {
  const { spawnSync } = require('node:child_process');
  const run = (dir) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-app-build.js'), dir], { encoding: 'utf8' });
  const a = fakeApp();
  try { const r = run(a.out); assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, new RegExp(VERSION.replace(/\./g, '\\.'))); } finally { a.done(); }
  const b = fakeApp({ version: '9.9.9' });
  try { const r = run(b.out); assert.equal(r.status, 1); assert.match(r.stdout + r.stderr, /9\.9\.9/); } finally { b.done(); }
  assert.equal(run('').status, 2, 'no folder: usage');
});

test('the App build workflow: its paths, macos-15, read-only, no secrets, unsigned, --publish never, into a temp folder (#383)', () => {
  const src = fs.readFileSync(path.join(WF, 'app-build.yml'), 'utf8');
  const y = yaml.load(src);
  assert.equal(y.name, 'App build');
  const on = y.on || y[true];
  assert.ok('workflow_dispatch' in on);
  for (const p of ['electron/**', 'package.json', 'package-lock.json', 'native/**', 'build/**']) assert.ok(on.pull_request.paths.includes(p), p);
  assert.deepEqual(y.permissions, { contents: 'read' });
  const jobs = Object.values(y.jobs);
  assert.equal(jobs.length, 1);
  const j = jobs[0];
  assert.equal(j['runs-on'], 'macos-15');
  assert.ok(j['timeout-minutes'] > 0);
  assert.ok(!j.permissions || !Object.values(j.permissions).includes('write'));
  assert.doesNotMatch(src, /secrets\.|github\.token|GITHUB_TOKEN|GH_TOKEN/, 'no secrets and no token');
  const envs = [y.env, j.env, ...j.steps.map((s) => s.env)].filter(Boolean);
  assert.ok(envs.some((e) => String(e.CSC_IDENTITY_AUTO_DISCOVERY) === 'false'), 'no signing identity looked up');
  const runs = j.steps.map((s) => s.run || '').join('\n');
  const build = j.steps.find((s) => /electron-builder/.test(s.run || ''));
  assert.ok(build, 'a step runs electron-builder');
  assert.match(build.run, /--mac\b/);
  assert.match(build.run, /--publish never/);
  assert.match(build.run, /RUNNER_TEMP/, 'into a temporary folder');
  assert.match(runs, /scripts\/check-app-build\.js/);
  assert.ok(j.steps.findIndex((s) => s === build) < j.steps.findIndex((s) => /check-app-build/.test(s.run || '')));
  // caches electron's and electron-builder's downloads
  const cache = j.steps.filter((s) => /^actions\/cache@/.test(s.uses || '')).map((s) => String(s.with.path)).join('\n');
  assert.match(cache, /electron\b/);
  assert.match(cache, /electron-builder/);
  // uploads nothing but, on failure, the builder log and the launch check's log and result (#397) for 3 days
  const ups = j.steps.filter((s) => /^actions\/upload-artifact@/.test(s.uses || ''));
  assert.equal(ups.length, 1);
  assert.match(String(ups[0].if), /failure\(\)/);
  assert.equal(ups[0].with['retention-days'], 3);
  assert.deepEqual(String(ups[0].with.path).trim().split('\n').map((l) => l.trim().split('/').pop()), ['builder.log', 'smoke.log', 'smoke.json']);
});

test('the gate knows App build: its path filter, its wake-up, judge pending and unrun (#383)', () => {
  const { CHECKS, checksFor, requiredChecks, judge } = plan();
  assert.ok(CHECKS.includes('app-build.yml'));
  for (const f of ['electron/main.js', 'electron/preload.js', 'package.json', 'package-lock.json', 'native/deskview.swift', 'build/afterPack.js']) {
    assert.ok(checksFor([f]).includes('app-build.yml'), f);
  }
  for (const f of ['README.md', 'tests/x.test.js', 'docs/latex-export.md']) assert.ok(!checksFor([f]).includes('app-build.yml'), f);
  // the launch check (#397) runs the page, so a change to what the window runs starts it too
  for (const f of ['public/app.js', 'lib/server.js']) assert.ok(checksFor([f]).includes('app-build.yml'), f);
  assert.ok(requiredChecks(['electron/main.js']).includes('App build'));
  const am = yaml.load(fs.readFileSync(path.join(WF, 'automerge.yml'), 'utf8'));
  assert.ok((am.on || am[true]).workflow_run.workflows.includes('App build'));
  const files = ['electron/main.js'];
  const others = requiredChecks(files).filter((n) => n !== 'App build').map((name, i) => ({ id: i + 1, name, status: 'completed', conclusion: 'success' }));
  const status = { state: 'pending', total: 0 };
  assert.equal(judge({ files, runs: [...others, { id: 9, name: 'App build', status: 'in_progress', conclusion: null }], status }).checks, 'pending');
  assert.equal(judge({ files, runs: [...others, { id: 9, name: 'App build', status: 'completed', conclusion: 'success' }], status }).checks, 'green');
  assert.deepEqual(judge({ files, runs: others, status }), { checks: 'unrun', kick: ['app-build.yml'] });
});

test('stub: a desktop-build pull request waits for App build, merges once it is green, and gets it dispatched when it never ran (#383)', STUB_TEST, () => {
  const { requiredChecks } = plan();
  const files = ['electron/main.js'];
  const LOW = ['automerge', 'risk:low'];
  const others = requiredChecks(files).filter((n) => n !== 'App build').map((name) => ({ name, status: 'completed', conclusion: 'success' }));
  const going = runStep({ prs: { 1: { labels: LOW, files, runs: [...others, { name: 'App build', status: 'in_progress', conclusion: null }] } } });
  assert.equal(going.code, 0, going.log);
  assert.match(going.log, /#1 @ \w+: .*checks pending/, going.log);
  assert.doesNotMatch(going.calls, /^pr merge 1 /m);
  const done = runStep({ prs: { 1: { labels: LOW, files, runs: [...others, { name: 'App build', status: 'completed', conclusion: 'success' }] } } });
  assert.match(done.calls, /^pr merge 1 /m, done.log);
  const none = runStep({ prs: { 1: { labels: LOW, files, runs: others } } });
  assert.match(none.calls, /^workflow run app-build\.yml --ref issue-1$/m, none.log);
  assert.doesNotMatch(none.calls, /^pr merge 1 /m);
});
