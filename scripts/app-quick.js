'use strict';
// Puts a checkout into an app as fast as it can. app-master.js uses it for the one real app (SCHEMATA_REAL); a
// checkout's own app, "Schemata (<variant>)", is switched off unless SCHEMATA_ALLOW_SIDE_APPS=1 (see below):
//  - quick (a few seconds): the app is installed and only app code changed (electron/, lib/, api/, public/), so
//    the installed app is copied, those folders are copied into the copy, and it is signed again with the same local
//    certificate (the camera permission stays);
//  - full (about a minute): no app yet, or something the build owns changed (dependencies, the Desk View helper,
//    the build hooks), so electron-builder packs an unpacked app (no dmg or zip) and it is copied next to the app.
// Either way the new app is staged next to the installed one, signed and verified there, and only then swapped in by
// a rename (scripts/appinstall.js): a failure at any step leaves the installed app as it was and logs
// "app: FAILED <step>: <reason>". The app is quit (if open) only for the swap, and restarted if it was open.
// The variant is SCHEMATA_VARIANT, else the git branch without "worktree-"; the checkout is SCHEMATA_ROOT, else
// this one (scripts/app-master.js points it at the merged checkout). SCHEMATA_REAL=1 builds the real app instead,
// "Schemata" itself (its settings, its camera permission): scripts/app-master.js does that with the merged build.
// --when-closed: if the app is open, wait (in the background) until it is quit and install then, so a build never
// restarts an app that is in use.
//   npm run app            [--full] [--no-open] [--when-closed]
const { execFileSync, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

Object.keys(process.env).forEach((k) => { if (/^GIT_/.test(k)) delete process.env[k]; });   // from a hook: git finds the repository from ROOT, not from the committing checkout
const ROOT = path.resolve(process.env.SCHEMATA_ROOT || path.join(__dirname, '..'));
// the poller runs a copy of this file from .git/schemata-apps/ (npm run app:hooks copies appinstall.js next to it); a
// copy made before appinstall.js existed falls back to the checkout's own
let appinstall;
try { appinstall = require('./appinstall'); } catch (e) { appinstall = require(path.join(ROOT, 'scripts', 'appinstall.js')); }
const { runInstall, keepOpen, verifyCommand, defaultStaged, realFs } = appinstall;
const args = process.argv.slice(2);
const t0 = Date.now();
const log = (m) => console.log(`app: ${m}`);

const REAL = !!process.env.SCHEMATA_REAL;
// A per-checkout app, "Schemata (<branch>)", is switched off: there is one app only, the master build, which
// scripts/app-master.js makes by calling this with SCHEMATA_REAL. SCHEMATA_ALLOW_SIDE_APPS=1 turns it back on.
if (!REAL && process.env.SCHEMATA_ALLOW_SIDE_APPS !== '1') {
  console.error('app: per-checkout apps are switched off; there is one app, /Applications/Schemata.app, rebuilt from main\n'
    + 'and every worktree-* branch after each commit (npm run app:master). SCHEMATA_ALLOW_SIDE_APPS=1 overrides.');
  process.exit(1);
}
let variant = REAL ? 'master' : process.env.SCHEMATA_VARIANT;
if (!variant) {
  try { variant = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT }).toString().trim(); } catch (e) { variant = ''; }
  variant = variant.replace(/^worktree-/, '');
}
variant = String(variant).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
if (!variant || variant === 'main' || variant === 'HEAD') {
  console.error('app: no branch name to tell this build apart (on main, use npm run install:mac); set SCHEMATA_VARIANT=<name>');
  process.exit(1);
}
const NAME = REAL ? 'Schemata' : `Schemata (${variant})`;
const ID = 'com.brandonlee.circuitscanner' + (REAL ? '' : '.' + variant.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
const DEST = path.join('/Applications', `${NAME}.app`);
const RES = path.join(DEST, 'Contents', 'Resources', 'app');
const STAMP = path.join(RES, '.build-stamp');
const STAGED = defaultStaged(DEST);                         // /Applications/.Schemata.new.app: same volume, hidden
const resOf = (app) => path.join(app, 'Contents', 'Resources', 'app');
const CODE = ['electron', 'lib', 'api', 'public'];

// What only a full build picks up: dependencies, the packaging config, the native helper and the build hooks.
function buildStamp() {
  const h = crypto.createHash('sha256');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  h.update(JSON.stringify([pkg.dependencies, pkg.build, pkg.main]));
  ['package-lock.json', 'native/deskview.swift', 'native/deskview-Info.plist', 'build/afterPack.js', 'build/afterAll.js']
    .forEach((f) => { const p = path.join(ROOT, f); h.update(f + ':' + (fs.existsSync(p) ? fs.readFileSync(p) : '')); });
  return h.digest('hex');
}

const EXE = '^' + `${DEST}/Contents/MacOS/${NAME}`.replace(/[()[\]{}.+?*|^$\\]/g, (c) => '\\' + c) + '( |$)';
const running = () => spawnSync('pgrep', ['-f', EXE]).status === 0;
// throws (runInstall logs it as "app: FAILED quit: …" and cleans up) rather than exiting
function quit() {
  if (!running()) return false;
  spawnSync('pkill', ['-f', EXE]);
  for (let i = 0; i < 50 && running(); i++) spawnSync('sleep', ['0.1']);
  if (running()) throw new Error(`${NAME} is still running; quit it and run this again`);
  return true;
}
// -g: in the background, so a build never takes the screen from whatever the user is doing
const relaunch = () => { if (fs.existsSync(DEST)) spawnSync('open', ['-g', DEST]); };
// Signs an app the way the build does (build/afterPack.js: the dedicated keychain's certificate).
async function signApp(app) {
  const afterPack = require(path.join(ROOT, 'build', 'afterPack.js')).default;
  await afterPack({ electronPlatformName: 'darwin', appOutDir: path.dirname(app), packager: { appInfo: { productFilename: path.basename(app, '.app') } } });
}
function verifyApp(app) { const v = verifyCommand(app); execFileSync(v.cmd, v.args, { stdio: 'inherit' }); }

// stage, sign and verify the copy at STAGED, then quit the app (if open) and swap the copy in
// quitApp (from keepOpen) quits the app just before the swap; .prev goes only once the installed app verifies
async function install(stage, quitApp) {
  const r = await runInstall({ target: DEST, staged: STAGED }, {
    stage, sign: signApp, verify: async (app) => verifyApp(app),
    beforeSwap: quitApp, verifyInstalled: async (app) => verifyApp(app),
  }, realFs(), log);
  if (!r.ok) throw new Error(`the update stopped at ${r.step}; ${fs.existsSync(DEST) ? `${DEST} is the previous app` : 'nothing was installed'}`);
}

async function full(quitApp) {
  log(`full build of "${NAME}"`);
  const env = Object.assign({}, process.env); delete env.ELECTRON_RUN_AS_NODE;
  const helper = path.join(ROOT, 'build', 'deskview'), src = path.join(ROOT, 'native', 'deskview.swift');
  if (!fs.existsSync(helper) || fs.statSync(helper).mtimeMs < fs.statSync(src).mtimeMs) execFileSync('npm', ['run', 'build:deskview'], { cwd: ROOT, stdio: 'inherit', env });
  const out = path.join('dist', 'side-' + variant);
  execFileSync(path.join(ROOT, 'node_modules', '.bin', 'electron-builder'), ['--mac', 'dir',
    `-c.productName=${NAME}`, `-c.appId=${ID}`, `-c.directories.output=${out}`, `-c.extraMetadata.productName=${NAME}`],
  { cwd: ROOT, stdio: 'inherit', env });
  const built = path.join(ROOT, out, 'mac-arm64', `${NAME}.app`);
  if (!fs.existsSync(built)) throw new Error(`the build made no ${built}`);
  try {
    return await install(async (staged) => {
      execFileSync('ditto', [built, staged]);
      fs.writeFileSync(path.join(resOf(staged), '.build-stamp'), buildStamp());
    }, quitApp);
  } finally {
    fs.rmSync(path.join(ROOT, out, 'mac-arm64'), { recursive: true, force: true });   // one copy on the Mac, so Spotlight lists it once
  }
}

async function quick(quitApp) {
  log(`quick update of "${NAME}"`);
  return install(async (staged) => {
    execFileSync('ditto', [DEST, staged]);                    // the installed app, copied; it stays as it is
    // Right after an app is first opened, macOS checks it and keeps its files locked for a few seconds
    // ("Operation not permitted"): the copy is tried again for up to half a minute.
    for (const dir of CODE) {
      const a = ['-a', '--delete', path.join(ROOT, dir) + '/', path.join(resOf(staged), dir) + '/'];
      for (let i = 0; ; i++) {
        try { execFileSync('rsync', a, { stdio: ['ignore', 'ignore', 'pipe'] }); break; } catch (e) {
          if (i >= 10 || !/not permitted/i.test(String(e.stderr || ''))) throw e;
          if (i === 0) log(`${NAME} is locked by macOS for a moment; trying again`);
          spawnSync('sleep', ['3']);
        }
      }
    }
  }, quitApp);
}

(async () => {
  if (args.includes('--when-closed') && running()) {
    log(`${NAME} is open: the update waits until it is quit`);
    while (running()) spawnSync('sleep', ['5']);
  }
  const canQuick = !args.includes('--full') && fs.existsSync(STAMP) && fs.readFileSync(STAMP, 'utf8') === buildStamp();
  // an app that was open (or quit for the swap) is started again, whether the new app went in or the old one stayed
  await keepOpen({ isRunning: running, quit, relaunch }, (quitApp) => (canQuick ? quick(quitApp) : full(quitApp)));
  log(`installed ${DEST} in ${((Date.now() - t0) / 1000).toFixed(1)} s${canQuick ? ' (quick)' : ''}`);
  if (!args.includes('--no-open') && !running()) relaunch();
})().catch((e) => { console.error('app: ' + (e && e.message || e)); process.exit(1); });
