'use strict';
// Installs the app that `npm run build:mac` made: quits a running copy, replaces
// /Applications/Schemata.app with the app inside the newest dist/*-mac.zip, checks its signature
// and opens it (`--no-open` leaves it closed). `npm run install:mac` builds and installs in one go.
// The build keeps no unpacked copy of the app, so the one in Applications is the only one on the Mac.
// scripts/install-side.js runs this with SCHEMATA_PRODUCT / SCHEMATA_DIST for a side-by-side copy.
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const NAME = process.env.SCHEMATA_PRODUCT || require('../package.json').build.productName;
const APP = `${NAME}.app`;
const DEST = path.join('/Applications', APP);
const OLD = 'Circuit Scanner';   // the app's name before it was Schemata: its copy goes away too
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// by the executable's full path: pgrep -x only sees the first 16 characters of a name like "Schemata (ui-polish)"
const EXE = '^' + `${DEST}/Contents/MacOS/${NAME}`.replace(/[()[\]{}.+?*|^$\\]/g, (c) => '\\' + c) + '( |$)';
const running = () => spawnSync('pgrep', ['-f', EXE]).status === 0;

const dist = path.join(ROOT, process.env.SCHEMATA_DIST || 'dist');
const zips = (fs.existsSync(dist) ? fs.readdirSync(dist) : []).filter((f) => /-mac\.zip$/.test(f)).map((f) => path.join(dist, f))
  .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
if (!zips.length) { console.error('install-mac: no dist/*-mac.zip; run npm run build:mac first, or npm run install:mac to build and install'); process.exit(1); }

if (spawnSync('pgrep', ['-x', OLD]).status === 0) { spawnSync('pkill', ['-x', OLD]); sleep(800); }
fs.rmSync(path.join('/Applications', `${OLD}.app`), { recursive: true, force: true });
const wasRunning = running();
if (wasRunning) {
  spawnSync('pkill', ['-f', EXE]);
  for (let i = 0; i < 50 && running(); i++) sleep(100);
  if (running()) { console.error(`install-mac: ${NAME} is still running; quit it and run this again`); process.exit(1); }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'schemata-install-'));
try {
  execFileSync('ditto', ['-xk', zips[0], tmp]);
  const unpacked = path.join(tmp, APP);
  if (!fs.existsSync(unpacked)) throw new Error(`${path.basename(zips[0])} holds no ${APP}`);
  execFileSync('codesign', ['--verify', '--deep', '--strict', unpacked], { stdio: 'inherit' });
  fs.rmSync(DEST, { recursive: true, force: true });
  execFileSync('ditto', [unpacked, DEST]);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`install-mac: installed ${DEST} from ${path.basename(zips[0])}`);
if (!process.argv.includes('--no-open')) spawnSync('open', ['-g', '-a', NAME]);   // -g: in the background, never in front of the user
