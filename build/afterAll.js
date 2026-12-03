'use strict';
// Runs once electron-builder has written the dmg and zip. It deletes the unpacked app they were made
// from (dist/mac-arm64/Schemata.app): left in place, Spotlight lists the app twice, once from
// Applications and once from the project folder. `npm run pack` (--dir) makes no dmg or zip and keeps
// its unpacked app, which is the point of that command. Install with `npm run install:mac`.
const fs = require('fs');
const path = require('path');

exports.default = async function afterAllArtifactBuild(result) {
  if (!result.artifactPaths.some((p) => /\.(dmg|zip)$/.test(p))) return [];
  for (const name of fs.readdirSync(result.outDir)) {
    const dir = path.join(result.outDir, name);
    if (!/^mac(-|$)/.test(name) || !fs.statSync(dir).isDirectory()) continue;
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`  • cleaned        ${path.relative(process.cwd(), dir)} (the app is in the dmg and zip; npm run install:mac installs it)`);
  }
  return [];
};
