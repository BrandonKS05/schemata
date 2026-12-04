'use strict';
// Builds and installs this checkout as its own app, next to the others instead of over them:
// "Schemata (<variant>)" with its own bundle id, settings folder and single-instance lock, so several
// worktrees can each install their build without replacing /Applications/Schemata.app or each other.
// The variant is SCHEMATA_VARIANT, else the git branch (a leading "worktree-" dropped). On the main
// branch it refuses: use `npm run install:mac` for the real app.
//   npm run install:mac:side            (SCHEMATA_VARIANT=demo npm run install:mac:side to pick the name)
// Switched off: there is one app only, /Applications/Schemata.app, the master build (scripts/app-master.js).
// SCHEMATA_ALLOW_SIDE_APPS=1 turns this back on, should a separate app be wanted again.
if (process.env.SCHEMATA_ALLOW_SIDE_APPS !== '1') {
  console.error('install-side: per-checkout apps are switched off; there is one app, /Applications/Schemata.app, rebuilt\n'
    + 'from main and every worktree-* branch after each commit (scripts/app-master.js). SCHEMATA_ALLOW_SIDE_APPS=1 overrides.');
  process.exit(1);
}
const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const run = (cmd, args, env) => {
  const e = Object.assign({}, process.env, env || {});
  delete e.ELECTRON_RUN_AS_NODE;   // as `env -u` does in build:mac
  execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env: e });
};

let variant = process.env.SCHEMATA_VARIANT;
if (!variant) {
  try { variant = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT }).toString().trim(); } catch (e) { variant = ''; }
  variant = variant.replace(/^worktree-/, '');
}
variant = variant.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
if (!variant || variant === 'main' || variant === 'HEAD') {
  console.error('install-side: no branch name to tell this build apart (on main, use npm run install:mac); set SCHEMATA_VARIANT=<name>');
  process.exit(1);
}

const name = `Schemata (${variant})`;
const id = 'com.brandonlee.circuitscanner.' + variant.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const out = path.join('dist', 'side-' + variant);
console.log(`install-side: building "${name}" (${id})`);

run('npm', ['run', 'build:deskview']);
run(path.join(ROOT, 'node_modules', '.bin', 'electron-builder'), ['--mac',
  `-c.productName=${name}`, `-c.appId=${id}`, `-c.directories.output=${out}`,
  `-c.extraMetadata.productName=${name}`]);   // the packed package.json carries the name: electron/main.js runs under it
run('node', [path.join('scripts', 'install-mac.js')].concat(process.argv.slice(2)), { SCHEMATA_PRODUCT: name, SCHEMATA_DIST: out });
