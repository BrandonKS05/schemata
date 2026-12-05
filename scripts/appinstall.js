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

// A run that stopped between the two renames leaves no app at target and the old one at prev: put it back.
// Returns true if it did. Never deletes anything.
function recoverPrev(target, fsOps, prev = target + '.prev') {
  if (fsOps.exists(target) || !fsOps.exists(prev)) return false;
  fsOps.rename(prev, target);
  return true;
}

// fsOps: { exists(p), rename(a, b), rm(p) }, synchronous. opts.keepPrev: leave target.prev for the caller to remove
// once the installed app has been verified.
function swapIn(staged, target, fsOps, prev = target + '.prev', opts = {}) {
  try {
    if (fsOps.exists(prev)) {
      // a stale .prev is only ever removed while an app sits at target; with no app there, it is the only good copy
      if (fsOps.exists(target)) fsOps.rm(prev); else fsOps.rename(prev, target);
    }
  } catch (e) { throw new Error(`app: FAILED backup: ${firstLine(e)}`); }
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
  if (had && !opts.keepPrev) { try { fsOps.rm(prev); } catch { return { ok: true, cleanupFailed: true }; } }
  return { ok: true };
}

// steps: { stage(staged), sign(staged), verify(staged) } (async); optionally beforeSwap() (e.g. quit the app; a throw is
// logged as "app: FAILED quit: …") and verifyInstalled(target): when given, target.prev is removed only after the swapped-in
// app passes it; if it fails, the old app is put back.
// Never throws: returns { ok: true } or { ok: false, step } after logging "app: FAILED <step>: <reason>".
async function runInstall(paths, steps, fsOps, log = console.log) {
  let p;
  try { p = resolvePaths(paths); } catch (e) { log(`app: FAILED plan: ${firstLine(e)}`); return { ok: false, step: 'plan' }; }
  const { target, staged, prev } = p;
  // before anything else: an earlier run that stopped between the renames left the old app at .prev
  try { if (recoverPrev(target, fsOps, prev)) log('app: recovered previous app'); }
  catch (e) { log(`app: FAILED recover: ${firstLine(e)}`); return { ok: false, step: 'recover' }; }
  const dropStaged = () => { try { if (fsOps.exists(staged)) fsOps.rm(staged); } catch (e) { log(`app: could not remove ${staged}: ${firstLine(e)}`); } };
  const fail = (step, e) => { log(`app: FAILED ${step}: ${firstLine(e)}`); dropStaged(); return { ok: false, step }; };
  dropStaged();                                                     // a stale .new from an earlier run
  for (const step of ['stage', 'sign', 'verify']) {
    try { await steps[step](staged); } catch (e) { return fail(step, e); }
  }
  if (steps.beforeSwap) { try { await steps.beforeSwap(); } catch (e) { return fail('quit', e); } }
  const check = typeof steps.verifyInstalled === 'function';
  let had;
  try {
    had = fsOps.exists(target);
    const r = swapIn(staged, target, fsOps, prev, { keepPrev: check });
    if (!check) {
      if (r.cleanupFailed) log(`app: installed, but the previous app is still at ${prev} (it could not be removed)`);
      return { ok: true, ...(r.cleanupFailed ? { cleanupFailed: true } : {}) };
    }
  } catch (e) {
    const m = /^app: FAILED (\w+): /.exec(e.message);
    log(m ? e.message : `app: FAILED swap: ${firstLine(e)}`);
    dropStaged();
    return { ok: false, step: m ? m[1] : 'swap' };
  }
  // the new app is at target and the old one (if any) at prev: prev goes only once target passes verify
  try { await steps.verifyInstalled(target); } catch (e) {
    log(`app: FAILED verify-installed: ${firstLine(e)}`);
    if (had) {
      try { fsOps.rm(target); fsOps.rename(prev, target); log('app: put the previous app back'); }
      catch (e2) { log(`app: could not put the previous app back (${firstLine(e2)}); it is at ${prev} and the next run restores it`); }
    }
    return { ok: false, step: 'verify-installed' };
  }
  if (had) {
    try { fsOps.rm(prev); } catch { log(`app: installed, but the previous app is still at ${prev} (it could not be removed)`); return { ok: true, cleanupFailed: true }; }
  }
  return { ok: true };
}

// Keeps an open app open: whether the install ends with the new app or the old one, an app that was running when the
// install started (or that quitApp() quit for the swap) is started again. run(quitApp) does the install.
async function keepOpen({ isRunning, quit, relaunch }, run) {
  const wasOpen = !!isRunning();
  let quitIt = false;
  const quitApp = async () => { if (isRunning()) { await quit(); quitIt = true; } };
  try { return await run(quitApp); }
  finally { if ((wasOpen || quitIt) && !isRunning()) relaunch(); }
}

// The real fs operations, for scripts/app-quick.js.
function realFs() {
  const fs = require('fs');
  return { exists: (p) => fs.existsSync(p), rename: (a, b) => fs.renameSync(a, b), rm: (p) => fs.rmSync(p, { recursive: true, force: true }) };
}

module.exports = { planInstall, swapIn, recoverPrev, runInstall, keepOpen, verifyCommand, defaultStaged, realFs };
