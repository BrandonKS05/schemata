'use strict';
// Desktop shell: runs the local server in-process on a random localhost port and
// shows the web UI in a window. The API key lives in the app's config file.
const { app, BrowserWindow, ipcMain, nativeTheme, session, shell, systemPreferences, desktopCapturer, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { listen, loadEnvFile, ROOT } = require('../lib/server');
const Config = require('../lib/config');
const { isSafeExternal, isAppUrl } = require('../lib/external');
const KeyShape = require('../public/keyshape.js');   // the same key rule as the settings sheet

const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh'];
const DEFAULTS = { CLAUDE_MODEL: 'claude-opus-5-5', CLAUDE_EFFORT: 'low' };
// Where the picture comes from: 'camera' = the helper runs the Desk View camera and flattens the page (the default);
// 'window' = the Desk View app's own window, captured like a screen share (the old way, kept as the fallback).
const CAPTURES = ['camera', 'window'];
// automated launch checks, by SCHEMATA_SMOKE's value: '1' is CI's (electron/smoke.js, #397); 'desk' and 'dvprobe' are the camera ones
const { smokeMode } = require('./smoke');
const SMOKE_MODE = smokeMode(process.env);
const SMOKE = !!SMOKE_MODE;

// "Schemata", or "Schemata (<branch>)" for a side-by-side build (scripts/install-side.js): the name picks the settings
// folder and the single-instance lock, so each build keeps to itself
const PRODUCT = require('../package.json').productName || 'Schemata';
app.setName(PRODUCT);
if (process.env.SCHEMATA_SMOKE) {
  // the automated launch check may run while the real app is open: keep it out of its way
  app.setPath('userData', require('os').tmpdir() + '/schemata-smoke-' + process.pid);
} else if (!app.requestSingleInstanceLock()) app.quit();
else {
  // a first launch brings saved settings (the API key) along, once: a side-by-side build from the main Schemata,
  // and Schemata from the app's old name, Circuit Scanner
  try {
    const here = path.join(app.getPath('userData'), 'config.json');
    const before = ['Schemata', 'Circuit Scanner'].filter((n) => n !== PRODUCT).map((n) => path.join(app.getPath('appData'), n, 'config.json')).find((f) => fs.existsSync(f));
    if (!fs.existsSync(here) && before) { fs.mkdirSync(path.dirname(here), { recursive: true }); fs.copyFileSync(before, here); fs.chmodSync(here, 0o600); }
  } catch {}
}

const configPath = () => path.join(app.getPath('userData'), 'config.json');
// lib/config.js: written to a temp file and renamed into place (0600); a file that doesn't parse is kept as config.json.bak
const readConfig = () => Config.readConfig(configPath());
const writeConfig = (cfg) => Config.writeConfig(configPath(), cfg);
// Config values win over whatever the environment started with.
// What the settings sheet sets, besides the key. CAREFUL_SPEED and CAREFUL_DISPLAY are read by api/analyze.js per request.
const TUNABLES = ['CLAUDE_MODEL', 'CLAUDE_EFFORT', 'LIVE_FAST', 'CAREFUL_SPEED', 'CAREFUL_DISPLAY'];
function applyConfig(cfg) {
  // A shell that launched the packaged app may export CLAUDE_MODEL / CLAUDE_EFFORT for other tools: only the settings file counts there.
  if (app.isPackaged) for (const k of TUNABLES) delete process.env[k];
  for (const k of ['ANTHROPIC_API_KEY', ...TUNABLES]) if (cfg[k]) process.env[k] = cfg[k];
}
function settingsView() {
  const cfg = readConfig();
  const key = process.env.ANTHROPIC_API_KEY || '';
  return {
    hasKey: !!key,
    keyHint: key ? '••••' + key.slice(-4) : '',
    keyFromConfig: !!cfg.ANTHROPIC_API_KEY,
    model: process.env.CLAUDE_MODEL || DEFAULTS.CLAUDE_MODEL,
    effort: process.env.CLAUDE_EFFORT || DEFAULTS.CLAUDE_EFFORT,
    liveFast: process.env.LIVE_FAST === '1',
    fastFirst: (process.env.CAREFUL_SPEED || 'fast') === 'fast',
    showThinking: (process.env.CAREFUL_DISPLAY || 'summarized') !== 'omitted',
    version: app.getVersion(),
    capture: captureSource(),
    camera: cfg.CAMERA_DEVICE || '',
    cameras: cameraList(),
    models: MODELS,
    efforts: EFFORTS,
    configPath: configPath(),
  };
}

let win = null;
let serverUrl = null;
// What the hold-still step sees, as numbers only (the launch check and SCHEMATA_TRACE print it): the pill's message
// or the time left, how settled the ink is, how much of the circuit is where it was (cov), how much ink is somewhere
// new (out), drawn-line and edge pixels, and how often and why the 3 s started over.
const GATE_JS = `(() => { const c = window.__cs; if (!c) return null; const G = c.GATE;
  return { phase: c.PHASE.now, held: !!c.state.hold, msg: G.msg, left: Math.round(G.left), looks: G.looks, holds: G.holds, settled: +G.settled.toFixed(2), cov: +G.cov.toFixed(2), out: +G.out.toFixed(2),
           lines: G.lines, edges: G.edges, restarts: G.resets, box: G.box ? [G.box.x0, G.box.y0, G.box.x1, G.box.y1].map((v) => +v.toFixed(2)) : null }; })()`;
const gateProbe = () => (win && !win.isDestroyed() ? win.webContents.executeJavaScript(GATE_JS).catch(() => null) : Promise.resolve(null));

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 840, minWidth: 420, minHeight: 640,
    // the window's own colour before the page paints: the theme's background (public/style.css --bg)
    title: 'Schemata', backgroundColor: nativeTheme.shouldUseDarkColors ? '#1F2523' : '#E3E6E0', show: false,
    // macOS: no title bar; the traffic lights float over the page, which leaves them room and a drag strip
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' } : {}),
    // (the launch check's window is never shown: its page must keep running at full pace all the same)
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, ...(process.env.SCHEMATA_SMOKE ? { backgroundThrottling: false } : {}) },
  });
  win.once('ready-to-show', () => { if (!process.env.SCHEMATA_SMOKE) win.show(); });   // the launch check stays out of sight
  // a page that fails to load is logged; the window stays, and the error is not an unhandled rejection (#269)
  Promise.resolve().then(() => win.loadURL(serverUrl)).catch((e) => console.error('Could not load ' + serverUrl + ': ' + (e && e.message)));
  // links that open a window: http(s) go to the user's browser, anything else (file:, javascript:, custom schemes) is
  // dropped; no new app window is ever made. The page itself may only move within the app's own server.
  win.webContents.setWindowOpenHandler(({ url }) => { if (isSafeExternal(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url, serverUrl)) return;
    event.preventDefault();
    if (isSafeExternal(url)) shell.openExternal(url);
  });
  win.on('closed', () => { win = null; cameraStop(); });
}

app.whenReady().then(async () => {
  if (!app.isPackaged) loadEnvFile(path.join(ROOT, '.env.local'));
  applyConfig(readConfig());

  const ses = session.defaultSession;
  const allowed = new Set(['media', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write']);
  installDisplayMediaHandler(ses);
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(allowed.has(permission)));
  ses.setPermissionCheckHandler((wc, permission) => allowed.has(permission));
  // "Save PNG/SVG" in the page triggers a download; put up a save dialog that starts in Pictures.
  ses.on('will-download', (event, item) => {
    item.setSaveDialogOptions({ title: 'Save schematic', defaultPath: path.join(app.getPath('pictures'), item.getFilename()) });
  });
  const started = await listen({ host: '127.0.0.1', port: 0 });
  serverUrl = started.url;
  createWindow();
  if (TRACE) {
    console.log('trace: picture=' + captureSource() + ' camera=' + cameraPermission());
    let gateLeft = 150;   // and the hold-still step, every 2 s for the first 5 minutes
    const gateTimer = setInterval(async () => { if (--gateLeft < 0) return clearInterval(gateTimer); const g = await gateProbe(); if (g && g.phase === 'scan') console.log('gate: ' + JSON.stringify(g)); }, 2000);
    gateTimer.unref();
  }
  if (SMOKE_MODE === '1') {
    // CI's launch check (#397): hidden window, load, first paint, main UI, version, renderer errors; a JSON result, then quit
    require('./smoke').startCheck({ win, version: app.getVersion(), resultPath: process.env.SCHEMATA_SMOKE_RESULT || '',
      exit: (code) => { cameraStop(); app.exit(code); } });
  } else if (SMOKE) {
    win.webContents.on('did-finish-load', async () => {
      try {
        const probe = await win.webContents.executeJavaScript(`(async () => {
          const r = await fetch('/api/analyze', { method: 'GET' });
          const st = window.schemata ? await window.schemata.getSettings() : {};
          const deskStream = window.schemata ? await window.schemata.deskView.check() : null;
          return { title: document.title, bridge: typeof window.schemata, gear: !document.getElementById('settingsBtn').hidden,
                   schematic: typeof window.Schematic, apiStatus: r.status, deskStream, hasKey: !!st.hasKey, keyFromConfig: !!st.keyFromConfig, model: st.model, effort: st.effort };
        })()`);
        console.log('SMOKE ' + JSON.stringify({ url: serverUrl, packaged: app.isPackaged, ...probe }));
        if (process.env.SCHEMATA_SMOKE === 'dvprobe') {   // the helper's measured test of the Desk View camera's own controls
          console.log('SMOKE_DVPROBE ' + await new Promise((resolve) => execFile(DESKVIEW, ['dvprobe'].concat(String(process.env.SCHEMATA_SMOKE_ARGS || '').split(' ').filter(Boolean)),
            { timeout: 100000, maxBuffer: 8 << 20 }, (err, stdout, stderr) => resolve(String(stdout).trim() + (err ? ' ERR ' + String(err.message).split('\n')[0] : '') + ' LOG ' + String(stderr).trim().slice(-3000)))));
        }
        if (process.env.SCHEMATA_SMOKE === 'desk') {
          if (process.env.SCHEMATA_SMOKE_KICK) {   // mid-run, put the camera on its set-up picture as Apple's Desk View app does: the helper should bring the desk back
            await new Promise((r) => setTimeout(r, 4000));
            console.log('SMOKE_KICK ' + await new Promise((resolve) => execFile(DESKVIEW, ['dvprobe', '--only', 'kick', '--alone'], { timeout: 30000 },
              (err, stdout) => resolve(String(stdout).trim() + (err ? ' ERR ' + String(err.message).split('\n')[0] : '')))));
          }
          // The check never sends a picture anywhere: a read the page tries is refused here, in the page.
          await win.webContents.executeJavaScript(`(() => { const real = window.fetch; window.fetch = (u, o) => (String(u).indexOf('/api/analyze') >= 0 && o && o.method === 'POST' ? Promise.reject(new Error('launch check: no read')) : real(u, o)); })()`);
          let home = null;
          if (process.env.SCHEMATA_SMOKE_START) {   // the desk set-up: wait, note what it shows, then press Start (or Start anyway, or Skip) to go on to Desk View
            await new Promise((r) => setTimeout(r, Number(process.env.SCHEMATA_SMOKE_START) || 3000));
            // the buttons belong to Desk Alignment: wait for it (up to 15 s), so the morph's not-yet-visible ones are never pressed
            for (let i = 0; i < 60; i++) {
              const ph = await win.webContents.executeJavaScript(`(() => { const h = document.getElementById('setupFlow'); return h.hidden ? 'closed' : h.dataset.phase; })()`);
              if (ph !== 'scan' && ph !== 'morph') break;
              await new Promise((r) => setTimeout(r, 250));
            }
            const before = camLast && { desk: camLast.desk, out: camLast.out, outline: camLast.outline };
            home = await win.webContents.executeJavaScript(`(() => { const h = document.getElementById('setupFlow'), c = document.getElementById('frame');
              const o = { open: !h.hidden, fullWindow: document.getElementById('viewfinder').classList.contains('sflow-open'), phase: h.dataset.phase,
                          angle: document.getElementById('sfAngle').textContent, frame: [c.width, c.height] };
              const go = ['sfStart', 'sfAnyway', 'sfSkip'].map((id) => document.getElementById(id)).find((b) => b && !b.disabled && !b.closest('[hidden]'));
              o.pressed = go ? go.id : null; if (go) go.click(); return o; })()`);
            home.before = before;
          }
          const gateLog = [];   // the hold-still step, once a second while waiting
          for (let left = Number(process.env.SCHEMATA_SMOKE_WAIT || 7000); left > 0; left -= 1000) {
            await new Promise((r) => setTimeout(r, Math.min(1000, left)));
            const g = await gateProbe();
            if (g) gateLog.push(g.phase !== 'scan' ? g.phase : g.held ? 'held' : g.msg ? g.msg : Math.ceil(g.left / 1000) + ' s' + g.settled + ' c' + g.cov + ' o' + g.out);
          }
          const gate = await gateProbe();
          const d = await win.webContents.executeJavaScript(`(() => { const c = document.getElementById('frame'), m = document.getElementById('cameraMsg');
            return { w: c.width, h: c.height, hidden: c.hidden, msg: m.textContent, msgHidden: m.hidden, data: c.width ? c.toDataURL('image/jpeg', 0.8) : '' }; })()`);
          const out = process.env.SCHEMATA_SMOKE_OUT;
          if (out && d.data) fs.writeFileSync(out, Buffer.from(d.data.split(',')[1], 'base64'));
          console.log('SMOKE_DESK ' + JSON.stringify({ w: d.w, h: d.h, hidden: d.hidden, msg: d.msg, msgHidden: d.msgHidden, saved: !!(out && d.data),
                                                     capture: captureSource(), home, cam: camSmoke ? camSmoke.type : null, camFrames: cam ? cam.frames : 0, camStills, camStatus: camLast, gate, gateLog }));
        }
        cameraStop();
        app.exit(probe.bridge === 'object' && probe.gear && probe.apiStatus === 405 ? 0 : 3);
      } catch (e) { console.error('SMOKE failed: ' + (e && e.message)); app.exit(2); }
    });
    setTimeout(() => { console.error('SMOKE timeout'); app.exit(4); }, 20000 + Number(process.env.SCHEMATA_SMOKE_WAIT || 0)).unref();
  }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch(startFailed);

// Start-up failed (the local server could not listen, or anything else in the callback above threw): say why, once,
// and quit, rather than leave a Dock icon with no window (#269).
let startFailedShown = false;
function startFailed(e) {
  console.error('Schemata could not start: ' + (e && e.stack || e));
  if (startFailedShown) return;
  startFailedShown = true;
  try { dialog.showErrorBox('Schemata could not start', String(e && e.message || e)); } catch (err) { console.error(err); }
  app.exit(1);
}
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => cameraStop());

ipcMain.handle('settings:get', () => settingsView());
ipcMain.handle('settings:save', (event, patch) => {
  patch = patch && typeof patch === 'object' ? patch : {};
  const cfg = readConfig();
  if (typeof patch.key === 'string') {
    const key = KeyShape.check(patch.key);   // all whitespace removed; a bad shape throws here, before anything changes
    if (key) {
      cfg.ANTHROPIC_API_KEY = key;
    } else {
      delete cfg.ANTHROPIC_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;
    }
  }
  if (MODELS.includes(patch.model)) cfg.CLAUDE_MODEL = patch.model;
  if (EFFORTS.includes(patch.effort)) cfg.CLAUDE_EFFORT = patch.effort;
  if (typeof patch.liveFast === 'boolean') cfg.LIVE_FAST = patch.liveFast ? '1' : '0';
  if (typeof patch.fastFirst === 'boolean') cfg.CAREFUL_SPEED = patch.fastFirst ? 'fast' : 'standard';
  if (typeof patch.showThinking === 'boolean') cfg.CAREFUL_DISPLAY = patch.showThinking ? 'summarized' : 'omitted';
  if (CAPTURES.includes(patch.capture)) cfg.CAPTURE_SOURCE = patch.capture;
  if (typeof patch.camera === 'string') { if (patch.camera) cfg.CAMERA_DEVICE = patch.camera.slice(0, 200); else delete cfg.CAMERA_DEVICE; }
  writeConfig(cfg);
  applyConfig(cfg);
  return settingsView();
});
// Desk View window path (the fallback): the feed is the Desk View app's own window. The native helper
// (native/deskview.swift) only *finds* that window; the capture runs inside this app through Chromium's window
// capture (getDisplayMedia), because macOS grants Screen Recording to the app and refuses a helper process
// that asks on its own.
const { execFileSync, execFile, spawn } = require('child_process');
const DESKVIEW = app.isPackaged ? path.join(path.dirname(process.execPath), 'deskview') : path.join(ROOT, 'build', 'deskview');
const DESK_VIEW_APP = '/System/Library/CoreServices/Applications/Desk View.app';
function deskviewFind() {
  if (SMOKE_MODE === '1') return { supported: false, running: false };   // CI's launch check runs no helper (#397)
  if (process.platform !== 'darwin' || !fs.existsSync(DESKVIEW)) return { supported: false, running: false };
  try { return { supported: true, ...JSON.parse(execFileSync(DESKVIEW, ['find'], { timeout: 8000 }).toString()) }; }
  catch (e) { console.error('deskview find failed: ' + e.message); return { supported: true, running: false }; }
}
const screenPermission = () => (process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('screen') : 'granted');
function deskviewCheck() {
  const f = deskviewFind();
  return { ...f, permission: screenPermission() === 'granted', permissionStatus: screenPermission() };
}
// The page asks for display media; this picks the Desk View window for it (never a picker, never the screen).
let lastDeskError = '';
function installDisplayMediaHandler(ses) {
  ses.setDisplayMediaRequestHandler((request, callback) => {
    const f = deskviewFind();
    if (!f.windowId) { lastDeskError = f.running ? 'no-window' : 'not-running'; return callback(null); }
    desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } }).then((sources) => {
      const src = sources.find((s) => s.id.startsWith('window:' + f.windowId + ':'));
      if (!src) { lastDeskError = 'no-window'; return callback(null); }
      lastDeskError = '';
      if (process.env.SCHEMATA_SMOKE) console.log('deskview: capturing ' + src.id + ' "' + src.name + '" ' + f.width + 'x' + f.height + 'pt');
      callback({ video: src });
    }).catch((e) => { lastDeskError = 'capture: ' + e.message; callback(null); });
  }, { useSystemPicker: false });
}
// Camera path (the default): the same helper runs the Desk View camera itself, finds the page in the frames with
// Vision, flattens and sharpens it on the GPU and streams JPEG frames over its stdout (1 byte type, 4-byte length,
// payload). Frames go straight to the page as `cam:frame`, status lines as `cam:status`; tuning commands from the
// page's hidden debug panel go back as JSON lines on its stdin. macOS attributes the helper's camera use to this
// app (it is this app's child), so the app asks for the camera itself first; the grant is keyed to the signing
// identity like Screen Recording, so it survives rebuilds.
let cam = null;        // { proc, buf, stopping, frames } while the helper runs
let camSmoke = null;   // the last ready/error/exit status, for the launch check
let camLast = null;    // the last running status (timings, lock state), for the launch check
let camStills = 0;     // stacked stills received, for the launch check
const captureSource = () => 'camera';   // always Schemata's own Desk View camera; a saved choice of the old window capture is ignored
const cameraPermission = () => (process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('camera') : 'granted');
function cameraList() {
  if (process.platform !== 'darwin' || !fs.existsSync(DESKVIEW)) return [];
  try { return JSON.parse(execFileSync(DESKVIEW, ['list'], { timeout: 8000 }).toString()); }
  catch (e) { console.error('deskview list failed: ' + e.message); return []; }
}
// SCHEMATA_TRACE=1: an ordinary run (the real settings, the window showing) that also logs what the helper reports:
// every ready/error/exit line, and one status line every 5 s for the first 5 minutes.
const TRACE = !!process.env.SCHEMATA_TRACE && !SMOKE;
let camTraceAt = 0, camTraceLeft = 60;
function camEmit(status) {
  if (SMOKE) { if (status.type === 'status') camLast = status; else if (status.type !== 'lid' && status.type !== 'seen') { camSmoke = status; console.log('camera: ' + JSON.stringify(status)); } }
  if (TRACE) {
    if (status.type !== 'status' && status.type !== 'lid' && status.type !== 'seen') console.log('camera: ' + JSON.stringify(status));
    else if (camTraceLeft > 0 && Date.now() - camTraceAt >= 5000) { camTraceAt = Date.now(); camTraceLeft--; console.log('camera: ' + JSON.stringify(status)); }
  }
  if (win && !win.isDestroyed()) win.webContents.send('cam:status', status);
}
function camSend(obj) {
  if (!cam || !cam.proc.stdin.writable) return false;
  try { cam.proc.stdin.write(JSON.stringify(obj) + '\n'); return true; } catch { return false; }
}
// Each start and stop takes the next number; a start that finds a newer number after waiting (for the macOS camera
// prompt) was superseded and spawns nothing, so overlapping starts leave one helper, the latest (#268).
let camGen = 0;
function cameraStop() {
  camGen++;
  const c = cam; if (!c) return;
  cam = null; c.stopping = true;
  try { c.proc.stdin.write('{"cmd":"quit"}\n'); } catch {}
  setTimeout(() => { try { c.proc.kill('SIGKILL'); } catch {} }, 1500).unref();
}
async function cameraStart(opts) {
  opts = opts && typeof opts === 'object' ? opts : {};
  cameraStop();
  const gen = camGen;
  // no launch check but the Desk View one starts the camera ('dvprobe' runs the camera itself; '1' needs none, #397)
  if (SMOKE_MODE && SMOKE_MODE !== 'desk') return { ok: false, code: 'nohelper' };
  if (process.platform !== 'darwin' || !fs.existsSync(DESKVIEW)) return { ok: false, code: 'nohelper' };
  let perm = cameraPermission();
  if (perm === 'not-determined') perm = (await systemPreferences.askForMediaAccess('camera')) ? 'granted' : 'denied';
  // a newer start or a stop came in while the prompt was open: that one decides. Not a failure for the page (ok), which
  // would otherwise retry and stop the newer helper.
  if (gen !== camGen) return { ok: true, superseded: true };
  if (perm !== 'granted') return { ok: false, code: 'permission', status: perm };
  const args = ['capture'];
  // always the Mac's Desk View camera: there is no camera choice any more
  if (opts.setup) args.push('--setup');   // open on the camera's set-up picture: the start screen
  const proc = spawn(DESKVIEW, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  const c = { proc, buf: Buffer.alloc(0), stopping: false, frames: 0 };
  cam = c;
  proc.stdout.on('data', (chunk) => { c.buf = c.buf.length ? Buffer.concat([c.buf, chunk]) : chunk; camDrain(c); });
  proc.stderr.on('data', (d) => console.error('deskview: ' + String(d).trim()));
  proc.stdin.on('error', () => {});
  proc.on('error', (e) => { if (cam === c) cam = null; camEmit({ type: 'error', code: 'spawn', message: e.message }); });
  proc.on('exit', (code, sig) => { if (cam === c) cam = null; camEmit({ type: 'exit', code: code == null ? String(sig) : code, stopped: c.stopping, frames: c.frames }); });
  if (opts.params && typeof opts.params === 'object') camSend({ cmd: 'set', ...opts.params });
  return { ok: true };
}
function camDrain(c) {
  while (c.buf.length >= 5) {
    const type = c.buf[0], len = c.buf.readUInt32BE(1);
    if (len > 64 * 1024 * 1024) { c.buf = Buffer.alloc(0); return; }   // not our framing: drop it
    if (c.buf.length < 5 + len) return;
    const payload = c.buf.subarray(5, 5 + len);
    c.buf = c.buf.subarray(5 + len);
    if (cam !== c) continue;
    if (type === 0x4A) { c.frames++; if (win && !win.isDestroyed()) win.webContents.send('cam:frame', payload); }
    else if (type === 0x4B && len >= 2) {   // a stacked still: 2-byte header length, JSON header, JPEG
      const hl = payload.readUInt16BE(0);
      let meta = {};
      try { meta = JSON.parse(payload.subarray(2, 2 + hl).toString()); } catch {}
      camStills++;
      if (win && !win.isDestroyed()) win.webContents.send('cam:still', meta, payload.subarray(2 + hl));
    }
    else if (type === 0x53) { try { camEmit(JSON.parse(payload.toString())); } catch {} }
  }
}
ipcMain.handle('camera:start', (event, opts) => cameraStart(opts));
ipcMain.handle('camera:stop', () => { cameraStop(); });
ipcMain.handle('camera:send', (event, obj) => (obj && typeof obj === 'object' && ['set', 'reset', 'still', 'corners', 'view'].includes(obj.cmd) ? camSend(obj) : false));
ipcMain.handle('camera:list', () => cameraList());
ipcMain.handle('camera:permission', () => cameraPermission());
ipcMain.handle('app:openPrivacy', (event, pane) => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_' + (pane === 'screen' ? 'ScreenCapture' : 'Camera')));
// Checks a key (the one typed, or the saved one) by looking up the chosen model: no tokens are spent.
ipcMain.handle('settings:testKey', async (event, typed, wantModel) => {
  const key = KeyShape.clean(typed) || process.env.ANTHROPIC_API_KEY;
  if (!key) return { ok: false, message: 'There is no key to test yet.' };
  const m = MODELS.includes(wantModel) ? wantModel : (process.env.CLAUDE_MODEL || DEFAULTS.CLAUDE_MODEL);
  const Anthropic = require('@anthropic-ai/sdk');
  try {
    const info = await new Anthropic({ apiKey: key, timeout: 10000, maxRetries: 0 }).models.retrieve(m);
    return { ok: true, message: 'Key works. ' + (info.display_name || m) + ' is available.' };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return { ok: false, message: 'Anthropic rejected this key. Check that it was copied whole and has not been deleted.' };
    if (err instanceof Anthropic.PermissionDeniedError) return { ok: false, message: 'This key is valid but is not allowed to use ' + m + '.' };
    if (err instanceof Anthropic.NotFoundError) return { ok: false, message: 'The key works, but ' + m + ' is not available to it. Try the other model.' };
    if (err instanceof Anthropic.RateLimitError) return { ok: true, message: 'Key works, but it is rate limited right now.' };
    if (err instanceof Anthropic.APIConnectionError) return { ok: false, message: 'Could not reach Anthropic. Check the internet connection.' };
    return { ok: false, message: 'Could not check the key: ' + (err && err.message || err) };
  }
});
ipcMain.handle('settings:reveal', () => { if (fs.existsSync(configPath())) shell.showItemInFolder(configPath()); else shell.openPath(path.dirname(configPath())); });
ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, packaged: app.isPackaged, capture: captureSource(), deskView: deskviewCheck() }));
ipcMain.handle('deskview:check', () => deskviewCheck());
ipcMain.handle('deskview:lastError', () => lastDeskError);
// Opens Apple's Desk View app (the same as the menu-bar camera menu → Desk View…) without stealing focus.
ipcMain.handle('deskview:open', () => new Promise((resolve) => {
  if (process.platform !== 'darwin') return resolve({ ok: false });
  execFile('open', ['-g', '-a', DESK_VIEW_APP], (err) => resolve({ ok: !err, reason: err ? err.message : '' }));
}));
// macOS applies a fresh Screen Recording grant only to a newly started app.
ipcMain.handle('app:relaunch', () => { cameraStop(); app.relaunch(); app.exit(0); });
// Live scan auto-save: write the PNG straight into Pictures/Schemata without a dialog per scan.
// A PDF of the schematic: the page's HTML (the drawing as SVG, its title) printed by a hidden window with no scripts.
ipcMain.handle('files:pdf', async (event, html, landscape) => {
  if (typeof html !== 'string' || html.length > 20e6) throw new Error('Nothing to print.');
  // from a temporary file, not a data: URL (Chromium caps those at about 2 MB)
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'schemata-pdf-')), file = path.join(dir, 'schematic.html');
  fs.writeFileSync(file, html);
  const pdfWin = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  try {
    await pdfWin.loadFile(file);
    return await pdfWin.webContents.printToPDF({ landscape: !!landscape, pageSize: 'Letter', printBackground: true, margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 } });
  } finally {
    pdfWin.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
ipcMain.handle('files:savePng', async (event, name, bytes) => {
  const safe = String(name || 'circuit').replace(/[^a-z0-9_-]/gi, '-').slice(0, 80) || 'circuit';
  const dir = path.join(app.getPath('pictures'), 'Schemata');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, safe + '.png');
  fs.writeFileSync(file, Buffer.from(bytes));
  return { path: file, folder: 'Pictures/Schemata' };
});
