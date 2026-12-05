// Safe desktop install (scripts/appinstall.js, #106): stage, sign, verify, then swap in. A fake fs and stub steps only:
// nothing here builds, signs, installs or opens a real app.
// Assumed interface (CommonJS):
//   planInstall({ target, staged, prev }) -> [{ step, ... }] in order: stage, sign, verify, backup, swap, cleanup.
//     staged defaults to a sibling of target (same folder, so the same volume) and prev to target + '.prev'.
//     stage/sign/verify act on `staged` only; backup is target -> prev, swap is staged -> target, cleanup removes prev.
//     Throws if staged is not in the same folder as target.
//   verifyCommand(staged) -> { cmd: 'codesign', args: ['--verify', '--deep', '--strict', staged] }
//   swapIn(staged, target, fsOps): fsOps = { exists(p), rename(a, b), rm(p) } (sync). Removes a stale target.prev, renames target to
//     target.prev (if target exists), renames staged to target, removes target.prev. If the second rename fails it puts the old app back.
//     A failure throws an Error whose message is exactly `app: FAILED <step>: <reason>` with step 'backup' (first rename) or 'swap'
//     (second rename). A failed final removal of prev is not fatal: swapIn returns { ok: true, cleanupFailed: true }; otherwise { ok: true }.
//   runInstall(paths, { stage, sign, verify }, fsOps, log) -> Promise<{ ok, step? }>: stage/sign/verify are async stub functions taking
//     the staged path (they get the same fsOps-visible tree). Never throws: any failing step is logged as `app: FAILED <step>: <reason>`
//     via log(line), the staged copy is removed, the target is left as it was, and { ok: false, step } comes back.
//   scripts/app-quick.js and the full build use these (checked as source text only).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { planInstall, swapIn, runInstall, verifyCommand } = require('../scripts/appinstall.js');

const T = '/Applications/Schemata.app', S = '/Applications/.Schemata.app.new', P = T + '.prev';

// A fake fs: files = { path: content }. failOn(op, a, b) may throw to simulate a failing call.
function fake(files, failOn) {
  const calls = [];
  const ops = {
    files, calls,
    exists: (p) => p in files,
    rename: (a, b) => {
      calls.push(['rename', a, b]); if (failOn) failOn('rename', a, b);
      if (!(a in files)) throw new Error('ENOENT ' + a);
      if (b in files) throw new Error('EEXIST ' + b);
      files[b] = files[a]; delete files[a];
    },
    rm: (p) => { calls.push(['rm', p]); if (failOn) failOn('rm', p); delete files[p]; },
  };
  return ops;
}

test('planInstall: stage, sign, verify, backup, swap, cleanup in that order', () => {
  const plan = planInstall({ target: T, staged: S, prev: P });
  assert.deepEqual(plan.map(s => s.step), ['stage', 'sign', 'verify', 'backup', 'swap', 'cleanup']);
});

test('planInstall: only stage, sign and verify touch the staged copy; the installed app is untouched until backup', () => {
  const plan = planInstall({ target: T, staged: S, prev: P });
  const text = (s) => JSON.stringify(s);
  ['stage', 'sign', 'verify'].forEach((n, i) => { assert.ok(text(plan[i]).includes(S), n + ' uses the staged path'); assert.ok(!text(plan[i]).includes(T + '"'), n + ' does not name the installed app'); });
  assert.ok(text(plan[3]).includes(T) && text(plan[3]).includes(P), 'backup is target to prev');
  assert.ok(text(plan[4]).includes(S) && text(plan[4]).includes(T), 'swap is staged to target');
  assert.ok(text(plan[5]).includes(P), 'cleanup removes prev');
});

test('planInstall: the staging folder defaults to the same folder as the target (same volume), prev to target.prev', () => {
  const plan = planInstall({ target: T });
  const staged = plan[0].staged || plan[0].path || plan[0].to;
  assert.equal(path.dirname(staged), path.dirname(T));
  assert.notEqual(staged, T);
  assert.ok(JSON.stringify(plan[3]).includes(T + '.prev'));
});

test('planInstall: a staging path on another folder is refused', () => {
  assert.throws(() => planInstall({ target: T, staged: '/tmp/Schemata.app' }));
});

test('verifyCommand: codesign --verify --deep --strict on the staged app', () => {
  assert.deepEqual(verifyCommand(S), { cmd: 'codesign', args: ['--verify', '--deep', '--strict', S] });
});

test('swapIn: the new app replaces the old and prev is gone', () => {
  const f = fake({ [T]: 'old', [S]: 'new' });
  assert.deepEqual(swapIn(S, T, f), { ok: true });
  assert.deepEqual(f.files, { [T]: 'new' });
  assert.deepEqual(f.calls.filter(c => c[0] === 'rename'), [['rename', T, P], ['rename', S, T]], 'old app is moved aside before the new one goes in');
});

test('swapIn: no installed app yet is a plain rename', () => {
  const f = fake({ [S]: 'new' });
  assert.equal(swapIn(S, T, f).ok, true);
  assert.deepEqual(f.files, { [T]: 'new' });
});

test('swapIn: a stale .prev from an earlier run is cleared first', () => {
  const f = fake({ [T]: 'old', [S]: 'new', [P]: 'ancient' });
  assert.equal(swapIn(S, T, f).ok, true);
  assert.deepEqual(f.files, { [T]: 'new' });
});

test('swapIn: the backup rename failing leaves the installed app untouched and says so', () => {
  const f = fake({ [T]: 'old', [S]: 'new' }, (op, a) => { if (op === 'rename' && a === T) throw new Error('disk on fire'); });
  assert.throws(() => swapIn(S, T, f), (e) => e.message === 'app: FAILED backup: disk on fire');
  assert.equal(f.files[T], 'old');
  assert.equal(f.files[S], 'new');
});

test('swapIn: the swap rename failing puts the old app back', () => {
  const f = fake({ [T]: 'old', [S]: 'new' }, (op, a) => { if (op === 'rename' && a === S) throw new Error('nope'); });
  assert.throws(() => swapIn(S, T, f), (e) => e.message === 'app: FAILED swap: nope');
  assert.equal(f.files[T], 'old', 'the old app is back where it was');
  assert.ok(!(P in f.files), 'no .prev left over');
});

test('swapIn: a failed removal of prev is not fatal, the new app is in', () => {
  const f = fake({ [T]: 'old', [S]: 'new' }, (op, p) => { if (op === 'rm' && p === P) throw new Error('busy'); });
  assert.deepEqual(swapIn(S, T, f), { ok: true, cleanupFailed: true });
  assert.equal(f.files[T], 'new');
});

const stubs = (over) => Object.assign({
  stage: async (staged) => { stubs.fs.files[staged] = 'new'; },
  sign: async () => {}, verify: async () => {},
}, over);

async function install(over, failOn) {
  const f = fake({ [T]: 'old' }, failOn); stubs.fs = f;
  const lines = [];
  const r = await runInstall({ target: T, staged: S, prev: P }, stubs(over), f, (l) => lines.push(l));
  return { f, lines, r };
}

test('runInstall: every step succeeding installs the new app and keeps no leftovers', async () => {
  const { f, r, lines } = await install();
  assert.equal(r.ok, true);
  assert.deepEqual(f.files, { [T]: 'new' });
  assert.ok(!lines.some(l => /FAILED/.test(l)));
});

test('runInstall: the steps run in order, each on the staged path', async () => {
  const seen = [];
  const { r } = await install({
    stage: async (p) => { seen.push(['stage', p]); stubs.fs.files[p] = 'new'; }, sign: async (p) => { seen.push(['sign', p]); }, verify: async (p) => { seen.push(['verify', p]); },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(seen, [['stage', S], ['sign', S], ['verify', S]]);
});

for (const step of ['stage', 'sign', 'verify']) {
  test(`runInstall: a failure in ${step} leaves the installed app untouched, logs it, and cleans up`, async () => {
    const { f, r, lines } = await install({ [step]: async (p) => { if (step === 'stage') stubs.fs.files[p] = 'half'; throw new Error('boom ' + step); } });
    assert.deepEqual(r, { ok: false, step });
    assert.equal(f.files[T], 'old');
    assert.ok(!(S in f.files), 'the staged copy is removed');
    assert.ok(!(P in f.files));
    assert.ok(lines.includes(`app: FAILED ${step}: boom ${step}`), JSON.stringify(lines));
    assert.ok(!f.calls.some(c => c[0] === 'rename' && c[1] === T), 'the installed app was never moved');
  });
}

test('runInstall: a failure in the backup rename leaves the installed app untouched', async () => {
  const { f, r, lines } = await install({}, (op, a) => { if (op === 'rename' && a === T) throw new Error('locked'); });
  assert.deepEqual(r, { ok: false, step: 'backup' });
  assert.equal(f.files[T], 'old');
  assert.ok(lines.includes('app: FAILED backup: locked'), JSON.stringify(lines));
});

test('runInstall: a failure in the swap rename restores the old app', async () => {
  const { f, r, lines } = await install({}, (op, a) => { if (op === 'rename' && a === S) throw new Error('nope'); });
  assert.deepEqual(r, { ok: false, step: 'swap' });
  assert.equal(f.files[T], 'old');
  assert.ok(!(P in f.files));
  assert.ok(lines.includes('app: FAILED swap: nope'), JSON.stringify(lines));
});

test('runInstall: a failed cleanup still counts as installed', async () => {
  const { f, r } = await install({}, (op, p) => { if (op === 'rm' && p === P) throw new Error('busy'); });
  assert.equal(r.ok, true);
  assert.equal(f.files[T], 'new');
});

test('the quick update and the full build go through appinstall, and the quick path no longer rsyncs into the installed app', () => {
  const quick = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'app-quick.js'), 'utf8');
  assert.ok(/require\(['"]\.\/appinstall(\.js)?['"]\)/.test(quick), 'app-quick.js requires ./appinstall');
  assert.ok(!/path\.join\(RES, dir\)/.test(quick), 'no rsync straight into the installed Resources');
  assert.ok(!/fs\.rmSync\(DEST, \{ recursive: true, force: true \}\);\s*\n\s*execFileSync\('ditto'/.test(quick), 'the full build no longer deletes the installed app before copying the new one');
});
