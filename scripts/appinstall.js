'use strict';
// A safe desktop install (#106): the new app is put together, signed and verified in a staging copy next to the
// installed one (same folder, so the same volume and an atomic rename), and only then swapped in:
//   stage → sign → verify → backup (target → target.prev) → swap (staged → target) → cleanup (remove target.prev)
// A failure before the swap leaves the installed app untouched; a failed swap puts the old app back. Every failure is
// logged as "app: FAILED <step>: <reason>", so the dashboard and the build-failure issue can say "the last good build
// stays installed". scripts/app-quick.js uses it for both the quick update and the full build.
// Nothing here touches the disk by itself: fs operations are passed in (fsOps), so tests run on a fake fs.
const path = require('path');

const firstLine = (e) => String((e && e.message) || e).split('\n')[0];

// The staged copy: hidden, in the target's own folder, ending in .app (build/afterPack.js signs "<dir>/<name>.app").
const defaultStaged = (target) => path.join(path.dirname(target), '.' + path.basename(target).replace(/\.app$/, '') + '.new.app');

function resolvePaths({ target, staged, prev } = {}) {
  if (!target) throw new Error('planInstall: no target');
  staged = staged || defaultStaged(target);
  prev = prev || target + '.prev';
  if (path.resolve(path.dirname(staged)) !== path.resolve(path.dirname(target))) {
    throw new Error(`planInstall: the staged app (${staged}) must be in the same folder as ${target}, so the swap is a rename on one volume`);
  }
  if (path.resolve(staged) === path.resolve(target)) throw new Error('planInstall: the staged app cannot be the target');
  return { target, staged, prev };
}

function verifyCommand(staged) { return { cmd: 'codesign', args: ['--verify', '--deep', '--strict', staged] }; }

function planInstall(paths) {
  const { target, staged, prev } = resolvePaths(paths);
  return [
    { step: 'stage', staged },
    { step: 'sign', staged },
    { step: 'verify', staged, ...verifyCommand(staged) },
    { step: 'backup', from: target, to: prev },
    { step: 'swap', from: staged, to: target },
    { step: 'cleanup', path: prev },
  ];
}

// fsOps: { exists(p), rename(a, b), rm(p) }, synchronous.
function swapIn(staged, target, fsOps, prev = target + '.prev') {
  try { if (fsOps.exists(prev)) fsOps.rm(prev); }                  // left by an earlier run that stopped half-way
  catch (e) { throw new Error(`app: FAILED backup: ${firstLine(e)}`); }
  const had = fsOps.exists(target);
  if (had) {
    try { fsOps.rename(target, prev); } catch (e) { throw new Error(`app: FAILED backup: ${firstLine(e)}`); }
  }
  try { fsOps.rename(staged, target); } catch (e) {
    if (had) {
      try { fsOps.rename(prev, target); } catch (e2) {
        throw new Error(`app: FAILED swap: ${firstLine(e)}; the old app could not be put back (${firstLine(e2)}): it is at ${prev}`);
      }
    }
    throw new Error(`app: FAILED swap: ${firstLine(e)}`);
  }
  if (had) { try { fsOps.rm(prev); } catch { return { ok: true, cleanupFailed: true }; } }
  return { ok: true };
}

// steps: { stage(staged), sign(staged), verify(staged) } (async), and optionally beforeSwap() (e.g. quit the app).
// Never throws: returns { ok: true } or { ok: false, step } after logging "app: FAILED <step>: <reason>".
async function runInstall(paths, steps, fsOps, log = console.log) {
  let p;
  try { p = resolvePaths(paths); } catch (e) { log(`app: FAILED plan: ${firstLine(e)}`); return { ok: false, step: 'plan' }; }
  const { target, staged, prev } = p;
  const dropStaged = () => { try { if (fsOps.exists(staged)) fsOps.rm(staged); } catch (e) { log(`app: could not remove ${staged}: ${firstLine(e)}`); } };
  const fail = (step, e) => { log(`app: FAILED ${step}: ${firstLine(e)}`); dropStaged(); return { ok: false, step }; };
  dropStaged();                                                     // a leftover from an earlier run
  for (const step of ['stage', 'sign', 'verify']) {
    try { await steps[step](staged); } catch (e) { return fail(step, e); }
  }
  if (steps.beforeSwap) { try { await steps.beforeSwap(); } catch (e) { return fail('quit', e); } }
  try {
    const r = swapIn(staged, target, fsOps, prev);
    if (r.cleanupFailed) log(`app: installed, but the previous app is still at ${prev} (it could not be removed)`);
    return { ok: true, ...(r.cleanupFailed ? { cleanupFailed: true } : {}) };
  } catch (e) {
    const m = /^app: FAILED (\w+): /.exec(e.message);
    log(m ? e.message : `app: FAILED swap: ${firstLine(e)}`);
    dropStaged();
    return { ok: false, step: m ? m[1] : 'swap' };
  }
}

// The real fs operations, for scripts/app-quick.js.
function realFs() {
  const fs = require('fs');
  return { exists: (p) => fs.existsSync(p), rename: (a, b) => fs.renameSync(a, b), rm: (p) => fs.rmSync(p, { recursive: true, force: true }) };
}

module.exports = { planInstall, swapIn, runInstall, verifyCommand, defaultStaged, realFs };
