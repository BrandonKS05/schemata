'use strict';
// Signs the packed app with the same local certificate on every build, so macOS keeps the camera
// permission across rebuilds (TCC remembers the signing identity, not the file). The certificate lives
// in a dedicated keychain made by scripts/make-signing-cert.sh (its password sits next to it, mode 600);
// the login keychain is not used because it is often locked for build processes. Without the keychain
// the app is signed ad hoc, which works but re-asks for the camera after every build.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IDENTITY = process.env.CS_SIGN_IDENTITY || 'Circuit Scanner Signing';
const SIGN_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'Circuit Scanner', 'signing');
const KEYCHAIN = path.join(SIGN_DIR, 'circuit-scanner-signing.keychain-db');
const PASSWORD_FILE = path.join(SIGN_DIR, 'keychain-password');

function localIdentity() {
  if (fs.existsSync(KEYCHAIN) && fs.existsSync(PASSWORD_FILE)) {
    try {
      execFileSync('security', ['unlock-keychain', '-p', fs.readFileSync(PASSWORD_FILE, 'utf8').trim(), KEYCHAIN], { stdio: 'ignore' });
      const list = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning', KEYCHAIN]).toString();
      const hit = list.split('\n').find((l) => l.includes(`"${IDENTITY}"`));
      const hash = hit && hit.match(/[0-9A-F]{40}/);
      if (hash) return { sign: hash[0], extra: ['--keychain', KEYCHAIN], label: `${IDENTITY} (dedicated keychain)` };
    } catch (e) { console.log(`  • signing        dedicated keychain unusable: ${e.message.split('\n')[0]}`); }
  }
  try {
    if (execFileSync('security', ['find-identity', '-v', '-p', 'codesigning']).toString().includes(`"${IDENTITY}"`)) return { sign: IDENTITY, extra: [], label: IDENTITY };
  } catch {}
  return null;
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const id = localIdentity() || { sign: '-', extra: [], label: 'ad hoc (no local certificate found; run scripts/make-signing-cert.sh)' };
  console.log(`  • signing        ${id.label}`);
  const run = (target, deep) => execFileSync('codesign', [...id.extra, '--force', ...(deep ? ['--deep'] : []), '--sign', id.sign, '--timestamp=none', target], { stdio: 'inherit' });
  const helper = path.join(appPath, 'Contents', 'MacOS', 'deskview');
  if (fs.existsSync(helper)) run(helper, false);
  run(appPath, true);
};
