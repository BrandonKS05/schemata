// electron/main.js start-up failures (#269): a failed listen() or loadURL must not leave a dock icon with no window and a swallowed rejection.
// electron, the server and the window are stubs (Module._load); Electron is never started, nothing listens, no settings or keys are read.
// Assumed for the owner: main.js adds `dialog` to its electron import and, when the whenReady callback fails (listen rejects, anything throws),
// calls dialog.showErrorBox(title, message-containing-the-error) once and then app.exit(1); a rejected win.loadURL is caught (no unhandled
// rejection) and reported the same way or logged. The first-run work before listen() uses only the stubbed app paths.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAIN = path.join(__dirname, '..', 'electron', 'main.js');
const ROOT = path.join(__dirname, '..');
Object.defineProperty(process, 'platform', { value: 'darwin' });

// something that accepts any call or property and answers with itself (never a thenable)
const sink = () => { const f = function () {}; const p = new Proxy(f, { get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : p), apply: () => p, construct: () => p, set: () => true }); return p; };

function load({ listen, loadURL } = {}) {
  const calls = { showErrorBox: [], exit: [], logs: [] };
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'schemata-main-'));
  const app = {
    setName() {}, setPath() {}, requestSingleInstanceLock: () => true, quit() {}, isPackaged: true, getPath: (n) => (n === 'userData' ? userData : userData), getVersion: () => '0',
    whenReady: () => Promise.resolve(), on() {}, once() {}, exit: (c) => { calls.exit.push(c); }, dock: sink(), commandLine: sink(),
  };
  class Win { constructor() { Object.assign(this, { webContents: sink() }); } once() {} on() {} show() {} isDestroyed() { return false; } loadURL(u) { return loadURL ? loadURL(u) : Promise.resolve(); } }
  const electron = { app, BrowserWindow: Win, ipcMain: { handle() {}, on() {} }, nativeTheme: { shouldUseDarkColors: false, on() {} }, session: { defaultSession: sink() },
    shell: sink(), systemPreferences: sink(), desktopCapturer: sink(), dialog: { showErrorBox: (...a) => { calls.showErrorBox.push(a); }, showMessageBox: async () => ({ response: 0 }) }, Menu: sink(), screen: sink() };
  const server = { listen: listen || (async () => ({ url: 'http://127.0.0.1:1', port: 1, host: '127.0.0.1', server: {} })), loadEnvFile() {}, ROOT };
  const orig = Module._load;
  Module._load = function (req, parent) {
    if (req === 'electron') return electron;
    if (parent && parent.filename === MAIN && req === '../lib/server') return server;
    return orig.apply(this, arguments);
  };
  const origErr = console.error, origLog = console.log;
  console.error = (...a) => { calls.logs.push(a.join(' ')); };
  console.log = () => {};
  try { delete require.cache[MAIN]; require(MAIN); } finally { Module._load = orig; console.error = origErr; console.log = origLog; }
  return calls;
}
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));

test('main.js loads under the stubs and a healthy start shows no error box (#269 guard)', async () => {
  const calls = load();
  await settle();
  assert.deepEqual(calls.showErrorBox, []);
  assert.deepEqual(calls.exit, []);
});

test('a listen() that fails shows an error box with the reason and exits with code 1 (#269)', async () => {
  const calls = load({ listen: async () => { throw Object.assign(new Error('listen EADDRINUSE: address already in use'), { code: 'EADDRINUSE' }); } });
  await settle();
  assert.equal(calls.showErrorBox.length, 1, 'one error box');
  assert.match(calls.showErrorBox[0].join(' '), /EADDRINUSE|address already in use/);
  assert.deepEqual(calls.exit, [1]);
});

test('a throw anywhere in the start-up callback is caught the same way (#269)', async () => {
  const calls = load({ listen: () => { throw new Error('boom before the await'); } });
  await settle();
  assert.equal(calls.showErrorBox.length, 1);
  assert.match(calls.showErrorBox[0].join(' '), /boom before the await/);
  assert.deepEqual(calls.exit, [1]);
});

test('a loadURL that rejects is caught: no unhandled rejection (#269)', async () => {
  const seen = [];
  const on = (e) => seen.push(e);
  process.on('unhandledRejection', on);
  try {
    load({ loadURL: () => Promise.reject(new Error('ERR_CONNECTION_REFUSED')) });
    await settle(150);
  } finally { process.off('unhandledRejection', on); }
  assert.deepEqual(seen.map(String), []);
});
