'use strict';
// The desktop app's settings file (config.json in the app's userData folder: the API key and the tunables).
//   readConfig(file): the settings as an object. A missing file is {}. A file that exists but isn't a JSON object
//     (a torn write, a hand-edit mistake) is backed up first, so the key in it can be recovered, then read as {}.
//     Backups never replace one another: the first goes to <file>.bak, a different later one to <file>.bak.<ms>.
//     An empty file has nothing to recover and is not backed up. Every backup is mode 0600 (it may hold the key).
//   writeConfig(file, cfg): writes a temp file in the same folder (mode 0600), flushes it, and renames it over the
//     file. A crash or an error mid-write leaves the old file as it was, and no temp file. If the file is there but
//     can't be read (permissions, a folder in its place), it is first moved aside to <file>.unreadable.<ms>; if
//     even that fails, writeConfig throws and the file is left alone.

const fs = require('fs');
const path = require('path');

function backup(file, text) {
  if (!text.trim()) return null;                                        // nothing to recover
  const dir = path.dirname(file), base = path.basename(file) + '.bak';
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n === base || n.startsWith(base + '.')); } catch {}
  for (const n of names) { try { fs.chmodSync(path.join(dir, n), 0o600); } catch {} }   // every backup may hold the key
  for (const n of names) {                                              // the same text is already kept
    const p = path.join(dir, n);
    try { if (fs.readFileSync(p, 'utf8') === text) return p; } catch {}
  }
  const dest = names.includes(base) ? `${file}.bak.${Date.now()}` : file + '.bak';   // never replace an older backup
  for (let n = 0; n < 20; n++) {
    const p = n ? `${dest}-${n}` : dest;                                // two backups in one millisecond
    try {
      fs.writeFileSync(p, text, { mode: 0o600, flag: 'wx' });
      fs.chmodSync(p, 0o600);                                           // whatever the umask
      return p;
    } catch (e) { if (e.code !== 'EEXIST') return null; }
  }
  return null;
}

function readConfig(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch { return {}; }                    // missing, or unreadable: nothing to use (writeConfig moves an unreadable file aside)
  try {
    const cfg = JSON.parse(text);
    if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) return cfg;
  } catch {}
  backup(file, text);
  return {};
}

// a file that exists but can't be read is moved aside rather than replaced
function keepUnreadable(file) {
  try { fs.readFileSync(file); return; }
  catch (e) { if (e.code === 'ENOENT') return; }
  const dest = `${file}.unreadable.${Date.now()}`;
  try { fs.renameSync(file, dest); }
  catch (e) { throw new Error(`Settings were not saved: ${file} can't be read, and moving it aside failed (${e.code || e.message}).`); }
}

function writeConfig(file, cfg) {
  const json = JSON.stringify(cfg, null, 2);                            // throws (e.g. on a BigInt) before touching disk
  fs.mkdirSync(path.dirname(file), { recursive: true });
  keepUnreadable(file);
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
