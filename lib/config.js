'use strict';
// The desktop app's settings file (config.json in the app's userData folder: the API key and the tunables).
//   readConfig(file): the settings as an object. A missing file is {}. A file that exists but isn't a JSON object
//     (a torn write, a hand-edit mistake) is copied to <file>.bak first, so the key in it can be recovered, then
//     read as {}.
//   writeConfig(file, cfg): writes a temp file in the same folder (mode 0600: it holds the API key), flushes it,
//     and renames it over the file. A crash or an error mid-write leaves the old file as it was, and no temp file.

const fs = require('fs');
const path = require('path');

function readConfig(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return {}; }      // missing (or unreadable): nothing saved
  try {
    const cfg = JSON.parse(text);
    if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) return cfg;
  } catch {}
  try { fs.writeFileSync(file + '.bak', text, { mode: 0o600 }); } catch {}
  return {};
}

function writeConfig(file, cfg) {
  const json = JSON.stringify(cfg, null, 2);                            // throws (e.g. on a BigInt) before touching disk
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try { fs.writeSync(fd, json); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.chmodSync(tmp, 0o600);                                           // whatever the umask
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}

module.exports = { readConfig, writeConfig };
