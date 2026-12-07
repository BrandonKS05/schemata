#!/usr/bin/env node
'use strict';
// Checks an unsigned macOS app build (#383), for the App build workflow:
//   node scripts/check-app-build.js <electron-builder output folder>
// It finds the one .app under the folder (electron-builder puts it in mac-arm64/ or mac/), and checks that
//   - Contents/Info.plist's CFBundleShortVersionString is package.json's version;
//   - the app's files include public/index.html and electron/main.js: in Contents/Resources/app.asar when the build
//     packs one, otherwise in Contents/Resources/app/ (package.json's build config has "asar": false).
// With --version X.Y.Z (a release's tag, #407) the app must have that version instead of package.json's.
// Prints what it found; exits 1 listing every problem, 2 on a usage error.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const REQUIRED = ['public/index.html', 'electron/main.js', 'electron/smoke.js'];   // main.js requires smoke.js (#397)

// every *.app folder up to two levels under dir (out/Schemata.app or out/mac-arm64/Schemata.app)
function findApps(dir, depth = 2) {
  let out = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const p = path.join(dir, e.name);
    if (e.name.endsWith('.app')) out.push(p);
    else if (depth > 1) out = out.concat(findApps(p, depth - 1));
  }
  return out;
}

// the string value of a key in an XML property list (the form electron-builder writes)
function plistString(xml, key) {
  const m = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(xml);
  return m ? m[1] : null;
}

function asarFiles(file) {
  const asar = require('@electron/asar');   // electron-builder's own dependency
  return new Set(asar.listPackage(file).map((f) => f.replace(/\\/g, '/').replace(/^\//, '')));
}

function check(dir, { version } = {}) {
  const problems = [];
  const apps = findApps(dir);
  if (apps.length !== 1) {
    problems.push(apps.length ? `more than one .app in ${dir}: ${apps.join(', ')}` : `no .app in ${dir}`);
    return { problems, app: null, packaging: null, version: null };
  }
  const app = apps[0];
  const contents = path.join(app, 'Contents');
  let found = null;
  const plist = path.join(contents, 'Info.plist');
  if (!fs.existsSync(plist)) problems.push(`no Info.plist in ${contents}`);
  else {
    const xml = fs.readFileSync(plist, 'utf8');
    found = plistString(xml, 'CFBundleShortVersionString');
    if (found !== version) problems.push(`Info.plist says version ${found}, package.json says ${version}`);
    // the launch check's flag is for CI's own run only: the app must never start with it set (#397)
    if (/SCHEMATA_SMOKE/.test(xml)) problems.push('Info.plist mentions SCHEMATA_SMOKE (an LSEnvironment would start every launch as a check)');
  }
  const res = path.join(contents, 'Resources');
  const archive = path.join(res, 'app.asar');
  const folder = path.join(res, 'app');
  let packaging = null;
  if (fs.existsSync(archive)) {
    packaging = 'asar';
    const files = asarFiles(archive);
    for (const f of REQUIRED) if (!files.has(f)) problems.push(`app.asar has no ${f}`);
  } else if (fs.existsSync(folder)) {
    packaging = 'folder';
    for (const f of REQUIRED) if (!fs.existsSync(path.join(folder, f))) problems.push(`Resources/app has no ${f}`);
  } else {
    problems.push(`neither Resources/app.asar nor Resources/app in ${app}`);
  }
  return { problems, app, packaging, version: found };
}

// --version X.Y.Z (or a tag, vX.Y.Z): the version the app must have, for the release's DMG (#407); else package.json's
function main(argv) {
  const dir = argv[0];
  const vi = argv.indexOf('--version');
  const usage = !dir || dir.startsWith('--') || (vi < 0 ? argv.length !== 1 : vi !== 1 || argv.length !== 3 || !argv[2]);
  if (usage) { console.error('usage: node scripts/check-app-build.js <electron-builder output folder or mounted DMG> [--version X.Y.Z]'); return 2; }
  const version = vi > 0 ? argv[2].replace(/^v/, '') : JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const r = check(dir, { version });
  if (r.app) console.log(`${r.app}: version ${r.version}, app files in ${r.packaging === 'asar' ? 'app.asar' : r.packaging === 'folder' ? 'Resources/app' : '?'}`);
  if (r.problems.length) { r.problems.forEach((p) => console.log('::error::' + p)); return 1; }
  console.log(`ok: ${REQUIRED.join(' and ')} are in the app, and its version is ${version}`);
  return 0;
}

module.exports = { check, findApps, plistString, REQUIRED };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
