// camera:start is serialized (#268): two starts that overlap the macOS camera-permission prompt must leave one helper, the latest, and stop any
// earlier one. electron/main.js is loaded with electron, the server, child_process.spawn and the helper's existence stubbed (Module._load);
// Electron is never started, no helper runs, no camera is touched.
// Assumed: the handlers are reached the way the page reaches them, through ipcMain.handle('camera:start' | 'camera:stop'); a helper is
// "stopped" when it is sent {"cmd":"quit"} on stdin or killed; "live" = spawned and not stopped. A start that is superseded while it waits
// for the permission answer returns without spawning (its return value is not tested).
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const Module = require('node:module');
const EventEmitter = require('node:events');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAIN = path.join(__dirname, '..', 'electron', 'main.js');
const ROOT = path.join(__dirname, '..');
Object.defineProperty(process, 'platform', { value: 'darwin' });
const sink = () => { const f = function () {}; const p = new Proxy(f, { get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : p), apply: () => p, construct: () => p, set: () => true }); return p; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// `permission`: the camera status at the start ('granted' or 'not-determined'); a prompt answers granted after `promptMs`
function load({ permission, promptMs = 60 }) {
  const procs = [], handlers = {};
  let status = permission;
  const spawn = () => {
    const p = new EventEmitter();
    p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
    p.stdin = Object.assign(new EventEmitter(), { writable: true, wrote: [], write(s) { p.stdin.wrote.push(String(s)); return true; } });
    p.killed = false; p.kill = () => { p.killed = true; }; p.pid = 1000 + procs.length;
    procs.push(p); return p;
  };
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'schemata-cam-'));
  const app = { setName() {}, setPath() {}, requestSingleInstanceLock: () => true, quit() {}, isPackaged: true, getPath: () => userData, getVersion: () => '0', whenReady: () => Promise.resolve(), on() {}, once() {}, exit() {}, dock: sink(), commandLine: sink() };
  class Win { constructor() { this.webContents = sink(); } once() {} on() {} show() {} isDestroyed() { return false; } loadURL() { return Promise.resolve(); } }
  const systemPreferences = { getMediaAccessStatus: () => status, askForMediaAccess: () => new Promise((r) => setTimeout(() => { status = 'granted'; r(true); }, promptMs)) };
  const electron = { app, BrowserWindow: Win, ipcMain: { handle: (name, fn) => { handlers[name] = fn; }, on() {} }, nativeTheme: { shouldUseDarkColors: false, on() {} }, session: { defaultSession: sink() },
    shell: sink(), systemPreferences, desktopCapturer: sink(), dialog: { showErrorBox() {}, showMessageBox: async () => ({ response: 0 }) }, Menu: sink(), screen: sink() };
  const server = { listen: async () => ({ url: 'http://127.0.0.1:1', port: 1, host: '127.0.0.1', server: {} }), loadEnvFile() {}, ROOT };
  const cp = { ...childProcess, spawn };
  const fsStub = { ...fs, existsSync: (p) => (/[\\/]deskview$/.test(String(p)) ? true : fs.existsSync(p)) };
  const orig = Module._load;
  Module._load = function (req, parent) {
    if (parent && parent.filename === MAIN) {
      if (req === 'electron') return electron;
      if (req === '../lib/server') return server;
      if (req === 'child_process') return cp;
      if (req === 'fs') return fsStub;
    }
    return orig.apply(this, arguments);
  };
  const oe = console.error, ol = console.log;
  console.error = () => {}; console.log = () => {};
  try { delete require.cache[MAIN]; require(MAIN); } finally { Module._load = orig; console.error = oe; console.log = ol; }
  return { procs, start: (o) => handlers['camera:start']({}, o), stop: () => handlers['camera:stop']({}), live: () => procs.filter((p) => !p.killed && !p.stdin.wrote.some((w) => /"cmd":"quit"/.test(w))), handlers };
}

test('the stubs reach cameraStart: one start with permission granted spawns one helper (#268 guard)', async () => {
  const c = load({ permission: 'granted' });
  await sleep(20);
  assert.ok(c.handlers['camera:start'], 'camera:start is registered');
  const r = await c.start({});
  assert.deepEqual(r, { ok: true });
  assert.equal(c.procs.length, 1);
  assert.equal(c.live().length, 1);
});

test('two quick starts with permission already granted: the first helper is stopped, the second is the one running (#268 guard)', async () => {
  const c = load({ permission: 'granted' });
  await sleep(20);
  await Promise.all([c.start({ setup: true }), c.start({})]);
  assert.equal(c.live().length, 1);
  assert.equal(c.live()[0], c.procs[c.procs.length - 1], 'the latest helper is the live one');
});

test('two starts while the permission prompt is open leave exactly one helper, and it is the latest (#268)', async () => {
  const c = load({ permission: 'not-determined', promptMs: 80 });
  await sleep(20);
  await Promise.all([c.start({ setup: true }), c.start({})]);
  await sleep(150);
  assert.equal(c.live().length, 1, `helpers still running: ${c.live().length} of ${c.procs.length} spawned`);
  assert.equal(c.live()[0], c.procs[c.procs.length - 1], 'the live helper is the latest start\'s');
});

test('a start superseded while it waits for the permission answer spawns nothing (#268)', async () => {
  const c = load({ permission: 'not-determined', promptMs: 80 });
  await sleep(20);
  const first = c.start({ setup: true });
  await sleep(10);
  const second = c.start({});
  await Promise.all([first, second]);
  await sleep(150);
  assert.equal(c.procs.length, 1, 'only the latest start spawned a helper');
});

test('three quick starts in a row end with one live helper (#268)', async () => {
  const c = load({ permission: 'not-determined', promptMs: 60 });
  await sleep(20);
  await Promise.all([c.start({}), c.start({}), c.start({ setup: true })]);
  await sleep(150);
  assert.equal(c.live().length, 1, `${c.live().length} live of ${c.procs.length}`);
});

test('a later start after the first has finished replaces it, as before (#268 guard)', async () => {
  const c = load({ permission: 'not-determined', promptMs: 30 });
  await sleep(20);
  await c.start({});
  await sleep(20);
  await c.start({});
  assert.equal(c.live().length, 1);
  assert.equal(c.procs.length, 2);
});

test('camera:stop stops the running helper (#268 guard)', async () => {
  const c = load({ permission: 'granted' });
  await sleep(20);
  await c.start({});
  await c.stop();
  assert.equal(c.live().length, 0);
});
