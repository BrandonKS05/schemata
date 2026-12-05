// #173 review round 1: crash recovery, .prev kept until the installed app verifies, quit failures and relaunch.
// A fake fs and stub steps only: nothing builds, signs, installs or opens a real app.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { swapIn, runInstall, recoverPrev, keepOpen } = require('../scripts/appinstall.js');

const T = '/Applications/Schemata.app', S = '/Applications/.Schemata.new.app', P = T + '.prev';

function fake(files, failOn) {
  const calls = [];
  return {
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
}
const steps = (f, over) => Object.assign({
  stage: async (s) => { f.files[s] = 'new'; }, sign: async () => {}, verify: async () => {},
}, over);
async function run(files, over, failOn) {
  const f = fake(files, failOn), lines = [];
  const r = await runInstall({ target: T, staged: S, prev: P }, steps(f, over), f, (l) => lines.push(l));
  return { f, r, lines };
}

test('a crash after the first rename (no app, old one at .prev): the next run puts it back before anything else', async () => {
  const { f, r, lines } = await run({ [P]: 'old' }, { stage: async () => { throw new Error('build broke'); } });
  assert.deepEqual(r, { ok: false, step: 'stage' });
  assert.equal(f.files[T], 'old', 'the old app is back in place');
  assert.ok(!(P in f.files));
  assert.equal(lines[0], 'app: recovered previous app');
  assert.deepEqual(f.calls[0], ['rename', P, T], 'recovery is the first thing done');
});

test('a crash after the first rename, then a good run: the new app goes in and nothing is lost on the way', async () => {
  const { f, r, lines } = await run({ [P]: 'old' });
  assert.equal(r.ok, true);
  assert.deepEqual(f.files, { [T]: 'new' });
  assert.ok(lines.includes('app: recovered previous app'));
});

test('recoverPrev never deletes, and does nothing when an app is installed', () => {
  const f = fake({ [T]: 'cur', [P]: 'old' });
  assert.equal(recoverPrev(T, f, P), false);
  assert.deepEqual(f.calls, []);
});

test('swapIn with no app at target and an old one at .prev puts .prev back instead of deleting it', () => {
  const f = fake({ [P]: 'old', [S]: 'new' });
  assert.deepEqual(swapIn(S, T, f, P), { ok: true });
  assert.deepEqual(f.files, { [T]: 'new' });
  assert.ok(!f.calls.some((c) => c[0] === 'rm' && c[1] === P && f.calls.indexOf(c) < f.calls.findIndex((d) => d[0] === 'rename' && d[1] === S)),
    '.prev was not removed before the new app was in');
});

test('a stale .prev with the app installed is removed only after the staged app passes verify', async () => {
  const order = [];
  const f = fake({ [T]: 'cur', [P]: 'ancient' });
  const origRm = f.rm; f.rm = (p) => { order.push(['rm', p]); origRm(p); };
  const r = await runInstall({ target: T, staged: S, prev: P }, steps(f, { verify: async () => { order.push(['verify']); } }), f, () => {});
  assert.equal(r.ok, true);
  const v = order.findIndex((o) => o[0] === 'verify'), d = order.findIndex((o) => o[0] === 'rm' && o[1] === P);
  assert.ok(v >= 0 && d > v, JSON.stringify(order));
});

test('a stale .prev stays when verify fails', async () => {
  const { f, r } = await run({ [T]: 'cur', [P]: 'ancient' }, { verify: async () => { throw new Error('bad sig'); } });
  assert.deepEqual(r, { ok: false, step: 'verify' });
  assert.deepEqual(f.files, { [T]: 'cur', [P]: 'ancient' });
});

test('verifyInstalled: .prev is removed only after the installed app passes it', async () => {
  const seen = [];
  const f = fake({ [T]: 'old' });
  const r = await runInstall({ target: T, staged: S, prev: P }, steps(f, { verifyInstalled: async (p) => { seen.push([p, Object.keys(f.files).sort()]); } }), f, () => {});
  assert.equal(r.ok, true);
  assert.deepEqual(seen, [[T, [T, P].sort()]], 'the old app was still at .prev while the new one was checked');
  assert.deepEqual(f.files, { [T]: 'new' });
});

test('verifyInstalled failing puts the old app back', async () => {
  const { f, r, lines } = await run({ [T]: 'old' }, { verifyInstalled: async () => { throw new Error('broken after rename'); } });
  assert.deepEqual(r, { ok: false, step: 'verify-installed' });
  assert.deepEqual(f.files, { [T]: 'old' });
  assert.ok(lines.includes('app: FAILED verify-installed: broken after rename'));
});

test('a quit that fails is logged as "app: FAILED quit", the staged copy is removed and the app is untouched', async () => {
  const { f, r, lines } = await run({ [T]: 'old' }, { beforeSwap: async () => { throw new Error('Schemata is still running'); } });
  assert.deepEqual(r, { ok: false, step: 'quit' });
  assert.deepEqual(f.files, { [T]: 'old' });
  assert.ok(lines.includes('app: FAILED quit: Schemata is still running'), JSON.stringify(lines));
});

function app(open) {
  const s = { open, relaunched: 0 };
  return { s, isRunning: () => s.open, quit: async () => { s.open = false; }, relaunch: () => { s.relaunched++; s.open = true; } };
}

test('keepOpen: an app quit for the swap is relaunched when the install fails (the old app stayed)', async () => {
  const a = app(true);
  await assert.rejects(keepOpen(a, async (quitApp) => { await quitApp(); throw new Error('the update stopped at swap'); }));
  assert.equal(a.s.relaunched, 1);
});

test('keepOpen: and when it succeeds (the new app went in)', async () => {
  const a = app(true);
  await keepOpen(a, async (quitApp) => { await quitApp(); });
  assert.equal(a.s.relaunched, 1);
});

test('keepOpen: an app that was closed stays closed', async () => {
  const a = app(false);
  await keepOpen(a, async (quitApp) => { await quitApp(); });
  await assert.rejects(keepOpen(a, async () => { throw new Error('x'); }));
  assert.equal(a.s.relaunched, 0);
});

test('app-quick.js: quit throws instead of exiting, and the install runs inside keepOpen with verifyInstalled', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'app-quick.js'), 'utf8');
  const q = src.slice(src.indexOf('function quit()'), src.indexOf('}\n', src.indexOf('function quit()')));
  assert.ok(!/process\.exit/.test(q), 'quit() does not call process.exit');
  assert.ok(/keepOpen\(/.test(src));
  assert.ok(/verifyInstalled:/.test(src));
});
