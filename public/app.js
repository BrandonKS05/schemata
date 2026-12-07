/* Schemata - page logic.
   Shows the Mac's Desk View window, reads the circuit on the paper live (every time the view holds still
   and looks new, the frame goes to the model, which merges it into the schematic built so far), labels the
   parts it found in the camera view, freezes on the shutter so the schematic can be edited by hand or by
   asking the AI for a change, and saves the schematic as a PNG at any time. */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  // A colour from the theme (style.css :root), as "r,g,b", for drawing on canvases.
  function themeRgb(name, fallback) { var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return /^\d+\s*,\s*\d+\s*,\s*\d+$/.test(v) ? v : fallback; }

  var desktop = window.schemata || null;
  var SYNTHETIC_CAMERA = /[?&]camera=synthetic(&|$)/.test(location.search);   // the test-only camera below (#398)
  var LIVE_KEY = 'cs.live', WORDS_KEY = 'cs.words', DESC_PNG_KEY = 'cs.descpng', NOTES_KEY = 'cs.autonotes';
  // Notes are written on their own after the shutter unless Settings turned that off.
  function autoNotes() { try { return localStorage.getItem(NOTES_KEY) !== '0'; } catch (e) { return true; } }
  var NO_DESK = 'Open the Desk View app and keep its window open: click the green camera icon in the menu bar, then Desk View…. Schemata shows exactly what that window shows.';
  var NO_PERMISSION = 'Schemata needs Screen Recording to read the Desk View window. Allow Schemata in System Settings → Privacy & Security → Screen & System Audio Recording, then restart the app.';
  var NO_CAMERA = 'Schemata needs the camera to see the page. Allow Schemata in System Settings → Privacy & Security → Camera.';
  var NO_CAMERA_DEVICE = 'No camera was found. A Mac with a Desk View camera, or an iPhone set up as a webcam, gives Schemata its picture.';

  // Parts the editor can add. `id` is the reference-designator prefix.
  var TYPES = [
    { type: 'resistor', label: 'Resistor', id: 'R', value: '1 kΩ' },
    { type: 'capacitor', label: 'Capacitor', id: 'C', value: '10 µF' },
    { type: 'led', label: 'LED', id: 'D', value: 'red LED' },
    { type: 'diode', label: 'Diode', id: 'D', value: '1N4148' },
    { type: 'npn', label: 'Transistor (NPN)', id: 'Q', value: '2N2222' },
    { type: 'pnp', label: 'Transistor (PNP)', id: 'Q', value: '2N3906' },
    { type: 'nmos', label: 'MOSFET (N)', id: 'M', value: '' },
    { type: 'pmos', label: 'MOSFET (P)', id: 'M', value: '' },
    { type: 'battery', label: 'Battery', id: 'V', value: '9 V' },
    { type: 'voltage_source', label: 'DC source', id: 'V', value: '5 V' },
    { type: 'ac_source', label: 'AC source', id: 'V', value: 'Vin' },
    { type: 'inductor', label: 'Inductor', id: 'L', value: '10 mH' },
    { type: 'opamp', label: 'Op-amp', id: 'U', value: '' },
    { type: 'switch', label: 'Switch', id: 'S', value: '' },
    { type: 'ground', label: 'Ground', id: 'GND', value: '' },
    { type: 'supply', label: 'Supply (slash)', id: 'P', value: '+10 V' },
    { type: 'terminal', label: 'Terminal', id: 'T', value: 'Vout' },
    { type: 'node', label: 'Net label', id: 'N', value: 'Vout' },
  ];
  var EXTRA_TYPES = { capacitor_polarized: 'Capacitor (polarized)', zener: 'Zener diode', current_source: 'Current source', potentiometer: 'Potentiometer', lamp: 'Lamp', fuse: 'Fuse', voltmeter: 'Voltmeter', ammeter: 'Ammeter', junction: 'Junction dot', supply_bar: 'Supply (bar)', supply_circle: 'Supply (circle)', supply_arrow: 'Supply (arrow)', other: 'Other' };
  // Net-style parts carry a name rather than a value, and are not counted as parts.
  function isNet(c) { return /^(node|terminal|junction|supply)/.test(c.type); }

  var state = {
    source: 'window',    // 'camera': the helper's flattened page (the default in the desktop app); 'window': the Desk View app's window
    running: false,      // frames are coming in
    frames: 0,           // frames drawn since the source started
    bitmap: null,        // latest full-resolution frame
    zoom: 1, zx: 0.5, zy: 0.5,
    live: true,          // live scanning switched on
    frozen: false,
    capture: null,       // { dataUrl, width, height } of the frozen frame
    busy: false,         // one request at a time
    title: '',
    circuit: null,       // the schematic built so far (editable when frozen)
    original: null,      // what the model last returned, for "Undo edits"
    drawn: null,
    sel: null,           // { kind: 'comp', id } | { kind: 'wire', i }
    wiring: null,        // { first: 'R1.2' | null } while placing a wire
    tags: null,          // parts placed in the camera picture: [{ id, value, sx, sy }] in source pixels
    readAt: 0,           // time of the last successful read
    incoming: null,      // a read in flight: { components, wires, labels, at: { id|wireKey|#label: arrival time }, known: { id: true } }
    words: false,        // also copy the page's other writing into the schematic
    description: '', question: '', answer: '', describing: false, descError: '', descFresh: null,   // the notes written after the shutter
    chat: [],            // the conversation under the schematic: [{ q, a, changed, pending, error }]
    src: {},             // where each part (by id) and line of words ('#text') sits in the full picture, in source pixels
    layout: null,        // { s, ox, oy }: units per source pixel and the offset that lays the picture onto the schematic grid
    model: '', readMs: 0, confidence: 0,   // from the last read, shown in the HUD
    scans: 0,
    sim: false,          // the DC simulation overlay is on
    simOpen: {},         // switches opened by hand in the simulation, by id
    simWiper: {},        // potentiometer wiper positions 0..1, by id
  };
  var els = {};

  function bindEls() {
    ['frame', 'overlay', 'viewfinder', 'tags', 'cameraMsg', 'cameraMsgText', 'openDeskBtn', 'restartBtn', 'privacyBtn', 'dbg', 'dbgStat', 'dbgGrid', 'dbgForget', 'dbgDefaults', 'setup', 'setupCard', 'setupOutline', 'setupPoly', 'setupHint', 'setupBar', 'setupScore', 'setupUse', 'setupSkip', 'setupFlow', 'sfTitle', 'sfSkip', 'sfScan', 'sfScanStatus', 'sfScanCanvas', 'sfScanHud', 'sfPrompt', 'sfArrow', 'sfRing', 'sfLines', 'sfScanBar', 'sfScanFill', 'sfAlign', 'sfAngle', 'sfHint', 'sfMeter', 'sfMeterFill', 'sfChecks', 'sfBadge', 'sfScene', 'sfHud', 'sfMorph', 'sfStart', 'sfAnyway', 'homeBtn', 'phaseBadge', 'readCard', 'rcTitle', 'rcTime', 'rcSteps', 'rcThink', 'rcList', 'rcMini', 'rcFoot', 'fly', 'liveHint', 'liveHintText', 'liveHintBtn', 'setupBtn', 'hudStatus', 'hudMode', 'hudBar', 'hudInfo', 'hudStats', 'hudLog', 'zoomBar', 'zoomRange', 'zoomLabel', 'zoomReset',
      'settingsBtn', 'liveControls', 'frozenControls', 'shutterBtn', 'retakeBtn',
      'resultCard', 'barTools', 'rail', 'instruments', 'descBox', 'camChip', 'camChipImg', 'camChipState', 'camState', 'camWhy', 'title', 'meta', 'titleBlock', 'tbParts', 'tbWires', 'tbRead', 'clearBtn', 'undoBtn', 'pngBtn', 'svgBtn', 'pdfBtn', 'steadyMark', 'recentBtn', 'recentStartBtn', 'webStart', 'sampleBtn', 'recentDrawingsBtn', 'recentDialog', 'recentClose', 'recentList', 'recentEmpty', 'latexBtn', 'latexDialog', 'latexClose', 'latexAnnotations', 'latexCode', 'latexWarnings', 'latexStatus', 'latexCopy', 'simBtn', 'spiceBtn', 'simPanel', 'simControls', 'simError', 'simWarn', 'simTable', 'simAssumeBox', 'simAssume', 'editbar', 'addType', 'addBtn', 'newPin', 'newPinPart', 'newPinName', 'paper', 'errorBox', 'errRetry',
      'statusLine', 'stMark', 'stAge', 'stKeyLive', 'inspector', 'inspHint', 'inspComp', 'inspWire', 'popRef', 'popKind', 'popRead', 'readV', 'readI', 'readP', 'simVmin', 'simVmax', 'popType', 'popId', 'popValue', 'popRole', 'popRotate', 'popDelete', 'wireLabel', 'wireDelete',
      'chat', 'chatLog', 'askbar', 'askInput', 'askBtn', 'askReason', 'problems', 'toast', 'inspLabel', 'popText', 'popSize', 'labelDelete', 'descBox', 'descText', 'descRefresh', 'descInPng', 'descQa', 'descQ', 'descA'].forEach(function (id) { els[id] = document.getElementById(id); });
  }

  // ---------- small helpers
  // public/toast.js: a repeated message is cleared and set again, so screen readers say it again; hides 2.4 s after the last
  var toaster = null;
  // the status line (#318): the message stays until the next one (stay), with a mark for its kind and its age
  var ST_AT = 0;
  // kind: 'ok' (✓), 'warn' (!) or 'bad' (×), from the caller; without one the message has no mark (#399)
  function toast(msg, kind) {
    if (!toaster) toaster = Toast.createToast(els.toast, { stay: true, setTimeout: setTimeout.bind(window), clearTimeout: clearTimeout.bind(window) });
    // the mark is aria-hidden: a failure or a warning also says so in words, and a failure is said at once (#401)
    els.toast.setAttribute('aria-live', kind === 'bad' ? 'assertive' : 'polite');
    toaster.show(msg, { prefix: kind === 'bad' ? 'Error: ' : kind === 'warn' ? 'Warning: ' : '' });
    var mk = StatusLine.mark(kind);
    els.stMark.textContent = mk.glyph; els.stMark.className = 'st-mark ' + mk.cls;
    ST_AT = Date.now(); renderAge();
  }
  function renderAge() { els.stAge.textContent = ST_AT ? StatusLine.ago(Date.now() - ST_AT) : ''; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }
  function cameraMessage(msg, btn) {   // btn: 'open' (Desk View app) | 'restart' (this app) | 'privacy' (System Settings) | nothing
    els.cameraMsg.hidden = !msg;
    els.cameraMsgText.textContent = msg || '';
    els.openDeskBtn.hidden = btn !== 'open';
    els.restartBtn.hidden = btn !== 'restart';
    els.privacyBtn.hidden = btn !== 'privacy';
    els.shutterBtn.disabled = !!msg;
  }
  function download(blob, filename) {
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = filename; a.rel = 'noopener'; document.body.appendChild(a); a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 2000);
  }
  function wrapText(ctx, str, maxW) {
    var lines = [];
    String(str).split(/\n/).forEach(function (para) {
      var line = '';
      para.split(/\s+/).forEach(function (word) {
        if (!word) return;
        var probe = line ? line + ' ' + word : word;
        if (ctx.measureText(probe).width <= maxW || !line) line = probe; else { lines.push(line); line = word; }
      });
      lines.push(line);
    });
    return lines;
  }
  var PNG_FONT = '-apple-system, "Helvetica Neue", Arial, sans-serif';
  // caption: the description, written under the drawing when there is one
  function svgToPng(svg, w, h, scale, caption) {
    return new Promise(function (resolve, reject) {
      var blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), url = URL.createObjectURL(blob), img = new Image();
      img.onload = function () {
        var c = document.createElement('canvas'), W = Math.round(w * scale), H = Math.round(h * scale), lines = [], fs = 0, lh = 0, pad = 0;
        if (caption) {
          fs = Math.max(14, Math.round(W / 64)); lh = Math.round(fs * 1.45); pad = Math.round(fs * 1.6);
          c.width = W; c.height = 8;
          var m = c.getContext('2d'); m.font = fs + 'px ' + PNG_FONT;
          lines = wrapText(m, caption, W - 2 * pad);
        }
        c.width = W; c.height = H + (lines.length ? pad + lines.length * lh + Math.round(pad * 0.6) : 0);
        var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, W, H);
        if (lines.length) {
          ctx.fillStyle = '#514941'; ctx.font = fs + 'px ' + PNG_FONT; ctx.textBaseline = 'top';
          lines.forEach(function (ln, i) { ctx.fillText(ln, pad, H + pad + i * lh); });
        }
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? resolve(b) : reject(new Error('PNG export failed.')); }, 'image/png');
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Could not rasterize the schematic.')); };
      img.src = url;
    });
  }
  // How big a picture goes to Claude. The model reads drawings best at full resolution (up to 2576 px on the long
  // side), so a careful read (freeze) sends 2048 px; a live read, sent again and again, 1600 px. Pixels cost image
  // tokens: about 1.6k tokens a picture at 1280 px, 2.6k at 1600, 4k at 2048.
  var LIVE_SIDE = 1600, LIVE_Q = 0.88, STILL_SIDE = 2048, STILL_Q = 0.92;   // STILL_SIDE is a ceiling: Desk View delivers 1920×1440, so stills are at most 1920
  function drawToDataUrl(source, sw, sh, maxSide, quality) {
    var scale = Math.min(1, maxSide / Math.max(sw, sh));
    var w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var g = c.getContext('2d');
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';   // the default (low) box filter blurs thin ink when shrinking
    g.drawImage(source, 0, 0, w, h);
    return { dataUrl: c.toDataURL('image/jpeg', quality || 0.86), width: w, height: h };
  }

  // ---------- Desk View: the only video source
  // The app captures the Desk View app's window (Chromium window capture, picked by the main process; the
  // native helper only finds the window). Each frame is drawn into the frame canvas cropped to the current
  // zoom at native pixel size, so reading and freezing work on real pixels even when zoomed right in.
  var ZOOM_MAX = 4, frameCtx = null, deskRetry = null, deskHooked = false;
  function deskView() { return desktop && desktop.deskView ? desktop.deskView : null; }
  function sourcePicture() { return state.bitmap ? { src: state.bitmap, w: state.bitmap.width, h: state.bitmap.height } : null; }
  // How the picture fills the viewfinder: the Desk View window is 4:3 like the box (cover); the flattened page has
  // its own shape and is shown whole (contain). Everything placed over the picture goes through this scale.
  var FIT = { cover: true };
  function fitScale(bw, bh, w, h) { return (FIT.cover ? Math.max : Math.min)(bw / w, bh / h); }
  function setFit(contain) { FIT.cover = !contain; els.frame.classList.toggle('contain', contain); }
  function cropRect(w, h) {
    var cw = w / state.zoom, ch = h / state.zoom;
    return { x: clamp(state.zx * w - cw / 2, 0, w - cw), y: clamp(state.zy * h - ch / 2, 0, h - ch), w: cw, h: ch };
  }
  function renderFrame() {
    var s = sourcePicture(); if (!s) return false;
    var r = cropRect(s.w, s.h), c = els.frame, w = Math.max(1, Math.round(r.w)), h = Math.max(1, Math.round(r.h));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; frameCtx = null; }
    if (!frameCtx) frameCtx = c.getContext('2d');
    frameCtx.drawImage(s.src, r.x, r.y, r.w, r.h, 0, 0, w, h);
    state.frames++;
    positionTags();
    return true;
  }
  var framePending = false;
  function takeFrame(source) {
    if (noCameraMode) { noCameraMode = false; renderWebStart(); }   // a picture after all (a camera, or a test's frames): the viewfinder is back (#435)
    if (state.frozen || state.hold || framePending) return;   // hold: the picture of a first read stays put while it is read and traced
    framePending = true;
    return createImageBitmap(source).then(function (bmp) {
      framePending = false;
      if (state.frozen || state.hold) { bmp.close(); return; }
      if (state.bitmap) state.bitmap.close();
      state.bitmap = bmp;
      if (state.frames === 0) cameraMessage(null);
      renderFrame();
    }).catch(function () { framePending = false; });
  }
  // The Desk View window arrives as a display-media stream (the main process picks that window for us);
  // a hidden <video> plays it and frames are lifted off it at ~15 fps.
  var deskVideo = null, deskStream = null, deskPrompted = false;
  function stopStream() {
    if (deskStream) { deskStream.getTracks().forEach(function (t) { t.stop(); }); deskStream = null; }
  }
  function pump(stream) {
    if (deskStream !== stream) return;
    if (deskVideo.readyState >= 2 && state.running && !state.frozen) takeFrame(deskVideo);
    setTimeout(function () { pump(stream); }, 66);
  }
  function onDeskExit(code) {
    state.running = false;
    stopStream();
    code = String(code);
    clearTimeout(deskRetry);
    setChip();
    if (code === '3') {   // Screen Recording not allowed yet: wait for the grant, then restart (macOS applies it to a fresh app)
      cameraMessage(NO_PERMISSION, 'restart');
      deskRetry = setTimeout(function pollPermission() {
        var dv = deskView(); if (!dv || state.running) return;
        dv.check().then(function (c) { if (c && c.permission) dv.relaunch(); else deskRetry = setTimeout(pollPermission, 3000); });
      }, 3000);
      return;
    }
    // 4 = no Desk View window (not open yet, or closed): keep looking until it is there again
    cameraMessage(code === '4' ? NO_DESK : 'Desk View stopped (' + code + '). Trying again…', code === '4' ? 'open' : null);
    deskRetry = setTimeout(function () { if (!state.frozen) startDesk(); }, code === '4' ? 2000 : 3000);
  }
  function openDeskViewApp() {
    var dv = deskView(); if (!dv) return;
    cameraMessage('Opening the Desk View app…');
    dv.open().then(function (r) { if (!r || !r.ok) cameraMessage(NO_DESK, 'open'); });
  }
  // The web start (#435): with no camera, the empty start is one line of text and a way in (the sample drawing, and
  // Recent when it has drawings), not a black viewfinder with a zoom bar and a shutter that cannot work.
  var noCameraMode = false, WEB_START_FOCUSED = false;   // not NO_CAMERA: that is the camera-permission sentence (line 21)
  function renderWebStart() {
    var on = noCameraMode && PHASE.now === 'scan' && !state.circuit;
    els.rail.classList.toggle('no-camera', noCameraMode);
    els.webStart.hidden = !on;
    els.recentDrawingsBtn.hidden = !recentList().length;
    if (on && !WEB_START_FOCUSED && (!document.activeElement || document.activeElement === document.body)) { WEB_START_FOCUSED = true; els.sampleBtn.focus(); }
  }
  function openSample() {
    fetch('sample.json').then(function (r) { return r.json(); }).then(function (j) {
      openRecent({ id: null, title: j.title || 'Sample', at: Date.now(), circuit: j.circuit, notes: null });
      // an untouched sample is not kept in Recent; once it is edited it is saved as a new drawing (Recent.unchanged)
      state.drawId = null; state.reopened = false; state.forkFrom = JSON.stringify(state.circuit);
      renderWebStart();
    }).catch(function () { toast('Could not open the sample drawing', 'bad'); });
  }
  function startDesk() {
    var dv = deskView();
    if (!dv) { cameraMessage('Desk View only works in the Schemata desktop app.'); noCameraMode = true; renderWebStart(); return Promise.resolve(); }
    if (!deskHooked) {
      deskHooked = true;
      els.openDeskBtn.addEventListener('click', openDeskViewApp);
      els.restartBtn.addEventListener('click', function () { dv.relaunch(); });
      deskVideo = document.createElement('video');
      deskVideo.muted = true; deskVideo.playsInline = true; deskVideo.setAttribute('aria-hidden', 'true');
      deskVideo.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
      document.body.appendChild(deskVideo);
    }
    clearTimeout(deskRetry);
    stopStream();
    return dv.check().then(function (c) {
      if (!c || !c.supported) { cameraMessage('This build has no Desk View helper.'); return; }
      state.running = true; state.frames = 0;
      if (!c.permission) {
        // one capture attempt makes macOS put up its Screen Recording prompt; then wait for the grant
        if (!deskPrompted) {
          deskPrompted = true;
          navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }).then(function (s) { s.getTracks().forEach(function (t) { t.stop(); }); }).catch(function () {});
        }
        onDeskExit('3');
        return;
      }
      if (!c.running || !c.windowId) { if (!c.running) openDeskViewApp(); onDeskExit('4'); return; }
      if (!state.bitmap) cameraMessage('Starting Desk View…');
      return navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false }).then(function (stream) {
        deskStream = stream;
        deskVideo.srcObject = stream;
        stream.getVideoTracks()[0].addEventListener('ended', function () { if (deskStream === stream) onDeskExit('4'); });
        setChip();
        return deskVideo.play().then(function () { pump(stream); });
      }).catch(function (e) {
        dv.lastError().then(function (err) { onDeskExit(err === 'no-window' || err === 'not-running' ? '4' : ((e && e.name) || 'error') + (err ? ' ' + err : '')); });
      });
    }).catch(function (e) { state.running = false; cameraMessage('Desk View could not start: ' + ((e && e.message) || e)); });
  }

  // ----- camera path (the default): the helper (native/deskview.swift) runs the Desk View camera itself, finds the
  // page with Vision and flattens and sharpens it on the GPU; finished JPEG frames arrive through the main process.
  // The Desk View window path above stays as the fallback (Settings → Picture).
  var CAM_KEY = 'cs.cam';
  var CAM = { hooked: false, retry: null, wanted: false, params: null, status: null, device: '', still: null, stillWait: null, stills: 0, readCanvas: null };
  var CAM_DEFAULTS = { sharpen: 0.45, radius: 1.6, quality: 0.9, maxSide: 1920, detectEvery: 2, minConf: 0.6, minArea: 8, deadZone: 20, smoothing: 0.6, holdSeconds: 4, jumpConfirm: 10, fps: 15, stackMax: 24, stackMin: 8, motion: 0.08, warp: true,
    stillSharpen: 0.55, stillRadius: 1.2, stillQuality: 0.95, liveStack: 1, stackExtra: 1, clean: 0, cleanInk: 1.5 };
  function camera() { return desktop && desktop.camera ? desktop.camera : null; }
  function camParams() {   // the helper's tunables, as set in the hidden panel (⌥D) and remembered on this computer
    if (!CAM.params) { CAM.params = {}; try { CAM.params = JSON.parse(localStorage.getItem(CAM_KEY) || '{}') || {}; } catch (e) {} }
    var p = {}; for (var k in CAM_DEFAULTS) p[k] = CAM.params[k] != null ? CAM.params[k] : CAM_DEFAULTS[k];
    return p;
  }
  function setCamParams(patch) {
    camParams(); for (var k in patch) CAM.params[k] = patch[k];
    try { localStorage.setItem(CAM_KEY, JSON.stringify(CAM.params)); } catch (e) {}
    var c = camera(); if (c) c.send(Object.assign({ cmd: 'set' }, patch));
  }
  function onCamFrame(bytes) {
    if (!CAM.wanted || state.frozen || HOME.wait) return;   // HOME.wait: frames of the other picture may still be on their way
    takeFrame(new Blob([bytes], { type: 'image/jpeg' }));   // decoded off the main thread; a frame that arrives while one decodes is dropped
  }
  // A stacked still: the mean of the aligned frames since the page last changed. Reads prefer it to the live
  // frame when it belongs to the current mean (same stackId as the latest status) and has the live frame's size.
  function onCamStill(meta, bytes) {
    if (!CAM.wanted || (state.frozen && !CAM.stillWait)) return;
    createImageBitmap(new Blob([bytes], { type: 'image/jpeg' })).then(function (bmp) {
      if (CAM.still && CAM.still.bmp) CAM.still.bmp.close();
      CAM.still = { bmp: bmp, w: bmp.width, h: bmp.height, n: meta.n || 0, seq: meta.seq || 0, stackId: meta.stackId, at: Date.now() };
      CAM.stills++;
      var w = CAM.stillWait; if (w) { CAM.stillWait = null; clearTimeout(w.timer); w.cb(); }
    }).catch(function () {});
  }
  function freshStill() {
    var st = CAM.still, s = sourcePicture();
    if (!st || !s || state.source !== 'camera' || st.w !== s.w || st.h !== s.h) return null;
    if (CAM.status && CAM.status.stackId != null && CAM.status.stackId !== st.stackId) return null;   // the mean started over since
    return st;
  }
  // The picture a read is taken from: the stacked still when there is one for this view, else the live frame.
  function readCanvas() {
    var st = freshStill(), s = sourcePicture();
    if (!st) return els.frame;
    var r = cropRect(s.w, s.h), c = CAM.readCanvas || (CAM.readCanvas = document.createElement('canvas'));
    var w = Math.max(1, Math.round(r.w)), h = Math.max(1, Math.round(r.h));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    c.getContext('2d').drawImage(st.bmp, r.x, r.y, r.w, r.h, 0, 0, w, h);
    hudLog('read from <b>' + st.n + '</b> stacked frames');
    return c;
  }
  // Runs `cb` with the freshest stacked still there can be: at once when one is here, else after asking the helper
  // for one (it answers with the next frame) or after a short wait.
  function withStill(cb) {
    var c = camera();
    if (!c || state.source !== 'camera' || !CAM.wanted || !state.running || freshStill()) return cb();
    CAM.stillWait = { cb: cb, timer: setTimeout(function () { if (CAM.stillWait) { CAM.stillWait = null; cb(); } }, 450) };
    c.send({ cmd: 'still' });
  }
  // Makes the stacked still the picture on screen (the frozen picture, so what you see is what the reader gets).
  function useStill() {
    var st = freshStill(); if (!st) return false;
    if (state.bitmap) state.bitmap.close();
    state.bitmap = st.bmp; CAM.still = null;
    hudLog('frozen from <b>' + st.n + '</b> stacked frames');
    return true;
  }
  function onCamStatus(s) {
    if (!s || !CAM.wanted) return;
    if (s.type === 'ready') {
      CAM.status = s; hudLog('camera <b>' + s.device + '</b> <i>' + s.w + '×' + s.h + '</i>'); if (!state.bitmap) cameraMessage('Starting the camera…'); renderDbg();
      CAM.deskStarts = 0;
      if (s.deskCam && !HOME.done && !state.frozen) openDeskSetup();   // on launch: the start screen, then the page's outline
      else if (!SETUP.done && !state.frozen) openSetup();
    }
    else if (s.type === 'status') {
      CAM.status = s; renderDbg();
      els.steadyMark.hidden = !(s.liveStacked >= 3) || state.frozen || state.source !== 'camera';   // the live view is the frame stack
      if (HOME.wait && s.desk && s.desk.view === HOME.wait && s.desk.out === (HOME.wait === 'setup' ? 1 : 2)) {   // the camera has switched over
        var was = HOME.wait; HOME.wait = '';
        if (was === 'desk' && !SETUP.done && !state.frozen) openSetup();
      }
      if (HOME.open) { renderFlow(s); return; }
      if (HOME.wait) return;
      deskNote(s);
      if (s.manual && SETUP.manual && SETUP.drag == null) SETUP.manual = null;   // the helper now holds the dragged corners
      renderSetup(s); liveHints(s);
    }
    else if (s.type === 'lid') {   // the hinge, the moment it moves (the start screen only)
      if (CAM.status) CAM.status.lid = s.lid;
      if (HOME.open) renderFlow(CAM.status);
    }
    else if (s.type === 'seen') {   // the helper's look at the set-up picture: the person's body points, and a page
      if (!HOME.open) return;
      pageLook(s); renderFlow(CAM.status);
    }
    else if (s.type === 'error') camFail(s.code, s.message);
    else if (s.type === 'exit' && !s.stopped) camFail('exit', 'The camera stopped (' + s.code + ').');
  }
  // Desk View is started by the helper: it switches the camera from its set-up picture (the whole view) to the desk,
  // with no Desk View app and no clicking. Said once in the log each time it had to; set-up frames never get here.
  function deskNote(s) {
    var d = s.desk; if (!d) return;
    if (d.starts > (CAM.deskStarts || 0)) hudLog('Desk View <b>started</b> <i>by Schemata</i>');
    CAM.deskStarts = d.starts;
    if (d.out === 1 && !state.bitmap) cameraMessage('Starting Desk View…');
  }
  function camFail(code, msg) {
    if (HOME.open) flowDispatch({ type: 'camera-fail', code: code });
    state.running = false; setChip(); clearTimeout(CAM.retry);
    if (code === 'nohelper') { cameraMessage('This build has no camera helper.'); return; }
    if (code === 'permission') {   // a camera grant applies at once: keep asking macOS and start when it is there
      cameraMessage(NO_CAMERA, 'privacy');
      CAM.retry = setTimeout(function poll() {
        var c = camera(); if (!c || !CAM.wanted || state.running) return;
        c.permission().then(function (p) { if (p === 'granted') startCamera(); else CAM.retry = setTimeout(poll, 3000); });
      }, 3000);
      return;
    }
    cameraMessage(code === 'nodevice' ? NO_CAMERA_DEVICE : (msg || 'The camera could not start.') + ' Trying again…');
    CAM.retry = setTimeout(function () { if (CAM.wanted && !state.frozen) startCamera(); }, code === 'nodevice' ? 4000 : 2500);
  }
  function startCamera() {
    var c = camera();
    if (!c) { cameraMessage('The camera only works in the Schemata desktop app.'); return Promise.resolve(); }
    if (!CAM.hooked) { CAM.hooked = true; c.onFrame(onCamFrame); c.onStatus(onCamStatus); c.onStill(onCamStill); }
    clearTimeout(CAM.retry); CAM.wanted = true;
    state.running = true; state.frames = 0;
    if (!state.bitmap) cameraMessage('Starting the camera…');
    setChip();
    return c.start({ setup: !HOME.done, params: Object.assign(camParams(), SETUP.done ? { warp: SETUP.warp } : {}) }).then(function (r) {
      if (!r || !r.ok) camFail((r && r.code) || 'error', '');
    }).catch(function (e) { camFail('error', (e && e.message) || String(e)); });
  }
  function stopCamera() { CAM.wanted = false; CAM.status = null; CAM.still = null; clearTimeout(CAM.retry); var c = camera(); if (c) c.stop(); }
  // Which picture to show, as the settings say: the camera path or the Desk View window.
  function startSource() {
    var cam = state.source === 'camera';
    setFit(cam);
    els.setupBtn.hidden = !cam; els.homeBtn.hidden = !cam;
    if (!cam && (HOME.open || HOME.wait)) flowHide();
    if (!cam && SETUP.open) { SETUP.open = false; els.setup.hidden = true; els.setupCard.hidden = true; els.hudLog.hidden = false; els.zoomBar.hidden = false; els.shutterBtn.disabled = !els.cameraMsg.hidden; }
    if (cam) { clearTimeout(deskRetry); stopStream(); return startCamera(); }
    stopCamera();
    return startDesk();
  }
  function camHud() {
    var s = CAM.status;
    if (state.source !== 'camera' || !s || s.type !== 'status') return '';
    return ' · page <b>' + (s.page ? Math.round(s.conf * 100) + '%' : '—') + '</b>' + (s.lock === 'covered' || s.lock === 'holding' || s.lock === 'moving' ? ' ' + s.lock : '') + (s.stack > 1 ? ' · stack <b>' + s.stack + '</b>' : '') + (SETUP.quality ? ' · Q <b>' + SETUP.quality + '</b>' : '');
  }

  // ----- page setup: the whole desk with the page's outline, hints and a quality meter, on launch and from the Page
  // button. A good outline that has held still for a second is taken on its own; a corner can be dragged, and the
  // helper then keeps the dragged corners (sliding them along when the sheet slides). The same rules give a short
  // hint at the top of the live picture when the page drifts.
  // ----- the desk set-up (Room Scan, then Desk Alignment): it runs on the Desk View camera's own set-up picture
  // (everything it sees, mirrored), which is what Apple's Desk View app opens on, with the screen's angle read live.
  // That picture is analysed in memory and shown darkened under the scan's mesh; nothing of it is kept or sent.
  // finishDeskSetup switches the camera to the desk.
  var HOME = { open: false, done: false, wait: '' };   // wait: 'setup' | 'desk' until the camera reports that picture
  function openDeskSetup(force) {
    var c = camera(); if (HOME.open || (!force && (!c || state.source !== 'camera' || state.frozen))) return;
    if (SETUP.open) closeSetup(false);
    HOME.open = true; HOME.ready = false; HOME.wait = force ? '' : 'setup';
    HPAGE.hits = 0; HPAGE.misses = 0; HPAGE.state = 'none'; HPAGE.uv = null;
    if (c) c.send({ cmd: 'view', v: 'setup' });
    state.zx = 0.5; state.zy = 0.5; setZoom(1); setFit(false);
    FLOW.f = SetupFlow.create({ checksOk: function () { return FLOW.all; }, reducedMotion: flowReduced(), morph: true });
    FLOW.align = null;
    FLOW.scanAt = 0; FLOW.okSince = 0; FLOW.all = false; clearTimeout(FLOW.lockTimer); clearInterval(FLOW.tick); FLOW.tick = setInterval(flowTick, 100);
    FLOW.opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    els.viewfinder.classList.add('sflow-open'); els.setupFlow.hidden = false; els.shutterBtn.disabled = true; homeInert(true);
    scanStart(); els.sfTitle.focus({ preventScroll: true });
    renderFlow(CAM.status);
  }
  function homeInert(on) {   // while the set-up screen covers the window, Tab stays in it: everything around it is inert
    for (var e = els.setupFlow; e && e !== document.body; e = e.parentElement)
      [].forEach.call(e.parentElement.children, function (x) { if (x !== e && !/^(SCRIPT|DIALOG)$/.test(x.tagName) && x.id !== 'settingsSheet') x.inert = on; });
  }
  function finishDeskSetup() {
    if (!HOME.open) return;
    HOME.open = false; HOME.done = true; HOME.wait = 'desk';
    clearTimeout(FLOW.lockTimer); clearInterval(FLOW.tick); FLOW.tick = 0; morphStop(); flowSceneOff(); scanStop();
    els.viewfinder.classList.remove('sflow-open'); els.setupFlow.hidden = true; homeInert(false); flowRefocus();
    if (state.bitmap) { state.bitmap.close(); state.bitmap = null; }
    state.frames = 0; els.frame.width = els.frame.width;   // the set-up picture is gone from the screen before the desk arrives
    setFit(SETUP.done ? SETUP.warp : false);
    cameraMessage('Starting Desk View…');
    var c = camera(); if (c) c.send({ cmd: 'view', v: 'desk' });
    hudLog('Desk View <b>started</b>');
  }
  // The start screen's three rules, each with a tick: the camera shows a picture, the screen is upright, a white sheet
  // is on the desk. "Start scanning" works once all three hold ("Start anyway" is the way past a wrong reading).
  // The camera's picture is not shown here: the 3D view says where the page goes. The share of the desk the page takes
  // (HOMEK.k) is still measured, so the desk view can zoom to it after Start.
  var HOMEK = { k: 1, target: 1, manual: false, cv: null, ctx: null, at: 0, m: null, raf: 0, W: 96, H: 72, data: null };
  function homePoint(o, u, v) { return [(1 - u) * (1 - v) * o[0][0] + u * (1 - v) * o[1][0] + u * v * o[2][0] + (1 - u) * v * o[3][0], (1 - u) * (1 - v) * o[0][1] + u * (1 - v) * o[1][1] + u * v * o[2][1] + (1 - u) * v * o[3][1]]; }
  function homeMeasure() {   // { mean: the whole picture's brightness }; keeps a small copy of it for the page check
    var now = Date.now(); if (now - HOMEK.at < 200 && HOMEK.m) return HOMEK.m;
    if (!state.bitmap) return null;
    HOMEK.at = now;
    var W = HOMEK.W, H = HOMEK.H;
    if (!HOMEK.cv) { HOMEK.cv = document.createElement('canvas'); HOMEK.cv.width = W; HOMEK.cv.height = H; HOMEK.ctx = HOMEK.cv.getContext('2d', { willReadFrequently: true }); }
    HOMEK.ctx.drawImage(state.bitmap, 0, 0, W, H);
    var d = HOMEK.ctx.getImageData(0, 0, W, H).data, sum = 0;
    for (var i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    HOMEK.data = d;
    HOMEK.m = { mean: sum / (W * H) };
    return HOMEK.m;
  }
  // The page. The helper's document finder says where it sees one; here it counts as the page only if it is on the
  // part of the desk the camera's desk picture covers (or near it: "outside"), page-sized there, and mostly white
  // paper in the picture. It has to hold for three looks in a row and is let go after six misses (about half a
  // second), so one stray reading neither ticks the box nor clears it.
  var HPAGE = { hits: 0, misses: 0, state: 'none', uv: null };
  function squareToQuad(q) {   // the projective map from the unit square to q (corners for (0,0) (1,0) (1,1) (0,1))
    var x0 = q[0][0], y0 = q[0][1], x1 = q[1][0], y1 = q[1][1], x2 = q[2][0], y2 = q[2][1], x3 = q[3][0], y3 = q[3][1];
    var dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
    var den = dx1 * dy2 - dx2 * dy1, g = den ? (dx3 * dy2 - dx2 * dy3) / den : 0, h = den ? (dx1 * dy3 - dx3 * dy1) / den : 0;
    return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
  }
  function invert3(m) {
    var a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
    var A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-12) return null;
    return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
            C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
  }
  function mapH(m, p) { var w = m[6] * p[0] + m[7] * p[1] + m[8]; return [(m[0] * p[0] + m[1] * p[1] + m[2]) / w, (m[3] * p[0] + m[4] * p[1] + m[5]) / w]; }
  function pageWhite(q) {   // share of points inside the quad (picture terms) that look like white paper
    var d = HOMEK.data, W = HOMEK.W, H = HOMEK.H, m = HOMEK.m;
    if (!d || !m) return 0;
    var n = 0, white = 0, bar = Math.max(120, m.mean * 1.15);
    for (var a = 0; a < 6; a++) for (var b = 0; b < 6; b++) {
      var u = 0.15 + 0.7 * a / 5, v = 0.15 + 0.7 * b / 5, p = homePoint(q, u, v), x = Math.floor(p[0] * W), y = Math.floor(p[1] * H);
      if (x < 0 || x >= W || y < 0 || y >= H) continue;
      var i = (y * W + x) * 4, r = d[i], g = d[i + 1], bl = d[i + 2];
      n++;
      if (0.299 * r + 0.587 * g + 0.114 * bl >= bar && Math.max(r, g, bl) - Math.min(r, g, bl) <= 55) white++;
    }
    return n ? white / n : 0;
  }
  function pageLook(s) {
    var o = CAM.status && CAM.status.outline, look = null;
    homeMeasure();
    if (s.page && o) {
      var inv = invert3(squareToQuad(o)), uv = inv && s.page.map(function (p) { return mapH(inv, p); });
      if (uv && uv.every(function (p) { return isFinite(p[0]) && isFinite(p[1]); })) {
        var cu = 0, cv = 0, area = 0;
        uv.forEach(function (p, i) { var q = uv[(i + 1) % 4]; cu += p[0] / 4; cv += p[1] / 4; area += (p[0] * q[1] - q[0] * p[1]) / 2; });
        area = Math.abs(area);
        var near = cu > -0.4 && cu < 1.4 && cv > -0.4 && cv < 1.4, inside = cu > 0.04 && cu < 0.96 && cv > 0.04 && cv < 0.96;
        if (near && area >= 0.03 && area <= 1.2 && pageWhite(s.page) >= 0.55) look = { uv: uv, inside: inside };
      }
    }
    HPAGE.look = look ? look.uv : null; HPAGE.lookAt = Date.now();
    if (look) { HPAGE.hits++; HPAGE.misses = 0; HPAGE.uv = look.uv; if (HPAGE.hits >= 3) HPAGE.state = look.inside ? 'found' : 'outside'; }
    else { HPAGE.misses++; HPAGE.hits = 0; if (HPAGE.misses >= 6) { HPAGE.state = 'none'; HPAGE.uv = null; } }
  }

  // The hinge sensor's angle, and the colours of a bar that shows how close it is: red far off, through yellow, to green.
  var LID = { lid: null };
  var LID_STOPS = [[0, [196, 80, 58]], [0.45, [227, 174, 85]], [0.75, [156, 194, 122]], [1, [63, 122, 46]]];   // quality -> colour
  function lidQuality(a) { return clamp(1 - Math.abs(a - 90) / 30, 0, 1); }   // 1 at 90°, 0 at 30° or more away
  function lidColor(q) {
    for (var i = 1; i < LID_STOPS.length; i++) if (q <= LID_STOPS[i][0]) {
      var a = LID_STOPS[i - 1], b = LID_STOPS[i], t = (q - a[0]) / (b[0] - a[0]);
      return 'rgb(' + a[1].map(function (v, k) { return Math.round(v + (b[1][k] - v) * t); }).join(',') + ')';
    }
    return 'rgb(' + LID_STOPS[LID_STOPS.length - 1][1].join(',') + ')';
  }
  function homeTick() {   // eases the page's share of the desk toward what the camera sees (the zoom after Start uses it)
    HOMEK.raf = 0;
    if (!HOME.open) return;
    if (Math.abs(HOMEK.target - HOMEK.k) > 0.002) HOMEK.k += (HOMEK.target - HOMEK.k) * 0.035;
    HOMEK.raf = requestAnimationFrame(homeTick);
  }
  // ----- the desk set-up (#149; its steps are public/setupflow.js): Room Scan, then Desk Alignment with three checks
  // (the camera shows a picture, the screen's angle, a white page on the desk), "Locked" once all three have held for a
  // second, then the hand-off finishDeskSetup() has always done (the camera to the desk, then the page's outline). Skip is
  // there throughout, Start anyway in Desk Alignment, and Return once every check passes. A camera failure before or
  // during the scan closes it without a hand-off: camFail's own message is what shows.
  // Until DeskVision's scan and checks are in (#144-#148), the scan is a fixed few seconds from the first picture and
  // the checks are the start screen's.
  var FLOW = { f: null, scanAt: 0, okSince: 0, all: false, lockTimer: 0, tick: 0, align: null, scene: null, label: '', opener: null, STABLE_MS: 1000, LOCK_MS: 600 };
  function flowReduced() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function flowDispatch(ev) {
    if (!FLOW.f || !HOME.open) return;
    var was = FLOW.f.state().phase;
    FLOW.f.dispatch(ev);
    var st = FLOW.f.state();
    if (st.phase === was) return;
    if (st.phase === 'align') {   // Desk Alignment shows: its checks and the second they must hold start now, not during the scan
      FLOW.align = window.DeskVision && DeskVision.createAlign ? DeskVision.createAlign({}) : null;
      FLOW.okSince = 0;
    }
    if (st.phase === 'locked') { clearTimeout(FLOW.lockTimer); FLOW.lockTimer = setTimeout(function () { flowDispatch('lock-shown'); }, FLOW.LOCK_MS); }
    if (st.phase === 'morph') morphStart();   // before flowPaint stops the scan: the morph starts from its mesh
    if (st.phase !== 'done') { flowPaint(); return; }
    if (st.reason === 'nocamera') flowHide();
    else finishDeskSetup();
  }
  function flowHide() {   // the set-up screen off without the hand-off (no camera, or the picture source changed)
    clearTimeout(FLOW.lockTimer); clearInterval(FLOW.tick); FLOW.tick = 0; morphStop(); flowSceneOff(); scanStop();
    HOME.open = false; HOME.wait = '';
    els.viewfinder.classList.remove('sflow-open'); els.setupFlow.hidden = true; homeInert(false); flowRefocus();
  }
  function flowTick() {
    if (!HOME.open || !FLOW.f) return;
    var ph = FLOW.f.state().phase, now = Date.now();
    if (ph === 'align' && !FLOW.align) {
      if (!FLOW.all) FLOW.okSince = 0;
      else if (!FLOW.okSince) FLOW.okSince = now;
      else if (now - FLOW.okSince >= FLOW.STABLE_MS) { flowDispatch('align-locked'); return; }
    }
  }
  function flowPaint() {   // what changes with the phase
    var st = FLOW.f.state(), ph = st.phase;
    els.setupFlow.dataset.phase = ph;
    els.setupFlow.classList.toggle('reduced', st.reducedMotion);
    var title = ph === 'scan' ? 'Scanning the room' : 'Line up your desk';
    if (els.sfTitle.textContent !== title) els.sfTitle.textContent = title;
    els.sfScan.hidden = ph !== 'scan'; els.sfAlign.hidden = ph === 'scan';
    if (ph !== 'scan' && !FLOW.scene && window.AlignView) FLOW.scene = AlignView.createScene(els.sfScene, { reducedMotion: st.reducedMotion, angle: LID.lid });
    if (FLOW.scene) FLOW.scene.set({ locked: ph === 'locked' });
    if (ph !== 'scan') scanStop();
    els.sfBadge.hidden = ph !== 'locked';
    els.setupFlow.classList.toggle('locked', ph === 'locked');
    els.sfAnyway.disabled = ph !== 'align';
  }
  function flowRefocus() {   // back to what opened the set-up (the Desk button), else the drawing
    var o = FLOW.opener; FLOW.opener = null;
    if (o && o.isConnected && !o.closest('[hidden]') && !o.disabled) o.focus({ preventScroll: true });
    else if (els.paper && !els.paper.closest('[hidden]')) els.paper.focus({ preventScroll: true });
  }
  // ----- Room Scan (#150): the set-up picture, darkened, with the mesh DeskVision builds from it, the prompts one at a
  // time, a HUD of real numbers and typed status lines. Analysis runs on its own clock at most 15 times a second on a
  // 320 px grey copy, off the paint path; only the current and the previous grey frame are kept. The clock goes on
  // when frames stop or are dark, so the scan always finishes: every step times out after 2 s.
  var SCAN = { run: null, mesh: null, snap: null, prev: null, pts: [], tracks: [], size: [320, 240], cv: null, cx: null, thr: null, timer: 0, raf: 0,
               overlay: null, lastBmp: null, frameAt: 0, times: [], live: {}, shown: null, lines: [], seen: {}, lastPaint: 0, state: null };
  function scanStart() {
    scanStop();
    var DV = window.DeskVision, RV = window.RoomScanView;
    if (!RV) return;
    SCAN.run = DV && DV.createScan ? DV.createScan({}) : RV.fallbackScan({});
    SCAN.thr = RV.throttle(15); SCAN.mesh = null; SCAN.snap = null; SCAN.prev = null; SCAN.pts = []; SCAN.tracks = [];
    SCAN.lastBmp = null; SCAN.frameAt = Date.now(); SCAN.times = []; SCAN.live = {}; SCAN.shown = null; SCAN.lines = []; SCAN.seen = {}; SCAN.state = null; SCAN.lastPaint = 0;
    SCAN.overlay = RV.createOverlay(els.sfScanCanvas, { reducedMotion: flowReduced() });
    SCAN.timer = document.hidden ? 0 : setInterval(scanStep, 33);
    SCAN.raf = requestAnimationFrame(scanPaint);
  }
  document.addEventListener('visibilitychange', function () {   // the analysis clock rests while the window is hidden, as painting does
    if (!SCAN.overlay) return;
    if (document.hidden) { clearInterval(SCAN.timer); SCAN.timer = 0; }
    else if (!SCAN.timer) SCAN.timer = setInterval(scanStep, 33);
  });
  function scanStop() {
    if (SCAN.timer) clearInterval(SCAN.timer); SCAN.timer = 0;
    if (SCAN.raf) cancelAnimationFrame(SCAN.raf); SCAN.raf = 0;
    if (SCAN.overlay) SCAN.overlay.destroy(); SCAN.overlay = null;
    SCAN.prev = null; SCAN.lastBmp = null; SCAN.pts = []; SCAN.tracks = [];   // no picture kept past the scan,
    if (SCAN.cv) { SCAN.cv.width = 0; SCAN.cv.height = 0; } SCAN.cv = null; SCAN.cx = null;   // not even the last 320 px copy
  }
  function scanGray() {   // the newest frame as a 320 px grey copy, or null when there is none new
    var bmp = state.bitmap;
    if (!bmp || bmp === SCAN.lastBmp || !window.DeskVision) return null;
    var w = 320, h = Math.max(1, Math.round(bmp.height * 320 / bmp.width));
    if (!SCAN.cv) { SCAN.cv = document.createElement('canvas'); SCAN.cx = SCAN.cv.getContext('2d', { willReadFrequently: true }); }
    if (SCAN.cv.width !== w || SCAN.cv.height !== h) { SCAN.cv.width = w; SCAN.cv.height = h; }
    try { SCAN.cx.drawImage(bmp, 0, 0, w, h); } catch (e) { return null; }
    SCAN.lastBmp = bmp;
    return DeskVision.toGray(SCAN.cx.getImageData(0, 0, w, h).data, w, h, 320);
  }
  function scanLine(text) { if (SCAN.seen[text] == null) SCAN.seen[text] = Date.now(); }   // when a status line first showed, for its typing
  function scanLines(st) {   // the scan's status lines and the app's own notes, the newest four
    var notes = SCAN.lines.map(function (l) { return { text: l, at: SCAN.seen[l] }; });
    var all = (st.status || []).map(function (l) { scanLine(l); return { text: l, at: SCAN.seen[l] }; }).concat(notes);
    var byFact = {};   // lines that differ only in their numbers ("building mesh… 75%", "… 91%") are one fact: the newest text, in the first one's place
    all.forEach(function (l) {
      var k = l.text.replace(/[\d.]+/g, '#'), was = byFact[k];
      byFact[k] = was ? { text: l.at >= was.last ? l.text : was.text, at: Math.min(was.at, l.at), last: Math.max(was.last, l.at) } : { text: l.text, at: l.at, last: l.at };
    });
    return Object.keys(byFact).map(function (k) { return byFact[k]; }).sort(function (a, b) { return a.at - b.at; }).slice(-4);
  }
  function scanNote(text) { if (SCAN.lines.indexOf(text) < 0) { SCAN.lines.push(text); scanLine(text); } }
  function scanStep() {
    if (!HOME.open || !FLOW.f || FLOW.f.state().phase !== 'scan' || !SCAN.run) return;
    var t = Date.now(), DV = window.DeskVision;
    if (!SCAN.thr.due(t)) return;
    var inp = { t: t, lidDeg: LID.lid }, g = DV ? scanGray() : null;
    if (g) {
      SCAN.frameAt = t;
      var lt = DV.light(g), feats = lt.mean >= 20 ? DV.features(g, { max: 300 }) : [];
      inp.light = lt; inp.sharpness = DV.sharpness(g);
      if (SCAN.prev && SCAN.prev.w === g.w && SCAN.prev.h === g.h && SCAN.pts.length) { SCAN.tracks = DV.track(SCAN.prev, g, SCAN.pts); inp.motion = DV.motion(SCAN.tracks); }
      if (!SCAN.mesh || SCAN.size[0] !== g.w || SCAN.size[1] !== g.h) { SCAN.mesh = DV.createMesh({ w: g.w, h: g.h }); SCAN.size = [g.w, g.h]; }
      if (feats.length) SCAN.mesh.add(feats, t);
      SCAN.snap = SCAN.mesh.snapshot();
      inp.featureCount = feats.length; inp.mesh = SCAN.snap;
      inp.lowerThird = feats.filter(function (p) { return p.y > g.h * 2 / 3; }).length;
      SCAN.pts = feats.slice(0, 120).map(function (p) { return { x: p.x, y: p.y }; });
      SCAN.prev = g;
      if (lt.mean < 50) scanNote('> low light — continuing');
      SCAN.times.push(t);
      SCAN.live = { light: lt, sharpness: inp.sharpness, featureCount: feats.length, motion: inp.motion || SCAN.live.motion, mesh: { vertices: SCAN.snap.vertices.length, triangles: SCAN.snap.triangles.length } };
    } else if (t - SCAN.frameAt > 1000) scanNote('> no picture — continuing');
    SCAN.times = SCAN.times.filter(function (x) { return t - x < 1000; });
    SCAN.run.update(inp);
    var st = SCAN.run.state();
    SCAN.state = st;
    if (st.step === 'done') flowDispatch('scan-done');
  }
  function scanPaint(now) {
    SCAN.raf = 0;
    if (!HOME.open || !FLOW.f || FLOW.f.state().phase !== 'scan') return;
    var RV = window.RoomScanView, reduced = FLOW.f.state().reducedMotion, st = SCAN.state || {};
    if (!reduced || now - SCAN.lastPaint >= 1000) {   // reduced motion: the mesh redrawn at most once a second
      SCAN.lastPaint = now;
      SCAN.overlay.paint({ bitmap: state.bitmap, w: SCAN.size[0], h: SCAN.size[1], mesh: SCAN.snap, t: now,
                           brackets: RV.brackets(SCAN.tracks, 4) });
    }
    // the HUD: real values, easing toward the newest unless motion is reduced
    var L = SCAN.live, target = { lux: L.light ? L.light.mean : null, sharp: L.sharpness, feat: L.featureCount, mag: L.motion ? L.motion.mag : null,
                                  v: L.mesh ? L.mesh.vertices : null, tr: L.mesh ? L.mesh.triangles : null, fps: SCAN.times.length, scan: st.progress,
                                  pitch: st.deskPlane ? st.deskPlane.pitchDeg : null, conf: st.deskPlane ? st.deskPlane.conf : null };
    var e = SCAN.shown || (SCAN.shown = {});
    Object.keys(target).forEach(function (k) {
      var v = target[k];
      e[k] = v == null ? null : reduced || e[k] == null ? v : e[k] + (v - e[k]) * 0.25;
    });
    var rows = RV.hud({ light: e.lux == null ? null : { mean: e.lux, level: L.light.level }, sharpness: e.sharp, featureCount: e.feat,
                        motion: e.mag == null ? null : { mag: e.mag, dir: L.motion.dir }, mesh: e.v == null ? null : { vertices: e.v, triangles: e.tr },
                        fps: e.fps, progress: e.scan, deskPlane: e.pitch == null ? null : { pitchDeg: e.pitch, conf: e.conf } });
    if (L.motion && L.motion.agree != null) rows[3].text += ' ' + Math.round(L.motion.agree * 100) + '%';
    var html = rows.map(function (r) { return '<li>' + escapeHtml(r.text) + '</li>'; }).join('');
    if (els.sfScanHud.innerHTML !== html) els.sfScanHud.innerHTML = html;
    // the prompt: one at a time, an arrow and a ring for the step's progress
    var p = RV.PROMPTS[st.step], said = p ? p.text : st.step === 'done' ? 'Room mapped' : 'Looking around the room…';
    if (els.sfScanStatus.textContent !== said) els.sfScanStatus.textContent = said;
    els.sfArrow.textContent = p ? p.arrow : '';
    els.sfRing.style.strokeDashoffset = String(100 - Math.round((st.stepProgress || 0) * 100));
    var pct = Math.round(st.progress || 0);
    els.sfScanFill.style.width = pct + '%'; els.sfScanBar.setAttribute('aria-valuenow', String(pct));
    // the status lines, typed out (all at once under reduced motion)
    var t = Date.now(), lines = scanLines(st).map(function (l) { return '<li>' + escapeHtml(reduced ? l.text : RV.typed(l.text, t - l.at)) + '</li>'; }).join('');
    if (els.sfLines.innerHTML !== lines) els.sfLines.innerHTML = lines;
    SCAN.raf = requestAnimationFrame(scanPaint);
  }
  // ----- the morph (#152, #202): when the scan is done its mesh collapses toward the middle as its edges fade, its
  // points fly to their places on the desk scene's wireframe, and the wireframe draws itself in, the colour going from
  // the scan's cyan to amber at full strength (AlignView.morphFrame has the phases). SetupFlow.morphMs: 800 ms, or a
  // 150 ms cross-fade under reduced motion. A timer backs up the animation frames, so a hidden window still gets to
  // Desk Alignment.
  var MORPH = { raf: 0, timer: 0, from: null, to: null, clip: null, t0: 0, ms: 0, reduced: false };
  function meshEdges(tris) {   // a triangle list's edges, each once
    var seen = {}, out = [];
    (tris || []).forEach(function (T) {
      [[T[0], T[1]], [T[1], T[2]], [T[2], T[0]]].forEach(function (e) {
        var a = Math.min(e[0], e[1]), b = Math.max(e[0], e[1]), key = a + ',' + b;
        if (!seen[key]) { seen[key] = 1; out.push([a, b]); }
      });
    });
    return out;
  }
  function morphStart() {
    morphStop();
    var st = FLOW.f.state(), snap = SCAN.snap;
    MORPH.reduced = st.reducedMotion; MORPH.ms = SetupFlow.morphMs(MORPH.reduced); MORPH.to = null; MORPH.t0 = performance.now();
    MORPH.from = {
      points: snap && SCAN.overlay ? SCAN.overlay.project(snap.vertices, SCAN.size[0], SCAN.size[1]) : [],
      edges: snap ? meshEdges(snap.triangles) : [],
    };
    els.sfAlign.style.opacity = '0';
    MORPH.raf = requestAnimationFrame(morphFrame);
    MORPH.timer = setTimeout(morphDone, MORPH.ms + 400);
  }
  function morphTargets() {   // the desk scene's wireframe, in the set-up screen's pixels
    if (!FLOW.scene || !FLOW.scene.wireframe) return { points: [], edges: [] };
    var b = els.setupFlow.getBoundingClientRect(), c = els.sfScene.getBoundingClientRect(), w = FLOW.scene.wireframe();
    MORPH.clip = { x: c.left - b.left, y: c.top - b.top, w: c.width, h: c.height };   // the scene's card: where the wireframe ends up
    return { points: w.points.map(function (p) { return { x: p.x + c.left - b.left, y: p.y + c.top - b.top }; }), edges: w.edges };
  }
  function morphFrame(now) {
    MORPH.raf = 0;
    if (!HOME.open || !FLOW.f || FLOW.f.state().phase !== 'morph') return;
    MORPH.to = morphTargets();   // every frame: a resize (or the lid easing) moves the scene, and the morph follows it
    var t = clamp((now - MORPH.t0) / MORPH.ms, 0, 1), cv = els.sfMorph, dpr = window.devicePixelRatio || 1;
    var W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    var g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    var f = AlignView.morphFrame(t, MORPH.from, MORPH.to, { reducedMotion: MORPH.reduced });
    var appear = MORPH.reduced ? t : clamp((t - 0.8) / 0.2, 0, 1), fade = 1 - appear;   // the real scene comes in as the morph goes
    g.save();
    if (MORPH.clip && t >= 0.35) { g.beginPath(); g.rect(MORPH.clip.x, MORPH.clip.y, MORPH.clip.w, MORPH.clip.h); g.clip(); }   // collapsed: from here on it all happens in the card
    g.strokeStyle = f.color; g.fillStyle = f.color; g.shadowColor = f.color; g.shadowBlur = f.glow;
    if (f.edges.length) {   // the scan's mesh, fading as it collapses
      g.lineCap = 'round'; g.globalAlpha = 0.7 * f.edgeAlpha * fade; g.lineWidth = 0.9; g.beginPath();
      f.edges.forEach(function (e) { g.moveTo(e.a.x, e.a.y); g.lineTo(e.b.x, e.b.y); });
      g.stroke();
    }
    g.lineCap = 'butt';   // the wire's pieces meet end to end
    f.wire.forEach(function (e) {   // the desk's wireframe, drawing itself in, each line as the scene draws it
      var st = e.style || { alpha: 1, width: 1.5, dash: [], dashOffset: 0 };
      g.globalAlpha = st.alpha * fade; g.lineWidth = st.width; g.setLineDash(st.dash || []); g.lineDashOffset = st.dashOffset || 0;
      g.beginPath(); g.moveTo(e.a.x, e.a.y); g.lineTo(e.a.x + (e.b.x - e.a.x) * f.wireReveal, e.a.y + (e.b.y - e.a.y) * f.wireReveal); g.stroke();
    });
    g.setLineDash([]);
    f.points.forEach(function (p) { if (p.alpha > 0.01) { g.globalAlpha = p.alpha * fade; g.fillRect(p.x - 1.2, p.y - 1.2, 2.4, 2.4); } });
    g.restore();
    els.sfAlign.style.opacity = String(appear);
    if (t < 1) MORPH.raf = requestAnimationFrame(morphFrame); else morphDone();
  }
  function morphStop() {
    if (MORPH.raf) cancelAnimationFrame(MORPH.raf); MORPH.raf = 0;
    clearTimeout(MORPH.timer); MORPH.timer = 0;
    els.sfAlign.style.opacity = '';
    els.sfMorph.width = 0; els.sfMorph.height = 0;
    MORPH.from = null; MORPH.to = null; MORPH.clip = null;
  }
  function morphDone() {   // the morph has landed: Desk Alignment, with the focus on its heading
    if (!HOME.open || !FLOW.f || FLOW.f.state().phase !== 'morph') return;
    morphStop();
    flowDispatch('morph-done');
    if (HOME.open) els.sfTitle.focus({ preventScroll: true });
  }
  function flowSceneOff() { if (FLOW.scene) FLOW.scene.destroy(); FLOW.scene = null; FLOW.label = ''; }
  function flowCheck(key, ok, text) {   // a checklist row: a tick, and words that say the same
    var li = els.sfChecks.querySelector('[data-key="' + key + '"]');
    li.classList.toggle('ok', ok);
    li.querySelector('.sf-state').textContent = ok ? 'done: ' : 'not yet: ';
    var t = li.querySelector('.sf-text'); if (t.textContent !== text) t.textContent = text;
  }
  var FLOW_ZONE = [{ x: 0.25, y: 0.15 }, { x: 0.75, y: 0.15 }, { x: 0.75, y: 0.85 }, { x: 0.25, y: 0.85 }];   // the paper's place in the desk picture; createAlign wants 80% of it covered
  function flowAlignState(camOk, lid, m) {   // DeskVision.createAlign's state (#148), or the same shape from the start screen's checks
    var light = m ? { mean: m.mean, level: m.mean < 50 ? 'dim' : m.mean > 200 ? 'bright' : 'good' } : { mean: null, level: '' };
    if (FLOW.align) {
      var fresh = HPAGE.look && Date.now() - HPAGE.lookAt < 300;
      FLOW.align.update({ t: Date.now(), camera: camOk, angle: lid, light: light, zone: FLOW_ZONE,
                          page: fresh ? HPAGE.look.map(function (p) { return { x: p[0], y: p[1] }; }) : null });
      var a = FLOW.align.state();
      return Object.assign({ light: light, paper: { accepted: a.checks && a.checks.paper, conf: a.checks && a.checks.paper ? 1 : 0 } }, a);
    }
    var has = lid != null, off = has ? Math.max(0, Math.abs(lid - 90) - 5) : 0, angleOk = !has || off === 0, accepted = camOk && HPAGE.state !== 'none', paperOk = camOk && HPAGE.state === 'found';
    var cov = paperOk ? 1 : HPAGE.state === 'outside' ? 0.4 : 0;
    return { checks: { camera: camOk, angle: angleOk, paper: paperOk }, angle: lid, angleText: has ? Math.round(lid) + '°' : '',
             hint: !has ? 'Screen angle unavailable' : off === 0 ? 'Good angle' : lid > 90 ? 'Tilt toward you a little' : 'Tilt back a little',
             angleProgress: has ? clamp(1 - off / 30, 0, 1) : 1, coverage: cov,   // distanceCm: the camera's height over the desk, 19.5 cm up the screen
             distanceCm: has ? 19.5 * Math.abs(Math.sin(lid * Math.PI / 180)) : null,
             locked: FLOW.f && FLOW.f.state().phase === 'locked', paper: { accepted: accepted, conf: accepted ? Math.min(1, HPAGE.hits / 3) || 1 : 0 }, light: light };
  }
  function renderFlow(s) {
    if (!HOME.open || !FLOW.f) return;
    var lid = s && s.lid != null ? s.lid : null;
    LID.lid = lid;
    var m = homeMeasure(), camOk = !!m && m.mean >= 12;
    if (camOk) { if (!FLOW.scanAt) FLOW.scanAt = Date.now(); flowDispatch('camera-ok'); }
    if (!HOME.open) return;
    var fph = FLOW.f.state().phase;
    if (fph === 'scan' || fph === 'morph') { flowPaint(); return; }   // nothing of Desk Alignment is checked before it shows
    var st = flowAlignState(camOk, lid, m), ck = st.checks || {};
    FLOW.all = !!(ck.camera && ck.angle && ck.paper);
    var v = AlignView.model(st);
    v.checklist.forEach(function (c) { flowCheck(c.key, c.ok, c.text); });
    els.sfAngle.textContent = v.angleText; els.sfHint.textContent = v.hint;
    els.sfMeterFill.style.width = Math.max(lid == null ? 0 : 4, v.meter.now) + '%'; els.sfMeterFill.style.background = ck.angle ? 'var(--green)' : 'var(--amber)';   // the same rule as the check
    els.sfMeter.setAttribute('aria-valuenow', String(v.meter.now)); els.sfMeter.setAttribute('aria-valuetext', v.meter.text);
    var hud = v.hud.map(function (r) { return '<li><b>' + escapeHtml(r.label) + '</b> ' + escapeHtml(r.text) + '</li>'; }).join('');
    if (els.sfHud.innerHTML !== hud) els.sfHud.innerHTML = hud;
    if (FLOW.label !== v.ariaLabel) { FLOW.label = v.ariaLabel; els.sfScene.setAttribute('aria-label', v.ariaLabel); }
    if (FLOW.scene) FLOW.scene.set({ angle: lid == null ? 90 : lid });
    els.sfStart.disabled = !FLOW.all;
    var paperOk = !!ck.paper && HPAGE.state === 'found';
    HOMEK.target = paperOk ? clamp(HPAGE.uv.reduce(function (r, p) { return Math.max(r, 2 * Math.abs(p[0] - 0.5), 2 * Math.abs(p[1] - 0.5)); }, 0) + 0.12, 0.3, 1) : 1;
    if (!HOMEK.raf) HOMEK.raf = requestAnimationFrame(homeTick);
    if (st.locked && FLOW.align && FLOW.f.state().phase === 'align') flowDispatch('align-locked');
    if (HOME.open) flowPaint();
  }
  var SETUP = { open: false, done: false, warp: true, steadySince: 0, last: null, manual: null, drag: null, quality: 0, liveHint: '', liveCount: 0, sample: null, sctx: null, sampledAt: 0, light: null };
  function cornersOf(s) { return SETUP.manual || (s && s.page && s.corners) || null; }
  function setCamLive(patch) { var c = camera(); if (c) c.send(Object.assign({ cmd: 'set' }, patch)); }   // a change for now, not remembered
  function openSetup(force) {
    if (!force && (!camera() || state.source !== 'camera' || state.frozen)) return;
    SETUP.open = true; SETUP.steadySince = Date.now(); SETUP.last = null; SETUP.manual = null; SETUP.drag = null;
    state.zx = 0.5; state.zy = 0.5; setZoom(1);
    els.zoomBar.hidden = true; els.liveHint.hidden = true; els.setup.hidden = false; els.setupCard.hidden = false; els.hudLog.hidden = true; els.shutterBtn.disabled = true;
    setFit(false);
    setCamLive({ warp: false });   // the whole desk, so the outline can be seen and dragged
    renderSetup(CAM.status);
  }
  function closeSetup(accept) {
    if (!SETUP.open) return;
    SETUP.open = false; SETUP.done = true; SETUP.drag = null; SETUP.manual = null;
    els.setup.hidden = true; els.setupCard.hidden = true; els.hudLog.hidden = false; els.zoomBar.hidden = false; els.shutterBtn.disabled = !els.cameraMsg.hidden;
    SETUP.warp = !!(accept && camParams().warp);
    setCamLive({ warp: SETUP.warp }); setFit(SETUP.warp);
    if (!SETUP.warp && HOMEK.k < 0.98) { state.zx = 0.5; state.zy = 0.5; setZoom(1 / HOMEK.k); }   // no flattened page: show the part of the desk the start screen's outline held
    hudLog(accept ? 'page outline <b>set</b>' : 'page setup <i>skipped</i>');
    if (accept) toast('Page set', 'ok');
  }
  // the picture's place in the viewfinder: normalised page corners to CSS px and back
  function viewMap() {
    var s = sourcePicture(); if (!s) return null;
    var r = cropRect(s.w, s.h), box = els.viewfinder.getBoundingClientRect();
    var sc = fitScale(box.width, box.height, r.w, r.h), dw = r.w * sc, dh = r.h * sc;
    return { s: s, r: r, box: box, dw: dw, dh: dh, ox: (box.width - dw) / 2, oy: (box.height - dh) / 2 };
  }
  function toScreen(c, m) { return c.map(function (p) { return { x: m.ox + (p[0] * m.s.w - m.r.x) / m.r.w * m.dw, y: m.oy + (p[1] * m.s.h - m.r.y) / m.r.h * m.dh }; }); }
  function fromScreen(x, y, m) { return [clamp((m.r.x + (x - m.box.left - m.ox) / m.dw * m.r.w) / m.s.w, 0, 1), clamp((m.r.y + (y - m.box.top - m.oy) / m.dh * m.r.h) / m.s.h, 0, 1)]; }
  function polyArea(c) { var a = 0; for (var i = 0; i < 4; i++) { var j = (i + 1) % 4; a += c[i][0] * c[j][1] - c[j][0] * c[i][1]; } return Math.abs(a) / 2; }
  function cornerShift(a, b) { var m = 0; for (var i = 0; i < 4; i++) m = Math.max(m, Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1])); return m; }
  // mean and spread of the brightness inside the page: a small sample of the live picture, at most 5 times a second
  function sampleLight(c) {
    var s = sourcePicture(); if (!s) return null;
    var now = Date.now(); if (now - SETUP.sampledAt < 200 && SETUP.light) return SETUP.light;
    SETUP.sampledAt = now;
    var W = 96, H = 72;
    if (!SETUP.sample) { SETUP.sample = document.createElement('canvas'); SETUP.sample.width = W; SETUP.sample.height = H; SETUP.sctx = SETUP.sample.getContext('2d', { willReadFrequently: true }); }
    SETUP.sctx.drawImage(s.src, 0, 0, W, H);
    var d = SETUP.sctx.getImageData(0, 0, W, H).data, x0 = 0, y0 = 0, x1 = W, y1 = H;
    if (c) {
      var xs = c.map(function (p) { return p[0]; }), ys = c.map(function (p) { return p[1]; });
      x0 = Math.floor(Math.min.apply(null, xs) * W); x1 = Math.ceil(Math.max.apply(null, xs) * W); y0 = Math.floor(Math.min.apply(null, ys) * H); y1 = Math.ceil(Math.max.apply(null, ys) * H);
    }
    var n = 0, sum = 0, sq = 0;
    for (var y = y0; y < y1; y++) for (var x = x0; x < x1; x++) { var i = (y * W + x) * 4, l = (d[i] * 77 + d[i + 1] * 151 + d[i + 2] * 28) >> 8; n++; sum += l; sq += l * l; }
    if (!n) return null;
    var mean = sum / n;
    return (SETUP.light = { mean: mean, std: Math.sqrt(Math.max(0, sq / n - mean * mean)) });
  }
  // The rules behind the hints and the meter: what is wrong with the view, and how good it is (0–100).
  // `flat`: the picture on screen is the flattened page itself (live use), so brightness is read from all of it.
  function judge(s, c, flat) {
    var out = { score: 0, ok: false, hint: 'Put the sheet of paper on the desk under the camera.', cut: [] };
    if (!s || !c) {   // no page: say why, when the picture itself says why
      var whole = s ? sampleLight(null) : null;
      // The Desk View camera sits in the screen: past about 105° it looks over the desk instead of at it and the desk
      // picture goes black, whatever the light (measured: black at 114° and 123°, fine at 84° to 96°).
      var far = !!s && s.lid != null && s.lid >= 105;
      if (s && s.lock === 'holding') out.hint = 'The page went out of view. Slide it back under the camera.';
      else if (s && s.desk && s.desk.valid === false) out.hint = 'The camera cannot place the desk at this screen angle' + (s.lid != null ? ' (' + s.lid + '°)' : '') + '. Tilt the screen upright.';
      else if (far && whole && whole.mean < 60) out.hint = 'The screen leans too far back (' + s.lid + '°) for the camera to see the desk. Tilt it toward you until it stands upright, about 90°.';
      else if (whole && whole.mean < 25) out.hint = 'Too dark: the camera cannot see the desk. Add light over it.';
      else if (far) out.hint = 'Put the sheet of paper on the desk under the camera. If it is there, tilt the screen more upright: it is at ' + s.lid + '°.';
      return out;
    }
    var xs = c.map(function (p) { return p[0]; }), ys = c.map(function (p) { return p[1]; });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs), minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    if (minX < 0.015) out.cut.push('right'); if (maxX > 0.985) out.cut.push('left'); if (minY < 0.015) out.cut.push('down'); if (maxY > 0.985) out.cut.push('up');
    var size = clamp((polyArea(c) - 0.08) / (0.25 - 0.08), 0, 1);
    var light = sampleLight(flat ? null : c);
    var bright = light ? clamp((light.mean - 60) / 60, 0, 1) * clamp((252 - light.mean) / 14, 0, 1) : 1;
    var ink = light ? clamp((light.std - 4) / 28, 0, 1) : 1;
    var steady = clamp((Date.now() - SETUP.steadySince) / 1000, 0, 1);
    out.score = Math.round(100 * (0.3 * size + 0.25 * (out.cut.length ? 0 : 1) + 0.2 * bright + 0.1 * ink + 0.15 * steady));
    out.ok = !out.cut.length && size >= 0.4 && bright >= 0.5;
    // bad = not worth reading at all: a sliver of a page, or too dark / blown out to see ink. Anything better is used on its own.
    out.bad = size < 0.15 || bright < 0.25;
    var edges = { right: 'left', left: 'right', down: 'top', up: 'bottom' };
    if (out.cut.length) out.hint = 'Slide the page ' + out.cut.join(' and ') + ': its ' + out.cut.map(function (d) { return edges[d]; }).join(' and ') + ' edge is cut off.';
    else if (size < 0.4) out.hint = 'Bring the page closer to the Mac, so it fills more of the view.';
    else if (bright < 0.5) out.hint = light.mean < 120 ? 'Add more light on the page.' : 'Too bright: move the lamp so the page does not glare.';
    else if (ink < 0.2) out.hint = 'Looks good. Nothing is drawn on it yet, or the ink is faint.';
    else if (steady < 1) out.hint = 'Looks good. Hold still…';
    else out.hint = 'Looks good.';
    return out;
  }
  function renderSetup(s) {
    if (!SETUP.open) return;
    var c = cornersOf(s), m = viewMap(), pts = c && m ? toScreen(c, m) : null, handles = $$('.setup-handle', els.setup);
    if (pts) {
      els.setupOutline.setAttribute('viewBox', '0 0 ' + m.box.width + ' ' + m.box.height);
      els.setupPoly.setAttribute('points', pts.map(function (p) { return p.x.toFixed(1) + ',' + p.y.toFixed(1); }).join(' '));
      handles.forEach(function (h, i) { h.classList.add('on'); h.style.left = pts[i].x + 'px'; h.style.top = pts[i].y + 'px'; });
    } else { els.setupPoly.setAttribute('points', ''); handles.forEach(function (h) { h.classList.remove('on'); }); }
    var q = judge(s, c, false);
    SETUP.quality = q.score;
    els.setupOutline.classList.toggle('bad', !!pts && q.bad);
    els.setupHint.textContent = q.hint;
    els.setupBar.style.width = q.score + '%'; els.setupBar.classList.toggle('ok', q.ok);
    els.setupScore.textContent = q.score ? q.score + ' / 100' : '—';
    // a good outline that has held still for a second is used
    if (SETUP.drag != null || !c) { SETUP.last = c; SETUP.steadySince = Date.now(); return; }
    if (!SETUP.last || cornerShift(c, SETUP.last) > 0.01) SETUP.steadySince = Date.now();
    SETUP.last = c;
    if (!q.bad && Date.now() - SETUP.steadySince >= 1000) closeSetup(true);
  }
  // The same rules while the page is in use: a short hint at the top of the picture when the page drifts.
  function liveHints(s) {
    if (SETUP.open || state.source !== 'camera' || state.frozen || !s) { els.liveHint.hidden = true; return; }
    var msg = '', c = s.page && s.corners;
    if (s.desk && s.desk.out === 1) msg = 'Starting Desk View…';   // only seen if the camera stays on its set-up picture
    else if (s.lock === 'holding' && s.held > 1.5) msg = 'The page went out of view. Slide it back under the camera.';
    else if (c) { var q = judge(s, c, !!s.warp); SETUP.quality = q.score; if (q.bad) msg = q.hint; }
    else if (s.warp) { SETUP.quality = 0; msg = judge(s, null, false).hint; }
    var key = msg.replace(/\d+°/g, '°');   // the screen angle in a hint changes while the screen is moved: same hint
    if (key === SETUP.liveHint) SETUP.liveCount++; else { SETUP.liveHint = key; SETUP.liveCount = 1; }
    var show = !!msg && SETUP.liveCount >= 3;   // the same for 0.6 s, so it does not flicker
    // Said once, not nagged: a hint stays up for 6 s, then that same hint keeps quiet for two minutes.
    var now = Date.now(), seen = SETUP.hintSeen || (SETUP.hintSeen = {});
    if (show) {
      var h = seen[key];
      if (!h || now - h.at > 126000) seen[key] = { at: now };
      else if (now - h.at > 6000) show = false;
    }
    els.liveHint.hidden = !show;
    if (show) els.liveHintText.textContent = msg;
  }
  function initSetup() {
    els.setupUse.addEventListener('click', function () { closeSetup(true); });
    els.setupSkip.addEventListener('click', function () { closeSetup(false); });
    els.setupBtn.addEventListener('click', function () { openSetup(); });
    els.homeBtn.addEventListener('click', function () { openDeskSetup(false); });
    els.sfSkip.addEventListener('click', function () { flowDispatch('skip'); });
    els.sfAnyway.addEventListener('click', function () { flowDispatch('start-anyway'); });
    els.sfStart.addEventListener('click', function () { flowDispatch('enter'); });
    document.addEventListener('keydown', function (e) {   // Return starts scanning once every check passes (the flow decides)
      if (!HOME.open || e.key !== 'Enter' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      var tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'button' || tag === 'input' || tag === 'select' || tag === 'textarea' || tag === 'a') return;   // they handle Return themselves
      e.preventDefault(); flowDispatch('enter');
    });
    els.setupFlow.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });   // the set-up screen scrolls; no zooming under it
    els.liveHintBtn.addEventListener('click', function () { openSetup(); });
    els.setup.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });   // no zooming under the outline
    window.addEventListener('resize', function () { if (SETUP.open) renderSetup(CAM.status); if (HOME.open) renderFlow(CAM.status); });
    $$('.setup-handle', els.setup).forEach(function (h) {
      var i = Number(h.dataset.i);
      h.addEventListener('pointerdown', function (e) {
        var c = cornersOf(CAM.status); if (!c) return;
        SETUP.manual = c.map(function (p) { return p.slice(); }); SETUP.drag = i;
        h.setPointerCapture(e.pointerId); e.preventDefault(); e.stopPropagation();
      });
      h.addEventListener('pointermove', function (e) {
        if (SETUP.drag !== i) return;
        var m = viewMap(); if (!m) return;
        SETUP.manual[i] = fromScreen(e.clientX, e.clientY, m);
        renderSetup(CAM.status);
      });
      function done() {
        if (SETUP.drag !== i) return;
        SETUP.drag = null; SETUP.steadySince = Date.now(); SETUP.last = null;
        var c = camera(); if (c) c.send({ cmd: 'corners', corners: SETUP.manual });
        hudLog('corners set <i>by hand</i>');
      }
      h.addEventListener('pointerup', done); h.addEventListener('pointercancel', done);
    });
  }

  // ----- hidden camera tuning panel (⌥D): the helper's tunables as sliders, remembered on this computer
  var DBG_ROWS = [
    ['sharpen', 'Sharpening', 0, 2, 0.05], ['radius', 'Sharpening radius (px)', 0.3, 6, 0.1], ['quality', 'JPEG quality', 0.5, 0.98, 0.02],
    ['maxSide', 'Longest side (px)', 640, 2576, 64], ['detectEvery', 'Find the page every N frames', 1, 30, 1],
    ['minConf', 'Page confidence needed', 0, 1, 0.05], ['minArea', 'Smallest page (% of view)', 1, 60, 1], ['deadZone', 'Corner dead zone (px)', 0, 120, 1],
    ['smoothing', 'Corner smoothing', 0, 0.95, 0.05], ['holdSeconds', 'Hold a lost page (s)', 0, 15, 0.5], ['jumpConfirm', 'Looks before a new page counts', 1, 40, 1],
    ['fps', 'Frames per second', 2, 30, 1],
    ['stackMax', 'Stack length (frames)', 1, 60, 1], ['stackMin', 'Frames before a still', 2, 30, 1], ['motion', 'Motion threshold', 0.02, 0.3, 0.01],
    ['liveStack', 'Live view from the stack (0/1)', 0, 1, 1], ['stillSharpen', 'Stacked sharpening', 0, 2, 0.05], ['stillRadius', 'Stacked sharpening radius (px)', 0.3, 6, 0.1],
    ['stillQuality', 'Stacked JPEG quality', 0.5, 0.99, 0.01], ['stackExtra', 'Stack the frames not shown (0/1)', 0, 1, 1], ['clean', 'Clean paper (0/1)', 0, 1, 1], ['cleanInk', 'Clean paper: ink depth', 1, 3, 0.1],
  ];
  function initDbg() {
    var p = camParams(), grid = els.dbgGrid;
    DBG_ROWS.forEach(function (r) {
      var lab = document.createElement('label'), inp = document.createElement('input'), out = document.createElement('output');
      lab.textContent = r[1]; inp.type = 'range'; inp.min = r[2]; inp.max = r[3]; inp.step = r[4]; inp.value = p[r[0]]; inp.dataset.k = r[0];
      out.textContent = p[r[0]];
      inp.addEventListener('input', function () { var v = Number(inp.value), o = {}; out.textContent = v; o[r[0]] = v; setCamParams(o); });
      lab.appendChild(inp); lab.appendChild(out); grid.appendChild(lab);
    });
    var wl = document.createElement('label'), wc = document.createElement('input');
    wl.textContent = 'Flatten the page'; wc.type = 'checkbox'; wc.checked = !!p.warp; wc.dataset.k = 'warp';
    wc.addEventListener('change', function () { setCamParams({ warp: wc.checked }); });
    wl.appendChild(wc); wl.appendChild(document.createElement('output')); grid.appendChild(wl);
    els.dbgForget.addEventListener('click', function () { var c = camera(); if (c) c.send({ cmd: 'reset' }); });
    els.dbgDefaults.addEventListener('click', function () { setCamParams(Object.assign({}, CAM_DEFAULTS)); syncDbg(); });
  }
  function syncDbg() {
    var p = camParams();
    $$('input[data-k]', els.dbgGrid).forEach(function (inp) { var v = p[inp.dataset.k]; if (inp.type === 'checkbox') inp.checked = !!v; else { inp.value = v; inp.nextSibling.textContent = v; } });
  }
  function toggleDbg() { els.dbg.hidden = !els.dbg.hidden; if (!els.dbg.hidden) { syncDbg(); renderDbg(); } }
  function renderDbg() {
    if (els.dbg.hidden) return;
    var s = CAM.status;
    els.dbgStat.textContent = state.source !== 'camera' ? 'the Desk View window path is on (Settings → Picture)' : !s ? 'waiting for the camera'
      : s.type === 'ready' ? s.device + ' ' + s.w + '×' + s.h
      : s.fps + ' fps · find ' + s.detectMs + ' ms · flatten ' + s.renderMs + ' ms · page ' + (s.page ? Math.round(s.conf * 100) + '%' + (s.warp ? '' : ', not flattened') : 'none') + ' · ' + s.lock + (s.held != null ? ' ' + s.held + ' s' : '') + (s.cand ? ' · new page? ' + s.cand : '') + ' · stack ' + s.stack + (s.liveStacked ? ', shown' : '') + (s.moving ? ' moving ' + Math.round(s.moving * 100) + '%' : '') + ' · stills ' + s.stills + ' · out ' + s.out[0] + '×' + s.out[1]
        + (s.desk ? ' · Desk View ' + (s.desk.out === 2 ? 'on' : s.desk.out === 1 ? 'on its set-up picture' : 'not reported') + (s.desk.starts ? ' (started ' + s.desk.starts + '×)' : '') : '') + (s.lid != null ? ' · screen ' + s.lid + '°' : '');
  }

  // ----- zoom: a digital crop of the full-resolution picture
  function setZoom(z, px, py) {   // px, py: the point (0..1 of the shown picture) to keep in place
    z = clamp(z, 1, ZOOM_MAX);
    var s = sourcePicture();
    if (px != null && s) {
      var r = cropRect(s.w, s.h), sx = (r.x + px * r.w) / s.w, sy = (r.y + py * r.h) / s.h;
      state.zx = sx - (px - 0.5) / z; state.zy = sy - (py - 0.5) / z;
    }
    state.zoom = z;
    state.zx = clamp(state.zx, 0.5 / z, 1 - 0.5 / z); state.zy = clamp(state.zy, 0.5 / z, 1 - 0.5 / z);
    els.zoomRange.value = z.toFixed(1); els.zoomLabel.textContent = z.toFixed(1) + '×';
    els.zoomReset.hidden = z === 1;
    els.frame.classList.toggle('zoomed', z > 1);
    if (!state.frozen) renderFrame();
  }
  // Where a pointer event sits on the shown picture (0..1), and the CSS px per picture px.
  function canvasPoint(e) {
    var c = els.frame, box = c.getBoundingClientRect(), s = fitScale(box.width, box.height, c.width, c.height);
    var w = c.width * s, h = c.height * s, ox = (box.width - w) / 2, oy = (box.height - h) / 2;
    return { px: clamp((e.clientX - box.left - ox) / w, 0, 1), py: clamp((e.clientY - box.top - oy) / h, 0, 1), scale: s };
  }
  function initZoom() {
    var vf = els.viewfinder, drag = null;
    els.zoomBar.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-zoom]'); if (!b) return;
      if (b.dataset.zoom === '+') setZoom(state.zoom * 1.25, 0.5, 0.5);
      else if (b.dataset.zoom === '-') setZoom(state.zoom / 1.25, 0.5, 0.5);
      else { state.zx = 0.5; state.zy = 0.5; setZoom(1); }
    });
    els.zoomRange.addEventListener('input', function () { setZoom(Number(els.zoomRange.value), 0.5, 0.5); });
    vf.addEventListener('wheel', function (e) {
      if (!state.frames || state.frozen) return;
      e.preventDefault();
      var p = canvasPoint(e);
      setZoom(state.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0025)), p.px, p.py);
    }, { passive: false });
    els.frame.addEventListener('dblclick', function () { if (state.frozen) return; state.zx = 0.5; state.zy = 0.5; setZoom(state.zoom > 1 ? 1 : 2, 0.5, 0.5); });
    els.frame.addEventListener('pointerdown', function (e) {
      if (state.zoom <= 1 || state.frozen) return;
      drag = { x: e.clientX, y: e.clientY, zx: state.zx, zy: state.zy, scale: canvasPoint(e).scale };
      els.frame.setPointerCapture(e.pointerId); els.frame.classList.add('dragging');
    });
    els.frame.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var s = sourcePicture(); if (!s) return;
      state.zx = drag.zx - (e.clientX - drag.x) / drag.scale / s.w;
      state.zy = drag.zy - (e.clientY - drag.y) / drag.scale / s.h;
      setZoom(state.zoom);
    });
    var endDrag = function () { drag = null; els.frame.classList.remove('dragging'); };
    els.frame.addEventListener('pointerup', endDrag); els.frame.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', positionTags);
  }

  // ---------- part tags over the camera picture
  // The model says where each part sits in the frame it read (px, py). Those are kept in source pixels, so
  // the tags stay on the parts through zooming, and are hidden while the paper moves (until the next read).
  function setTags(components, shot, ghost) {   // ghost: { id: true } for parts still arriving, drawn as blinking reticles
    var list = [], seen = {};
    var entry = function (c, sx, sy) { return { id: c.id, label: isNet(c) ? (c.value || c.id) : c.id, value: isNet(c) ? '' : (c.value || ''), role: c.role || '', unclear: c.unclear || '', big: complexPart(c), sx: sx, sy: sy }; };
    components.forEach(function (c) {
      var px = Number(c.px), py = Number(c.py);
      if (!(px > 0 || py > 0) || px > 1 || py > 1 || !realPart(c)) return;   // a reticle marks a real part, never a wire end or a label
      seen[c.id] = true;
      list.push(entry(c, shot.crop.x + px * shot.crop.w, shot.crop.y + py * shot.crop.h));
    });
    // parts outside this shot (zoomed in on another area) keep the place they were seen at before
    var ids = {}; components.forEach(function (c) { ids[c.id] = c; });
    (state.tags || []).forEach(function (t) { var c = ids[t.id]; if (!seen[t.id] && c) list.push(entry(c, t.sx, t.sy)); });
    state.tags = list;
    // The reticles already on screen are reused, so a part locks on once, when it first appears.
    var byId = {}, keep = {};
    $$('.tag', els.tags).forEach(function (el) { byId[el.getAttribute('data-id')] = el; });
    list.forEach(function (t) { keep[t.id] = true; });
    Object.keys(byId).forEach(function (id) { if (!keep[id]) { byId[id].remove(); delete byId[id]; } });
    list.forEach(function (t, i) {
      var el = byId[t.id];
      if (!el) {
        el = document.createElement('div'); el.className = 'tag new'; el.setAttribute('data-id', t.id); el.innerHTML = '<div class="ret"></div><div class="lab"></div>';
        (function (e) { requestAnimationFrame(function () { e.classList.add('on'); }); })(el);
      }
      el.classList.toggle('ghost', !!(ghost && ghost[t.id])); el.classList.toggle('big', !!t.big); el.classList.toggle('unsure', !!t.unclear);
      var labHtml = tagLabel(t), lab = el.lastChild;
      if (lab.innerHTML !== labHtml) lab.innerHTML = labHtml;
      var cur = els.tags.children[i]; if (cur !== el) els.tags.insertBefore(el, cur || null);
    });
    positionTags();
  }
  // A target box's label: name, value and what the part does; a part the model could not read for sure says what to check instead.
  function tagLabel(t) {
    var role = t.unclear ? String(t.unclear) : shortRole(t.role);
    return escapeHtml(t.label) + (t.value ? '<i>' + escapeHtml(t.value) + '</i>' : '') + (role ? '<span class="role">' + escapeHtml(role) + '</span>' : '');
  }
  // The few words shown with a target box: at most four, whatever the model wrote.
  function shortRole(r) { return String(r || '').split(/[,;.(]/)[0].trim().split(/\s+/).slice(0, 4).join(' '); }
  // A real part: not a wire end, junction, net name, ground or supply mark. Complex parts get a larger bracket.
  function realPart(c) { return bigPart(c) && !isNet(c); }
  function complexPart(c) { return /^(npn|pnp|nmos|pmos|opamp|ic|transformer|mosfet|bjt|jfet|igbt|regulator|timer|comparator|logic)/.test(c.type || ''); }
  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function positionTags() {
    var s = sourcePicture(), tags = state.tags; if (!s || !tags || !tags.length) return;
    var r = cropRect(s.w, s.h), box = els.viewfinder.getBoundingClientRect();
    var sc = fitScale(box.width, box.height, r.w, r.h), dw = r.w * sc, dh = r.h * sc, ox = (box.width - dw) / 2, oy = (box.height - dh) / 2;
    var nodes = els.tags.children;
    for (var i = 0; i < tags.length && i < nodes.length; i++) {
      var px = (tags[i].sx - r.x) / r.w, py = (tags[i].sy - r.y) / r.h, el = nodes[i];
      var inside = px >= 0 && px <= 1 && py >= 0 && py <= 1;
      el.style.display = inside ? '' : 'none';
      if (inside) { el.style.left = (ox + px * dw).toFixed(1) + 'px'; el.style.top = (oy + py * dh).toFixed(1) + 'px'; }
    }
    placeLabels(box);
  }
  // Each label goes on the first place around its reticle (below right, below left, above right, above left, then beside
  // and straight above or below) where it covers no other label, no other reticle and none of the camera's own
  // controls, and stays inside the camera; if no place is free, the one that covers least. Left to right, so the labels
  // settle the same way every time. When the picture is crowded (more than six boxes), only the four parts reached
  // last keep their few words; the others show just their name and value.
  var TAGSEQ = 0;
  function placeLabels(box) {
    var nodes = Array.prototype.slice.call(els.tags.children).filter(function (el) { return el.style.display !== 'none' && el.lastChild; });
    if (!nodes.length) return;
    nodes.forEach(function (el) { if (!el.__seq) el.__seq = ++TAGSEQ; });
    var crowded = nodes.length > 6, recent = nodes.slice().sort(function (a, b) { return b.__seq - a.__seq; }).slice(0, 4);
    nodes.forEach(function (el) { el.classList.toggle('brief', crowded && recent.indexOf(el) < 0); });
    nodes = nodes.filter(function (el) { return el.lastChild.offsetWidth; });
    if (!nodes.length) return;
    var vb = els.viewfinder.getBoundingClientRect(), keep = [];
    $$('.phase-badge:not([hidden]), .vf-zoom', els.viewfinder).forEach(function (n) {
      var r = n.getBoundingClientRect(); if (r.width) keep.push({ x0: r.left - vb.left - 4, y0: r.top - vb.top - 4, x1: r.right - vb.left + 4, y1: r.bottom - vb.top + 4 });
    });
    var pts = nodes.map(function (el) { return { x: parseFloat(el.style.left) || 0, y: parseFloat(el.style.top) || 0, w: el.lastChild.offsetWidth, h: el.lastChild.offsetHeight, big: el.classList.contains('big') }; });
    ScanMath.labelSpots(pts, keep, box).forEach(function (s, i) {   // public/scanmath.js
      var lab = nodes[i].lastChild;
      lab.style.left = s.o[0].toFixed(1) + 'px'; lab.style.top = s.o[1].toFixed(1) + 'px'; lab.style.right = 'auto'; lab.style.bottom = 'auto';
      nodes[i].classList.toggle('flip', s.flip);
    });
  }
  function setStale(stale) { els.tags.classList.toggle('stale', !!stale); if (HUD.stale !== !!stale) { HUD.stale = !!stale; renderHud(); } }

  // ---------- layout: the schematic has the shape of the drawing
  // The model says where each part sits in the photo (px, py); that place is kept in source pixels of the full
  // picture (so zoom levels agree) and the schematic grid is a scaled copy of those places, with the scale chosen
  // from the typical spacing between parts (the lower quarter of each part's nearest neighbour), so that one pair
  // drawn close together does not spread the rest thin. Wires are routed by the renderer, so the model's own
  // grid positions only serve parts that were never seen in a photo.
  var LAY = { near: 14, small: 8, min: 60, max: 180 };   // grid units: spacing for two symbols, for a symbol and a dot, and the drawing's span
  function bigPart(c) { return !/^(junction|node|terminal|ground|supply)/.test(c.type || ''); }
  function labelKey(text) { return '#' + String(text || '').trim().toLowerCase(); }
  function srcKey(o) { return o.id != null ? o.id : labelKey(o.text); }
  function snap(v) { return Math.round(v / 2) * 2; }
  function recordSrc(o, shot, key) {   // remembers where a part (or a line of words) sits in the full picture; true when this shot places it
    var px = Number(o.px), py = Number(o.py);
    if (!shot || !shot.crop || !(px > 0 || py > 0) || px > 1 || py > 1) return false;
    state.src[key || srcKey(o)] = { x: shot.crop.x + px * shot.crop.w, y: shot.crop.y + py * shot.crop.h };
    return true;
  }
  function layoutPoints(items) { return items.map(function (o) { var p = state.src[srcKey(o)]; return p ? { x: p.x, y: p.y, big: bigPart(o) } : null; }).filter(Boolean); }
  function fitLayout(pts) { return ScanMath.fitLayout(pts, LAY); }   // the scale and offset that lay these source-pixel places onto the grid (public/scanmath.js)
  function layoutOk(L, pts) {   // the current fit still works for these parts: nothing crowded, nothing sprawling
    if (!L) return false;
    if (pts.length < 2) return true;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    pts.forEach(function (p) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); });
    for (var i = 0; i < pts.length; i++) for (var j = i + 1; j < pts.length; j++) {
      var d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) * L.s, need = pts[i].big && pts[j].big ? LAY.near : LAY.small;
      if (d > 0.5 && d < need * 0.7) return false;
    }
    var span = Math.max(maxX - minX, maxY - minY) * L.s;
    return span >= LAY.min * 0.5 && span <= LAY.max * 1.25;
  }
  function placeOne(o, L, key) {   // puts a part or a line of words where the picture has it; false when it was never seen in one
    var p = state.src[key || srcKey(o)]; if (!p || !L) return false;
    o.x = snap(L.ox + p.x * L.s); o.y = snap(L.oy + p.y * L.s);
    return true;
  }
  function extent(c) {   // half the room a symbol and its labels take, in grid units
    if (!bigPart(c)) return { x: 2.5, y: 3 };
    if (/^(npn|pnp|nmos|pmos|opamp)$/.test(c.type)) return { x: 8, y: 7 };
    var r = normRot(c.rotation);
    return r === 90 || r === 270 ? { x: 6, y: 7 } : { x: 7, y: 6 };
  }
  function separate(list, fixed) {   // nudges overlapping symbols apart (never the ones in `fixed`), keeping left left and top top
    var ex = list.map(extent), moved;
    for (var it = 0; it < 40; it++) {
      moved = false;
      for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) {
        var a = list[i], b = list[j], fa = !!(fixed && fixed[a.id]), fb = !!(fixed && fixed[b.id]);
        if (fa && fb) continue;
        var dx = b.x - a.x, dy = b.y - a.y, px = ex[i].x + ex[j].x - Math.abs(dx), py = ex[i].y + ex[j].y - Math.abs(dy);
        if (px <= 0 || py <= 0) continue;
        moved = true;
        var wa = fa ? 0 : fb ? 1 : 0.5, wb = 1 - wa;
        if (px <= py) { var sx = dx >= 0 ? 1 : -1; a.x -= sx * px * wa; b.x += sx * px * wb; }
        else { var sy = dy >= 0 ? 1 : -1; a.y -= sy * py * wa; b.y += sy * py * wb; }
      }
      if (!moved) break;
    }
    list.forEach(function (c) { if (!(fixed && fixed[c.id])) { c.x = snap(c.x); c.y = snap(c.y); } });
  }
  // Lays the parts (and words) that a read has just found onto the grid from their place in the picture, around
  // what is known; before the first fit, a provisional one from everything placed so far.
  function placeNew(base, fresh) {
    var L = state.layout || fitLayout(layoutPoints(base.components.concat(base.labels || [])));
    if (!L) return;
    var fixed = {};
    base.components.forEach(function (c) { if (fresh[c.id]) placeOne(c, L); else fixed[c.id] = true; });
    (base.labels || []).forEach(function (l) { if (fresh[labelKey(l.text)]) placeOne(l, L); });
    separate(base.components, state.layout ? fixed : null);
  }


  // ---------- live trace: the ink the reader sees glows over the camera; a ring marks each part
  // the moment the model names it.
  var GLOW = [147, 168, 255], GHOST_MS = 1200;
  var TR = { tracer: null, procW: 448, work: document.createElement('canvas'), skel: document.createElement('canvas'),
             glow: document.createElement('canvas'), paperGhost: document.createElement('canvas'), ctx: null, gctx: null, map: null,
             computed: -1e9, frozenOk: false, wasBusy: false, busySince: 0 };
  TR.paperGhost.className = 'paper-ghost';
  function traceLoop(ts) {
    requestAnimationFrame(traceLoop);
    if (!state.frames || !window.Trace || !els.frame.width) return;
    var box = els.viewfinder.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    var bw = Math.round(box.width * dpr), bh = Math.round(box.height * dpr);
    if (!bw || !bh) return;
    var resized = els.overlay.width !== bw || els.overlay.height !== bh;
    var fresh = !(state.frozen && TR.frozenOk && !resized) && ts - TR.computed >= (state.busy ? 150 : 110);
    if (fresh) { traceOnce(bw, bh, dpr); TR.computed = ts; TR.frozenOk = state.frozen; }
    liveFrame(ts); inkTick(ts); follow();
    if (fresh || LIVE.on || LIVE.fade > 0 || TR.inkWas || GATE.shown) drawOverlay(ts, bw, bh, dpr);
    TR.inkWas = LIVE.on || LIVE.fade > 0 || !!GATE.shown;
    if (ts - HUD.tick > 200) { HUD.tick = ts; hudTick(ts); renderBadge(); }
  }
  function traceOnce(bw, bh, dpr) {
    var fw = els.frame.width, fh = els.frame.height;
    var W = TR.procW, H = Math.max(8, Math.round(W * fh / fw));
    if (!TR.tracer || TR.tracer.W !== W || TR.tracer.H !== H) {
      TR.tracer = new Trace.Tracer(W, H);
      [TR.work, TR.skel, TR.paperGhost].forEach(function (c) { c.width = W; c.height = H; });
      TR.wctx = TR.work.getContext('2d', { willReadFrequently: true }); TR.sctx = TR.skel.getContext('2d'); TR.pctx = TR.paperGhost.getContext('2d');
    }
    var t0 = performance.now();
    TR.wctx.drawImage(els.frame, 0, 0, W, H);
    TR.tracer.run(TR.wctx.getImageData(0, 0, W, H));
    TR.seq = (TR.seq || 0) + 1;
    TR.feat = TR.tracer.features(170);
    if (performance.now() - t0 > 45 && TR.procW > 320) TR.procW = 320;   // keep the page smooth on a slow pass
    TR.sctx.putImageData(TR.tracer.image(GLOW, 1, null), 0, 0);
    if (TR.paperGhost.isConnected) TR.pctx.putImageData(TR.tracer.image([81, 73, 65], 1, null), 0, 0);
    // the glow layer at screen size, placed exactly where the frame is drawn (object-fit: cover or contain)
    if (els.overlay.width !== bw || els.overlay.height !== bh) { els.overlay.width = bw; els.overlay.height = bh; TR.ctx = null; }
    if (TR.glow.width !== bw || TR.glow.height !== bh) { TR.glow.width = bw; TR.glow.height = bh; TR.gctx = null; }
    var g = TR.gctx || (TR.gctx = TR.glow.getContext('2d'));
    var s = fitScale(bw, bh, fw, fh), dw = fw * s, dh = fh * s;
    TR.map = { ox: (bw - dw) / 2, oy: (bh - dh) / 2, dw: dw, dh: dh };
    g.clearRect(0, 0, bw, bh);
    if (!TR.tracer.count) return;
    g.save();
    g.shadowColor = 'rgba(147,168,255,.85)'; g.shadowBlur = 5 * dpr; g.globalAlpha = .9; g.drawImage(TR.skel, TR.map.ox, TR.map.oy, dw, dh);
    g.shadowBlur = 0; g.globalAlpha = 1; g.drawImage(TR.skel, TR.map.ox, TR.map.oy, dw, dh);
    g.restore();
  }
  // The overlay shows the circuit's box before a first read, and the live read while it runs.
  function drawOverlay(ts, bw, bh, dpr) {
    var ctx = TR.ctx || (TR.ctx = els.overlay.getContext('2d')), m = TR.map; if (!m) return;
    ctx.clearRect(0, 0, bw, bh);
    if (LIVE.on || LIVE.fade > 0) drawLive(ctx, m, dpr, ts, bw, bh);
    if (INK.on || INK.fade > 0) drawInk(ctx, m, dpr);
    drawGate(ctx, m, dpr, ts);
    drawNudge(ctx, m, dpr);
  }


  // ---------- the live read: from the moment the held picture is sent, everything the read does is drawn as it
  // happens, on the held picture and in the read card beside it. Every mark answers to something real:
  //   the skeleton  the app's own trace of the circuit's lines (its long connected strokes inside the box, never the
  //                 writing), grown from the left in about a second;
  //   the thinking  the model's summary of its own thinking, as it streams (an easy drawing it may read without);
  //   a part        when the model names it: its target box locks on, its symbol lights up, it joins the card's list
  //                 and the small schematic;
  //   a wire        when the model names it: the brown line runs along the ink between the two parts it joins.
  // Parts and wires often arrive in a burst, so they are shown one after another at a steady pace, and the hand-off
  // waits for the last of them.
  var LIVE = { on: false, fade: 0, t0: 0, shot: null, S: null, W: 0, H: 0, cv: document.createElement('canvas'), ctx: null, img: null,
               level: null, hotAt: null, hot: [], dirty: false, sk: null, queue: [], nextAt: 0, shown: {}, byId: {}, rows: 0, wires: [],
               strokes: [], at: {}, think: '', thinkShown: 0, thinkAt: 0, writing: false, done: false, endMs: 0, waiters: [], side: 'right',
               hl: null, model: '', speed: '', title: '', near: {}, miniTimer: 0, last: 0 };
  var LIVE_SKEL_MS = 1100, LIVE_HOT_MS = 380;
  // the colour and opacity each kind of mark settles to: 1 the skeleton, 2 a confirmed wire, 3 a part's symbol
  var LIVE_RGB = { 1: [147, 168, 255, 125], 2: [175, 190, 255, 255], 3: [228, 233, 228, 255] };
  // A copy of the tracer's skeleton of the frame being read, kept until the model's answer is in.
  function inkSnap() {
    var tr = TR.tracer; if (!tr || !tr.count) return null;
    var W = tr.W, H = tr.H, sk = new Uint8Array(tr.skel), b = GATE.held;
    if (b) for (var y = 0; y < H; y++) for (var x = 0; x < W; x++)   // nothing outside the circuit's box is ever traced
      if (x < b.x0 * W || x > b.x1 * W || y < b.y0 * H || y > b.y1 * H) sk[y * W + x] = 0;
    return { W: W, H: H, sk: sk };
  }
  // The skeleton to trace on: the copy of the held picture that was read (the picture does not change while it is held).
  function inkSkel(snap) { return snap; }
  var INKBUF = { n: 0, d: null, p: null, s: null, gen: 0 };
  // The cheapest path along the ink from any pixel in `from` to any in `to` (pixel indices). A step on the ink costs 1,
  // a step off it 6, so the small gaps of a hand-drawn line are bridged but a path never wanders across blank paper.
  function inkPath(S, from, to, box) {
    var W = S.W, H = S.H, n = W * H, sk = S.sk;
    if (INKBUF.n !== n) { INKBUF.n = n; INKBUF.d = new Int32Array(n); INKBUF.p = new Int32Array(n); INKBUF.s = new Int32Array(n); INKBUF.gen = 0; }
    var D = INKBUF.d, P = INKBUF.p, st = INKBUF.s, gen = ++INKBUF.gen, goal = {}, buckets = [[]];
    to.forEach(function (i) { goal[i] = true; });
    from.forEach(function (i) { st[i] = gen; D[i] = 0; P[i] = -1; buckets[0].push(i); });
    var end = -1;
    for (var d = 0; d < buckets.length && end < 0; d++) {
      var bk = buckets[d]; if (!bk) continue;
      for (var k = 0; k < bk.length; k++) {
        var p = bk[k]; if (D[p] !== d) continue;
        if (goal[p]) { end = p; break; }
        var x = p % W, y = (p / W) | 0;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var nx = x + dx, ny = y + dy; if ((!dx && !dy) || nx < box[0] || ny < box[1] || nx > box[2] || ny > box[3]) continue;
          var q = ny * W + nx, nd = d + (sk[q] ? 1 : 6);
          if (st[q] !== gen || nd < D[q]) { st[q] = gen; D[q] = nd; P[q] = p; (buckets[nd] || (buckets[nd] = [])).push(q); }
        }
      }
    }
    if (end < 0) return null;
    var path = [], off = 0; for (var c = end; c >= 0; c = P[c]) { path.push(c); if (!sk[c]) off++; }
    return off <= Math.max(10, W * 0.05) && off < path.length * 0.35 ? path : null;   // mostly ink, or it is not this wire
  }
  // Ink pixels within r of a part's place in the picture.
  function inkNear(S, c, r) {
    var W = S.W, H = S.H, cx = Math.round(Number(c.px) * W), cy = Math.round(Number(c.py) * H), out = [];
    for (var y = Math.max(0, cy - r); y <= Math.min(H - 1, cy + r); y++) for (var x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++)
      if (S.sk[y * W + x] && (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) out.push(y * W + x);
    return out;
  }
  function placed(c) { var px = Number(c && c.px), py = Number(c && c.py); return (px > 0 || py > 0) && px <= 1 && py <= 1; }
  // The skeleton of the held picture: its strokes inside the circuit's box, kept when they are long (at least an eighth
  // of the box's diagonal: wires and the symbols on them, not the letters of a label), with the time the growing
  // skeleton reaches each pixel (a front moving left to right, then along each stroke).
  function liveSkeleton(S) {
    var W = S.W, H = S.H, n = W * H, sk = S.sk, lab = new Int32Array(n), q = new Int32Array(n), pieces = [], b = GATE.held || { x0: 0, y0: 0, x1: 1, y1: 1 };
    var diag = Math.hypot((b.x1 - b.x0) * W, (b.y1 - b.y0) * H);
    for (var i = 0; i < n; i++) {
      if (!sk[i] || lab[i]) continue;
      var id = pieces.length + 1, h = 0, t = 0, x0 = W, y0 = H, x1 = 0, y1 = 0, start = i; q[t++] = i; lab[i] = id;
      while (h < t) {
        var p = q[h++], x = p % W, y = (p / W) | 0;
        if (x < x0) { x0 = x; start = p; } if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var nx = x + dx, ny = y + dy; if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          var k = ny * W + nx; if (sk[k] && !lab[k]) { lab[k] = id; q[t++] = k; }
        }
      }
      pieces.push({ id: id, start: start, minx: x0, big: t >= 12 && Math.hypot(x1 - x0, y1 - y0) >= diag / 8 });
    }
    var big = new Uint8Array(n), arr = new Float32Array(n).fill(-1), order = [], maxT = 0, minT = W;
    pieces.forEach(function (pc) {
      if (!pc.big) return;
      var h = 0, t = 0; q[t++] = pc.start; arr[pc.start] = pc.minx; minT = Math.min(minT, pc.minx);
      while (h < t) {
        var p = q[h++], x = p % W, y = (p / W) | 0, a = arr[p]; big[p] = 1;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var nx = x + dx, ny = y + dy; if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          var k = ny * W + nx; if (lab[k] === pc.id && arr[k] < 0) { arr[k] = a + 1; maxT = Math.max(maxT, a + 1); q[t++] = k; }
        }
      }
    });
    for (var j = 0; j < n; j++) if (big[j]) order.push(j);
    order.sort(function (u, v) { return arr[u] - arr[v]; });
    return { big: big, arr: arr, order: order, next: 0, t: minT, max: maxT, speed: Math.max(1, maxT - minT) / (LIVE_SKEL_MS / 1000), done: !order.length };
  }
  // A mark goes on white-hot and cools to its colour; a stronger mark (a wire over the skeleton, a symbol over a wire) wins.
  function livePaint(p, level, now) {
    if (LIVE.level[p] >= level) return;
    LIVE.level[p] = level; LIVE.hotAt[p] = now; LIVE.hot.push(p);
    var o = p * 4, d = LIVE.img.data; d[o] = 255; d[o + 1] = 246; d[o + 2] = 232; d[o + 3] = 255; LIVE.dirty = true;
  }
  function liveCool(now) {
    if (!LIVE.hot.length) return;
    var d = LIVE.img.data, keep = [];
    LIVE.hot.forEach(function (p) {
      var k = (now - LIVE.hotAt[p]) / LIVE_HOT_MS, c = LIVE_RGB[LIVE.level[p]], o = p * 4;
      if (k >= 1) { d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = c[3]; return; }
      d[o] = 255 + (c[0] - 255) * k; d[o + 1] = 246 + (c[1] - 246) * k; d[o + 2] = 232 + (c[2] - 232) * k; d[o + 3] = 255 + (c[3] - 255) * k;
      if (keep.indexOf(p) < 0) keep.push(p);
    });
    LIVE.hot = keep; LIVE.dirty = true;
  }
  // The big-stroke pixels near a part's place in the picture (its symbol, not the label beside it).
  function liveNear(c, r) {
    var S = LIVE.S, out = [];
    if (!S || !placed(c)) return out;
    inkNear(S, c, r).forEach(function (p) { if (LIVE.sk.big[p]) out.push(p); });
    return out;
  }
  function liveStart(shot, snap) {
    liveStop(true);
    var S = snap, W = S ? S.W : 448, H = S ? S.H : 336, n = W * H, now = performance.now(), b = GATE.held;
    LIVE.on = true; LIVE.fade = 1; LIVE.t0 = now; LIVE.last = now; LIVE.shot = shot; LIVE.S = S; LIVE.W = W; LIVE.H = H;
    LIVE.cv.width = W; LIVE.cv.height = H; LIVE.ctx = LIVE.cv.getContext('2d'); LIVE.img = LIVE.ctx.createImageData(W, H);
    LIVE.level = new Uint8Array(n); LIVE.hotAt = new Float64Array(n); LIVE.hot = []; LIVE.dirty = true;
    LIVE.sk = S ? liveSkeleton(S) : { big: new Uint8Array(n), order: [], done: true };
    LIVE.queue = []; LIVE.nextAt = 0; LIVE.shown = {}; LIVE.byId = {}; LIVE.rows = 0; LIVE.wires = []; LIVE.strokes = []; LIVE.at = {};
    LIVE.think = ''; LIVE.thinkShown = 0; LIVE.writing = false; LIVE.done = false; LIVE.endMs = 0; LIVE.waiters = []; LIVE.hl = null;
    LIVE.model = ''; LIVE.speed = ''; LIVE.title = '';
    LIVE.side = b && (b.x0 + b.x1) / 2 > 0.58 ? 'left' : 'right';   // the card sits on the side the circuit leaves free
    setTags([], shot);
    els.tags.classList.add('live');
    var card = els.readCard;
    card.classList.remove('done', 'failed', 'in', 'out'); card.classList.toggle('left', LIVE.side === 'left');
    els.rcTitle.textContent = 'Reading the circuit'; els.rcTime.textContent = '0.0 s';
    els.rcThink.innerHTML = ''; els.rcThink.hidden = true; els.rcList.innerHTML = ''; els.rcMini.innerHTML = ''; els.rcFoot.textContent = '';
    card.hidden = false; requestAnimationFrame(function () { card.classList.add('in'); });
    liveSteps();
  }
  // Each part and wire the model names joins the queue; the first time a part arrives it keeps its place in the queue,
  // later copies of it only update what is shown.
  function liveTake(kind, o) {
    if (!LIVE.on) return;
    if (kind === 'part') {
      var had = LIVE.byId[o.id]; LIVE.byId[o.id] = o;
      if (!had) LIVE.queue.push({ kind: 'part', id: o.id });
    } else {
      var end = Schematic.endSplitter(Object.keys(LIVE.byId).map(function (id) { return LIVE.byId[id]; }));   // R1.5.1 is R1.5's (#292)
      var a = (end(o.from) || {}).id || '', z = (end(o.to) || {}).id || '', key = a < z ? a + '|' + z : z + '|' + a;
      if (!LIVE.at['w:' + key + ':' + wireKey(o)]) { LIVE.at['w:' + key + ':' + wireKey(o)] = 1; LIVE.queue.push({ kind: 'wire', w: o, a: a, z: z, key: key }); }
    }
  }
  function liveThink(delta) { if (!LIVE.on || !delta) return; LIVE.think += delta; if (!LIVE.thinkAt) LIVE.thinkAt = performance.now(); liveSteps(); }
  function liveStatus(ev) {
    if (!LIVE.on) return;
    if (ev.model) { LIVE.model = ev.model; LIVE.speed = ev.speed || ''; }
    if (ev.phase === 'writing') LIVE.writing = true;
    if (ev.restart) liveRestart();
    liveFoot(); liveSteps();
  }
  // A fast read that failed on its way is being read again at standard speed: what it streamed is dropped.
  function liveRestart() {
    var d = LIVE.img.data;
    for (var p = 0; p < LIVE.level.length; p++) if (LIVE.level[p] > 1) { var c = LIVE_RGB[1], o = p * 4; LIVE.level[p] = 1; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = c[3]; }
    LIVE.hot = []; LIVE.dirty = true;
    LIVE.queue = []; LIVE.shown = {}; LIVE.byId = {}; LIVE.rows = 0; LIVE.wires = []; LIVE.strokes = []; LIVE.at = {};
    LIVE.think = ''; LIVE.thinkShown = 0; LIVE.thinkAt = 0; LIVE.writing = false;
    els.rcThink.innerHTML = ''; els.rcThink.hidden = true; els.rcList.innerHTML = ''; els.rcMini.innerHTML = '';
    setTags([], LIVE.shot);
    var inc = state.incoming; if (inc) { inc.components = []; inc.wires = []; inc.labels = []; inc.at = {}; }
  }
  // Shows the next thing in the queue.
  function liveShow(it, now) {
    if (it.kind === 'part') {
      var c = LIVE.byId[it.id]; if (!c) return;
      LIVE.shown[c.id] = true; LIVE.at[c.id] = now;
      var list = Object.keys(LIVE.shown).map(function (id) { return LIVE.byId[id]; });
      setTags(list, LIVE.shot);
      if (realPart(c)) {   // its symbol lights up from the middle out
        var cx = Number(c.px) * LIVE.W, cy = Number(c.py) * LIVE.H, px = liveNear(c, Math.round(LIVE.W * 0.04));
        px.sort(function (u, v) { return Math.hypot(u % LIVE.W - cx, ((u / LIVE.W) | 0) - cy) - Math.hypot(v % LIVE.W - cx, ((v / LIVE.W) | 0) - cy); });
        if (px.length) LIVE.strokes.push({ px: px, level: 3, t0: now, dur: 300, n: 0 });
      }
      if (!/^(ground|junction|node)/.test(c.type || '')) liveRow(c);
    } else {
      var w = it.w, A = LIVE.byId[it.a], Z = LIVE.byId[it.z];
      LIVE.wires.push(w); LIVE.at[wireKey(w)] = now;
      if (A && Z && LIVE.S && placed(A) && placed(Z) && it.a !== it.z) {   // the brown line runs along the ink from one part to the other
        var key = it.key, M = Math.round(LIVE.W * 0.15), W = LIVE.W, H = LIVE.H, R = Math.round(W * 0.05);
        var ends = function (c) { var k = LIVE.near[c.id]; if (!k) { k = inkNear(LIVE.S, c, R); if (!k.length) k = inkNear(LIVE.S, c, Math.round(R * 1.6)); LIVE.near[c.id] = k; } return k; };
        var ea = ends(A), ez = ends(Z), ax = A.px * W, ay = A.py * H, zx = Z.px * W, zy = Z.py * H;
        var box = [Math.max(0, Math.round(Math.min(ax, zx) - M)), Math.max(0, Math.round(Math.min(ay, zy) - M)), Math.min(W - 1, Math.round(Math.max(ax, zx) + M)), Math.min(H - 1, Math.round(Math.max(ay, zy) + M))];
        var path = ea.length && ez.length && !LIVE.at['p:' + key] ? inkPath(LIVE.S, ea, ez, box) : null;
        if (path) { LIVE.at['p:' + key] = 1; path.reverse(); LIVE.strokes.push({ px: path, level: 2, t0: now, dur: clamp(path.length * 5, 260, 620), n: 0, tip: true }); }
      }
    }
    liveSteps(); liveMini();
  }
  function liveRow(c) {
    var li = document.createElement('li'); li.className = 'rc-row'; li.setAttribute('data-id', c.id);
    var val = isNet(c) ? (c.value && c.value !== c.id ? c.value : '') : (c.value || '');
    li.innerHTML = '<span class="rc-id">' + escapeHtml(isNet(c) ? (c.value || c.id) : c.id) + '</span><span class="rc-val">' + escapeHtml(isNet(c) ? '' : val) + '</span><span class="rc-type">' + escapeHtml(typeLabel(c.type).toLowerCase()) + '</span>' +
      (c.role ? '<span class="rc-role">' + escapeHtml(c.role) + '</span>' : '') + (c.unclear ? '<span class="rc-unsure">check: ' + escapeHtml(c.unclear) + '</span>' : '');
    els.rcList.appendChild(li); LIVE.rows++;
    els.rcList.scrollTop = els.rcList.scrollHeight;
  }
  // The small schematic in the card: the parts shown so far, laid out from where they sit in the picture (the layout is
  // fitted to every part the model has named, so nothing moves as more appear). The newest part or wire is a ghost
  // for half a second, then settles into ink.
  function liveMini() {
    var ids = Object.keys(LIVE.shown); if (!ids.length) { els.rcMini.innerHTML = ''; return; }
    var all = Object.keys(LIVE.byId).map(function (id) { return LIVE.byId[id]; }), L = fitLayout(layoutPoints(all));
    var base = { components: ids.map(function (id) { var o = copy(LIVE.byId[id]); delete o.px; delete o.py; if (!placeOne(o, L)) { o.x = 10; o.y = 10; } return o; }), wires: [], labels: [] };
    separate(base.components, null);
    var end = Schematic.endSplitter(all);
    base.wires = LIVE.wires.filter(function (w) { var a = end(w.from), b = end(w.to); return a && b && LIVE.shown[a.id] && LIVE.shown[b.id]; }).map(function (w) { return { from: w.from, to: w.to, via: [] }; });
    var d; try { d = Schematic.render(base); } catch (e) { return; }
    els.rcMini.innerHTML = d.svg;
    var now = performance.now(), soonest = 0;
    var mark = function (el, t) { if (!t || now - t >= 520) return; el.classList.add('ghost'); soonest = Math.max(soonest, 520 - (now - t)); };
    $$('g.comp, g.lbl', els.rcMini).forEach(function (g) { mark(g, LIVE.at[g.getAttribute('data-id')]); if (LIVE.hl && g.getAttribute('data-id') === LIVE.hl) g.classList.add('sel'); });
    $$('polyline.wire', els.rcMini).forEach(function (pl) { var w = base.wires[Number(pl.getAttribute('data-w'))]; if (w) mark(pl, LIVE.at[wireKey(w)]); });
    clearTimeout(LIVE.miniTimer);
    if (soonest) LIVE.miniTimer = setTimeout(function () {
      $$('.ghost', els.rcMini).forEach(function (n) { n.classList.remove('ghost'); n.classList.add('settle'); });
    }, soonest + 20);
  }
  function liveSteps() {
    if (!els.rcSteps) return;
    var parts = LIVE.rows, nw = LIVE.wires.length;
    var st = {
      skel: LIVE.sk && LIVE.sk.done ? 'done' : 'now',
      read: LIVE.writing || parts ? 'done' : 'now',
      parts: nw || (LIVE.done && !LIVE.queue.length) ? (parts ? 'done' : '') : parts ? 'now' : '',
      wires: LIVE.done && !LIVE.queue.length && !LIVE.strokes.length ? (nw ? 'done' : '') : nw ? 'now' : '',
    };
    $$('span[data-s]', els.rcSteps).forEach(function (sp) {
      var k = sp.getAttribute('data-s'), cls = st[k] || '';
      if (sp.className !== cls) sp.className = cls;
      var b = sp.querySelector('b'), num = k === 'parts' ? parts : k === 'wires' ? nw : 0, txt = num ? String(num) : '';
      if (b && b.textContent !== txt) b.textContent = txt;
    });
  }
  function liveFoot() {
    var m = LIVE.model, fam = /opus/i.test(m) ? 'Opus' : /sonnet/i.test(m) ? 'Sonnet' : /haiku/i.test(m) ? 'Haiku' : /fable/i.test(m) ? 'Fable' : /mythos/i.test(m) ? 'Mythos' : m === 'mock' ? 'Mock' : '', v = m.match(/(\d+)-(\d+)/);
    var t = fam ? fam + (v ? ' ' + v[1] + '.' + v[2] : '') + (LIVE.speed === 'fast' ? ' · fast mode' : '') : '';
    if (LIVE.done && LIVE.endMs) t += (t ? ' · ' : '') + 'read in ' + (LIVE.endMs / 1000).toFixed(1) + ' s';
    if (els.rcFoot.textContent !== t) els.rcFoot.textContent = t;
  }
  // The thinking, typed out: it often arrives in bursts, so the typing speeds up with what is waiting.
  function liveThinkTick(dt) {
    var want = LIVE.think.length; if (LIVE.thinkShown >= want) return;
    var rate = Math.max(140, (want - LIVE.thinkShown) * (LIVE.done ? 6 : 2.6));
    LIVE.thinkShown = Math.min(want, LIVE.thinkShown + Math.max(1, Math.round(rate * dt / 1000)));
    var t = escapeHtml(LIVE.think.slice(0, LIVE.thinkShown)).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*\*/g, '').replace(/\n{2,}/g, '<br>').replace(/\n/g, ' ');
    els.rcThink.hidden = false;
    els.rcThink.innerHTML = '<div>' + t + (LIVE.thinkShown < want || !LIVE.writing ? '<i class="caret"></i>' : '') + '</div>';
  }
  function liveFrame(ts) {
    if (!LIVE.on) { if (LIVE.fade > 0) LIVE.fade = Math.max(0, LIVE.fade - 0.025); return; }
    var now = ts, dt = Math.min(250, now - LIVE.last); LIVE.last = now;
    var sk = LIVE.sk;
    if (!sk.done) {   // the skeleton grows
      sk.t += dt / 1000 * sk.speed;
      while (sk.next < sk.order.length && sk.arr[sk.order[sk.next]] <= sk.t) livePaint(sk.order[sk.next++], 1, now);
      if (sk.next >= sk.order.length) { sk.done = true; liveSteps(); }
    }
    // the next part or wire, once the skeleton is up; quicker when many are waiting
    if (sk.done && LIVE.queue.length && now >= LIVE.nextAt) {
      var it = LIVE.queue.shift(), waiting = LIVE.queue.length + 1;
      liveShow(it, now);
      LIVE.nextAt = now + (it.kind === 'part' ? clamp(1700 / waiting, 110, 240) : clamp(1000 / waiting, 70, 150));
    }
    LIVE.strokes = LIVE.strokes.filter(function (st) {
      var k = clamp((now - st.t0) / st.dur, 0, 1), upto = Math.round(k * st.px.length);
      while (st.n < upto) livePaint(st.px[st.n++], st.level, now);
      return st.n < st.px.length;
    });
    liveCool(now);
    if (LIVE.dirty) { LIVE.ctx.putImageData(LIVE.img, 0, 0); LIVE.dirty = false; }
    liveThinkTick(dt);
    if (!LIVE.done) els.rcTime.textContent = ((now - LIVE.t0) / 1000).toFixed(1) + ' s';
    liveCheck();
  }
  // The read is shown in full when the answer is in, every part and wire has been shown and the last line has run.
  function liveFinish(r, ms) {
    if (!LIVE.on) return Promise.resolve();
    LIVE.done = true; LIVE.endMs = ms || (performance.now() - LIVE.t0);
    var circuit = (r && r.circuit) || {};
    (circuit.components || []).forEach(function (c) { recordSrc(c, LIVE.shot); liveTake('part', c); });   // anything the stream did not carry
    (circuit.wires || []).forEach(function (w) { if (w && w.from && w.to) liveTake('wire', w); });
    LIVE.title = r && r.title ? String(r.title) : '';
    els.rcTime.textContent = (LIVE.endMs / 1000).toFixed(1) + ' s';
    liveFoot(); liveSteps();
    return new Promise(function (res) { LIVE.waiters.push(res); liveCheck(); });
  }
  function liveCheck() {
    if (!LIVE.waiters.length || !LIVE.done || LIVE.queue.length || LIVE.strokes.length || !LIVE.sk.done) return;
    var w = LIVE.waiters; LIVE.waiters = [];
    liveSteps();
    els.readCard.classList.add('done');
    if (LIVE.title) els.rcTitle.textContent = LIVE.title;
    setTimeout(function () { els.readCard.classList.add('out'); }, 650);   // the card is gone before the camera steps aside
    setTimeout(function () { w.forEach(function (f) { f(); }); }, 1000);   // a moment on the finished read
  }
  // The read failed or found nothing: the card says so for a moment.
  function liveFail(msg, detail) {
    if (!LIVE.on) return;
    els.readCard.classList.add('failed'); els.rcTitle.textContent = msg;
    els.rcThink.hidden = !detail; els.rcThink.textContent = detail || '';
    LIVE.on = false; LIVE.fade = 1; LIVE.queue = []; LIVE.strokes = [];
    var w = LIVE.waiters; LIVE.waiters = []; w.forEach(function (f) { f(); });
    setTimeout(function () { if (!LIVE.on) liveStop(); }, 2600);
  }
  // The marks fade (the hand-off), or with `now` are gone at once (a new read is starting).
  function liveStop(now) {
    if (LIVE.on || now) LIVE.fade = now ? 0 : 1;
    LIVE.on = false; LIVE.queue = []; LIVE.strokes = []; LIVE.hl = null;
    var w = LIVE.waiters; LIVE.waiters = []; w.forEach(function (f) { f(); });
    els.tags.classList.remove('live'); $$('.tag.hl', els.tags).forEach(function (t) { t.classList.remove('hl'); });
    var card = els.readCard; if (card.hidden) return;
    if (now) { card.hidden = true; card.classList.remove('in', 'out'); return; }
    card.classList.add('out');
    setTimeout(function () { if (!LIVE.on) { card.hidden = true; card.classList.remove('in', 'out'); } }, 420);
  }
  // Pointing at a part, in the picture, the card's list or the small schematic, marks it in all three.
  function liveHl(id) {
    if (LIVE.hl === id) return;
    LIVE.hl = id;
    $$('.rc-row', els.rcList).forEach(function (r) { var on = r.getAttribute('data-id') === id; r.classList.toggle('hl', on); if (on && !els.rcList.matches(':hover')) Motion.scrollIntoView(r, { behavior: 'smooth' }); });   // still under reduced motion (#305)
    $$('.tag', els.tags).forEach(function (t) { t.classList.toggle('hl', t.getAttribute('data-id') === id); });
    $$('g.comp', els.rcMini).forEach(function (g) { g.classList.toggle('sel', g.getAttribute('data-id') === id); });
  }
  function drawLive(ctx, m, dpr, ts, bw, bh) {
    var a = LIVE.on ? Math.min(1, (ts - LIVE.t0) / 450) : LIVE.fade, b = GATE.held || GATE.shown;
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    // the held picture dims, more outside the circuit's box, so the marks read clearly
    ctx.fillStyle = 'rgba(14,11,8,.42)'; ctx.fillRect(0, 0, bw, bh);
    if (b) {
      ctx.fillStyle = 'rgba(14,11,8,.38)'; ctx.beginPath(); ctx.rect(0, 0, bw, bh);
      ctx.rect(m.ox + b.x0 * m.dw, m.oy + b.y0 * m.dh, (b.x1 - b.x0) * m.dw, (b.y1 - b.y0) * m.dh); ctx.fill('evenodd');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.shadowColor = 'rgba(147,168,255,.95)'; ctx.shadowBlur = 7 * dpr;
    ctx.drawImage(LIVE.cv, m.ox, m.oy, m.dw, m.dh);
    ctx.shadowBlur = 0; ctx.drawImage(LIVE.cv, m.ox, m.oy, m.dw, m.dh);
    if (LIVE.on) {
      var sk = LIVE.sk;
      if (!sk.done && b) {   // the front of the growing skeleton
        var fx = m.ox + clamp(sk.t / LIVE.W, b.x0, b.x1) * m.dw, y0 = m.oy + b.y0 * m.dh, y1 = m.oy + b.y1 * m.dh;
        var g = ctx.createLinearGradient(fx - 26 * dpr, 0, fx, 0); g.addColorStop(0, 'rgba(147,168,255,0)'); g.addColorStop(1, 'rgba(147,168,255,.16)');
        ctx.fillStyle = g; ctx.fillRect(fx - 26 * dpr, y0, 26 * dpr, y1 - y0);
        ctx.fillStyle = 'rgba(228,233,228,.55)'; ctx.fillRect(fx, y0, Math.max(1, dpr), y1 - y0);
      }
      LIVE.strokes.forEach(function (st) {   // the tip of each wire being drawn
        if (!st.tip || !st.n) return;
        var p = st.px[st.n - 1], x = m.ox + ((p % LIVE.W) + .5) / LIVE.W * m.dw, y = m.oy + (((p / LIVE.W) | 0) + .5) / LIVE.H * m.dh;
        ctx.shadowColor = 'rgba(228,233,228,1)'; ctx.shadowBlur = 12 * dpr;
        ctx.beginPath(); ctx.arc(x, y, 3.2 * dpr, 0, Math.PI * 2); ctx.fillStyle = '#E4E9E4'; ctx.fill(); ctx.shadowBlur = 0;
      });
      var c = LIVE.hl && LIVE.byId[LIVE.hl];
      if (c && placed(c)) {   // the part under the pointer
        var hx = m.ox + Number(c.px) * m.dw, hy = m.oy + Number(c.py) * m.dh, r = (complexPart(c) ? 0.075 : 0.055) * m.dw;
        ctx.strokeStyle = 'rgba(228,233,228,.9)'; ctx.lineWidth = 1.5 * dpr; ctx.setLineDash([5 * dpr, 4 * dpr]);
        ctx.beginPath(); ctx.arc(hx, hy, r, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }
  // While the read runs, the picture slides once (never zooms) so the circuit sits in the room the card leaves
  // beside it, but only as far as the picture reaches: no black edge ever shows.
  function liveView(box, m, dpr) {
    var gb = GATE.held; if (!gb || !m) return null;
    var bx0 = (m.ox + gb.x0 * m.dw) / dpr, bx1 = (m.ox + gb.x1 * m.dw) / dpr, by0 = (m.oy + gb.y0 * m.dh) / dpr, by1 = (m.oy + gb.y1 * m.dh) / dpr;
    var cw = (els.readCard.offsetWidth || 330) + 28, left = LIVE.side === 'left';
    var fx0 = left ? cw : 20, fx1 = left ? box.width - 20 : box.width - cw;
    // the picture is cropped inside its own canvas, so it can only slide into the bars beside it (a page shown whole)
    var mx = Math.max(0, m.ox / dpr), my = Math.max(0, m.oy / dpr), rx = [-mx, mx], ry = [-my, my];
    var x = clamp((fx0 + fx1) / 2 - (bx0 + bx1) / 2, rx[0], rx[1]), y = clamp(box.height / 2 - (by0 + by1) / 2, ry[0], ry[1]);
    return { s: 1, x: x, y: y };
  }

  // ---------- the trace, once the read is in: a line runs from the circuit's corners along every line of it; each part gets
  // its target box when the line reaches it, and appears on the large schematic beside the camera at the same moment.
  var INK = { on: false, W: 0, H: 0, arr: null, order: null, n: 0, next: 0, t: 0, last: 0, speed: 1, maxT: 0, cv: document.createElement('canvas'), ctx: null,
              img: null, parts: {}, shot: null, fade: 0, head: null, waiters: [], doneAt: 0, total: 0 };
  // The confirmed ink: the union of the paths of the model's wires, plus the ink of each part's own symbol that
  // touches them. Returns a mask, or null if nothing could be followed.
  function inkMask(S, circuit) {
    var W = S.W, H = S.H, mask = new Uint8Array(W * H), byId = {}, R = Math.round(W * 0.05), M = Math.round(W * 0.15), found = 0, used = {};
    (circuit.components || []).forEach(function (c) { if (c && c.id && placed(c)) byId[c.id] = c; });
    var near = {}; function ends(id) { if (!near[id]) { var c = byId[id]; near[id] = !c ? [] : inkNear(S, c, R).length ? inkNear(S, c, R) : inkNear(S, c, Math.round(R * 1.6)); } return near[id]; }
    var seen = {}, end = Schematic.endSplitter(circuit.components || []);
    (circuit.wires || []).forEach(function (w) {
      var ea = end(w.from), eb = end(w.to), a = ea ? ea.id : '', b = eb ? eb.id : '';
      if (!a || !b || a === b || !byId[a] || !byId[b]) return;
      var key = a < b ? a + '|' + b : b + '|' + a; if (seen[key]) return; seen[key] = true;
      var A = ends(a), B = ends(b); if (!A.length || !B.length) return;
      var ca = byId[a], cb = byId[b], ax = ca.px * W, ay = ca.py * H, bx = cb.px * W, by = cb.py * H;
      var box = [Math.max(0, Math.round(Math.min(ax, bx) - M)), Math.max(0, Math.round(Math.min(ay, by) - M)), Math.min(W - 1, Math.round(Math.max(ax, bx) + M)), Math.min(H - 1, Math.round(Math.max(ay, by) + M))];
      var path = inkPath(S, A, B, box); if (!path) return;
      path.forEach(function (i) { mask[i] = 1; }); found++; used[a] = used[b] = true;
    });
    if (!found) return null;
    // each joined part's own symbol: the ink near it that is connected to a confirmed path (not a label beside it)
    Object.keys(used).forEach(function (id) {
      var c = byId[id], r = Math.round(R * 0.8), cx = c.px * W, cy = c.py * H, q = [];
      inkNear(S, c, r).forEach(function (i) { if (mask[i]) q.push(i); });
      for (var h = 0; h < q.length; h++) {
        var p = q[h], x = p % W, y = (p / W) | 0;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var nx = x + dx, ny = y + dy, k = ny * W + nx; if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          if (S.sk[k] && !mask[k] && (nx - cx) * (nx - cx) + (ny - cy) * (ny - cy) <= r * r) { mask[k] = 1; q.push(k); }
        }
      }
    });
    return mask;
  }
  // All the lines of the circuit, not only the wires the model named: every connected piece of the held picture's
  // skeleton that touches a confirmed wire or a part, or that is long enough to be a line rather than a letter.
  // Handwriting (short separate strokes) stays out. `base` is the confirmed mask, or null.
  function inkWhole(S, circuit, base) {
    var W = S.W, H = S.H, n = W * H, sk = S.sk, mask = base ? new Uint8Array(base) : new Uint8Array(n), seen = new Uint8Array(n), q = new Int32Array(n), any = false;
    var spots = (circuit.components || []).filter(placed).map(function (c) { return [c.px * W, c.py * H]; }), R = W * 0.035, LONG = Math.max(12, W * 0.05);
    for (var i = 0; i < n; i++) {
      if (!sk[i] || seen[i]) continue;
      var h = 0, t = 0, touch = false, near = false, bx0 = W, by0 = H, bx1 = -1, by1 = -1; q[t++] = i; seen[i] = 1;
      while (h < t) {
        var p = q[h++], x = p % W, y = (p / W) | 0;
        if (base && base[p]) touch = true;
        if (!near) near = spots.some(function (o) { return (x - o[0]) * (x - o[0]) + (y - o[1]) * (y - o[1]) <= R * R; });
        if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var nx = x + dx, ny = y + dy; if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          var k = ny * W + nx; if (sk[k] && !seen[k]) { seen[k] = 1; q[t++] = k; }
        }
      }
      if (touch || near || Math.max(bx1 - bx0, by1 - by0) >= LONG) { for (var j = 0; j < t; j++) mask[q[j]] = 1; any = true; }
    }
    return any || base ? mask : null;
  }
  // Start the line on the read circuit. Without any ink to follow (a dark picture), the boxes still come one by one,
  // left to right, at the same steady pace.
  function inkStart(shot, circuit, snap) {
    inkStop(true);
    var S = inkSkel(snap), mask = S && inkWhole(S, circuit, inkMask(S, circuit));
    var W = S ? S.W : 448, H = S ? S.H : 336, n = W * H, arr = new Float32Array(n).fill(-1), order = [], maxT = 0, D = null;
    if (mask) {
      // The line comes in from the corners: it starts at the ink nearest each corner of the circuit and runs along
      // every line from there, all fronts at once, until it has covered the whole drawing. A step along the ink costs 1;
      // a step across blank paper costs 4, so the line jumps the small gaps of a hand-drawn line and reaches every piece.
      var x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (var i = 0; i < n; i++) if (mask[i]) { var xi = i % W, yi = (i / W) | 0; if (xi < x0) x0 = xi; if (xi > x1) x1 = xi; if (yi < y0) y0 = yi; if (yi > y1) y1 = yi; }
      // never at a part: a corner seed keeps clear of every part's symbol by a few percent of the picture
      var spots = (circuit.components || []).filter(placed).map(function (c) { return [c.px * W, c.py * H]; }), CLR = W * 0.08;
      var clear = function (p) { var x = p % W, y = (p / W) | 0; return spots.every(function (o) { return (x - o[0]) * (x - o[0]) + (y - o[1]) * (y - o[1]) > CLR * CLR; }); };
      var bx0 = Math.max(0, x0 - 4), by0 = Math.max(0, y0 - 4), bx1 = Math.min(W - 1, x1 + 4), by1 = Math.min(H - 1, y1 + 4);
      D = new Int32Array(n).fill(-1);
      var buckets = [[]];
      [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].forEach(function (cn) {
        var best = -1, bd = Infinity, any = -1, ad = Infinity;
        for (var k = 0; k < n; k++) {
          if (!mask[k]) continue;
          var ddx = k % W - cn[0], ddy = ((k / W) | 0) - cn[1], dd = ddx * ddx + ddy * ddy;
          if (dd < ad) { ad = dd; any = k; }
          if (dd < bd && clear(k)) { bd = dd; best = k; }
        }
        var sd = best >= 0 ? best : any; if (sd >= 0 && D[sd] < 0) { D[sd] = 0; buckets[0].push(sd); }
      });
      for (var d = 0; d < buckets.length; d++) {
        var bk = buckets[d]; if (!bk) continue;
        for (var b = 0; b < bk.length; b++) {
          var p = bk[b]; if (D[p] !== d) continue;
          var x = p % W, y = (p / W) | 0;
          for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
            var nx = x + dx, ny = y + dy; if ((!dx && !dy) || nx < bx0 || ny < by0 || nx > bx1 || ny > by1) continue;
            var q2 = ny * W + nx, nd = d + (mask[q2] ? 1 : 4);
            if (D[q2] < 0 || nd < D[q2]) { D[q2] = nd; (buckets[nd] || (buckets[nd] = [])).push(q2); }
          }
        }
      }
      for (var j = 0; j < n; j++) if (mask[j] && D[j] >= 0) { arr[j] = D[j]; if (D[j] > maxT) maxT = D[j]; order.push(j); }
      order.sort(function (u, v) { return arr[u] - arr[v]; });
      INK.stats = { maskPx: order.length, maxT: maxT, box: [x0, y0, x1, y1] };
    }
    var parts = (circuit.components || []).filter(placed);   // every part gets a time; only real parts get a box
    INK.W = W; INK.H = H; INK.D = D; INK.arr = arr; INK.order = order; INK.n = order.length; INK.next = 0; INK.t = 0; INK.maxT = maxT; INK.total = parts.filter(realPart).length;
    // slowly enough to watch, the fronts running together: a whole page takes 4 to 7 s; without ink, about half a second a part
    INK.speed = Math.max(1, mask ? maxT / clamp(maxT / 40, 4, 7) : W / clamp(parts.length * 0.55, 2, 7));
    INK.cv.width = W; INK.cv.height = H; INK.ctx = INK.cv.getContext('2d'); INK.img = INK.ctx.createImageData(W, H);
    INK.parts = {}; INK.shot = shot; INK.on = true; INK.fade = 1; INK.head = null; INK.last = performance.now(); INK.doneAt = 0;
    parts.forEach(inkPart);
    setTags([], shot);
  }
  // When the line reaches a part: the time the line arrives at the ink nearest the part's place in the picture.
  function inkPart(c) {
    if (!INK.on) return;
    var px = Number(c.px), py = Number(c.py); if (!(px > 0 || py > 0) || px > 1 || py > 1) return;
    var W = INK.W, H = INK.H, cx = Math.round(px * W), cy = Math.round(py * H), best = -1, bd = Infinity, R = Math.round(W * 0.05);   // the line's time at the ink nearest the part's centre
    for (var y = Math.max(0, cy - R); y <= Math.min(H - 1, cy + R); y++) for (var x = Math.max(0, cx - R); x <= Math.min(W - 1, cx + R); x++) {
      var a = INK.arr[y * W + x], d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy); if (a >= 0 && d2 < bd) { bd = d2; best = a; }
    }
    if (best < 0 && INK.D) { var dc = INK.D[clamp(cy, 0, H - 1) * W + clamp(cx, 0, W - 1)]; if (dc >= 0) best = dc; }   // no ink at the part: when the front passes its place
    INK.parts[c.id] = { c: c, at: best >= 0 ? Math.min(best, INK.maxT) : INK.D ? cx / W * INK.maxT : cx, shown: false };   // no ink anywhere near: by its place, left to right
  }
  function inkTags() {
    var list = []; Object.keys(INK.parts).forEach(function (id) { var p = INK.parts[id]; if (p.shown && realPart(p.c)) list.push(p.c); });
    setTags(list, INK.shot);
  }
  function inkTick(ts) {
    if (!INK.on) { if (INK.fade > 0) INK.fade = Math.max(0, INK.fade - 0.04); return; }
    var dt = Math.min(1000, ts - INK.last); INK.last = ts;   // wall time, so a slow frame does not slow the line
    INK.t += dt / 1000 * INK.speed;
    var d = INK.img.data, W = INK.W, sx = 0, sy = 0, sn = 0;
    while (INK.next < INK.n && INK.arr[INK.order[INK.next]] <= INK.t) {
      var p = INK.order[INK.next++], o = p * 4;
      d[o] = 196; d[o + 1] = 140; d[o + 2] = 92; d[o + 3] = 255;
    }
    // the tip the camera follows: of the line's current ends, the one nearest the last tip (so it does not jump about)
    var best = null, bd = 1e9, h0 = INK.head;
    for (var i = INK.next - 1; i >= 0 && INK.arr[INK.order[i]] > INK.t - 6; i--) {
      var pp = INK.order[i], hx = pp % W, hy = (pp / W) | 0, dd = h0 ? (hx - h0[0]) * (hx - h0[0]) + (hy - h0[1]) * (hy - h0[1]) : -hx;
      if (dd < bd) { bd = dd; best = [hx, hy]; }
    }
    if (best) INK.head = best;
    INK.ctx.putImageData(INK.img, 0, 0);
    var reached = [];
    Object.keys(INK.parts).forEach(function (id) { var p = INK.parts[id]; if (!p.shown && INK.t >= p.at) { p.shown = true; reached.push(id); } });
    if (reached.length) {
      inkTags();
      if (REVEAL) {   // the same parts appear on the schematic, carried over from their boxes
        var fresh = {}; reached.forEach(function (id) { REVEAL.ids[id] = true; fresh[id] = true; });
        revealApply(fresh);
        reached.forEach(function (id) { if (realPart(INK.parts[id].c)) fly(id); });
      }
    }
    if (INK.next >= INK.n && !INK.doneAt) INK.doneAt = ts;
    inkCheck();
  }
  // The trace is done when the line has covered every confirmed wire and every part it named has its box.
  function inkFinish() {
    if (!INK.on) return Promise.resolve();
    return new Promise(function (res) { INK.waiters.push(res); inkCheck(); });
  }
  function inkCheck() {
    if (!INK.waiters.length) return;
    var pending = INK.on && (INK.next < INK.n || Object.keys(INK.parts).some(function (id) { return !INK.parts[id].shown; }));
    if (pending) return;
    var w = INK.waiters; INK.waiters = [];
    setTimeout(function () { w.forEach(function (f) { f(); }); }, 1600);   // a moment to read the last boxes
  }
  // Every part the trace knows gets its box now (frozen mid-trace, or a part the line never reached).
  function inkShowAll() {
    if (!INK.shot || PHASE.now !== 'trace') return;   // never the leftovers of an earlier trace
    var any = false; Object.keys(INK.parts).forEach(function (id) { if (!INK.parts[id].shown) { INK.parts[id].shown = true; any = true; } });
    if (any) inkTags();
  }
  function inkStop(keep) {
    INK.on = false; INK.head = null; if (!keep) INK.fade = 1;
    var w = INK.waiters; INK.waiters = []; w.forEach(function (f) { f(); });
  }
  function drawInk(ctx, m, dpr) {
    ctx.save();
    ctx.globalAlpha = INK.on ? 1 : INK.fade;
    ctx.imageSmoothingEnabled = true;
    ctx.shadowColor = 'rgba(147,168,255,.9)'; ctx.shadowBlur = 6 * dpr;
    ctx.drawImage(INK.cv, m.ox, m.oy, m.dw, m.dh);
    ctx.shadowBlur = 0; ctx.drawImage(INK.cv, m.ox, m.oy, m.dw, m.dh);
    if (INK.on && INK.head) {   // the tip
      var x = m.ox + (INK.head[0] + .5) / INK.W * m.dw, y = m.oy + (INK.head[1] + .5) / INK.H * m.dh;
      ctx.shadowColor = 'rgba(228,233,228,1)'; ctx.shadowBlur = 12 * dpr;
      ctx.beginPath(); ctx.arc(x, y, 3.5 * dpr, 0, Math.PI * 2); ctx.fillStyle = '#E4E9E4'; ctx.fill();
    }
    ctx.restore();
  }

  // ---------- the schematic while the line traces: only what the line has reached is shown
  var REVEAL = null;   // { ids: { id: true } } during the trace
  function wireEnd(pin, split) { var e = (split || Schematic.endSplitter(comps()))(pin); return e ? e.id : ''; }   // the part a wire end names (#292)
  function revealApply(fresh) {
    if (!REVEAL) return;
    var ws = wires(), split = Schematic.endSplitter(comps());
    $$('g.comp, g.lbl', els.paper).forEach(function (g) {
      var id = g.getAttribute('data-id'), on = !!REVEAL.ids[id];
      g.classList.toggle('wait', !on); if (on && fresh && fresh[id]) g.classList.add('pop');
    });
    $$('circle', els.paper).forEach(function (dot) { if (!dot.closest('g.comp, g.lbl, g.free, g.pins')) dot.classList.add('wait'); });   // the joints come in at the end
    $$('polyline.wire, polyline.wire-hit', els.paper).forEach(function (pl) {
      var w = ws[Number(pl.getAttribute('data-w'))], on = !!w && !!REVEAL.ids[wireEnd(w.from, split)] && !!REVEAL.ids[wireEnd(w.to, split)];
      if (on && pl.classList.contains('wait')) pl.classList.add('pop');
      pl.classList.toggle('wait', !on);
    });
  }
  function revealEnd() {   // whatever the line did not reach (a part out of view) comes in at the end, with the joints
    if (!REVEAL) return;
    REVEAL = null;
    $$('.wait', els.paper).forEach(function (el) { el.classList.remove('wait'); el.classList.add('pop'); });
    els.paper.classList.remove('tracing');
  }

  // The camera eases to the live read's view while it runs, and back once it is done.
  var FOL = { s: 1, x: 0, y: 0 };
  function follow() {
    var box = els.viewfinder.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    var v = LIVE.on && box.width ? liveView(box, TR.map, dpr) : null, ts = v ? v.s : 1, tx = v ? v.x : 0, ty = v ? v.y : 0;
    var k = 0.06;
    FOL.s += (ts - FOL.s) * k; FOL.x += (tx - FOL.x) * k; FOL.y += (ty - FOL.y) * k;
    if (Math.abs(FOL.s - 1) < 0.002 && Math.abs(FOL.x) < 0.3 && Math.abs(FOL.y) < 0.3 && !v) { FOL.s = 1; FOL.x = 0; FOL.y = 0; }
    var t = FOL.s === 1 && !FOL.x && !FOL.y ? '' : 'translate(' + FOL.x.toFixed(1) + 'px,' + FOL.y.toFixed(1) + 'px) scale(' + FOL.s.toFixed(4) + ')';
    [els.frame, els.overlay, els.tags].forEach(function (el) { if (el.style.transform !== t) el.style.transform = t; });
  }

  // ---------- the carry line: from a part's reticle in the camera to its symbol in the schematic
  var FLY = { ctx: null, items: [], raf: 0, W: 0, H: 0 };
  function fly(id) {
    var tag = null, g = null;
    $$('.tag', els.tags).forEach(function (t) { if (t.getAttribute('data-id') === id) tag = t; });
    $$('g.comp', els.paper).forEach(function (n) { if (n.getAttribute('data-id') === id) g = n; });
    if (!tag || !g || tag.style.display === 'none') return;
    var a = tag.getBoundingClientRect(), b = g.getBoundingClientRect(); if (!b.width && !b.height) return;
    FLY.items.push({ x0: a.left, y0: a.top, x1: b.left + b.width / 2, y1: b.top + b.height / 2, t0: performance.now() });
    if (!FLY.raf) FLY.raf = requestAnimationFrame(flyLoop);
  }
  function flyLoop(ts) {
    var cv = els.fly, dpr = Math.min(2, window.devicePixelRatio || 1), W = window.innerWidth, H = window.innerHeight;
    if (FLY.W !== W || FLY.H !== H) { FLY.W = W; FLY.H = H; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); FLY.ctx = null; }
    var ctx = FLY.ctx || (FLY.ctx = cv.getContext('2d'));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    var GO = 480, END = 1150, glow = themeRgb('--glow-rgb', '147,168,255');   // the theme's accent glow (style.css)
    FLY.items = FLY.items.filter(function (it) { return ts - it.t0 < END; });
    FLY.items.forEach(function (it) {
      var age = Math.max(0, ts - it.t0), k = clamp(age / GO, 0, 1), e = 1 - Math.pow(1 - k, 3), fade = age < GO ? 1 : 1 - (age - GO) / (END - GO);
      var mx = (it.x0 + it.x1) / 2, my = Math.min(it.y0, it.y1) - 70;   // an arc over the gap between the two panels
      var pt = function (t) { var u = 1 - t; return [u * u * it.x0 + 2 * u * t * mx + t * t * it.x1, u * u * it.y0 + 2 * u * t * my + t * t * it.y1]; };
      ctx.beginPath();
      for (var i = 0; i <= 28; i++) { var p = pt(e * i / 28); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }
      ctx.strokeStyle = 'rgba(' + glow + ',' + (0.85 * fade).toFixed(3) + ')'; ctx.lineWidth = 1.5; ctx.stroke();
      var h = pt(e);
      ctx.save(); ctx.shadowColor = 'rgb(' + glow + ')'; ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.arc(h[0], h[1], 3.2, 0, Math.PI * 2); ctx.fillStyle = 'rgba(228,233,228,' + fade.toFixed(3) + ')'; ctx.fill(); ctx.restore();
      if (k >= 1) { var r = 6 + 22 * (age - GO) / (END - GO); ctx.beginPath(); ctx.arc(it.x1, it.y1, r, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(' + glow + ',' + (0.8 * fade).toFixed(3) + ')'; ctx.lineWidth = 1.5; ctx.stroke(); }
    });
    FLY.raf = FLY.items.length ? requestAnimationFrame(flyLoop) : 0;
    if (!FLY.raf) ctx.clearRect(0, 0, W, H);
  }

  // ---------- the layout: while a drawing is scanned the camera takes most of the window; once it is read, the schematic
  var PHASE = { now: '', movedAt: 0 };
  function setPhase(p) {
    if (PHASE.now === p) return;
    var prev = PHASE.now;
    PHASE.now = p; PHASE.movedAt = 0;
    var m = document.querySelector('main');
    m.classList.toggle('after-trace', p === 'locked' && prev === 'trace');   // the schematic is already in: it does not slide in again
    els.recentStartBtn.hidden = p !== 'scan';   // the result panel's Recent takes over once it shows
    els.barTools.hidden = p === 'scan';   // the command bar's tools belong to the result: hidden with it (#314)
    m.classList.add('phased'); m.classList.toggle('phase-scan', p === 'scan'); m.classList.toggle('phase-locked', p === 'locked'); m.classList.toggle('phase-trace', p === 'trace');
    renderBadge(); renderCam(); renderWebStart();
    var t0 = performance.now();   // the picture, the reticles and the setup outline follow the panels as they resize
    (function follow() { positionTags(); if (SETUP.open) renderSetup(CAM.status); if (performance.now() - t0 < 800) requestAnimationFrame(follow); })();
  }
  function renderBadge() {
    // Only during the careful first read: a quiet line saying what the model is doing, while the camera stays clean.
    var inc = state.incoming, reading = (PHASE.now === 'scan' && !!(inc && inc.careful)) || (PHASE.now === 'trace' && !!REVEAL);
    var gate = PHASE.now === 'scan' && !reading && !HOME.open && !HOME.wait && !SETUP.open && !!state.frames && state.source === 'camera';
    var show = ((reading && !LIVE.on && !LIVE.fade) || gate) && els.readCard.hidden;   // while the live read runs, its card says it all
    els.phaseBadge.hidden = !show; if (!show) return;
    var t;
    if (!reading) t = state.hold ? 'Got it' : GATE.ok ? 'Hold still · ' + Math.max(1, Math.ceil(GATE.left / 1000)) : (GATE.msg || 'Looking for a circuit');
    else t = REVEAL ? 'Tracing' : 'Reading…';
    if (els.phaseBadge.textContent !== t) els.phaseBadge.textContent = t;
  }

  var HUD = { stale: false, tick: 0, l1: '', l2: '', l3: '', cls: '' };
  function modelName() {
    var m = state.model || '', fam = /opus/i.test(m) ? 'Opus' : /sonnet/i.test(m) ? 'Sonnet' : /haiku/i.test(m) ? 'Haiku' : m, v = m.match(/(\d+)-(\d+)/);
    return fam ? fam + (v ? ' ' + v[1] + '.' + v[2] : '') : '';
  }
  function fmtK(n) { return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n); }
  function setHud(mode, info, cls, bar) {
    if (HUD.l1 !== mode) { HUD.l1 = mode; els.hudMode.textContent = mode; }
    if (HUD.l2 !== info) { HUD.l2 = info; els.hudInfo.innerHTML = info; }
    if (HUD.cls !== cls) { HUD.cls = cls; els.hudStatus.className = 'hud hud-status ' + cls; }
    els.hudBar.style.width = (bar == null ? 0 : Math.round(bar * 100)) + '%';
  }
  function renderHud(ts) {
    if (!state.frames) { els.hudStatus.hidden = true; return; }
    els.hudStatus.hidden = false;
    ts = ts || performance.now();
    var have = comps().filter(function (c) { return !isNet(c); }).length, inc = state.incoming;
    var conf = state.confidence ? ' · conf <b>' + Math.round(state.confidence * 100) + '%</b>' : '';
    if (state.busy) {
      var k = inc ? inc.components.filter(function (c) { return !isNet(c); }).length : 0, w = inc ? inc.wires.length : 0, sec = (ts - TR.busySince) / 1000;
      var p = Math.max(Math.min(.96, sec / 11), k ? .3 + .6 * k / (k + 2) : 0);   // the bar: elapsed time, pulled ahead by parts arriving
      setHud(inc && inc.chat ? (k ? 'Applying' : 'Thinking') : 'Analyzing', (k ? '<b>' + k + '</b> parts · <b>' + w + '</b> wires' : inc && inc.chat ? 'answering' : 'reading the drawing') + ' · ' + sec.toFixed(1) + ' s', 'busy', p);
    } else if (state.frozen) setHud(state.describing ? 'Writing' : 'Frozen', (state.describing ? 'notes · ' : 'edit mode · ') + '<b>' + have + '</b> parts · <b>' + wires().length + '</b> wires' + conf, state.describing ? 'frozen busy' : 'frozen');
    else if (HUD.stale) setHud('Tracking', 'hold the page still', 'stale');
    else if (have) setHud('Locked', '<b>' + have + '</b> parts · <b>' + wires().length + '</b> wires · ' + modelName() + (state.readMs ? ' ' + (state.readMs / 1000).toFixed(1) + ' s' : '') + conf, 'locked');
    else setHud(state.live ? 'Standby' : 'Paused', state.live ? 'watching for a drawing' : 'live reading off', '');
  }
  function hudTick(ts) {
    if (state.busy || els.hudStatus.hidden) renderHud(ts);
    var tr = TR.tracer, f = TR.feat;
    var l3 = (tr && tr.count ? 'ink <b>' + fmtK(tr.count) + '</b> px · <b>' + (f ? f.junctions : 0) + '</b> nodes · <b>' + (f ? f.ends : 0) + '</b> ends · ' + tr.W + '×' + tr.H : 'no ink in view') + camHud();
    if (HUD.l3 !== l3) { HUD.l3 = l3; els.hudStats.innerHTML = l3; }
    var now = Date.now();
    $$('.ln', els.hudLog).forEach(function (ln) { var age = now - Number(ln.getAttribute('data-t')); if (age > 14000) ln.remove(); else if (age > 6000) ln.classList.add('old'); });
  }
  function hudLog(html, cls) {
    var ln = document.createElement('div');
    ln.className = 'ln' + (cls ? ' ' + cls : ''); ln.innerHTML = html; ln.setAttribute('data-t', String(Date.now()));
    els.hudLog.appendChild(ln);
    while (els.hudLog.children.length > 3) els.hudLog.firstChild.remove();
  }

  // ---------- the gate: before the first read of a drawing, the whole circuit must be in view, big enough, and hold
  // still for 2 s. A faint box marks the circuit (its wires and symbols, not the writing around it). Only the page
  // really moving starts the 2 s over: a nudge of a few millimetres, a hand's shadow, a change of light, a blurred
  // frame or a flicker in the picture does not. Then the box flashes once, softly, the picture is held (frames stop),
  // and the read and the line both work on that held picture, never outside the box.
  //   Movement is judged from where the drawn lines are, never from brightness. The lines are kept on a coarse grid,
  // and these numbers come out of it:
  //   `settled`  how much of the circuit's ink in this look has been where it is for about a second;
  //   `cov`      how much of the circuit, as it lay when the 2 s began, still has ink there (give or take 3% of the
  //              frame). Low when the page has gone somewhere else, but also when a deep shadow hides part of it;
  //   `out`      how much ink lies where there was none when the 2 s began. Low while the page stays put, whatever
  //              the light does.
  // The page has moved when ink is missing where it was AND has turned up where it was not.
  var GATE = { box: null, hist: [], anchor: null, since: 0, ok: false, msg: '', left: 0, held: null, shown: null, flashAt: 0, blocked: null,
               bad: 0, moves: 0, dim: 0, rough: [], unset: 0, wait: 0, over: 0, settled: 0, cov: 0, out: 0, calm: false, seq: 0, frames: 0, lookAt: 0,
               looks: 0, holds: 0, lines: 0, edges: 0, fewLines: 0, churn: 0, resets: { moved: 0, changed: 0, bad: 0, gap: 0 },   // counted for checks
               GW: 0, GH: 0, bits: null, cur: null, now: null, now2: null, stable: null, lab: null, member: null, seen: null };
  var GATE_MS = 2000, CELL = 6, SETTLED = 0.65;
  // Cells grown by one in every direction.
  function growCells(from, to) {
    var GW = GATE.GW, GH = GATE.GH;
    for (var gy = 0; gy < GH; gy++) for (var gx = 0; gx < GW; gx++) {
      if (!from[gy * GW + gx]) continue;
      for (var ey = -1; ey <= 1; ey++) for (var ex = -1; ex <= 1; ex++) { var hx = gx + ex, hy = gy + ey; if (hx >= 0 && hy >= 0 && hx < GW && hy < GH) to[hy * GW + hx] = 1; }
    }
    return to;
  }
  // A drawn line is darker than the paper on both of its sides. The edge of a shadow, of a hand or of the page is
  // dark on one side only: the tracer follows it like ink, but it is not part of any drawing. `g` is the tracer's
  // grey picture; the two sides are looked at a little way off (about 0.7% and 1.3% of the frame) in four directions.
  function grayAt(g, W, H, x, y) { return g[(y < 0 ? 0 : y >= H ? H - 1 : y) * W + (x < 0 ? 0 : x >= W ? W - 1 : x)]; }
  function drawnLine(g, W, H, x, y, d1, d2) {
    var c = 255, v, xx, yy;
    for (yy = y - 1; yy <= y + 1; yy++) { if (yy < 0 || yy >= H) continue; for (xx = x - 1; xx <= x + 1; xx++) { if (xx < 0 || xx >= W) continue; v = g[yy * W + xx]; if (v < c) c = v; } }
    for (var k = 0; k < 4; k++) {
      var dx = k === 1 ? 0 : 1, dy = k === 0 ? 0 : k === 3 ? -1 : 1, n1 = k < 2 ? d1 : Math.max(1, Math.round(d1 / 1.5)), n2 = k < 2 ? d2 : Math.max(2, Math.round(d2 / 1.5));
      var a = Math.max(grayAt(g, W, H, x + n1 * dx, y + n1 * dy), grayAt(g, W, H, x + n2 * dx, y + n2 * dy)) - c;
      var b = Math.max(grayAt(g, W, H, x - n1 * dx, y - n1 * dy), grayAt(g, W, H, x - n2 * dx, y - n2 * dy)) - c;
      var lo = a < b ? a : b, hi = a < b ? b : a;
      if (lo >= 10 && lo >= 0.4 * hi) return true;   // both sides clearly lighter, and neither by far less than the other
    }
    return false;
  }
  // The drawing's ink on a coarse grid (6 tracer pixels to a cell, each inked cell grown by one), kept only where it
  // has been for 3 of the last 4 looks. A nudge of a few pixels lands in the same cells; a passing hand or a frame of
  // noise never stays long enough to count. Three kinds of stroke the tracer follows never go on the grid:
  //   - edges (see drawnLine): a shadow lying across the page, a hand, the page's own edge. Each pixel is judged with
  //     its neighbours on the stroke (most of those within two pixels must agree), so one odd pixel changes nothing;
  //   - specks (under 10 pixels);
  //   - lines that only run along the frame's border (every pixel within 3% of it).
  function stableInk(tr) {
    var W = tr.W, H = tr.H, GW = Math.ceil(W / CELL), GH = Math.ceil(H / CELL), n = GW * GH, sk = tr.skel, g = tr.gray, N = W * H;
    if (GATE.GW !== GW || GATE.GH !== GH || !GATE.pq || GATE.pq.length !== N) {
      GATE.GW = GW; GATE.GH = GH; GATE.anchor = null; GATE.hist = [];
      ['bits', 'cur', 'now', 'now2', 'stable', 'member', 'seen'].forEach(function (k) { GATE[k] = new Uint8Array(n); });
      GATE.lab = new Int32Array(n); GATE.pq = new Int32Array(N); GATE.pseen = new Uint8Array(N); GATE.praw = new Uint8Array(N); GATE.pline = new Uint8Array(N);
    }
    var cur = GATE.cur, now = GATE.now, now2 = GATE.now2, bits = GATE.bits, st = GATE.stable, q = GATE.pq, seen = GATE.pseen, raw = GATE.praw, line = GATE.pline;
    var B = Math.round(W * 0.03), d1 = Math.max(2, Math.round(W / 150)), d2 = Math.max(4, Math.round(W / 75)), i, x, y, dx, dy, nx, ny, k;
    cur.fill(0); now.fill(0); now2.fill(0); seen.fill(0);
    for (i = 0; i < N; i++) raw[i] = sk[i] && drawnLine(g, W, H, i % W, (i / W) | 0, d1, d2) ? 1 : 0;
    var edges = 0, lines = 0;
    for (i = 0; i < N; i++) {
      line[i] = 0; if (!sk[i]) continue;
      x = i % W; y = (i / W) | 0; var all = 0, yes = 0;
      for (dy = -2; dy <= 2; dy++) { ny = y + dy; if (ny < 0 || ny >= H) continue; for (dx = -2; dx <= 2; dx++) { nx = x + dx; if (nx < 0 || nx >= W) continue; k = ny * W + nx; if (sk[k]) { all++; yes += raw[k]; } } }
      if (yes * 2 >= all) { line[i] = 1; lines++; } else edges++;
    }
    GATE.lines = lines; GATE.edges = edges;
    // Should the test ever call most of the ink "edges" for 2 s on end (a picture it does not suit), it is set aside:
    // every stroke counts again, as it did before there was a test.
    GATE.fewLines = lines + edges >= 200 && lines * 4 < lines + edges ? GATE.fewLines + 1 : 0;
    if (GATE.fewLines >= 8) for (i = 0; i < N; i++) line[i] = sk[i];
    for (i = 0; i < N; i++) {
      if (!line[i] || seen[i]) continue;
      var h = 0, t = 0, inner = false; q[t++] = i; seen[i] = 1;
      while (h < t) {
        var p = q[h++]; x = p % W; y = (p / W) | 0;
        if (x >= B && y >= B && x < W - B && y < H - B) inner = true;
        for (dy = -1; dy <= 1; dy++) for (dx = -1; dx <= 1; dx++) {
          nx = x + dx; ny = y + dy; if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          k = ny * W + nx; if (line[k] && !seen[k]) { seen[k] = 1; q[t++] = k; }
        }
      }
      if (t < 10 || !inner) continue;
      for (var j = 0; j < t; j++) { var pj = q[j]; cur[(((pj / W) | 0) / CELL | 0) * GW + ((pj % W) / CELL | 0)] = 1; }
    }
    growCells(cur, now); growCells(now, now2);
    for (var c = 0; c < n; c++) { var bb = bits[c] = ((bits[c] << 1) | now[c]) & 15; st[c] = (bb & 1) + ((bb >> 1) & 1) + ((bb >> 2) & 1) + ((bb >> 3) & 1) >= 3 ? 1 : 0; }
  }
  // The circuit's box, in fractions of the frame: the largest connected piece of settled ink, plus every piece whose
  // box touches what has been gathered so far. Words written apart from the drawing stay outside. `running`: once the
  // 2 s are under way, "whole" and "big enough" are judged a little more loosely, so a circuit right at the limit does
  // not flip between counting and complaining.
  function circuitBox(tr, running) {
    stableInk(tr);
    var W = tr.W, H = tr.H, GW = GATE.GW, GH = GATE.GH, n = GW * GH, st = GATE.stable, lab = GATE.lab, mem = GATE.member, q = new Int32Array(n), list = [], big = null;
    lab.fill(0); mem.fill(0);
    for (var i = 0; i < n; i++) {
      if (!st[i] || lab[i]) continue;
      var id = list.length + 1, h = 0, t = 0, x0 = GW, y0 = GH, x1 = 0, y1 = 0; q[t++] = i; lab[i] = id;
      while (h < t) {
        var p = q[h++], x = p % GW, y = (p / GW) | 0;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var nx = x + dx, ny = y + dy; if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
          var k = ny * GW + nx; if (st[k] && !lab[k]) { lab[k] = id; q[t++] = k; }
        }
      }
      var c = { id: id, n: t, x0: x0, y0: y0, x1: x1, y1: y1, d: Math.hypot(x1 - x0, y1 - y0), inn: false };
      list.push(c); if (t >= 12 && (!big || c.d > big.d)) big = c;   // under 12 cells: a speck
    }
    if (!big || big.d * CELL < W * 0.15 + 2 * CELL) return null;
    var u = { x0: big.x0, y0: big.y0, x1: big.x1, y1: big.y1 }, grew = true; big.inn = true;
    for (var pass = 0; pass < 4 && grew; pass++) {
      grew = false;
      list.forEach(function (c) {
        if (c.inn || c.n < 12 || c.x1 < u.x0 || c.x0 > u.x1 || c.y1 < u.y0 || c.y0 > u.y1) return;
        c.inn = true; grew = true;
        u.x0 = Math.min(u.x0, c.x0); u.y0 = Math.min(u.y0, c.y0); u.x1 = Math.max(u.x1, c.x1); u.y1 = Math.max(u.y1, c.y1);
      });
    }
    for (var j = 0; j < n; j++) { var lj = lab[j]; if (lj && list[lj - 1].inn) mem[j] = 1; }
    // the ink itself inside those pieces, to the pixel
    var ln = GATE.pline, px0 = W, py0 = H, px1 = -1, py1 = -1;
    for (var yy = 0; yy < H; yy++) {
      var row = ((yy / CELL) | 0) * GW, o = yy * W;
      for (var xx = 0; xx < W; xx++) {
        var cell = row + ((xx / CELL) | 0); if (!ln[o + xx] || !mem[cell] || !GATE.cur[cell]) continue;
        if (xx < px0) px0 = xx; if (xx > px1) px1 = xx; if (yy < py0) py0 = yy; if (yy > py1) py1 = yy;
      }
    }
    if (px1 < 0) { px0 = (u.x0 + 1) * CELL; py0 = (u.y0 + 1) * CELL; px1 = u.x1 * CELL; py1 = u.y1 * CELL; }   // none of it in this frame
    // settled: of all the ink that hangs together with the circuit in this frame, the share that has been where it is
    // for about a second. While the page slides, the lines across the slide are never settled, however long it lasts.
    var cur = GATE.cur, nowc = GATE.now, seen = GATE.seen, tot = 0, hit = 0, qh = 0, qt = 0;
    seen.fill(0);
    for (var m = 0; m < n; m++) if (mem[m] && nowc[m]) { seen[m] = 1; q[qt++] = m; }
    while (qh < qt) {
      var g = q[qh++], gx = g % GW, gy = (g / GW) | 0;
      if (cur[g]) { tot++; if (st[g]) hit++; }
      for (var ey = -1; ey <= 1; ey++) for (var ex = -1; ex <= 1; ex++) {
        var hx = gx + ex, hy = gy + ey; if ((!ex && !ey) || hx < 0 || hy < 0 || hx >= GW || hy >= GH) continue;
        var kk = hy * GW + hx; if (nowc[kk] && !seen[kk]) { seen[kk] = 1; q[qt++] = kk; }
      }
    }
    var e = W * (running ? 0.004 : 0.012), pad = W * 0.03, area = running ? 0.08 : 0.1, side = running ? 0.36 : 0.4;
    var v = shownPart();   // the camera crops the picture to fill its window: cut off is judged on what is shown
    var cut = { l: px0 < v.x0 * W + e, t: py0 < v.y0 * H + e, r: px1 > v.x1 * W - 1 - e, b: py1 > v.y1 * H - 1 - e };
    return {
      settled: tot >= 8 ? hit / tot : 0,
      edge: cut.l || cut.t || cut.r || cut.b, cut: cut,
      small: (px1 - px0) * (py1 - py0) < W * H * area && Math.max((px1 - px0) / W, (py1 - py0) / H) < side,
      box: { x0: Math.max(0, px0 - pad) / W, y0: Math.max(0, py0 - pad) / H, x1: Math.min(W, px1 + pad) / W, y1: Math.min(H, py1 + pad) / H }
    };
  }
  // How much of a remembered set of cells has ink in this frame within two cells (about 3% of the frame).
  function coverOf(cells) {
    var now2 = GATE.now2, t = 0, h = 0;
    for (var i = 0; i < cells.length; i++) if (cells[i]) { t++; if (now2[i]) h++; }
    return t ? h / t : 0;
  }
  // The middle value of each edge over the last few boxes: one look's flicker does not move it.
  function medianBox(list) {
    var out = {};
    ['x0', 'y0', 'x1', 'y1'].forEach(function (k) { var v = list.map(function (b) { return b[k]; }).sort(function (p, q) { return p - q; }); out[k] = v[v.length >> 1]; });
    return out;
  }
  // For the held picture the box errs on the generous side: each edge as far out as at least two of the last looks
  // had it, so a part of the circuit that happened to be missing from most of them is not cut off.
  function wideBox(list) {
    if (list.length < 3) return list.length ? medianBox(list) : null;
    var pick = function (k, far) { var v = list.map(function (b) { return b[k]; }).sort(function (p, q) { return p - q; }); return far ? v[v.length - 2] : v[1]; };
    return { x0: pick('x0', false), y0: pick('y0', false), x1: pick('x1', true), y1: pick('y1', true) };
  }
  // The box is somewhere else, or another size: shifted by more than 4.5% of the frame, or grown or shrunk by more
  // than 15% (the drawing has been added to, or something else has joined it).
  function boxMoved(a, b) {
    var aw = a.x1 - a.x0, ah = a.y1 - a.y0;
    return Math.abs((a.x0 + a.x1) - (b.x0 + b.x1)) / 2 > 0.045 || Math.abs((a.y0 + a.y1) - (b.y0 + b.y1)) / 2 > 0.045 ||
           Math.abs((b.x1 - b.x0) - aw) > 0.15 * aw || Math.abs((b.y1 - b.y0) - ah) > 0.15 * ah;
  }
  // Where things lie at the moment the 2 s begin: the circuit's own cells, and every place there is ink now or has
  // been settled ink (so that ink turning up somewhere new can be told later; not every place of the last second,
  // or a page sliding to and fro would have "been" everywhere). `loose`: begun on a picture that never quite
  // settled. `patient`: the 2 s have twice started over with nothing having moved (a picture whose ink comes and
  // goes): this time they run through.
  function anchorNow(box, loose) {
    var n = GATE.GW * GATE.GH, st = GATE.stable, now = GATE.now, cur = GATE.cur, was = new Uint8Array(n), ink = 0;
    for (var i = 0; i < n; i++) { if (st[i] || now[i]) was[i] = 1; if (cur[i]) ink++; }
    return { box: box, cells: new Uint8Array(GATE.member), near: growCells(was, new Uint8Array(n)), ink: Math.max(8, ink), n: 0, loose: !!loose, patient: GATE.churn >= 2 };
  }
  // How much ink lies where there was none when the 2 s began, against all the ink there was then.
  function freshOf(A) {
    var cur = GATE.cur, near = A.near, f = 0;
    for (var i = 0; i < cur.length; i++) if (cur[i] && !near[i]) f++;
    return f / A.ink;
  }
  function gateRestart(why, now) {
    GATE.resets[why]++; GATE.churn = why === 'changed' ? GATE.churn + 1 : 0;
    GATE.anchor = null; GATE.since = now; GATE.moves = 0; GATE.dim = 0; GATE.rough = []; GATE.wait = 0;
  }
  function gateTick(now) {
    if (state.busy || state.hold || SETUP.open) return;
    // Only a new look counts: a new frame from the camera, traced since the last look. When the picture stalls (the
    // window is covered, the camera hiccups), the same frame seen again says nothing about the page, so it is not
    // looked at twice: the 2 s need at least 5 looks, and they start over if the picture was gone for over 2.5 s.
    if (TR.seq === GATE.seq || state.frames === GATE.frames) return;
    if (GATE.anchor && now - GATE.lookAt > 2500) gateRestart('gap', now);
    GATE.seq = TR.seq; GATE.frames = state.frames; GATE.lookAt = now; GATE.looks++;
    var c = TR.tracer ? circuitBox(TR.tracer, !!GATE.anchor) : null;
    var why = !c ? 'Looking for a circuit' : c.edge ? nudgeWhy(c.cut) : c.small ? 'Move closer · the circuit is small' : '';
    var settled = !!c && !why && c.settled >= SETTLED;   // a good look with nothing moving
    GATE.settled = c ? c.settled : 0;
    GATE.unset = settled ? 0 : GATE.unset + 1;
    // The box is the middle of the last few settled looks (of any good look, once a picture has shown it never settles).
    if (settled || (c && !why && (GATE.wait >= 8 || (GATE.anchor && GATE.anchor.loose)))) { GATE.hist.push(c.box); if (GATE.hist.length > 5) GATE.hist.shift(); }
    else if (GATE.unset >= 3 && !GATE.anchor) GATE.hist = [];   // moving: no box until it settles again
    var box = GATE.hist.length ? medianBox(GATE.hist) : c && !why ? c.box : null;   // a box at once, steadier once settled
    if (!why && GATE.blocked) { if (!box || !boxMoved(GATE.blocked, box)) why = 'No circuit read here · move the page'; else GATE.blocked = null; }
    // A problem has to last a second before it is said, or before it starts the 2 s over: a bad look or two (a
    // shadow passing over, a blurred frame) is not one.
    GATE.bad = why ? GATE.bad + 1 : 0;
    if (why && (GATE.bad >= 4 || !GATE.anchor)) {
      if (GATE.anchor) GATE.resets.bad++;
      GATE.churn = 0;
      GATE.anchor = null; GATE.moves = 0; GATE.rough = []; GATE.calm = false; GATE.wait = 0; if (!c || c.edge || c.small) GATE.hist = [];
      GATE.box = c ? c.box : null; GATE.ok = false; GATE.msg = why; GATE.left = GATE_MS; renderBadge(); return;
    }
    var A = GATE.anchor, rough = false, seen = true;
    if (!A) {
      // The 2 s begin on a settled look. (After 2 s of good looks that never quite settle, a picture that flickers by
      // itself, they begin anyway: a page that really moves is caught by `cov` and `out` all the same.)
      GATE.since = now; GATE.moves = 0; GATE.dim = 0; GATE.rough = []; GATE.cov = 1; GATE.out = 0; GATE.over = 0;
      GATE.wait++;
      if (box && (settled || GATE.wait >= 8)) { A = GATE.anchor = anchorNow(box, !settled); GATE.wait = 0; }
    } else {
      A.n++;
      GATE.cov = coverOf(A.cells); GATE.out = freshOf(A);
      // Moved: ink missing where the circuit was AND ink where there was none. One or two such looks are let pass;
      // three within 2 s start the 2 s over.
      rough = GATE.cov < 0.75 && GATE.out > 0.12;
      GATE.rough.push(rough ? 1 : 0); if (GATE.rough.length > 8) GATE.rough.shift();
      // Not moved, but part of the circuit cannot be seen just now (a deep shadow over it, a blurred frame): the 2 s
      // go on and the picture waits for the whole circuit to be back; only after 4 s of that do they start over, on
      // the circuit as it is then. Its box another shape for 1.5 s (something was added, or uncovered): they start
      // over too. After two such fresh starts in a row the next 2 s are `patient`: they run through whatever the
      // ink does, and if the whole circuit is not back 2 s after them the picture is taken as it is.
      seen = GATE.cov >= 0.75;
      GATE.dim = !rough && !seen ? GATE.dim + 1 : 0;
      GATE.moves = !rough && !!box && boxMoved(A.box, box) ? GATE.moves + 1 : 0;
      if (GATE.rough.reduce(function (p, v) { return p + v; }, 0) >= 3) { gateRestart('moved', now); GATE.hist = []; box = null; }
      else if (!A.patient && (GATE.moves >= 6 || GATE.dim >= 16)) { gateRestart('changed', now); GATE.hist = GATE.hist.slice(-2); }
      // Ink that settles in while the circuit is plainly in place (a shadow lifting off part of the page) belongs to
      // the picture as it was: it is not "new" from then on.
      else if (!rough && seen) growCells(GATE.stable, A.near);
      if (A.patient && now - GATE.since > GATE_MS + 2000) seen = true;
      A = GATE.anchor;
    }
    GATE.box = box || (A ? A.box : null);
    GATE.ok = true; GATE.msg = ''; GATE.left = A ? Math.max(0, GATE_MS - (now - GATE.since)) : GATE_MS;
    // The picture is taken on a calm look: nothing moved in this look or the one before, all of the circuit to be
    // seen, its ink settled. If a second passes without one (a picture that never quite settles), on a steady look.
    var steady = !!A && !why && seen && !rough && !GATE.rough[GATE.rough.length - 2];
    GATE.calm = steady && settled;
    if (A && GATE.left <= 0 && A.n >= 5 && state.live && now - LV.failedAt >= 8000) {
      if (GATE.calm || (steady && ++GATE.over >= 4)) { GATE.over = 0; holdAndRead(); }
    }
    renderBadge();
  }
  // Hold the picture (the stacked still when there is one, so the read gets the sharpest copy), flash the box, read.
  function holdAndRead() {
    GATE.churn = 0;
    state.hold = true; GATE.held = wideBox(GATE.hist) || GATE.box; GATE.flashAt = performance.now(); GATE.holds++; renderBadge();
    withStill(function () {
      if (!state.hold) return;
      if (useStill()) renderFrame();
      setTimeout(function () { if (state.hold && PHASE.now === 'scan' && !state.frozen) scan({ live: true, thumb: thumbOf() }); else release(); }, 750);   // after the flash
    });
  }
  function release() { state.hold = false; GATE.held = null; GATE.anchor = null; GATE.wait = 0; GATE.since = Date.now(); renderBadge(); }
  // The faint box around the circuit, on the overlay. It eases to where the circuit is; while the picture is held it
  // is drawn where it was held, and it flashes once when the picture is taken.
  function drawGate(ctx, m, dpr, ts) {
    var b = (PHASE.now === 'scan' || PHASE.now === 'trace') && !HOME.open && !SETUP.open ? (state.hold ? GATE.held : GATE.box) : null;
    if (!b) { GATE.shown = null; return false; }
    var g = GATE.shown;
    if (!g) g = GATE.shown = { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
    else ['x0', 'y0', 'x1', 'y1'].forEach(function (k) { g[k] += (b[k] - g[k]) * 0.45; });
    var x = m.ox + g.x0 * m.dw, y = m.oy + g.y0 * m.dh, w = (g.x1 - g.x0) * m.dw, h = (g.y1 - g.y0) * m.dh;
    var a = state.hold ? (LIVE.on ? 0.3 : 0.45) : GATE.ok ? 0.28 + 0.3 * (1 - GATE.left / GATE_MS) : 0.16;   // firmer as the 2 s pass
    var f = state.hold && GATE.flashAt ? (ts - GATE.flashAt) / 700 : 1, flash = f >= 0 && f < 1 ? Math.sin(Math.PI * f) : 0;
    ctx.save();
    if (flash) { ctx.fillStyle = 'rgba(228,233,228,' + (0.14 * flash).toFixed(3) + ')'; ctx.fillRect(x, y, w, h); }
    ctx.strokeStyle = 'rgba(147,168,255,' + Math.min(1, a * 0.5 + flash * 0.4).toFixed(3) + ')'; ctx.lineWidth = dpr;
    ctx.strokeRect(x + .5, y + .5, w, h);
    var L = Math.min(18 * dpr, w / 4, h / 4);   // corner brackets
    ctx.strokeStyle = 'rgba(147,168,255,' + Math.min(1, a + flash * 0.4).toFixed(3) + ')'; ctx.lineWidth = 2 * dpr; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y + L); ctx.lineTo(x, y); ctx.lineTo(x + L, y);
    ctx.moveTo(x + w - L, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + L);
    ctx.moveTo(x + w, y + h - L); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - L, y + h);
    ctx.moveTo(x + L, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - L);
    ctx.stroke(); ctx.restore();
    return true;
  }

  // ---------- which way to move the page
  // While the circuit runs off the picture or is too small to read, the camera shows which way to move the page: the
  // side that cuts it off glows, and an arrow from the circuit points the way to slide it (away from that side); cut off
  // on two opposite sides, arrows at both point inward (it is too big: zoom out or move back); too small, arrows at its
  // corners point outward (bring it closer). The pill says the same in words. Nothing moves: the cue fades in and out.
  var NUDGE = { msg: '', cut: null, a: 0 };
  // The part of the traced picture the camera window shows (0..1 each way); all of it when nothing is known yet.
  function shownPart() {
    var m = TR.map, cw = els.overlay && els.overlay.width, ch = els.overlay && els.overlay.height;
    if (!m || !cw || !ch || !m.dw || !m.dh) return { x0: 0, y0: 0, x1: 1, y1: 1 };
    return { x0: Math.max(0, -m.ox / m.dw), y0: Math.max(0, -m.oy / m.dh), x1: Math.min(1, (cw - m.ox) / m.dw), y1: Math.min(1, (ch - m.oy) / m.dh) };
  }
  function nudgeWhy(cut) { NUDGE.cut = cut; return (NUDGE.msg = ScanMath.nudgeText(cut)); }   // public/scanmath.js
  function drawNudge(ctx, m, dpr) {
    var scan = PHASE.now === 'scan' && !state.hold && !state.busy && !HOME.open && !SETUP.open && !GATE.ok && !!GATE.box;
    var kind = !scan ? '' : NUDGE.cut && GATE.msg === NUDGE.msg ? 'cut' : /^Move closer/.test(GATE.msg || '') ? 'small' : '';
    if (kind) NUDGE.kind = kind;
    NUDGE.a += ((kind ? 1 : 0) - NUDGE.a) * 0.3;
    if (NUDGE.a < 0.02) { NUDGE.a = 0; return; }
    var a = NUDGE.a, b = GATE.shown || GATE.box; if (!b) { NUDGE.a = 0; return; }
    var X0 = m.ox, Y0 = m.oy, W = m.dw, H = m.dh;
    var bx0 = X0 + b.x0 * W, by0 = Y0 + b.y0 * H, bx1 = X0 + b.x1 * W, by1 = Y0 + b.y1 * H;
    // the picture may be cropped to fill the camera: the cue keeps to the part that is shown
    var vx1 = Math.min(X0 + W, ctx.canvas.width), vy1 = Math.min(Y0 + H, ctx.canvas.height);
    X0 = Math.max(X0, 0); Y0 = Math.max(Y0, 0); W = vx1 - X0; H = vy1 - Y0;
    var amber = function (k) { return 'rgba(240,164,67,' + (k * a).toFixed(3) + ')'; };
    // one chevron arrow from (x, y) along (ux, uy), drawn dark under amber so it reads on paper and on a dark desk
    var arrow = function (x, y, ux, uy, len) {
      var hx = x + ux * len, hy = y + uy * len, hs = Math.min(len * 0.45, 16 * dpr), px = -uy, py = ux;
      [['rgba(24,29,27,' + (0.5 * a).toFixed(3) + ')', 7 * dpr], [amber(0.95), 3.2 * dpr]].forEach(function (st) {
        ctx.strokeStyle = st[0]; ctx.lineWidth = st[1];
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(hx, hy);
        ctx.moveTo(hx - ux * hs + px * hs * 0.75, hy - uy * hs + py * hs * 0.75); ctx.lineTo(hx, hy); ctx.lineTo(hx - ux * hs - px * hs * 0.75, hy - uy * hs - py * hs * 0.75);
        ctx.stroke();
      });
    };
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    var kindNow = NUDGE.kind;
    if (kindNow === 'cut') {
      var cut = NUDGE.cut, g, k = Math.min(W, H) * 0.06;
      // the cutting side glows, fading in toward the middle
      [['l', X0, 0, 1, 0], ['r', X0 + W, 0, -1, 0], ['t', 0, Y0, 0, 1], ['b', 0, Y0 + H, 0, -1]].forEach(function (s) {
        if (!cut[s[0]]) return;
        var horiz = s[3] !== 0, x = horiz ? s[1] : X0, y = horiz ? Y0 : s[2];
        g = horiz ? ctx.createLinearGradient(x, 0, x + s[3] * k, 0) : ctx.createLinearGradient(0, y, 0, y + s[4] * k);
        g.addColorStop(0, amber(0.55)); g.addColorStop(1, amber(0));
        ctx.fillStyle = g;
        if (horiz) ctx.fillRect(Math.min(x, x + s[3] * k), Y0, k, H); else ctx.fillRect(X0, Math.min(y, y + s[4] * k), W, k);
        ctx.strokeStyle = amber(0.9); ctx.lineWidth = 3 * dpr; ctx.beginPath();
        var i = 1.5 * dpr;
        if (horiz) { ctx.moveTo(x + s[3] * i, Y0); ctx.lineTo(x + s[3] * i, Y0 + H); } else { ctx.moveTo(X0, y + s[4] * i); ctx.lineTo(X0 + W, y + s[4] * i); }
        ctx.stroke();
      });
      var len = Math.min(W, H) * 0.14;
      if ((cut.l && cut.r) || (cut.t && cut.b)) {   // too big: inward from each cutting side
        if (cut.l) arrow(X0 + k * 0.4, Y0 + H / 2, 1, 0, len * 0.6);
        if (cut.r) arrow(X0 + W - k * 0.4, Y0 + H / 2, -1, 0, len * 0.6);
        if (cut.t) arrow(X0 + W * 0.22, Y0 + k * 0.4, 0, 1, len * 0.6);   // off the middle: the pill and the zoom bar sit there
        if (cut.b) arrow(X0 + W * 0.22, Y0 + H - k * 0.4, 0, -1, len * 0.6);
      } else {   // slide it away from the cutting side, from the middle of the circuit
        var dx = (cut.l ? 1 : 0) - (cut.r ? 1 : 0), dy = (cut.t ? 1 : 0) - (cut.b ? 1 : 0), n = Math.hypot(dx, dy) || 1;
        var cx = Math.min(Math.max((bx0 + bx1) / 2, X0 + W * 0.25), X0 + W * 0.75), cy = Math.min(Math.max((by0 + by1) / 2, Y0 + H * 0.25), Y0 + H * 0.75);
        arrow(cx - dx / n * len / 2, cy - dy / n * len / 2, dx / n, dy / n, len);
      }
    } else if (kindNow === 'small') {   // bring it closer: out from each corner of the circuit
      var o = 8 * dpr, l2 = 22 * dpr, r = Math.SQRT1_2;
      arrow(bx0 - o, by0 - o, -r, -r, l2); arrow(bx1 + o, by0 - o, r, -r, l2);
      arrow(bx0 - o, by1 + o, -r, r, l2); arrow(bx1 + o, by1 + o, r, r, l2);
    }
    ctx.restore();
  }

  // ---------- live reading: send the frame whenever the view holds still and looks new
  var LV = { last: null, scanned: null, stillSince: 0, failedAt: 0, canvas: document.createElement('canvas'), ctx: null };
  LV.canvas.width = 48; LV.canvas.height = 36;
  function thumbOf() {
    if (!LV.ctx) LV.ctx = LV.canvas.getContext('2d', { willReadFrequently: true });
    LV.ctx.drawImage(els.frame, 0, 0, 48, 36);
    var d = LV.ctx.getImageData(0, 0, 48, 36).data, out = new Float32Array(48 * 36);
    for (var i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (d[i] * 77 + d[i + 1] * 151 + d[i + 2] * 28) >> 8;
    return out;
  }
  function diff(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; }
  function liveTick() {
    if (!state.frames || state.frozen || !state.running || HOME.open || HOME.wait) return;
    var now = Date.now(), t = thumbOf();
    var motion = LV.last ? diff(t, LV.last) : 99;
    LV.last = t;
    if (PHASE.now === 'trace') return;   // the held picture is being traced
    if (PHASE.now === 'scan') { gateTick(now); return; }   // the first read waits for the whole circuit to hold still
    if (motion > 5) {
      LV.stillSince = now; setStale(true);
      return;
    }
    PHASE.movedAt = 0;
    if (now - LV.stillSince < 1200) return;
    var changed = !LV.scanned || diff(t, LV.scanned) > 4;
    if (!changed) { setStale(false); return; }
    if (!state.live || state.busy || now - LV.failedAt < 8000) return;
    scan({ live: true, thumb: t });
  }
  function setChip() {
    renderHud();
  }
  // the camera while editing (#316): with no live camera (a drawing from Recent, or the web) the viewfinder hides and the
  // camera is one row; below 1280px it is the bar's chip. On the web Back to live can't work: it stays focusable, says why
  // (aria-describedby on the visible reason) and a click does nothing (#302)
  function renderCam() {
    var m = document.querySelector('main'), noLive = !deskView();
    m.classList.toggle('no-cam', state.frozen && !state.capture && PHASE.now === 'locked');
    els.camChip.hidden = !(state.frozen && PHASE.now === 'locked');
    els.camState.innerHTML = '<b>Frozen</b>' + (state.reopened && !state.capture ? ' · from Recent' : '');
    els.camState.title = els.camState.textContent;   // the rail may end it in an ellipsis: the whole of it here
    els.camChipState.textContent = 'Frozen';
    var pic = state.capture && state.capture.dataUrl;
    if (pic && els.camChipImg.getAttribute('src') !== pic) els.camChipImg.src = pic;
    els.camChipImg.parentNode.hidden = !pic;
    els.camWhy.hidden = !noLive;
    els.retakeBtn.setAttribute('aria-disabled', noLive ? 'true' : 'false');
    els.camChip.setAttribute('aria-disabled', noLive ? 'true' : 'false');
    [els.retakeBtn, els.camChip].forEach(function (b) {
      if (noLive) b.setAttribute('aria-describedby', 'camWhy'); else b.removeAttribute('aria-describedby');
      b.title = noLive ? 'Live camera needs the Schemata desktop app' : 'Back to live (space)';
    });
    els.stKeyLive.hidden = !deskView();   // Space goes back to live only where there is a live camera
  }
  // the notes (#316): in the rail from 1280px, at the foot of the instruments below it. A move, not a copy, so the ids and
  // listeners stay. Focus inside comes back after the move. By the time the media query's change event runs, CSS has already
  // hidden the rail and the browser has blurred the field, so the caller passes the last element focused in the notes
  // (lastFocus); it is restored only when focus went nowhere else (it sits on the body), never taken from another control.
  function placeNotes(narrow, lastFocus) {
    var box = els.descBox, to = narrow ? els.instruments : els.rail;
    if (box.parentNode === to) return;
    var f = document.activeElement, had = !!f && box.contains(f);
    var back = had ? f : lastFocus && box.contains(lastFocus) && (!f || f === document.body) ? lastFocus : null;
    if (back && back.disabled) back = null;   // a control disabled meanwhile (Refresh while writing) is not focused again
    if (narrow) els.instruments.appendChild(els.descBox); else els.rail.appendChild(els.descBox);
    if (back && document.activeElement !== back) back.focus({ preventScroll: true });
  }
  function setLive(on) {
    state.live = on;
    try { localStorage.setItem(LIVE_KEY, on ? '1' : '0'); } catch (e) {}
    setChip();
    if (on) LV.scanned = null;   // read the current view right away
  }

  // One request to the model. opts: { live, thumb } for a live read, { frozen } for the shutter, { chat: text } for a
  // message in the conversation under the schematic (an answer, or a change to the schematic). A read's result
  // replaces the schematic; a chat change does too, keeping the layout as it is.
  function scan(opts) {
    if (state.busy || HOME.open || HOME.wait) return Promise.resolve();   // the start screen's picture is never read
    var s = sourcePicture(); if (!s && !state.capture) return Promise.resolve();
    var shot;
    if (opts.chat || opts.frozen) {
      if (!state.capture) return Promise.resolve();
      shot = state.capture;
    } else {
      var pic = readCanvas();
      shot = drawToDataUrl(pic, pic.width, pic.height, LIVE_SIDE, LIVE_Q);
      shot.crop = cropRect(s.w, s.h);
    }
    var body = { image: shot.dataUrl, mode: 'schematic', want: opts.chat ? 'chat' : 'circuit', hint: '', stream: true, words: state.words }, turn = null;
    if (opts.chat) {
      turn = state.chat[state.chat.length - 1];
      body.circuit = plainCircuit(shot.crop); body.message = opts.chat;
      body.history = state.chat.slice(0, -1).slice(-8).map(function (t) { return { q: t.q, a: t.a }; });
      body.notes = { description: state.description, question: state.question, answer: state.answer };
    } else if (state.circuit && comps().length) body.prior = plainCircuit(shot.crop);
    if (opts.live) body.live = true;
    // The first read of a drawing is careful: the model thinks it through, and nothing is drawn on the camera until
    // the whole answer is in. Then the line traces the wires it confirmed.
    var careful = !opts.chat && !!shot.crop && PHASE.now === 'scan';
    if (careful) body.careful = true;
    var known = {}; comps().forEach(function (c) { known[c.id] = true; });
    state.incoming = { components: [], wires: [], labels: [], at: {}, known: known, chat: !!opts.chat, shot: opts.chat ? null : shot, careful: careful, t0: performance.now() };
    state.busy = true; TR.busySince = performance.now(); setChip(); showError(null);
    state.readFailed = false; state.emptyRead = false;   // what the last frozen read left (#436): this one decides again
    if (!opts.chat) setStale(false);   // this frame is being read, so its reticles can show as they arrive
    if (careful) liveStart(shot, inkSnap());   // from now on, everything the read does is drawn as it happens
    state.incoming.held = {};
    metaProgress(opts.chat ? 'Thinking…' : 'Looking at the drawing…');
    hudLog(opts.chat ? '▶ asked <i>' + escapeHtml(opts.chat.slice(0, 40)) + '</i>' : '▶ analyzing frame <i>' + shot.width + '×' + shot.height + '</i>');
    renderPaper();
    var ctrl = new AbortController(), timer = setTimeout(function () { ctrl.abort(); }, opts.chat ? 240000 : careful ? 180000 : 120000), keepMeta = false;
    // The reply streams: each part and wire arrives the moment the model has written it (a reply's text word by word), then `done`.
    function onEvent(ev) {
      var inc = state.incoming; if (!inc) return;
      if (ev.type === 'thinking') { if (careful) liveThink(ev.delta); return; }
      if (ev.type === 'status') { if (careful) liveStatus(ev); return; }
      if (ev.type === 'text') { if (turn && ev.field === 'reply') { turn.a += ev.delta; renderChat(); } return; }
      if (ev.type === 'component' && ev.component && ev.component.id) {
        takeComp(ev.component);
      } else if (ev.type === 'wire' && ev.wire && ev.wire.from && ev.wire.to) {
        var key = wireKey(ev.wire);
        if (!inc.at[key]) { inc.at[key] = performance.now(); inc.wires.push(ev.wire); if (careful) liveTake('wire', ev.wire); setTimeout(function () { solidify(null, key); }, GHOST_MS); hudLog('⌁ ' + escapeHtml(ev.wire.from) + ' → ' + escapeHtml(ev.wire.to)); renderPaper(); }
      } else if (ev.type === 'label' && ev.label && ev.label.text && state.words) {
        var lk = '#' + inc.labels.length; inc.at[lk] = performance.now(); inc.labels.push(ev.label); recordSrc(ev.label, shot, labelKey(ev.label.text));
        setTimeout(function () { solidify(null, lk); }, GHOST_MS); hudLog('❝ ' + escapeHtml(String(ev.label.text).slice(0, 48))); renderPaper();
      }
    }
    function takeComp(c) {
      var inc = state.incoming; if (!inc) return;
      {
        var i = inc.components.map(function (x) { return x.id; }).indexOf(c.id);
        if (i >= 0) inc.components[i] = c; else inc.components.push(c);
        recordSrc(c, shot);
        if (!inc.at[c.id]) {
          inc.at[c.id] = performance.now(); if (!inc.known[c.id]) setTimeout(function () { solidify(c.id, null); }, GHOST_MS);
          hudLog((isNet(c) ? '◦ <b>' : '+ <b>') + escapeHtml(isNet(c) ? (c.value || c.id) : c.id) + '</b> ' + escapeHtml(typeLabel(c.type).toLowerCase()) + (!isNet(c) && c.value ? ' ' + escapeHtml(c.value) : '') + (c.role ? ' <i>' + escapeHtml(c.role) + '</i>' : ''));
        }
        if (careful) liveTake('part', c);   // the live read shows it in its turn
        else if (shot.crop) {
          var ghost = {}; inc.components.forEach(function (x) { if (!inc.known[x.id]) ghost[x.id] = true; });
          setTags(inc.components.concat(comps().filter(function (k) { return !inc.at[k.id]; })), shot, ghost);
        }
        var n = inc.components.filter(function (x) { return !isNet(x); }).length;
        metaProgress((opts.chat ? 'Changing the schematic' : 'Reading') + ' · ' + n + ' part' + (n === 1 ? '' : 's') + ' so far');
        renderHud();
        renderPaper();
      }
    }
    return readStream('/api/analyze', body, ctrl.signal, onEvent)
      .then(function (last) {
        state.model = last.model || state.model; state.readMs = last.ms || 0;
        if (opts.chat) {
          var cutChat = CutOff.split(last.reply || turn.a, CutOff.read(last));   // the reply so far, marked as cut off, the note once (#258)
          turn.a = cutChat.text || (cutChat.note ? '' : last.changed ? 'Done.' : 'No reply.'); turn.cut = cutChat.note;
          turn.changed = !!(last.changed && last.result); turn.pending = false;
          if (turn.cut) toast(turn.cut, 'warn');   // announced once; the line under the reply stays
          state.incoming = null;
          if (turn.changed) { applyResult(last.result, shot, opts); hudLog('✓ schematic changed', 'ok'); toast('Schematic changed', 'ok'); if (state.frozen && (autoNotes() || state.description)) describe(true); }   // the notes follow the change
          else hudLog('✓ replied · ' + ((last.ms || 0) / 1000).toFixed(1) + ' s', 'ok');
          renderChat();
          return;
        }
        if (!last.result) throw new Error(last.error || 'Request failed');
        var r = last.result, circuit = r.circuit || {}, list = Array.isArray(circuit.components) ? circuit.components : [];
        if (opts.thumb) LV.scanned = opts.thumb;
        if (!list.length) {
          if (opts.live) { if (careful) { liveFail('No circuit in this picture', 'The model found no circuit inside the box. Put a drawing under the camera and hold it still.'); GATE.blocked = GATE.held || GATE.box; release(); } hudLog('– nothing read in this frame'); if (!comps().length) { metaProgress('No circuit in view yet'); keepMeta = true; } return; }
          var none = new Error((r.summary && r.kind === 'unclear' ? r.summary + ' ' : '') + 'No circuit could be read from this frame. Lay the paper flat under the camera, zoom in on the drawing and try again.');
          none.empty = true; throw none;   // frozen, the sheet says it ("No parts found in this photo.", #436), not the error banner
        }
        var cutRead = CutOff.read(last);   // a read cut off keeps its whole parts and wires, with a note in the header (#258)
        state.readCut = cutRead.truncated ? CutOff.circuitNote(cutRead.note, list.filter(function (x) { return x && !isNet(x); }).length) : '';
        var first = careful && PHASE.now === 'scan';
        if (first) {   // the answer is complete: once the live read has shown all of it, the schematic is drawn
          return liveFinish(r, last.ms).then(function () {
            state.incoming = null;
            var snapS = LIVE.S;
            liveStop(); applyResult(r, shot, opts);
            if (PHASE.now !== 'scan') return;   // frozen meanwhile
            // The schematic is laid out now and shown large beside the camera, empty: each part appears on it the moment
            // the line reaches that part in the picture, and each wire once both of its ends are there.
            try {
              REVEAL = { ids: {} }; els.paper.classList.add('tracing'); revealApply();
              setPhase('trace'); inkStart(shot, circuit, snapS); renderBadge(); metaProgress('Tracing the wires');
            } catch (e) { revealEnd(); inkStop(); setPhase('locked'); throw e; }   // never a hidden schematic
            return inkFinish().then(function () {
              if (PHASE.now === 'trace') inkShowAll();
              revealEnd(); inkStop();
              if (PHASE.now !== 'trace') return;   // frozen or started over meanwhile
              setPhase('locked');
              if (state.hold && !state.frozen) freeze({ keep: true });   // the camera stays on this picture: edit it, read the notes
            });
          }).then(function () {
            if (PHASE.now !== 'locked') return;
            if (state.readCut) toast(state.readCut, 'warn');
            hudLog('✓ locked · <b>' + comps().filter(function (c) { return !isNet(c); }).length + '</b> parts · <b>' + wires().length + '</b> wires · ' + ((last.ms || 0) / 1000).toFixed(1) + ' s', 'ok');
          });
        }
        state.incoming = null;
        applyResult(r, shot, opts);
        if (opts.frozen && !opts.chat) state.emptyRead = !navParts().length;   // "No parts found in this photo." (#436)
        hudLog('✓ locked · <b>' + comps().filter(function (c) { return !isNet(c); }).length + '</b> parts · <b>' + wires().length + '</b> wires · ' + ((last.ms || 0) / 1000).toFixed(1) + ' s', 'ok');
        if (opts.frozen) toast('Read in ' + Math.round((last.ms || 0) / 1000) + ' s', 'ok');
        if (state.readCut) toast(state.readCut, 'warn');
      })
      .catch(function (err) {
        var msg = err && err.name === 'AbortError' ? 'The read timed out. Try again.' : (err && err.message) || 'Something went wrong.';
        if (careful) { liveFail('The read failed', msg); if (state.hold) release(); }
        hudLog('✗ ' + escapeHtml(msg.slice(0, 60)), 'bad');
        if (opts.chat) { if (turn) { turn.a = msg; turn.error = true; turn.pending = false; renderChat(); } }
        else if (opts.live) { LV.failedAt = Date.now(); metaProgress('Last read failed: ' + msg); keepMeta = true; }
        else if (opts.frozen && err && err.empty) state.emptyRead = true;   // a read that found nothing is not an error (#436)
        else { showError(msg, err && err.code); if (opts.frozen) state.readFailed = true; }   // "The read didn't finish." (#436)
        // only a refused key (bad_key) or a missing one (no_key) opens Settings, from the server's code, not from the wording
        if (desktop && err && (err.code === 'bad_key' || err.code === 'no_key')) { setLive(false); openSettings('Add your Anthropic API key to read circuits.'); }
      })
      .then(function () {
        clearTimeout(timer);
        var leftover = !!state.incoming; state.incoming = null;
        state.busy = false; setChip(); renderBadge();
        if (!keepMeta) renderMeta();
        if (leftover) renderPaper();   // drop the ghosts of a read that did not finish
      });
  }
  // POSTs a request and reads the newline-delimited reply: onEvent gets each event as it arrives, and the promise
  // resolves with the final `done` event (or rejects with the error the server or the connection gave).
  // ---------- what the API calls cost: tokens from each reply's usage, priced by model (public/usage.js).
  // Kept for this session and for today on this computer. A read cancelled midway still costs but reports nothing,
  // so the tally is a floor.
  var USAGE_KEY = 'cs.usage';
  var USAGE = { session: Usage.empty() };
  function usageDay() {
    var d = null, day = Usage.dayKey(new Date()); try { d = JSON.parse(localStorage.getItem(USAGE_KEY) || 'null'); } catch (e) {}
    return Usage.valid(d, day) ? d : Usage.empty(day);   // a malformed record counts as none
  }
  function addUsage(u, model) {
    if (!u || model === 'mock') return;
    var tokens = Usage.tokens(u), usd = Usage.cost(u, model), day = usageDay();
    [USAGE.session, day].forEach(function (t) { Usage.add(t, tokens, usd); });
    try { localStorage.setItem(USAGE_KEY, JSON.stringify(day)); } catch (e) {}
    hudLog('tokens <b>' + tokens.toLocaleString() + '</b>' + (usd != null ? ' · $' + usd.toFixed(3) : ''));
  }
  function renderUsage() {
    var el = $('#setUsage'); if (!el) return;
    el.textContent = 'This session: ' + Usage.line(USAGE.session) + '. Today: ' + Usage.line(usageDay()) + '.';
  }
  function readStream(url, body, signal, onEvent) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: signal })
      .then(function (res) {
        if (!res.ok || !res.body || !/ndjson/.test(res.headers.get('content-type') || '')) {
          return res.json().catch(function () { return null; }).then(function (json) { var e = new Error((json && json.error) || ('Request failed (' + res.status + ')')); e.code = json && json.code; throw e; });
        }
        var reader = res.body.getReader(), dec = new TextDecoder(), buf = '', last = null;
        function take(line) {
          if (!line.trim()) return;
          var ev; try { ev = JSON.parse(line); } catch (e) { return; }
          if (ev.type === 'done' || ev.type === 'error') last = ev; else onEvent(ev);
        }
        function pump() {
          return reader.read().then(function (r) {
            if (r.done) { take(buf); buf = ''; return; }
            buf += dec.decode(r.value, { stream: true });
            var lines = buf.split('\n'); buf = lines.pop();
            lines.forEach(take);
            return pump();
          });
        }
        return pump().then(function () {
          if (!last) throw new Error('The connection closed before the reply finished. Try again.');
          if (last.type === 'error') { var e = new Error(last.error || 'Request failed'); e.code = last.code; throw e; }
          addUsage(last.usage, last.model);
          return last;
        });
      });
  }
  function wireKey(w) { return String(w.from) + '>' + String(w.to); }
  // A ghost that has been on the paper long enough turns into ink.
  function solidify(id, key) {
    var nodes = id != null
      ? $$('g.comp.ghost, g.lbl.ghost', els.paper).filter(function (g) { return g.getAttribute('data-id') === id; })
      : $$('polyline.wire.ghost, g.free.ghost', els.paper).filter(function (p) { return p.getAttribute('data-key') === key; });
    nodes.forEach(function (n) { n.classList.remove('ghost'); n.classList.add('settle'); });
    if (id != null) $$('.tag.ghost', els.tags).forEach(function (t) { if (t.getAttribute('data-id') === id) t.classList.remove('ghost'); });
    if (nodes.length) setTimeout(function () { nodes.forEach(function (n) { n.classList.remove('settle'); }); }, 700);
  }
  // While a read is in flight, what has arrived so far is drawn over the known circuit: new parts and wires
  // as ghosts, laid out from their place in the picture; known parts keep their place (and take a corrected
  // value) until the read is done.
  function shownCircuit() {
    var inc = state.incoming;
    if (!inc || (!inc.components.length && !inc.wires.length && !inc.labels.length)) return state.circuit;
    var base = state.circuit ? copy(state.circuit) : { components: [], wires: [] }, byId = {}, fresh = {};
    base.components.forEach(function (c, i) { byId[c.id] = i; });
    var photo = !!(inc.shot && inc.shot.crop);
    inc.components.forEach(function (c) {
      var o = copy(c); delete o.px; delete o.py;
      if (byId[o.id] != null) { var k = base.components[byId[o.id]]; o.x = k.x; o.y = k.y; o.rotation = k.rotation; base.components[byId[o.id]] = o; }
      else { byId[o.id] = base.components.length; base.components.push(o); fresh[o.id] = true; }
    });
    var have = {}; base.wires.forEach(function (w) { have[wireKey(w)] = true; have[wireKey({ from: w.to, to: w.from })] = true; });
    var end = Schematic.endSplitter(base.components);   // R1.5.1 is R1.5's, not R1's (#292)
    inc.wires.forEach(function (w) {
      var k = wireKey(w); if (have[k]) return;
      var ea = end(w.from), eb = end(w.to);
      if (!ea || !eb || byId[ea.id] == null || byId[eb.id] == null) return;   // its parts have not arrived yet
      have[k] = true; have[wireKey({ from: w.to, to: w.from })] = true;
      base.wires.push({ from: w.from, to: w.to, via: !photo && Array.isArray(w.via) ? w.via : [], _key: k });
    });
    base.labels = base.labels || [];
    var haveText = {}; base.labels.forEach(function (l) { haveText[String(l.text || '').trim().toLowerCase()] = true; });
    inc.labels.forEach(function (l, i) {
      var t = String(l.text || '').trim(); if (!t || haveText[t.toLowerCase()]) return;
      haveText[t.toLowerCase()] = true; fresh[labelKey(t)] = true;
      base.labels.push({ text: t, x: l.x, y: l.y, size: l.size || 1, _key: '#' + i });
    });
    if (photo) placeNew(base, fresh);
    return base;
  }
  // The schematic as sent to the model. With `crop` (the shot being read), each item's place in that shot goes along
  // as px, py so the model can match what it sees to what is known.
  function plainCircuit(crop) {
    var frac = function (key) {
      var p = state.src[key]; if (!p || !crop) return { px: 0, py: 0 };
      var px = (p.x - crop.x) / crop.w, py = (p.y - crop.y) / crop.h;
      return px >= 0 && px <= 1 && py >= 0 && py <= 1 ? { px: Math.round(px * 1000) / 1000, py: Math.round(py * 1000) / 1000 } : { px: 0, py: 0 };
    };
    return {
      components: comps().map(function (c) { var f = frac(c.id); return { id: c.id, type: c.type, value: c.value || '', x: c.x, y: c.y, rotation: c.rotation || 0, notes: c.notes || '', role: c.role || '', unclear: c.unclear || '', px: f.px, py: f.py }; }),
      wires: copy(wires()),
      labels: labels().map(function (l) { var f = frac(labelKey(l.text)); return { text: l.text, x: l.x, y: l.y, size: l.size || 1, px: f.px, py: f.py }; }),
    };
  }
  var freshTimer = null;
  function applyResult(r, shot, opts) {
    var before = {}; comps().forEach(function (c) { before[c.id] = c; });
    var list = r.circuit.components.map(function (c) { var o = copy(c); delete o.px; delete o.py; return o; });
    var fresh = list.filter(function (c) { return !before[c.id]; }).map(function (c) { return c.id; });
    var wiresIn = copy(r.circuit.wires || []), labelsIn = state.words ? copy(r.circuit.labels || []).filter(function (l) { return l && String(l.text == null ? '' : l.text).trim(); }) : [];
    r.circuit.components.forEach(function (c) { recordSrc(c, shot); });
    labelsIn.forEach(function (l) { recordSrc(l, shot, labelKey(l.text)); delete l.px; delete l.py; });
    if (opts.chat) {
      // a change from the conversation: the layout stays as the user has it; new parts land where they sit in the picture
      var fixed = {};
      ScanMath.carryNotes(before, list);   // which notes are ours, and what "Looks right" confirmed, survive the reply
      list.forEach(function (c) { var k = before[c.id]; if (k) { c.x = k.x; c.y = k.y; fixed[c.id] = true; } else placeOne(c, state.layout); });
      var had = {}; labels().forEach(function (l) { had[labelKey(l.text)] = l; });
      labelsIn.forEach(function (l) { var k = had[labelKey(l.text)]; if (k) { l.x = k.x; l.y = k.y; } else placeOne(l, state.layout); });
      separate(list, fixed);
    } else {
      // a read: the schematic is laid out from where the parts sit in the picture, so it has the drawing's shape
      var pts = layoutPoints(list);
      if (!layoutOk(state.layout, pts)) state.layout = fitLayout(pts) || state.layout;
      if (state.layout) {
        list.forEach(function (c) { if (!placeOne(c, state.layout)) { var k = before[c.id]; if (k) { c.x = k.x; c.y = k.y; } } });
        labelsIn.forEach(function (l) { placeOne(l, state.layout); });
        wiresIn.forEach(function (w) { w.via = []; });   // the model's corner points belong to its own layout; the renderer routes
        separate(list, null);
      }
      markOpenPins(list, wiresIn);
    }
    state.title = r.title || state.title || 'Schematic';
    state.original = { components: list, wires: wiresIn, labels: labelsIn }; state.pullNote = '';
    state.circuit = copy(state.original);
    state.sel = null; state.wiring = null;
    state.readAt = Date.now(); state.scans++;
    if (typeof r.confidence === 'number' && !opts.chat) state.confidence = r.confidence;
    if (shot.crop) setTags(r.circuit.components, shot); else setTags([], { crop: { x: 0, y: 0, w: 1, h: 1 } });
    setStale(false);
    if (opts.chat) { recheckNotes(); histPush(); } else histReset();   // a change the conversation made can be undone; a new read starts over
    saveRecentSoon();
    renderPaper();
    if (fresh.length && comps().length > fresh.length) {   // parts added by this read light up briefly
      $$('g.comp', els.paper).forEach(function (g) { if (fresh.indexOf(g.getAttribute('data-id')) >= 0) g.classList.add('fresh'); });
      clearTimeout(freshTimer); freshTimer = setTimeout(function () { $$('g.comp.fresh', els.paper).forEach(function (g) { g.classList.remove('fresh'); }); }, 2500);
    }
  }
  function renderAskBar() {   // no photo (a reopened drawing): the bar is off, with the reason under it (#228)
    var v = States.askBar({ hasPhoto: !state.frozen || !!state.capture });
    els.askbar.hidden = v.hidden; els.askInput.disabled = v.disabled; els.askBtn.disabled = v.disabled;
    els.askReason.textContent = v.reason; els.askReason.hidden = !v.reason;
  }
  // the title strip (#315) while a drawing is being read, or with none: the line says so, and the cells hold no counts from an
  // earlier drawing; renderMeta fills them again once there is a circuit
  function metaProgress(text) {
    els.meta.textContent = text;
    els.tbParts.textContent = '–'; els.tbWires.textContent = '–'; els.tbRead.textContent = '–';
    els.titleBlock.setAttribute('aria-label', (state.title || 'Schematic') + ' · ' + text);
  }
  function renderMeta() {
    renderAskBar();
    if (desktop && !state.frozen) els.chat.hidden = !comps().length;   // the ask bar sits under the schematic once there is one
    if (!state.circuit || !comps().length) { metaProgress(state.live ? 'Nothing read yet' : 'Live reading is paused'); return; }
    var n = comps().filter(function (c) { return !isNet(c); }).length;
    var unsure = comps().filter(function (c) { return c.unclear; }).length;   // parts the model could not read for sure: a click goes to the next
    var readAgo = TimeAgo.ago(Date.now(), state.readAt);   // "" when there is no reading time: then no "read …" at all
    // public/states.js's "1 part · 1 wire · read 2 min ago" is the strip's name for screen readers; the strip's cells say the counts and the time; the line under the title only what they don't (#315)
    els.tbParts.textContent = String(n); els.tbWires.textContent = String(wires().length); els.tbRead.textContent = readAgo || '–';
    els.titleBlock.setAttribute('aria-label', (state.title || 'Schematic') + ' · ' + States.metaLine({ parts: n, wires: wires().length, readAgo: readAgo }));
    var html = [unsure ? '<button class="to-check" type="button" title="Show the next part to check">' + unsure + ' to check</button>' : '',
      state.frozen ? 'editing' : ''].filter(Boolean).join(' · ') +
      (state.readCut ? '<span class="cut-note">' + escapeHtml(state.readCut) + '</span>' : '');
    if (els.meta.innerHTML !== html) els.meta.innerHTML = html;   // unchanged, the button stays put under the pointer
    checksFollow();
  }
  // code: the API's error code (#253), which picks the heading, the help and the actions (#260); without one, the message does
  function showError(msg, code) {
    var box = els.errorBox, v = code ? States.errorView(msg, code) : States.errorView(msg), text = $('.err-text', box), help = $('.err-help', box);
    if (!v) { box.hidden = true; text.textContent = ''; box.removeAttribute('data-key'); return; }
    var key = (code || '') + '|' + (msg || '');
    if (!box.hidden && box.getAttribute('data-key') === key) return;   // the same error again: no second announcement
    box.hidden = true;   // role=alert: write heading and message while hidden, then show once, so it's announced once and whole
    box.setAttribute('data-key', key);
    $('.err-h', box).textContent = v.heading;
    var retry = v.retry !== false, tidy = retry ? States.withoutRetry : function (s) { return s || ''; };   // the button says "Try again" (#436)
    text.textContent = tidy(v.code && !v.detail ? '' : msg || '');   // a coded error's stock sentence: the heading and help say it (#260)
    text.hidden = !text.textContent;
    help.textContent = tidy(v.help); help.hidden = !help.textContent;
    $('#errSettings').hidden = !v.settings || !desktop;   // key or network trouble: settings is where it's fixed
    els.errRetry.hidden = !retry;   // a new key, credit or a smaller shot, not a retry, fixes those
    box.hidden = false;
  }
  // The empty drawing area: a small drawing (style.css), one line saying why, and the one action that helps.
  function emptyState(msg, acts) {
    var label = { add: 'Add a part', settings: 'Open settings', retry: 'Try again', live: 'Back to live' };
    acts = acts ? [].concat(acts) : [];
    return '<div class="empty"><div class="empty-pic" aria-hidden="true"></div><p tabindex="-1">' + msg + '</p>' +
      (acts.length ? '<div class="empty-acts">' + acts.map(function (a) { return '<button class="btn small" type="button" data-empty-act="' + a + '">' + label[a] + '</button>'; }).join('') + '</div>' : '') + '</div>';
  }

  // ---------- freeze → edit, back to live
  function freeze(o) {
    var keep = !!(o && o.keep);   // keep: the picture on screen is the one to freeze (the held picture of a first read)
    if (state.frozen || !state.frames || SETUP.open || HOME.open || HOME.wait) return;
    state.frozen = true; state.hold = false; GATE.held = null; if (PHASE.now === 'scan' || PHASE.now === 'trace') { liveStop(); inkShowAll(); inkStop(); revealEnd(); setPhase('locked'); }
    els.zoomBar.hidden = true; hudLog('■ frozen · edit mode');
    els.liveControls.hidden = true; els.frozenControls.hidden = false;
    setEditable(true);
    setChip(); renderCam();
    (keep ? function (f) { f(); } : withStill)(function () {   // the frozen picture is the stacked still when there is one for this view
      if (!state.frozen || state.reopened) return;   // reopened: a recent drawing was opened while this freeze waited
      if (!keep && useStill()) renderFrame();
      state.capture = drawToDataUrl(els.frame, els.frame.width, els.frame.height, STILL_SIDE, STILL_Q);
      var s = sourcePicture(); state.capture.crop = s ? cropRect(s.w, s.h) : null;
      renderCam();   // the chip's thumbnail, and the viewfinder back
      // If this exact view was just read, there is nothing new to ask; otherwise read it (merging into what is known).
      var t = thumbOf(), alreadyRead = LV.scanned && diff(t, LV.scanned) <= 4 && comps().length;
      clearDesc(); state.chat = []; renderChat();
      // The description is written once the circuit is complete: right away if this view was just read, else after the read.
      if (!alreadyRead) scan({ frozen: true, thumb: t }).then(function () { if (state.frozen && comps().length) autoDescribe(); });
      else { renderMeta(); autoDescribe(); }
    });
  }
  function retake() {
    // Back to live from a reopened drawing: live reads merge the page under the camera into it, so it goes on as a new
    // drawing and the saved one stays as it was.
    if (state.reopened) { clearTimeout(recentTimer); saveRecent(); state.drawId = null; state.reopened = false; state.forkFrom = state.circuit ? JSON.stringify(state.circuit) : null; }
    state.frozen = false; state.capture = null; state.readFailed = false; state.emptyRead = false;
    els.zoomBar.hidden = false; hudLog('▶ back to live');
    els.liveControls.hidden = false; els.frozenControls.hidden = true;
    showError(null); clearDesc(); state.chat = []; renderChat();
    state.sel = null; state.wiring = null;
    setEditable(false);
    LV.scanned = LV.last;    // the view has not changed: wait for something new before reading again
    renderPaper(); renderMeta(); setChip(); renderCam();
    if (state.bitmap) renderFrame();
    if (!state.running) startSource();   // the picture may have gone away while frozen
  }
  function setEditable(on) {
    els.paper.classList.toggle('editable', on);
    els.editbar.hidden = !on; els.inspector.hidden = !on; els.chat.hidden = !on && !(desktop && comps().length);
    renderAskBar();
    els.undoBtn.hidden = !on;
    if (on) renderInspector();
  }
  // ---------- recent drawings: the last Recent.MAX schematics (with their notes), kept on this computer so a quit or
  // Start over loses nothing. The drawing on screen is saved a moment after each read or edit; Start over begins a new one.
  // The list itself (reading, saving, keeping the newest RECENT_MAX) is public/recent.js.
  var recentTimer = null;
  function recentList() { return Recent.read(localStorage); }
  function recentWrite(list) { Recent.write(localStorage, list); }
  function saveRecentSoon() { clearTimeout(recentTimer); recentTimer = setTimeout(saveRecent, 800); }
  function saveRecent() {
    if (!state.circuit || !comps().length) return;
    if (Recent.unchanged(state.drawId, state.forkFrom, state.circuit)) return;   // gone back to live from a reopened drawing, nothing new yet
    state.forkFrom = null;
    if (!state.drawId) state.drawId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    var list = recentList(), old = list.filter(function (x) { return x && x.id === state.drawId; })[0];
    // the notes on screen; when there are none (Back to live and Start over clear them) the ones saved before stay
    var item = Recent.entry(state.drawId, state.title, Date.now(), copy(state.circuit),
      state.description ? { description: state.description, question: state.question, answer: state.answer } : null, old);
    recentWrite(Recent.put(list, item, Recent.MAX));
  }
  function openRecent(item) {
    if (state.busy) { toast('Still reading, one moment'); return; }
    saveRecent();   // the drawing on screen goes into the list before it is replaced
    if (state.frozen) retake();   // the frozen photo belongs to the drawing being replaced
    if (CAM.stillWait) { clearTimeout(CAM.stillWait.timer); CAM.stillWait = null; }   // a freeze still waiting for its picture is called off
    // a drawing saved with far-out coordinates (before #357) is pulled in as a scan is, so a drag or nudge starts from sane numbers
    // It says so as a scan does (a "check" note on each moved part, and the problems line), and the pulled-in drawing is
    // saved back in its place in the list, so the next open finds nothing to move and says nothing (review of #375)
    var reopened = ScanMath.dropEmptyLabels(copy(item.circuit)), pullNote = '';
    if (reopened) {
      var pulled = Schematic.pullIn(reopened, true);
      pullNote = Schematic.markPulled(pulled);
      reopened = Object.assign({}, reopened, { components: pulled.components, wires: pulled.wires, labels: pulled.labels });
      if (pullNote) recentWrite(recentList().map(function (x) { return x && x.id === item.id ? Object.assign({}, x, { circuit: copy(reopened) }) : x; }));
    }
    state.pullNote = pullNote;
    state.circuit = copy(reopened); state.original = copy(reopened); state.title = item.title; state.drawId = item.id; state.reopened = true;
    state.readCut = ''; state.sel = null; state.wiring = null; state.readAt = item.at; state.scans = 1; state.layout = null; state.src = {};
    state.chat = []; renderChat(); els.tags.innerHTML = ''; LV.scanned = null; clearDesc();
    if (item.notes) { state.description = item.notes.description || ''; state.question = item.notes.question || ''; state.answer = item.notes.answer || ''; state.descSig = circuitSig(); }   // the notes describe the drawing as kept: an edit after this marks them stale (#388)
    histReset();
    // straight into edit mode, with no photo: nothing is read, and the conversation and notes (which ask about a photo) wait
    state.frozen = true; state.hold = false; state.capture = null; state.readFailed = false; state.emptyRead = false;
    if (PHASE.now === 'scan') liveStop();
    els.zoomBar.hidden = true; els.liveControls.hidden = true; els.frozenControls.hidden = false;
    setEditable(true); setChip();
    renderPaper(); renderMeta(); renderDesc(); renderHud(); setPhase('locked'); renderCam();
    els.recentDialog.close();
    toast('Opened ' + item.title, 'ok');
  }
  function renderRecent() {
    var list = recentList(), box = els.recentList;
    box.replaceChildren();
    els.recentEmpty.hidden = list.length > 0;
    var firstOpen = true;   // one primary in the dialog (#318): the first drawing that can be opened; the rest are secondary
    list.forEach(function (item) {
      var row = document.createElement('div'); row.className = 'recent-row';
      var pic = document.createElement('div'); pic.className = 'recent-pic';
      try { pic.innerHTML = Schematic.render(item.circuit).svg; } catch (e) {}
      var info = document.createElement('div'); info.className = 'recent-info';
      var sm = Recent.summary(item, isNet), n = sm.parts;   // public/recent.js: never throws on an odd entry
      var t = document.createElement('b'); t.textContent = sm.title;
      var sub = document.createElement('small'); sub.textContent = n + ' part' + (n === 1 ? '' : 's') + (sm.when ? ' · ' + sm.when : '') + (item.id === state.drawId ? ' · on screen' : '');
      info.appendChild(t); info.appendChild(sub);
      var open = document.createElement('button'); open.textContent = 'Open';
      open.disabled = item.id === state.drawId;
      open.className = 'btn small' + (firstOpen && !open.disabled ? ' primary' : '');
      if (!open.disabled) firstOpen = false;
      open.setAttribute('aria-label', Recent.openLabel(item));   // "Open Voltage divider", not just "Open" (#226)
      open.addEventListener('click', function () {
        openRecent(item);
        if (state.drawId === item.id) { els.paper.focus({ preventScroll: true }); setTimeout(function () { if (!els.recentDialog.open) els.paper.focus({ preventScroll: true }); }, 0); }   // the drawing just opened, not the page
      });
      var del = document.createElement('button'); del.className = 'icon-btn'; del.textContent = '✕'; del.title = 'Remove from the list'; del.setAttribute('aria-label', 'Remove ' + (item.title || 'drawing'));
      del.addEventListener('click', function () {
        var rows = [].slice.call(box.querySelectorAll('.recent-row')), at = rows.indexOf(row), next = Recent.focusAfterRemove(rows.length, at);
        recentWrite(recentList().filter(function (x) { return x.id !== item.id; })); renderRecent();
        var target = next.to === 'remove' ? (box.querySelectorAll('.recent-row')[next.index] || {}).lastChild : null;   // the row's Remove button
        (target && target.focus ? target : els.recentClose).focus();
      });
      row.appendChild(pic); row.appendChild(info); row.appendChild(open); row.appendChild(del);
      box.appendChild(row);
    });
  }
  // A dialog gives focus back to what opened it (#412). The control is recorded when the dialog opens; when it is not drawn
  // any more (a menu item whose list has closed, a bar button that phone width hides), the focus goes to its menu's
  // button, then More, then the drawing: never to <body>.
  function rememberOpener(dlg) { dlg.__opener = document.activeElement; }
  function returnFocus(dlg) {
    var op = dlg.__opener, menu = op && op.closest && op.closest('.menu'); dlg.__opener = null;
    var shown = function (e) { return e && e.isConnected && e.getClientRects().length && !e.disabled; };
    var to = [op, menu && menu.querySelector('[aria-haspopup="menu"]'), document.getElementById('moreBtn'), els.paper].filter(shown)[0];
    if (to) to.focus();
  }
  function initRecent() {
    function showRecent() { rememberOpener(els.recentDialog); saveRecent(); renderRecent(); els.recentDialog.showModal(); }
    els.recentDialog.addEventListener('close', function () { returnFocus(els.recentDialog); });
    els.recentBtn.addEventListener('click', showRecent);
    els.recentStartBtn.addEventListener('click', showRecent);   // the first screen's way to Recent: the panel's own button is hidden there (#221)
    els.recentDrawingsBtn.addEventListener('click', showRecent);   // the web start's (#435)
    els.sampleBtn.addEventListener('click', openSample);
    els.recentClose.addEventListener('click', function () { els.recentDialog.close(); });
    window.addEventListener('beforeunload', function () { clearTimeout(recentTimer); saveRecent(); });
  }

  function clearAll() {
    clearTimeout(recentTimer); saveRecent(); state.drawId = null; state.reopened = false;   // the drawing so far stays in Recent
    state.readCut = ''; state.circuit = null; state.original = null; state.pullNote = ''; state.title = ''; state.sel = null; state.wiring = null; state.tags = null; state.scans = 0;
    histReset();
    state.src = {}; state.layout = null; state.chat = []; renderChat();
    els.tags.innerHTML = '';
    LV.scanned = null; clearDesc(); state.confidence = 0;
    GATE.blocked = null; if (state.hold && !state.busy) release();
    if (REVEAL || INK.on) { revealEnd(); inkStop(); release(); }   // started over while the line was tracing
    renderPaper(); renderMeta(); renderHud(); setPhase('scan');
  }
  // ---------- the conversation under the schematic: a question gets an answer, a request for a change changes the schematic
  function askAI() {
    var text = els.askInput.value.trim();
    if (!text) return;
    if (!state.frozen) {   // asked while live: freeze this view first, then ask about it
      if (!state.frames) return;
      els.askInput.value = ''; toast('Freezing this view to answer…');
      freeze();
      var t0 = Date.now();
      (function wait() {
        if (!state.frozen) return;
        if (state.capture && !state.busy) { els.askInput.value = text; askAI(); return; }
        if (Date.now() - t0 < 120000) setTimeout(wait, 200);
      })();
      return;
    }
    if (!state.capture) { toast('Questions are about a photo: go back to live and freeze the page', 'warn'); return; }
    if (state.busy) { toast('Still reading the picture, one moment'); return; }
    els.askInput.value = '';
    state.chat.push({ q: text, a: '', changed: false, pending: true, error: false });
    renderChat();
    els.askbar.classList.add('busy'); els.askBtn.disabled = true;
    scan({ chat: text }).then(function () {
      els.askbar.classList.remove('busy'); els.askBtn.disabled = false;
      els.askInput.focus();
    });
  }
  // The AI's prose with its math typeset (KaTeX): blank lines start a paragraph, $$…$$ is an equation on its own
  // centred line, $…$ is inline math, **…** is bold. While a reply streams, a formula that has not closed yet shows
  // as plain text until it does.
  function mathHtml(tex, display) {
    if (!window.katex) return escapeHtml(display ? '$$' + tex + '$$' : '$' + tex + '$');
    try { return katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html' }); } catch (e) { return escapeHtml(tex); }
  }
  // ---------- checking the read: values the model was unsure of, notes that follow the schematic, part names that point at it
  // After every change: the notes say whether they are out of date, and a checked part's reticle is no longer amber.
  function checksFollow() {
    descCheck();
    var byId = {}, moved = false; (state.tags || []).forEach(function (t) { byId[t.id] = t; });
    $$('.tag', els.tags).forEach(function (el) {
      var t = byId[el.getAttribute('data-id')], c = t && findComp(t.id); if (!c) return;
      t.unclear = c.unclear || ''; if (!isNet(c)) t.value = c.value || ''; t.role = c.role || '';
      el.classList.toggle('unsure', !!t.unclear);
      var h = tagLabel(t); if (el.lastChild.innerHTML !== h) { el.lastChild.innerHTML = h; moved = true; }
    });
    if (moved) positionTags();   // a label of a new width finds its place again
  }
  // Its elements and listeners are set up on load, on their own (the shared start-up code is left as it is).
  document.addEventListener('DOMContentLoaded', function () {
    var byId = function (id) { return document.getElementById(id); };
    ['popUnsure', 'popUnsureText', 'popSure', 'descStale'].forEach(function (id) { els[id] = byId(id); });
    byId('meta').addEventListener('click', function (e) {   // "N to check": the next part the model was unsure of, after the one selected
      if (!e.target.closest || !e.target.closest('.to-check')) return;
      var list = comps().filter(function (c) { return c.unclear; }); if (!list.length) return;
      var cur = state.sel && state.sel.kind === 'comp' ? list.findIndex(function (c) { return c.id === state.sel.id; }) : -1;
      select({ kind: 'comp', id: list[(cur + 1) % list.length].id });
    });
    // A part named in the notes or the chat: pointing at the name lights the part on the schematic, clicking selects it.
    var refLit = '';
    var refLight = function (id) {
      if (id === refLit) return; refLit = id;
      $$('.ref-hl', els.paper).forEach(function (g) { g.classList.remove('ref-hl'); });
      if (id) $$('g.comp, g.lbl', els.paper).forEach(function (g) { if (g.getAttribute('data-id') === id) g.classList.add('ref-hl'); });
    };
    [byId('descBox'), byId('chatLog')].forEach(function (box) {
      if (!box) return;
      box.addEventListener('mouseover', function (e) { var r = e.target.closest && e.target.closest('.pref'); refLight(r ? r.getAttribute('data-ref') : ''); });
      box.addEventListener('mouseleave', function () { refLight(''); });
      box.addEventListener('click', function (e) {
        var r = e.target.closest && e.target.closest('.pref'), id = r && r.getAttribute('data-ref');
        if (!id || !findComp(id)) return;
        select({ kind: 'comp', id: id });
        var g = $('g.comp[data-id="' + id.replace(/"/g, '') + '"]', els.paper);
        if (g) Motion.scrollIntoView(els.paper, { behavior: 'smooth' });   // still under reduced motion (#305)
      });
    });
  });
  // What the notes depend on: the parts, their values and the wires (not where things sit on the page).
  function circuitSig() { return ScanMath.circuitSig(comps(), wires()); }   // public/scanmath.js
  // After a hand edit that changes the circuit, the notes and the worked answer say they are out of date.
  function descIsStale() { return !!(state.frozen && state.descSig && !state.describing && (state.description || state.answer) && circuitSig() !== state.descSig); }
  function descCheck() { if (descIsStale() !== !!state.descStale) renderDesc(); }
  // A part a read left with a pin that no wire reaches (usually a wire the model missed) is one to check, saying
  // which pin, unless the model already said what to check about it (public/scanmath.js decides what counts).
  function markOpenPins(list, wiresIn) {
    var d; try { d = Schematic.render({ components: list, wires: wiresIn, labels: [] }); } catch (e) { return; }
    ScanMath.openPins(d.parts || [], d.connections || [], Schematic.PINS).forEach(function (o) {
      var c = list.filter(function (k) { return k.id === o.id; })[0];
      if (!c || (c.unclear && c.unclearBy !== 'value')) return;   // the model already said what to check
      var pin = ScanMath.openPinNote(o, c, list);
      if (c.unclear) { c.unclear += '; ' + pin; c.unclearBy = 'value pins'; } else { c.unclear = pin; c.unclearBy = 'pins'; }
    });
  }
  // After a hand edit, the notes our checks wrote follow the fix: a pin note goes once the pin is wired, a value note
  // once the value is sane, and a value typed in that cannot be right is flagged. The model's notes and "Looks right"
  // stay as they are (ScanMath.recheckNotes has the rule). Run before the edit is kept, so undo brings a note back.
  function recheckNotes() {
    if (!state.circuit || !comps().length) return;
    var d; try { d = Schematic.render(state.circuit); } catch (e) { return; }
    ScanMath.recheckNotes(comps(), ScanMath.openPins(d.parts || [], d.connections || [], Schematic.PINS)).forEach(function (n) {
      var c = findComp(n.id); if (!c) return;
      if (n.note) { c.unclear = n.note; c.unclearBy = n.by; } else { c.unclear = ''; delete c.unclearBy; }
    });
  }
  // The parts of the schematic a text can name: their ids, longest first so "R10" is not read as "R1".
  function refIds() {
    var ids = comps().filter(function (c) { return realPart(c) && /^[A-Za-z][\w]{1,7}$/.test(c.id) && !/^(br|p|b|i)$/i.test(c.id); }).map(function (c) { return c.id; });
    return ids.sort(function (a, b) { return b.length - a.length; });
  }
  var refAttr = function (id) { return ' class="pref" data-ref="' + escapeHtml(id) + '"'; };
  function richText(str) {
    var s = String(str || ''), re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\$([^$\n]+?)\$|\\\(([^\n]+?)\\\)/g, html = '', last = 0, m;
    // a part named in the text (RD, C1, or $R_D$ in math) links to it on the schematic
    var ids = refIds(), has = {}; ids.forEach(function (id) { has[id] = true; });
    var idRe = ids.length ? new RegExp('(?<![\\w])(' + ids.join('|') + ')(?![\\w])', 'g') : null;
    var text = function (t) {
      var h = escapeHtml(t).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
      if (idRe) h = h.replace(idRe, function (id) { return '<span' + refAttr(id) + '>' + id + '</span>'; });
      return h.replace(/\n[ \t]*\n\s*/g, '</p><p>').replace(/\n/g, '<br>');
    };
    // inline math that is a part's name ($R_D$), or gives its value ($R_D = 2\,\text{k}\Omega$: the name before the =)
    var mathRef = function (tex) { var k = tex.split('=')[0].replace(/\\(?:text|mathrm|mathit)\{([^{}]*)\}/g, '$1').replace(/[_{}\s]/g, ''); return has[k] ? k : ''; };
    while ((m = re.exec(s))) {
      html += text(s.slice(last, m.index));
      var disp = m[1] != null || m[2] != null, tex = m[1] || m[2] || m[3] || m[4] || '';
      var ref = disp ? '' : mathRef(tex);
      html += disp ? '</p><div class="eq">' + mathHtml(tex.trim(), true) + '</div><p>' : ref ? '<span' + refAttr(ref) + '>' + mathHtml(tex, false) + '</span>' : mathHtml(tex, false);
      last = re.lastIndex;
    }
    html = '<p>' + html + text(s.slice(last)) + '</p>';
    return html.replace(/<p>(\s|<br>)*<\/p>/g, '').replace(/<p>(<br>)+/g, '<p>').replace(/(<br>)+<\/p>/g, '</p>');
  }
  // The same text for the PNG's caption, which is plain: the LaTeX read back as ordinary symbols.
  function plainMath(str) {
    var SYM = { Omega: 'Ω', mu: 'µ', approx: '≈', parallel: '∥', times: '×', cdot: '·', infty: '∞', le: '≤', leq: '≤', ge: '≥', geq: '≥', pi: 'π', beta: 'β',
                alpha: 'α', Delta: 'Δ', delta: 'δ', lambda: 'λ', tau: 'τ', omega: 'ω', theta: 'θ', phi: 'φ', pm: '±', to: '→', rightarrow: '→', Rightarrow: '⇒',
                neq: '≠', ne: '≠', propto: '∝', sigma: 'σ', gamma: 'γ', epsilon: 'ε', varepsilon: 'ε', rho: 'ρ', degree: '°', circ: '°', ll: '≪', gg: '≫', sim: '~' };
    var SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻', '+': '⁺' };
    var tex = function (t) {
      t = t.replace(/\\(?:text|mathrm|mathit|mathbf|operatorname)\{([^{}]*)\}/g, '$1').replace(/_\{([^{}]*)\}/g, '_$1');
      for (var k = 0; k < 4; k++) t = t.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, function (_, a, b) { var w = function (x) { return /^[\w.µΩ]+$/.test(x) ? x : '(' + x + ')'; }; return w(a) + '/' + w(b); })
        .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)').replace(/\\(?:text|mathrm|mathit|mathbf|operatorname)\{([^{}]*)\}/g, '$1');
      return t.replace(/\\left|\\right/g, '').replace(/\\[,;:!]|\\ |~|\\quad|\\qquad/g, ' ')
        .replace(/\^\{([-+0-9]+)\}|\^([-+0-9])/g, function (_, a, b) { return (a || b).split('').map(function (c) { return SUP[c] || c; }).join(''); })
        .replace(/_\{([^{}]*)\}/g, '_$1').replace(/\\([A-Za-z]+)/g, function (_, w) { return SYM[w] || w; }).replace(/[{}]/g, '').replace(/ {2,}/g, ' ').trim();
    };
    return String(str || '').replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g, function (_, a, b) { return '\n' + tex(a || b) + '\n'; })
      .replace(/\$([^$\n]+?)\$|\\\(([^\n]+?)\\\)/g, function (_, a, b) { return tex(a || b); }).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
  }
  // the turns, through public/chatlog.js: a reply is read out once, when whole (#301). The log follows new text only if the
  // reader was already at its end, or has just asked something; scrolled up to read, it stays put.
  var CHAT_TURNS = 0;
  function renderChat() {
    var log = els.chatLog, list = state.chat;
    var follow = ChatLog.atBottom(log) || list.length > CHAT_TURNS;
    CHAT_TURNS = list.length;
    log.hidden = !list.length;
    ChatLog.render(log, list, { esc: escapeHtml, rich: richText });
    if (list.length && follow) log.scrollTop = log.scrollHeight;
  }


  // ---------- the words switch: copy the page's other writing (titles, notes, equations) into the schematic
  function setWordsChip() {}   // the Words switch is gone from the header; words stay off
  function setWords(on) {
    state.words = on;
    try { localStorage.setItem(WORDS_KEY, on ? '1' : '0'); } catch (e) {}
    setWordsChip();
    if (!on && state.circuit) { state.circuit.labels = []; if (state.original) state.original.labels = []; renderPaper(); }
    LV.scanned = null;   // read the view again, with or without the words
    if (on && state.frozen && state.capture) scan({ frozen: true, thumb: thumbOf() }).then(function () { if (state.frozen && comps().length) autoDescribe(); });
    toast(on ? 'Reading the words on the page too' : 'Words off');
  }

  // ---------- notes: written once the picture is frozen and the circuit is complete: a paragraph about the picture,
  // and the worked answer to whatever the page asks. They stream in; with `again` (after a change) the old text
  // stays on screen until the new one starts.
  var descCtrl = null, NOTE_FIELDS = { description: 1, question: 1, answer: 1 };
  function autoDescribe() { if (autoNotes()) describe(); else renderDesc(); }
  function describe(again) {
    if (!state.frozen || !state.capture || !comps().length) return;
    if (descCtrl) descCtrl.abort();
    var ctrl = descCtrl = new AbortController(), timer = setTimeout(function () { ctrl.abort(); }, 240000);
    state.describing = true; state.descError = ''; state.descFresh = {}; state.descSig = circuitSig(); state.descStale = false;
    if (again !== true) { state.description = ''; state.question = ''; state.answer = ''; }
    state.descCut = '';
    renderDesc(); renderHud();
    hudLog('… writing the notes');
    var body = { image: state.capture.dataUrl, mode: 'schematic', want: 'describe', hint: '', circuit: plainCircuit(state.capture.crop), words: state.words, stream: true };
    readStream('/api/analyze', body, ctrl.signal, function (ev) {
      if (ctrl !== descCtrl || ev.type !== 'text' || !NOTE_FIELDS[ev.field]) return;
      if (!state.descFresh[ev.field]) { state.descFresh[ev.field] = true; state[ev.field] = ''; }
      state[ev.field] += ev.delta;
      renderDesc();
    }).then(function (last) {
      if (ctrl !== descCtrl) return;
      var cutDesc = CutOff.read(last), descSplit = CutOff.split(last.description, cutDesc);   // the notes so far, the note once (#258)
      state.description = descSplit.text; state.question = last.question || ''; state.answer = last.answer || ''; saveRecentSoon();
      state.descCut = cutDesc.truncated ? cutDesc.note : '';
      if (state.descCut) toast(state.descCut, 'warn');
      hudLog(state.answer ? '✓ notes ready · question answered' : '✓ notes ready', 'ok');
    }).catch(function (err) { if (ctrl === descCtrl) state.descError = err && err.name === 'AbortError' ? 'The notes timed out. Try Refresh.' : (err && err.message) || 'Could not write the notes.'; })
      .then(function () { clearTimeout(timer); if (ctrl !== descCtrl) return; descCtrl = null; state.describing = false; state.descFresh = null; renderDesc(); renderHud(); });
  }
  function notesText() { return plainMath(state.description) + (state.question ? '\n\nQuestion: ' + plainMath(state.question) : '') + (state.answer ? '\n\nAnswer: ' + plainMath(state.answer) : ''); }
  function clearDesc() {
    if (descCtrl) { descCtrl.abort(); descCtrl = null; }
    state.descCut = ''; state.description = ''; state.question = ''; state.answer = ''; state.descError = ''; state.describing = false; state.descFresh = null; state.descSig = ''; state.descStale = false;
    renderDesc();
  }
  function renderDesc() {
    var manual = state.frozen && !!state.capture && !autoNotes() && comps().length && !state.describing && !state.description && !state.descError && !state.descCut;
    var show = state.frozen && (state.describing || state.description || state.descError || state.descCut || manual);
    els.descBox.hidden = !show; if (!show) return;
    els.descRefresh.textContent = manual ? 'Write' : 'Refresh';
    els.descRefresh.title = manual ? 'Have the AI explain this circuit and work out any question on the page' : 'Write the notes again for the current schematic';
    if (manual) {
      els.descText.classList.remove('busy');
      els.descText.textContent = 'Notes are not written automatically (Settings). Press Write to have the AI explain this circuit and work out any question on the page.';
      els.descQa.hidden = true; els.descRefresh.disabled = false;
      return;
    }
    var writing = state.describing && !state.descError;
    els.descText.classList.toggle('busy', writing && !state.description);
    if (state.descError) els.descText.textContent = state.descError;
    else if (!state.description) els.descText.innerHTML = writing ? '<span class="spin"></span>Describing the picture…' : '';   // cut off before any text: only the note (#258)
    else els.descText.innerHTML = richText(state.description);
    var qa = !!(state.question || state.answer);
    els.descQa.hidden = !qa;
    if (qa) {
      els.descQ.innerHTML = richText(state.question);
      els.descA.classList.toggle('busy', writing && !state.answer);
      if (state.answer) els.descA.innerHTML = richText(state.answer);
      else els.descA.innerHTML = writing ? '<span class="spin"></span>Working it out…' : '';
    }
    els.descRefresh.disabled = writing;
    var cutEl = $('.desc .cut-note'); if (cutEl) { cutEl.textContent = state.descCut || ''; cutEl.hidden = !state.descCut || writing || !!state.descError; }
    state.descStale = descIsStale();   // also when the notes finish while the schematic was being edited
    var stale = state.descStale && !writing;
    els.descBox.classList.toggle('stale', stale); els.descStale.hidden = !stale;
    els.descRefresh.textContent = stale ? 'Update' : 'Refresh';   // quiet either way: Save PNG is the screen's one primary (#314)
  }

  // ---------- the editable schematic
  // the range a part or net label is kept in when dragged or nudged: one constant, Schematic.EDIT_BOUNDS, which
  // normalize() also uses when it pulls far-out parts in (#357), so a pulled-in part is never flung by a first nudge
  var GRID_MAX = Schematic.EDIT_BOUNDS.hi, PART_LO = Schematic.EDIT_BOUNDS.lo, LABEL_LO = Schematic.EDIT_BOUNDS.labelLo;   // the renderer fits the picture to what is drawn
  function comps() { return state.circuit ? state.circuit.components : []; }
  function wires() { return state.circuit ? state.circuit.wires : []; }
  function labels() { return state.circuit ? (state.circuit.labels || (state.circuit.labels = [])) : []; }
  function findComp(id) { return comps().find(function (c) { return c.id === id; }) || null; }
  function typeLabel(t) { var e = TYPES.find(function (x) { return x.type === t; }); return e ? e.label : (EXTRA_TYPES[t] || t); }
  function nextId(type) {
    var e = TYPES.find(function (x) { return x.type === type; });
    return PartId.nextId(state.circuit, e ? e.id : 'X');   // public/partid.js: not an id another part has in any case
  }
  // Boxes in drawing units, measured from a rendered schematic: each part's symbol together with its name and value text
  // (g.comp and its g.lbl), and each line of words (g.free). The SVG draws 10 units to one drawing unit.
  function svgBoxes(svg) {
    var out = { parts: {}, words: {} }, screen = svg && svg.getScreenCTM && svg.getScreenCTM();
    if (!screen) return out;
    var inv = screen.inverse();
    $$('g.comp, g.lbl, g.free', svg).forEach(function (g) {
      var b, m; try { b = g.getBBox(); m = inv.multiply(g.getScreenCTM()); } catch (e) { return; }
      if (!b || !(b.width || b.height)) return;
      var xs = [], ys = [];
      [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].forEach(function (c) {
        var q = svg.createSVGPoint(); q.x = c[0]; q.y = c[1]; q = q.matrixTransform(m); xs.push(q.x / 10); ys.push(q.y / 10);
      });
      var r = { x0: Math.min.apply(null, xs), y0: Math.min.apply(null, ys), x1: Math.max.apply(null, xs), y1: Math.max.apply(null, ys) };
      var bag = g.classList.contains('free') ? out.words : out.parts, key = g.getAttribute(g.classList.contains('free') ? 'data-l' : 'data-id');
      var o = bag[key];
      bag[key] = o ? { x0: Math.min(o.x0, r.x0), y0: Math.min(o.y0, r.y0), x1: Math.max(o.x1, r.x1), y1: Math.max(o.y1, r.y1) } : r;
    });
    return out;
  }
  // The box a new part of this type takes with its labels, relative to its centre: drawn once off-screen, then kept.
  var OWN_BOX = {};
  function newPartBox(type, value, id) {
    var key = type + '|' + value + '|' + String(id).length;
    if (OWN_BOX[key]) return OWN_BOX[key];
    var holder = document.createElement('div'), box = null;
    holder.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none';
    try {
      holder.innerHTML = Schematic.render({ components: [{ id: id, type: type, value: value, x: 50, y: 50, rotation: 0, notes: '' }], wires: [], labels: [] }).svg;
      document.body.appendChild(holder);
      var r = svgBoxes($('svg', holder)).parts[id];
      if (r) box = { x0: r.x0 - 50, y0: r.y0 - 50, x1: r.x1 - 50, y1: r.y1 - 50 };
    } catch (e) { box = null; }
    holder.remove();
    if (box) OWN_BOX[key] = box;
    return box;
  }
  // An empty place in or under the drawing for a new part, clear of the parts with their labels, the writing and the
  // wires; the rows grow toward the paper's shape (public/freespot.js, #224). own: { type, value, id } of the new part.
  function freeSpot(own) {
    var list = comps(); if (!list.length && !labels().length) return { x: 20, y: 20 };
    var seen = svgBoxes($('svg', els.paper)), segs = [];
    var pts = list.map(function (c) { return { x: c.x, y: c.y, box: seen.parts[c.id] }; })
      .concat(labels().map(function (l, i) { return { x: +l.x, y: +l.y, box: seen.words[i] }; }));
    try {
      (Schematic.exportGeometry(state.circuit).wires || []).forEach(function (w) {
        for (var i = 1; i < (w.points || []).length; i++) segs.push({ x1: w.points[i - 1].x, y1: w.points[i - 1].y, x2: w.points[i].x, y2: w.points[i].y });
      });
    } catch (e) { segs = []; }   // a drawing the renderer refuses: keep clear of the parts at least
    var pw = els.paper.clientWidth, ph = els.paper.clientHeight;
    return FreeSpot.find(pts, segs, {
      width: 16,
      box: own ? newPartBox(own.type, own.value, own.id) : null,
      aspect: pw > 0 && ph > 0 ? Math.max(1, Math.min(3, pw / ph)) : undefined,
    });
  }
  function normRot(r) { var n = Math.round((Number(r) || 0) / 90) * 90; return ((n % 360) + 360) % 360; }
  function rotPt(p, r) {
    if (r === 90) return { x: -p.y, y: p.x };
    if (r === 180) return { x: -p.x, y: -p.y };
    if (r === 270) return { x: p.y, y: -p.x };
    return { x: p.x, y: p.y };
  }
  // ---------- wires from the keyboard (public/wirekeys.js, #222): while a wire is being placed the arrows and Tab walk
  // the pins in reading order and Enter picks them; { and } select wires, Delete removes the selected one.
  var WK = null, WK_FOCUS = false;   // WK_FOCUS: put the focus on the keyboard's pin at the next draw
  // the wires the pin picker reads (#345): the drawing's, plus a placeholder (a pin wired to itself) for each new box pin
  // named while wiring, so the new pin is a target and drawn before it is wired; the real wire then keeps it on the box
  function pickerWires() { return state.wiring && state.wiring.extra && state.wiring.extra.length ? wires().concat(state.wiring.extra) : wires(); }
  function wiringPins() {
    var out = [], ws = pickerWires();
    comps().forEach(function (c) { pinsOf(c, Schematic.pickerPins(c, ws)).forEach(function (p) { out.push({ id: p.key, x: p.x, y: p.y }); }); });
    return out.sort(function (a, b) { return Math.round(a.y / 4) - Math.round(b.y / 4) || a.x - b.x || (a.id < b.id ? -1 : 1); });
  }
  function startWiring() {
    WK = WireKeys.create(wiringPins()); WK.start();
    state.wiring = { first: null, extra: [] }; state.sel = null; WK_FOCUS = true;
    renderPaper();
  }
  function cancelWiring() { if (WK) WK.cancel(); WK = null; state.wiring = null; renderPaper(); }
  function wiringResult(r) {   // after a key or a click on a pin: a finished wire, or the next step
    if (!r || !r.handled) return false;
    if (r.wire) {
      WK = null; state.wiring = null;
      wires().push({ from: r.wire.from, to: r.wire.to, via: [] });
      state.sel = { kind: 'wire', i: wires().length - 1 }; HINT_LAST = '';
      HINT_SAY = 'Wire added: ' + WireKeys.wireName(r.wire).replace(/^Wire /, '') + '. Delete removes it.';
      changed();
      focusPaper();
    } else if (WK && WK.state().mode === 'placing') { state.wiring.first = WK.state().first; renderPaper(); }
    else cancelWiring();
    return true;
  }
  function focusPaper() { els.paper.focus({ preventScroll: true }); }
  // a part's pin targets: its own pins, or for a box every pin it has and any new one being named (#345), placed as the
  // drawing places them (Schematic.boxPins)
  function pinsOf(c, names) {
    names = names || Schematic.pickerPins(c, pickerWires());
    var type = Schematic.canonType(c.type), fixed = Schematic.PINS[type] && type !== 'other' ? Schematic.PINS[type] : null;
    var table = fixed || Schematic.boxPins(names), r = normRot(c.rotation), out = [];
    names.forEach(function (pin) { var q = table[pin]; if (!q) return; var p = rotPt(q, r); out.push({ key: c.id + '.' + pin, x: c.x + p.x, y: c.y + p.y }); });
    return out;
  }
  function isBox(c) { var t = Schematic.canonType(c.type); return !(Schematic.PINS[t] && t !== 'other'); }
  // the "New pin on [box] [name] Use pin" field: shown while wiring when the drawing has a box part
  function renderNewPin() {
    var boxes = state.wiring ? comps().filter(function (c) { return !isNet(c) && isBox(c); }) : [];
    els.newPin.hidden = !boxes.length;
    if (!boxes.length) return;
    var ids = boxes.map(function (c) { return c.id; }), was = els.newPinPart.value;
    if (Array.prototype.map.call(els.newPinPart.options, function (o) { return o.value; }).join('\n') !== ids.join('\n')) {
      els.newPinPart.innerHTML = ids.map(function (id) { return '<option>' + escapeHtml(id) + '</option>'; }).join('');
      if (ids.indexOf(was) >= 0) els.newPinPart.value = was;
    }
  }
  // a new pin name: wire to it as to any pin (the first end or the second); the wire, once made, adds it to the box
  function useNewPin() {
    if (!state.wiring || !WK) return;
    var id = els.newPinPart.value, name = els.newPinName.value.trim().toLowerCase();
    if (!id) { els.newPinName.focus(); return; }
    if (!name) { toast('Type a pin name first, like 8 or vcc', 'warn'); els.newPinName.focus(); return; }   // blank or spaces: say why nothing happened
    if (/[.\s]/.test(name)) { toast('A pin name has no dots or spaces', 'warn'); els.newPinName.focus(); return; }
    var key = id + '.' + name, first = WK.state().first;
    if (wiringPins().map(function (q) { return q.id; }).indexOf(key) < 0) state.wiring.extra.push({ from: key, to: key, via: [] });
    WK = WireKeys.create(wiringPins()); WK.start(); if (first) WK.pick(first);   // the walk again, with the new pin in it
    els.newPinName.value = '';
    wiringResult(WK.pick(key));
    if (state.wiring) { HINT_SAY = WireKeys.pinName(key) + ' is the first end. Pick the other end.'; WK_FOCUS = true; renderPaper(); }
  }

  function renderPaper() {
    var d = null, shown = shownCircuit(), inc = state.incoming, now = performance.now();
    // a new box pin named while wiring is drawn on the box at once, where its target is (#345): a wire from it to itself
    // gives the box the pin and draws no wire. Only the sheet's picture has it: d (problems, the simulator, state.drawn)
    // is rendered from the drawing alone, so the placeholder never reaches anything but the pixels
    var pend = state.wiring && state.wiring.extra && state.wiring.extra.length ? state.wiring.extra : null, pic = null;
    var screen = function (c) { try { return Schematic.render(c, { screen: true }); } catch (e) { return null; } };   // the sheet's drawing: grid, no backing rect (#315)
    if (shown && shown.components.length) d = screen(shown);
    if (d && pend) pic = screen(Object.assign({}, shown, { wires: (shown.wires || []).concat(pend) }));
    state.drawn = d;
    els.title.textContent = state.title || 'Schematic';
    els.title.title = state.title || 'Schematic';   // the strip ends a long title in an ellipsis; the whole of it here
    if (d) els.paper.innerHTML = (pic || d).svg;
    if (d) {   // hovering a part on the schematic shows its readout
      var gs = {}; $$('g.comp', els.paper).forEach(function (g) { gs[g.getAttribute('data-id')] = g; });
      shown.components.forEach(function (c) { var g = gs[c.id]; if (!g) return; var t = document.createElementNS('http://www.w3.org/2000/svg', 'title'); t.textContent = c.id + ' · ' + typeLabel(c.type) + (c.value ? ' · ' + c.value : '') + (c.role ? '\n' + c.role : ''); g.insertBefore(t, g.firstChild); });
      // a part the model could not read for sure shows its label in amber with a "?" until it is checked or its value is typed in
      var lbls = {}; $$('g.lbl', els.paper).forEach(function (g) { lbls[g.getAttribute('data-id')] = g; });
      shown.components.forEach(function (c) {
        if (!c.unclear) return;
        var g = gs[c.id], l = lbls[c.id], tip = g && g.querySelector('title'), texts, last;
        if (g) g.classList.add('unsure');
        if (tip) tip.textContent += '\nCheck: ' + c.unclear;
        if (!l) return;
        l.classList.add('unsure');
        texts = l.querySelectorAll('text'); last = texts[texts.length - 1];
        if (last) { var q = document.createElementNS('http://www.w3.org/2000/svg', 'tspan'); q.setAttribute('class', 'q'); q.textContent = ' ?'; last.appendChild(q); }
      });
    }
    else if (state.busy && TR.tracer && TR.tracer.count) { els.paper.innerHTML = ''; els.paper.appendChild(TR.paperGhost); TR.pctx.putImageData(TR.tracer.image([81, 73, 65], 1, null), 0, 0); }   // the ink skeleton while the first read is in flight
    else { var es = States.emptyFor({ busy: state.busy, circuit: !!state.circuit, live: state.live, noKey: state.noKey, canEdit: state.frozen || !!state.frames, frozen: state.frozen, failed: !!state.readFailed, emptyRead: !!state.emptyRead, canLive: !!state.frames }); els.paper.innerHTML = emptyState(es.msg, es.acts || es.act); }
    if (d && inc) {
      var cls = function (t) { var age = now - t; return age < GHOST_MS ? 'ghost' : age < GHOST_MS + 700 ? 'settle' : ''; };
      shown.components.forEach(function (c) {
        var k = inc.at[c.id] && !inc.known[c.id] ? cls(inc.at[c.id]) : '';
        if (k) $$('g[data-id]', els.paper).forEach(function (g) { if (g.getAttribute('data-id') === c.id) g.classList.add(k); });
      });
      shown.wires.forEach(function (w, i) {
        if (!w._key) return;
        var p = $('polyline.wire[data-w="' + i + '"]', els.paper), k = cls(inc.at[w._key]);
        if (p) { p.setAttribute('data-key', w._key); if (k) p.classList.add(k); }
      });
      (shown.labels || []).forEach(function (l, i) {
        if (!l._key) return;
        var g = $('g.free[data-l="' + i + '"]', els.paper), k = cls(inc.at[l._key]);
        if (g) { g.setAttribute('data-key', l._key); if (k) g.classList.add(k); }
      });
    }
    if (REVEAL) revealApply();   // a redraw during the trace keeps showing only what the line has reached
    var problems = (d ? d.problems : []).concat(state.pullNote ? [state.pullNote] : []);
    renderSim(d, shown);
    els.problems.hidden = !problems.length || !!inc;   // half-arrived wires are not problems yet
    els.problems.textContent = problems.join(' · ');
    els.undoBtn.disabled = !state.original || JSON.stringify(state.circuit) === JSON.stringify(state.original);
    var svg = $('svg', els.paper);
    if (svg && state.frozen) {
      var layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      layer.setAttribute('class', 'pins');
      comps().forEach(function (comp) {
        pinsOf(comp).forEach(function (p) {
          var c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          c.setAttribute('cx', p.x * 10); c.setAttribute('cy', p.y * 10); c.setAttribute('r', 7);
          c.setAttribute('data-pin', p.key);
          var at = state.wiring && WK && WK.state().cursor === wiringPins().map(function (q) { return q.id; }).indexOf(p.key);
          c.setAttribute('class', 'pin' + (state.wiring && state.wiring.first === p.key ? ' first' : '') + (at ? ' at' : ''));
          if (state.wiring) {   // one pin in the tab order (the keyboard's), the others reached with the arrows (#222)
            c.setAttribute('tabindex', at ? '0' : '-1'); c.setAttribute('role', 'button');
            c.setAttribute('aria-label', WireKeys.pinName(p.key) + (state.wiring.first === p.key ? ', the first end' : ''));   // "U1 pin 8" (#345)
          }
          layer.appendChild(c);
        });
      });
      svg.appendChild(layer);
    }
    els.paper.classList.toggle('wiring', !!state.wiring);
    renderNewPin();
    if (state.wiring && WK_FOCUS) { WK_FOCUS = false; var atPin = $('.pins circle.at', els.paper); if (atPin) atPin.focus({ preventScroll: true }); }
    applySelection();
    if (state.frozen) renderInspector();
    paperLabel();
  }
  function applySelection() {
    $$('.sel', els.paper).forEach(function (el) { el.classList.remove('sel'); });
    var s = state.sel; if (!s) return;
    if (s.kind === 'comp') $$('g.comp, g.lbl', els.paper).forEach(function (g) { if (g.getAttribute('data-id') === s.id) g.classList.add('sel'); });
    else if (s.kind === 'label') $$('g.free', els.paper).forEach(function (g) { if (Number(g.getAttribute('data-l')) === s.i) g.classList.add('sel'); });
    else $$('polyline.wire', els.paper).forEach(function (p) {
      if (Number(p.getAttribute('data-w')) !== s.i) return;
      p.classList.add('sel'); p.setAttribute('role', 'img'); p.setAttribute('aria-label', WireKeys.wireName(wires()[s.i]));   // the selected wire has a name (#222)
    });
  }
  function select(sel) {
    var was = state.sel; state.sel = sel; HINT_LAST = '';
    // one voice per step: the focused part says its own name (parts.js). The role=status hint says the keys once, when
    // a part is selected from nothing selected, and stays quiet while the selection walks from part to part (#401)
    if (sel && sel.kind === 'comp' && !(was && was.kind === 'comp')) KEYS_PENDING = true;
    if (was && was.kind === 'label' && !(sel && sel.kind === 'label' && sel.i === was.i)) dropEmptyLabelsNow();   // leaving a label
    applySelection(); renderInspector(); paperLabel();
  }
  // A label whose text was cleared can't be seen or clicked again, so it goes when you leave it (#137). Its last
  // text is what one undo brings back: while the text is empty no history entry is made (popText's input handler).
  function dropEmptyLabelsNow() {
    if (!state.circuit) return false;
    var had = labels(), next = ScanMath.dropEmptyLabels(state.circuit).labels;
    if (next.length === had.length) return false;
    var cur = state.sel && state.sel.kind === 'label' ? had[state.sel.i] : null, j = cur ? next.indexOf(cur) : -1;
    state.circuit.labels = next;
    if (cur) state.sel = j >= 0 ? { kind: 'label', i: j } : null;   // the selection follows its label, or goes with it
    changed('label-drop');
    return true;
  }
  // ---------- choosing parts from the keyboard (public/partnav.js)
  // On a frozen drawing, [ and ] select the part before or after the selected one in reading order, and Enter selects
  // the part that has focus (parts.js lets Tab and the arrows reach them). The selected part also takes focus, so its
  // ring and card show, and the drawing's label names it for screen readers.
  function navParts() { return comps().filter(function (c) { return c && !isNet(c); }); }
  function paperLabel() {
    var n = navParts().length, s = state.sel, c = s && s.kind === 'comp' ? findComp(s.id) : null, w = s && s.kind === 'wire' ? wires()[s.i] : null;
    var l = 'Schematic' + (n ? ', ' + n + ' part' + (n === 1 ? '' : 's') : '');
    if (state.frozen && n) l += c ? '. Selected: ' + PartNav.partLabel(c) : w ? '. Selected: ' + WireKeys.wireName(w) : '. Press Tab or the arrows to select a part';
    if (els.paper.getAttribute('aria-label') !== l) els.paper.setAttribute('aria-label', l);
  }
  function focusPart(id) {
    var g = [].slice.call(els.paper.querySelectorAll('g.comp')).filter(function (x) { return x.getAttribute('data-id') === id; })[0];
    if (g && g.getAttribute('tabindex') != null) g.focus();
  }
  // what a selected part's keys are, said once on selection (#401)
  var KEYS_SEL = 'Tab or arrows: next part. Enter: edit its value. Alt+arrows: nudge. R rotates, ⌫ deletes.', KEYS_PENDING = false;
  // Tab and Shift+Tab, and the arrows, walk the parts in reading order (the order [ and ] take) and select each; Tab past
  // the last part (Shift+Tab before the first) leaves the drawing as usual (#401)
  function walkKey(e) {
    var arrow = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    var dir = e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : arrow && !e.shiftKey ? arrow : 0;
    if (!dir) return false;
    var list = navParts(); if (!list.length) return false;
    var s = state.sel, cur = s && s.kind === 'comp' && findComp(s.id) ? s.id : null;
    if (e.key === 'Tab' && cur && cur === PartNav.nextPart(list, null, -dir)) return false;   // at the end that way: Tab goes on out
    var id = PartNav.nextPart(list, cur, dir); if (id == null) return false;
    e.preventDefault(); e.stopPropagation(); select({ kind: 'comp', id: id }); focusPart(id);
    return true;
  }
  function partNavKey(e) {
    if (!state.frozen || e.metaKey || e.ctrlKey || e.altKey || els.latexDialog.open || els.recentDialog.open) return;
    if (state.wiring && WK) {   // placing a wire: the pins have the keys
      if (e.key === 'Escape') return;   // the page's own Escape cancels, wherever the focus is
      if (wiringResult(WK.key({ key: e.key, shiftKey: e.shiftKey }))) {
        e.preventDefault(); e.stopPropagation();
        if (state.wiring) { WK_FOCUS = true; renderPaper(); }
      }
      return;
    }
    if (e.key === '{' || e.key === '}') {   // walk the wires (#222)
      var cw = state.sel && state.sel.kind === 'wire' ? state.sel.i : -1, wi = WireKeys.nextWire(wires().length, cw, e.key);
      if (wi < 0) return;
      e.preventDefault(); HINT_SAY = 'Selected: ' + WireKeys.wireName(wires()[wi]) + '. Delete removes it.';
      select({ kind: 'wire', i: wi }); focusPaper();
      return;
    }
    if (walkKey(e)) return;
    if (e.key === '[' || e.key === ']') {
      var s = state.sel, cur = s && s.kind === 'comp' ? s.id : null;
      var id = PartNav.nextPart(navParts(), cur, e.key === ']' ? 1 : -1);
      if (id == null) return;
      e.preventDefault(); select({ kind: 'comp', id: id }); focusPart(id);
    } else if (e.key === 'Enter') {   // the part with focus (or the selected one): select it and go to its Value (#401)
      var g = e.target.closest && e.target.closest('g.comp'), sel = state.sel && state.sel.kind === 'comp' ? state.sel.id : null;
      var pid = g ? g.getAttribute('data-id') : sel; if (!pid || !findComp(pid)) return;
      e.preventDefault();
      if (pid !== sel) select({ kind: 'comp', id: pid });
      els.popValue.focus(); els.popValue.select();
    }
  }
  // What each field shows. A field being typed in is not rewritten, unless the selection has moved to another part or
  // label meanwhile (a click on the drawing can leave the focus in the field): then it shows that one's text (#200).
  var FIELD_FOR = { id: null, value: null, text: null };
  var INSP_SHOWN = '';   // the selection the inspector was last scrolled to
  var HINT_SAY = '', HINT_LAST = '';   // a sentence for the role=status hint at the next render: what a key just did (#222)
  function renderInspector() {
    var selKey = state.sel ? JSON.stringify(state.sel) : '';
    if (selKey !== INSP_SHOWN) {   // a new selection: bring its inspector into view (a short window cuts it off) (#228)
      INSP_SHOWN = selKey;
      if (selKey && !els.inspector.hidden) requestAnimationFrame(function () { Motion.scrollIntoView(els.inspector); });
    }
    var s = state.sel, comp = s && s.kind === 'comp' ? findComp(s.id) : null, wire = s && s.kind === 'wire' ? wires()[s.i] : null, label = s && s.kind === 'label' ? labels()[s.i] : null;
    els.inspLabel.hidden = !label;
    if (state.wiring) {
      els.inspHint.textContent = WK ? WK.state().hint : 'Click the first pin of the new wire. Esc cancels.';   // role=status: read out at each step
      els.inspHint.hidden = false; els.inspHint.classList.remove('vh'); els.inspComp.hidden = true; els.inspWire.hidden = true;
      return;
    }
    // the hint (role=status) stays in the accessibility tree while a selection shows, visually hidden, so what { } or
    // Delete just did is read out (#222)
    var picked = !!(comp || wire || label), said = HINT_SAY; HINT_SAY = ''; if (said) HINT_LAST = said;
    els.inspHint.hidden = false; els.inspHint.classList.toggle('vh', picked);
    if (picked && said) { els.inspHint.textContent = said; KEYS_PENDING = false; }   // otherwise left as it is: a redraw must not cut the sentence off
    else if (comp && KEYS_PENDING) { els.inspHint.textContent = KEYS_SEL; KEYS_PENDING = false; }
    els.inspComp.hidden = !comp; els.inspWire.hidden = !wire;
    if (comp) {
      fillTypeOptions(els.popType, comp.type);
      els.popType.value = comp.type;
      if (document.activeElement !== els.popId || FIELD_FOR.id !== comp) els.popId.value = comp.id;
      if (document.activeElement !== els.popValue || FIELD_FOR.value !== comp) els.popValue.value = comp.value || '';
      FIELD_FOR.id = FIELD_FOR.value = comp;
      els.popRef.textContent = comp.id; els.popKind.textContent = typeLabel(comp.type);
      els.popRole.textContent = comp.role || ''; els.popRole.hidden = !comp.role;
      els.popUnsure.hidden = !comp.unclear; if (comp.unclear) els.popUnsureText.textContent = comp.unclear;
      els.popUnsure.classList.toggle('ours', ScanMath.isOurNote(comp));   // our checks' notes say "Check:", the model's "Check on the paper:"
    } else if (wire) {
      els.wireLabel.textContent = wire.from + ' → ' + wire.to;
    } else if (label) {
      if (document.activeElement !== els.popText || FIELD_FOR.text !== label) els.popText.value = label.text || '';
      FIELD_FOR.text = label;
      els.popSize.value = Number(label.size) >= 1.5 ? '2' : Number(label.size) > 0 && Number(label.size) < 0.85 ? '0.7' : '1';
    } else {
      var keep = HINT_LAST && els.inspHint.textContent === HINT_LAST;   // "Wire deleted…" stays until the selection changes
      els.inspHint.textContent = said || (keep ? HINT_LAST : comps().length ? 'Click a part, or Tab into the drawing and use the arrows, to change it.' : 'Add a part to start.');
    }
    renderReadout(); markSimRow(); renderKeys(!!comp);
  }
  // the status line's key hints: only keys that work now (#401)
  function renderKeys(sel) { $$('[data-when]', els.statusLine).forEach(function (k) { k.hidden = (k.getAttribute('data-when') === 'sel') !== sel; }); }
  // the readout under the fields (#317): what the selected part is doing, while Simulate is on and has a result for it.
  // A part with several values (a transistor) or an open switch has its line in the table instead.
  function renderReadout() {
    var s = state.sel, comp = s && s.kind === 'comp' && !state.wiring ? findComp(s.id) : null;
    var p = comp && SIM_LAST && SIM_LAST.parts ? SIM_LAST.parts[comp.id] : null;
    var on = !!(state.sim && p && !p.lines && !p.open);
    els.popRead.hidden = !on;
    if (!on) return;
    var fmt = Simulate.format;
    els.readV.innerHTML = unitHtml(fmt(p.v, 'V'));
    els.readI.innerHTML = unitHtml(fmt(Math.abs(p.i), 'A'));
    els.readP.innerHTML = p.kind === 'E' ? '<span class="n">—</span>' : unitHtml(fmt(p.p, 'W'));
  }
  // "7.16 mA" -> its number and its unit apart, so the digits line up and the unit reads quieter (#317); U+2212 for minus
  function splitUnit(s) { var m = /^(-?\d[\d.]*)\s+(\S+)$/.exec(String(s == null ? '' : s)); return m ? [m[1].replace('-', '\u2212'), m[2]] : null; }
  function unitHtml(s) { var u = splitUnit(s); return u ? '<span class="n">' + u[0] + '</span><u>' + escapeHtml(u[1]) + '</u>' : escapeHtml(s || ''); }
  // the selected part's row in the Simulate table (#317)
  function markSimRow() {
    var id = state.sel && state.sel.kind === 'comp' ? state.sel.id : null;
    $$('tr[data-id]', els.simTable).forEach(function (tr) {
      var on = tr.getAttribute('data-id') === id, b = $('.sim-pick', tr);
      tr.classList.toggle('sel', on);
      if (b) { if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }
    });
  }
  function fillTypeOptions(sel, current) {
    var types = TYPES.map(function (t) { return t.type; });
    if (current && types.indexOf(current) < 0) types.push(current);
    var html = types.map(function (t) { return '<option value="' + t + '">' + typeLabel(t) + '</option>'; }).join('');
    if (sel.innerHTML !== html) sel.innerHTML = html;
  }
  // key: the kind of edit, for undo ("value:R1" typing a value, "label:2" typing a label, "move:R1" an arrow-key nudge):
  // a run of the same kind of edit, each at most a second after the last, undoes in one step. Other edits pass none.
  // Try again, from the error banner or the frozen sheet (#436): the same read again. Frozen, the focus then lands on the
  // result: the first part in reading order, or the sheet's message when the read gave none.
  function retryRead() {
    if (state.frozen) scan({ frozen: true, thumb: thumbOf() }).then(function () {
      if (!state.frozen) return;
      var first = PartNav.nextPart(navParts(), null, 1);
      if (first) { select({ kind: 'comp', id: first }); setTimeout(function () { focusPart(first); }, 0); autoDescribe(); }
      else { var m = els.paper.querySelector('.empty p'); if (m) m.focus(); }
    });
    else { LV.failedAt = 0; LV.scanned = null; }
    showError(null);
  }
  function changed(key) { state.readCut = ''; state.emptyRead = false;   /* an edit: the read's cut-off note no longer describes the drawing */ recheckNotes(); renderPaper(); renderMeta(); histPush(key); saveRecentSoon(); }

  // ---------- edit history: every hand edit (and every change the conversation makes) can be stepped back and forward
  // (public/history.js: at most 200 entries; same-key edits a second apart merge)
  var HIST = History.create(200);
  // a different drawing starts over (a new read, a Recent drawing, Clear): its undo history, and the switches flipped and
  // wipers turned by hand in the last one, so each switch starts as drawn (#218). Undo and redo keep them.
  function histReset() {
    History.reset(HIST, state.circuit ? JSON.stringify(state.circuit) : null);
    state.simOpen = {}; state.simWiper = {};
  }
  function histPush(key) {
    if (!state.circuit) return;
    History.push(HIST, JSON.stringify(state.circuit), key, Date.now());
  }
  function histStep(d) {
    var snap = History.step(HIST, d);
    if (snap === null) { toast(d < 0 ? 'Nothing to undo' : 'Nothing to redo', 'warn'); return; }
    state.circuit = JSON.parse(snap);
    if (HINT_LAST) { HINT_LAST = ''; els.inspHint.textContent = ''; }   // "R1 deleted." is not true after an undo (#401); emptying says nothing
    if (state.sel && state.sel.kind === 'comp' && !findComp(state.sel.id)) state.sel = null;
    if (state.sel && state.sel.kind !== 'comp') state.sel = null;
    state.wiring = null;
    renderPaper(); renderMeta(); saveRecentSoon();
    toast(d < 0 ? 'Undo' : 'Redo', 'ok');
  }

  function addPart(type) {
    if (!state.circuit) state.circuit = { components: [], wires: [], labels: [] };
    if (type === 'wire') { startWiring(); return; }
    if (type === 'text') { var sp = freeSpot(); labels().push({ text: 'Text', x: sp.x, y: sp.y, size: 1 }); state.sel = { kind: 'label', i: labels().length - 1 }; changed(); els.popText.focus(); els.popText.select(); return; }
    var e = TYPES.find(function (x) { return x.type === type; }), id = nextId(type), value = e ? e.value : '';
    var spot = freeSpot({ type: type, value: value, id: id });
    comps().push({ id: id, type: type, value: value, x: spot.x, y: spot.y, rotation: 0, notes: '' });
    state.sel = { kind: 'comp', id: id };
    changed();
  }
  function deleteSelection() {
    var s = state.sel; if (!s || !state.circuit) return;
    // where the focus was when the delete started: the drawing, or the inspector whose controls are about to hide (#413)
    var ae = document.activeElement, next = null, wasIn = !!(ae && ae.closest && ae.closest('#paper, #inspector'));
    if (s.kind === 'comp') {
      var list = navParts(), after = PartNav.nextPart(list, s.id, 1);
      next = after !== s.id ? after : null;   // the next part in reading order goes on being selected (#401)
      var split = Schematic.endSplitter(comps());   // read before the part goes, so its own ends still name it (#292)
      state.circuit.wires = wires().filter(function (w) { return !touches(w, s.id, split); });
      state.circuit.components = comps().filter(function (c) { return c.id !== s.id; });
    } else if (s.kind === 'label') state.circuit.labels = labels().filter(function (l, i) { return i !== s.i; });
    else { HINT_SAY = 'Wire deleted: ' + WireKeys.wireName(wires()[s.i]).replace(/^Wire /, '') + '.'; state.circuit.wires = WireKeys.removeWire(wires(), s.i); }
    if (s.kind === 'comp') { HINT_SAY = s.id + ' deleted.'; HINT_LAST = ''; }   // said, then the next part says itself as it takes focus
    state.sel = next ? { kind: 'comp', id: next } : null;
    changed();
    if (next) { if (wasIn) { focusPart(next); setTimeout(function () { if (state.sel && state.sel.id === next) focusPart(next); }, 0); } }   // again after the redraw: parts.js puts focus back near where it was
    else if (s.kind === 'wire' || wasIn) focusPaper();   // { or } goes on from here; with no part left, the drawing
    if (wasIn) setTimeout(function () { var a = document.activeElement; if (!a || a === document.body || !a.isConnected) focusPaper(); }, 0);   // never left on <body>
  }
  function touches(w, id, split) { var f = split || Schematic.endSplitter(comps()), a = f(w.from), b = f(w.to); return !!(a && a.id === id) || !!(b && b.id === id); }
  function renameComp(comp, newId) {
    newId = String(newId || '').trim();
    if (newId === comp.id) return;
    var ok = PartId.checkId(state.circuit, comp.id, newId);   // public/partid.js: no ".", no spaces, no clash in any case
    if (!ok.ok) { toast(ok.why, 'bad'); els.popId.value = comp.id; return; }
    PartId.renameId(state.circuit, comp.id, newId);   // the part and every wire end that was on it
    state.sel = { kind: 'comp', id: newId };
    changed();
  }
  function rotateSelected() { var c = state.sel && state.sel.kind === 'comp' && findComp(state.sel.id); if (c) { c.rotation = (normRot(c.rotation) + 90) % 360; changed(); } }
  function moveSelected(dx, dy) {
    var s = state.sel, l = s && s.kind === 'label' ? labels()[s.i] : null;
    if (l) { l.x = clamp(l.x + dx, LABEL_LO, GRID_MAX); l.y = clamp(l.y + dy, LABEL_LO, GRID_MAX); changed(); return; }   // each nudge its own undo step (#401)
    var c = s && s.kind === 'comp' && findComp(s.id); if (c) { c.x = clamp(c.x + dx, PART_LO, GRID_MAX); c.y = clamp(c.y + dy, PART_LO, GRID_MAX); changed(); }
  }
  function unitsPerPx() {
    var svg = $('svg', els.paper); if (!svg) return 0.1;
    var vb = svg.viewBox.baseVal, box = svg.getBoundingClientRect();
    return Math.max(vb.width / Math.max(1, box.width), vb.height / Math.max(1, box.height)) / 10;   // the sheet letterboxes it (meet): the larger ratio is the drawn scale
  }

  function initEditor() {
    fillTypeOptions(els.addType, null);
    var wireOpt = document.createElement('option'); wireOpt.value = 'wire'; wireOpt.textContent = 'Wire'; els.addType.appendChild(wireOpt);
    var textOpt = document.createElement('option'); textOpt.value = 'text'; textOpt.textContent = 'Text'; els.addType.appendChild(textOpt);
    els.addType.value = 'resistor';
    els.newPin.addEventListener('submit', function (e) { e.preventDefault(); useNewPin(); });
    els.addBtn.addEventListener('click', function () { addPart(els.addType.value); });
    els.undoBtn.addEventListener('click', function () { if (!state.original) return; state.circuit = copy(state.original); state.sel = null; state.wiring = null; changed(); toast('Back to what was read', 'ok'); });
    els.pngBtn.addEventListener('click', savePng);
    els.svgBtn.addEventListener('click', saveSvg);
    els.pdfBtn.hidden = !(desktop && desktop.exportPdf);
    initExportMenu(); initMoreMenu();
    var narrowMq = window.matchMedia('(max-width: 1279px)');   // the rail goes below 1280px: the notes move to the instruments (#316)
    var notesFocus = null;   // the last element focused in the notes: the rail's hiding blurs it before the change event runs
    els.descBox.addEventListener('focusin', function (e) { notesFocus = e.target; });
    document.addEventListener('pointerdown', function (e) { if (!els.descBox.contains(e.target)) notesFocus = null; }, true);
    document.addEventListener('focusin', function (e) { if (!els.descBox.contains(e.target)) notesFocus = null; });
    placeNotes(narrowMq.matches);
    narrowMq.addEventListener('change', function (e) { placeNotes(e.matches, notesFocus); });
    els.pdfBtn.addEventListener('click', savePdf);
    initLatexExport();
    initSim();
    initRecent();
    els.clearBtn.addEventListener('click', function () { if (state.frozen) retake(); clearAll(); toast('Cleared', 'ok'); });
    els.askbar.addEventListener('submit', function (e) { e.preventDefault(); askAI(); });

    // inspector
    els.popType.addEventListener('change', function () { var c = state.sel && findComp(state.sel.id); if (c) { c.type = els.popType.value; changed(); } });
    // Enter in the Value, Id or Text field commits and gives focus back to the drawing (the selected part, or the
    // drawing itself), so R, Delete and the arrows act on the part again; Escape in Value or Id puts back what the
    // field had when it got focus, with no undo entry left by the typing (#139). public/editkeys.js: fieldKeyFor.
    var FIELD = null;   // { el, value, unclear, id, histAt, histSnap } when a field got focus
    [els.popValue, els.popId, els.popText].forEach(function (el) {
      el.addEventListener('focus', function () {
        var c = state.sel && state.sel.kind === 'comp' ? findComp(state.sel.id) : null;
        FIELD = { el: el, value: el.value, unclear: c ? c.unclear : '', id: c ? c.id : null, histAt: HIST.i, histSnap: HIST.stack[HIST.i] };
      });
      el.addEventListener('keydown', function (e) {
        var act = EditKeys.fieldKeyFor(e); if (!act) return;
        if (act === 'cancel' && el === els.popText) return;   // a label's text has no "before" to go back to: Esc does nothing here
        e.preventDefault(); e.stopPropagation();
        if (act === 'cancel') fieldCancel(el);
        el.blur();   // commits: Id's rename runs on change, an emptied label goes on blur (#137)
        fieldFocusBack();
        setTimeout(fieldFocusBack, 0);   // a redraw (a rename, a value put back) makes its parts focusable just after this
      });
    });
    function fieldCancel(el) {
      var f = FIELD; if (!f || f.el !== el) return;
      el.value = f.value;   // for Id, the rename on change then sees no change
      if (el !== els.popValue) return;
      var c = f.id != null ? findComp(f.id) : null; if (!c || (c.value || '') === f.value) return;
      c.value = f.value; c.unclear = f.unclear;
      // the entries the typing made go, so undo goes to what was there before the field was used
      if (HIST.i > f.histAt && HIST.stack[f.histAt] === f.histSnap) { HIST.stack.length = f.histAt + 1; HIST.i = f.histAt; HIST.key = ''; }
      recheckNotes(); renderPaper(); renderMeta(); renderInspector(); saveRecentSoon();
      histPush();   // adds nothing when the circuit is back to the entry it had
    }
    function fieldFocusBack() {
      var s = state.sel, at = document.activeElement;
      if (at && at !== els.paper && at !== document.body && !(at.closest && at.closest('g.comp'))) return;   // focus has gone elsewhere since: leave it
      if (s && s.kind === 'comp') { focusPart(s.id); if (document.activeElement && document.activeElement.closest && document.activeElement.closest('g.comp')) return; }
      els.paper.focus({ preventScroll: true });
    }
    els.popValue.addEventListener('input', function () { var c = state.sel && findComp(state.sel.id); if (c) { var had = c.unclear; c.value = els.popValue.value; if (c.unclear && !ScanMath.isOurNote(c)) c.unclear = ''; changed('value:' + c.id); if (had || c.unclear) renderInspector(); } });   // a value typed in is checked
    els.popSure.addEventListener('click', function () { var c = state.sel && findComp(state.sel.id); if (c) { c.unclear = ''; delete c.unclearBy; c.sureValue = c.value || ''; renderInspector(); changed(); toast(c.id + ' checked', 'ok'); } });
    els.popId.addEventListener('change', function () { var c = state.sel && findComp(state.sel.id); if (c) renameComp(c, els.popId.value); });
    els.popRotate.addEventListener('click', rotateSelected);
    els.popDelete.addEventListener('click', deleteSelection);
    els.wireDelete.addEventListener('click', deleteSelection);
    els.popText.addEventListener('input', function () {
      var l = state.sel && state.sel.kind === 'label' && labels()[state.sel.i]; if (!l) return;
      l.text = els.popText.value;
      if (l.text.trim()) changed('label:' + state.sel.i);
      else { renderPaper(); renderMeta(); }   // empty for now: no history entry, so undo after it is dropped brings its text back
    });
    function leaveText() { if (dropEmptyLabelsNow()) { applySelection(); renderInspector(); paperLabel(); } }
    els.popText.addEventListener('change', leaveText);
    els.popText.addEventListener('blur', leaveText);
    els.popSize.addEventListener('change', function () { var l = state.sel && state.sel.kind === 'label' && labels()[state.sel.i]; if (l) { l.size = Number(els.popSize.value) || 1; changed(); } });
    els.labelDelete.addEventListener('click', deleteSelection);

    // click, drag and wire placement on the drawing (only while frozen)
    var drag = null;
    els.paper.addEventListener('pointerdown', function (e) {
      if (!state.circuit || !state.frozen) return;
      if (state.wiring) {
        var pin = e.target.closest('circle[data-pin]'); if (!pin) return;
        if (!WK) { WK = WireKeys.create(wiringPins()); WK.start(); }
        e.preventDefault();   // keep the focus where the keyboard put it
        wiringResult(WK.pick(pin.getAttribute('data-pin')));
        return;
      }
      var f = e.target.closest('g.free');
      if (f) {   // a line of words: select and drag
        var li = Number(f.getAttribute('data-l')), lb = labels()[li]; if (!lb) return;
        select({ kind: 'label', i: li });
        drag = { label: li, x0: lb.x, y0: lb.y, px: e.clientX, py: e.clientY, upp: unitsPerPx() };
        els.paper.setPointerCapture(e.pointerId); e.preventDefault();
        return;
      }
      var g = e.target.closest('g.comp, g.lbl');
      if (!g) {
        var w = e.target.closest('polyline[data-w]');
        select(w ? { kind: 'wire', i: Number(w.getAttribute('data-w')) } : null);
        return;
      }
      var id = g.getAttribute('data-id'), c = findComp(id); if (!c) return;
      select({ kind: 'comp', id: id });
      drag = { id: id, x0: c.x, y0: c.y, px: e.clientX, py: e.clientY, upp: unitsPerPx() };
      els.paper.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    els.paper.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var c = drag.label != null ? labels()[drag.label] : findComp(drag.id); if (!c) return;
      var lo = drag.label != null ? LABEL_LO : PART_LO;
      var nx = clamp(Math.round((drag.x0 + (e.clientX - drag.px) * drag.upp) / 2) * 2, lo, GRID_MAX);
      var ny = clamp(Math.round((drag.y0 + (e.clientY - drag.py) * drag.upp) / 2) * 2, lo, GRID_MAX);
      if (nx !== c.x || ny !== c.y) { c.x = nx; c.y = ny; renderPaper(); }
    });
    els.paper.setAttribute('tabindex', '0'); els.paper.setAttribute('role', 'group');   // focusable: [ and ] select parts
    els.paper.addEventListener('keydown', partNavKey, true);   // first: on a frozen drawing the arrows walk the parts (#401)
    var endDrag = function () { if (drag) { drag = null; renderMeta(); histPush(); } };
    els.paper.addEventListener('pointerup', endDrag); els.paper.addEventListener('pointercancel', endDrag);

    document.addEventListener('keydown', function (e) {
      var settingsEl = document.getElementById('settingsSheet');
      if (e.key === 'Escape' && state.wiring && !els.latexDialog.open && !els.recentDialog.open && !(settingsEl && !settingsEl.hidden)) {
        e.preventDefault(); cancelWiring(); focusPaper(); return;   // wherever the focus is, a field or a button included (#222)
      }
      var act = EditKeys.editKeyFor(e, {   // public/editkeys.js: nothing behind a dialog or sheet, in a field, or with ⌘R / ⌘⌫
        frozen: state.frozen, hasSel: !!state.sel, wiring: !!state.wiring,
        dialogOpen: !!(els.latexDialog.open || els.recentDialog.open), settingsOpen: !!(settingsEl && !settingsEl.hidden), setupOpen: !!SETUP.open });
      if (!act) return;
      if (act === 'escape') { if (state.wiring) cancelWiring(); else select(null); return; }
      e.preventDefault();
      if (act === 'undo') histStep(-1);
      else if (act === 'redo') histStep(1);
      else if (act === 'delete') deleteSelection();
      else if (act === 'rotate') rotateSelected();
      else { var d = act.slice(5).split(','); moveSelected(+d[0], +d[1]); }
    });
  }
  // ---------- simulation: the DC operating point drawn on the schematic, and a SPICE netlist
  var SIM_KEY = 'schemata.sim';
  var simRun = null;   // { key, result } so redraws that do not change the circuit do not solve again
  function setSim(on) {
    state.sim = !!on;
    els.simBtn.setAttribute('aria-pressed', state.sim ? 'true' : 'false');
    try { localStorage.setItem(SIM_KEY, state.sim ? '1' : '0'); } catch (e) {}
    renderPaper();
  }
  function simulate(d) {
    var key = JSON.stringify([d.parts, d.connections.map(function (c) { return [c.from, c.to]; }), state.simOpen, state.simWiper]);
    if (simRun && simRun.key === key) return simRun.result;
    var result;
    try { result = Simulate.solve(d, { switches: state.simOpen, wipers: state.simWiper }); }
    catch (e) { result = { ok: false, error: 'The simulator failed: ' + e.message, assumptions: [] }; }
    simRun = { key: key, result: result };
    return result;
  }
  // Falstad's colours: green for positive, red for negative, grey at 0 V, scaled to the largest voltage in the circuit.
  function voltColor(v, vmax) {
    var t = vmax > 0 ? Math.max(-1, Math.min(1, v / vmax)) : 0, g = [138, 133, 128], to = t >= 0 ? [46, 158, 82] : [217, 74, 61], a = Math.abs(t);
    return 'rgb(' + g.map(function (c, i) { return Math.round(c + (to[i] - c) * a); }).join(',') + ')';
  }
  // the voltage tags' text (#315): the same scale, between the darker --v-*-text colours, so every tag is 4.5:1 or better on
  // --paper in both themes (the sheet is light in dark mode too); the wires keep voltColor
  function voltTextColor(v, vmax) {
    var t = vmax > 0 ? Math.max(-1, Math.min(1, v / vmax)) : 0, g = [98, 94, 89], to = t >= 0 ? [31, 110, 57] : [178, 58, 46], a = Math.abs(t);
    return 'rgb(' + g.map(function (c, i) { return Math.round(c + (to[i] - c) * a); }).join(',') + ')';
  }
  function svgEl(tag, attrs, text) {
    var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    if (text != null) el.textContent = text;
    return el;
  }
  var SIM_LAST = null;   // the last result the table shows, for the inspector's readout (#317)
  // a value's decimal count: 12.5 has 1, 7.50 has 2, 100 has 0
  function simDecimals(s) { var u = splitUnit(s), k = u ? u[0].indexOf('.') : -1; return k < 0 ? 0 : u[0].length - k - 1; }
  // the widest decimal count of each unit in a column: { V: 2, mV: 0 }. Values that share a unit line up on the point;
  // 9.00 V over 25 rows of 360 mV does not pad 360 to 360.00, which would take the Part column's room (#318)
  function simDecs(list, k) {
    var out = {};
    list.forEach(function (row) { var u = splitUnit(row[k]); if (u) out[u[1]] = Math.max(out[u[1]] || 0, simDecimals(row[k])); });
    return out;
  }
  // a value cell. decs gives its column's widest decimal count per unit: the fraction is padded to it with hidden
  // figures (a whole number gets the point too), so with the mono face the values line up on their point (#318)
  function simCell(s, decs) {
    var u = splitUnit(s);
    if (!u) return '<td class="num">' + escapeHtml(s || '') + '</td>';
    var dec = (decs && decs[u[1]]) || 0, have = simDecimals(s), pad = dec > have ? (have ? '' : '.') + new Array(dec - have + 1).join('0') : '';
    return '<td class="num"><span>' + u[0] + '</span>' + (pad ? '<span class="sim-pad" aria-hidden="true">' + pad + '</span>' : '') + '<u>' + escapeHtml(u[1]) + '</u></td>';
  }
  function renderSim(d, shown) {
    SIM_LAST = null;
    var can = state.sim && !state.incoming && typeof Simulate !== 'undefined';
    // nothing worth a table: an emptied drawing, or parts with no source (not a table of zeros) (#228)
    var note = can && (d || state.circuit) ? SimRows.emptyNote(d ? shown.components || [] : [], null) : null;
    var on = can && d && !note;
    els.paper.classList.toggle('simulating', !!on);
    els.simPanel.hidden = !on && !note;
    if (note) {
      els.simError.hidden = true; els.simWarn.hidden = true; els.simAssumeBox.hidden = true;
      els.simControls.hidden = true; els.simControls.removeAttribute('data-sig'); els.simControls.innerHTML = '';
      els.simTable.innerHTML = '<tr class="sim-empty"><td colspan="4">' + escapeHtml(note) + '</td></tr>';
      renderReadout(); return;
    }
    if (!on) { renderReadout(); return; }
    // a transistor or op-amp with a pin no wire reaches has no defined state: say so plainly instead of showing voltages
    var open = ScanMath.openPins(d.parts, d.connections, Schematic.PINS), pre = ScanMath.simNotes(shown.components || [], open);
    var r = pre.blocked ? { ok: false, error: pre.blocked, assumptions: [] } : simulate(d), svg = $('svg', els.paper), fmt = Simulate.format;
    els.simError.hidden = r.ok; els.simError.textContent = r.ok ? '' : r.error;
    els.simAssumeBox.hidden = !(r.assumptions && r.assumptions.length);
    els.simAssume.innerHTML = (r.assumptions || []).map(function (a) { return '<li>' + escapeHtml(a) + '</li>'; }).join('');
    renderSimControls(d);
    if (!r.ok || !svg) { els.simTable.innerHTML = ''; els.simWarn.hidden = true; renderReadout(); return; }
    SIM_LAST = r;
    // the numbers rest on parts still marked to check: that goes first
    var unsure = ScanMath.simNotes(shown.components || [], [], function (id) { return !!r.parts[id]; }).unsure;
    var loose = ScanMath.simNotes(shown.components || [], open).loose;   // an open collector or drain: the numbers still stand
    var warn = (unsure ? [unsure] : []).concat(loose ? [loose] : [], r.warnings);
    els.simWarn.hidden = !warn.length;
    els.simWarn.innerHTML = warn.map(function (w) { return '<li>' + escapeHtml(w) + '</li>'; }).join('');

    var vmax = 0;
    r.nets.forEach(function (n) { if (!n.floating) vmax = Math.max(vmax, Math.abs(n.v)); });
    els.simVmin.textContent = vmax ? fmt(-vmax, 'V').replace('-', '\u2212') : '0 V';   // the ramp's ends: −Vmax … +Vmax
    els.simVmax.textContent = vmax ? '+' + fmt(vmax, 'V') : '0 V';
    var layer = svgEl('g', { 'class': 'sim-layer' }), tagged = {};
    d.connections.forEach(function (c) {
      var ni = r.pinNet[c.from], net = r.nets[ni], wi = r.wires[c.i];
      var line = $('polyline.wire[data-w="' + c.i + '"]', svg), hit = $('polyline.wire-hit[data-w="' + c.i + '"]', svg);
      if (!net) return;
      if (line) line.style.stroke = net.floating ? '' : voltColor(net.v, vmax);
      var amps = wi ? wi.i : 0;
      if (hit) hit.appendChild(svgEl('title', {}, net.name + (net.floating ? ' · floating' : ' · ' + fmt(net.v, 'V')) + (Math.abs(amps) > 1e-12 ? ' · ' + fmt(Math.abs(amps), 'A') : '')));
      // current: dots running along the wire from + to −, one step faster for every decade of current
      if (Math.abs(amps) > 1e-9) {
        var pts = c.pts.slice(); if (amps < 0) pts.reverse();
        var len = 0; for (var k = 1; k < pts.length; k++) len += Math.abs(pts[k].x - pts[k - 1].x) + Math.abs(pts[k].y - pts[k - 1].y);
        if (len > 0.5) {
          var speed = Math.max(0.4, Math.min(8, 1.2 * (Math.log10(Math.abs(amps)) + 7)));   // 1 µA ≈ 1.2, 1 mA ≈ 4.8, 1 A capped at 8
          layer.appendChild(svgEl('polyline', { 'class': 'sim-flow', points: pts.map(function (p) { return p.x * 10 + ',' + p.y * 10; }).join(' '), style: 'animation-duration:' + (3.2 / speed).toFixed(2) + 's' }));
        }
      }
      // one voltage tag per net, on its longest straight run
      if (!tagged[ni] && ni !== 0 && !net.floating) {
        var best = null;
        for (var j = 1; j < c.pts.length; j++) {
          var a = c.pts[j - 1], b = c.pts[j], l = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
          if (l >= 4 && (!best || l > best.l)) best = { l: l, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, h: Math.abs(a.y - b.y) < 0.1 };
        }
        if (best) {
          tagged[ni] = true;
          layer.appendChild(svgEl('text', { 'class': 'sim-v', x: (best.x + (best.h ? 0 : 1)) * 10, y: (best.y + (best.h ? -1.1 : 0.5)) * 10, 'text-anchor': best.h ? 'middle' : 'start', fill: voltTextColor(net.v, vmax) }, fmt(net.v, 'V')));
        }
      }
    });
    svg.appendChild(layer);

    // hovering a part also shows what it is doing
    $$('g.comp', svg).forEach(function (g) {
      var p = r.parts[g.getAttribute('data-id')], t = $('title', g);
      if (p && t) t.textContent += '\n' + simLine(p);
    });
    // the table: one row per part the solver knows (public/simrows.js). A part with several values (a transistor, an
    // op-amp) gets them in a row of its own under it, across the table. A part with a warning starts with "⚠" (and
    // "warning" for screen readers), not only a colour. A long name wraps, whole, in the Part column (#303).
    var list = SimRows.rows(shown.components || [], r);
    var dec = ['v', 'i', 'p'].map(function (k) { return simDecs(list, k); });
    var rows = list.map(function (row) {
      var cls = (row.hot ? ' hot' : '') + (row.note ? ' has-note' : '');
      // the name is a button: it selects the part, and the selected part's row is marked (#317)
      // ⚠ goes inside the button, right against the id, so it stays on the id's first line (#388)
      var name = '<td><button type="button" class="sim-pick">' + (row.hot ? '<span class="sim-hot" aria-hidden="true">⚠</span><span class="vh">warning: </span>' : '') +
        '<span class="sim-name" title="' + escapeHtml(row.id) + '">' + escapeHtml(row.id) + '</span></button></td>';
      var main = '<tr data-id="' + escapeHtml(row.id) + '"' + (cls ? ' class="' + cls.slice(1) + '"' : '') + '>' + name + simCell(row.v, dec[0]) + simCell(row.i, dec[1]) + simCell(row.p, dec[2]) + '</tr>';
      return main + (row.note ? '<tr class="sim-note' + (row.hot ? ' hot' : '') + '"><td colspan="4">' + escapeHtml(row.note) + '</td></tr>' : '');
    });
    els.simTable.innerHTML = rows.length ? '<tr><th>Part</th><th class="num">Voltage</th><th class="num">Current</th><th class="num">Power</th></tr>' + rows.join('') : '';
    markSimRow(); renderReadout();
  }
  function simLine(p) {
    var fmt = Simulate.format;
    if (p.open) return 'open';
    if (p.lines) return p.lines.join(' · ') + (p.region ? ' · ' + p.region : '');
    return fmt(p.v, 'V') + ' · ' + fmt(Math.abs(p.i), 'A') + ' · ' + fmt(p.p, 'W');
  }
  // switches flip and potentiometers turn while the simulation runs
  var SIM_FOCUS = null;   // the switch toggle that was just pressed, to focus again after the rebuild
  function renderSimControls(d) {
    var sw = d.parts.filter(function (c) { return c.type === 'switch'; }), pots = d.parts.filter(function (c) { return c.type === 'potentiometer'; });
    // a switch is as drawn ("open", "off") until the user flips it; the flip is kept in state.simOpen, so a re-render
    // does not undo it. The simulator applies the same rule (Simulate.drawnOpen), so the button and the result agree.
    var isOpen = function (c) { return state.simOpen[c.id] != null ? !!state.simOpen[c.id] : Simulate.drawnOpen(c); };
    var sig = sw.map(function (c) { return c.id + (isOpen(c) ? 'o' : 'c'); }).concat(pots.map(function (c) { return c.id; })).join(',');
    els.simControls.hidden = !sig;
    if (els.simControls.getAttribute('data-sig') === sig) return;   // do not rebuild a slider while it is being dragged
    els.simControls.setAttribute('data-sig', sig);
    els.simControls.innerHTML = '';
    // a switch is a segmented Open / Closed control (#317): a group named by the switch, the segment that holds pressed
    sw.forEach(function (c) {
      var g = document.createElement('div'), k = document.createElement('span');
      g.className = 'seg'; g.setAttribute('role', 'group'); g.setAttribute('aria-label', 'Switch ' + c.id);
      k.className = 'seg-k'; k.textContent = c.id; k.setAttribute('aria-hidden', 'true'); g.appendChild(k);
      [['Open', true], ['Closed', false]].forEach(function (o) {
        var b = document.createElement('button'); b.type = 'button'; b.textContent = o[0];
        b.setAttribute('aria-pressed', isOpen(c) === o[1] ? 'true' : 'false');
        b.setAttribute('data-sw', c.id); b.setAttribute('data-open', o[1] ? '1' : '0');
        b.addEventListener('click', function () { if (isOpen(c) === o[1]) return; SIM_FOCUS = c.id + '/' + (o[1] ? '1' : '0'); state.simOpen[c.id] = o[1]; renderPaper(); });
        g.appendChild(b);
      });
      els.simControls.appendChild(g);
    });
    if (SIM_FOCUS) {   // the segment just pressed was rebuilt: it keeps the focus
      var keep = [].slice.call(els.simControls.querySelectorAll('[data-sw]')).filter(function (x) { return x.getAttribute('data-sw') + '/' + x.getAttribute('data-open') === SIM_FOCUS; })[0];
      SIM_FOCUS = null; if (keep) keep.focus();
    }
    pots.forEach(function (c) {
      var l = document.createElement('label'), r = document.createElement('input');
      r.type = 'range'; r.min = 0; r.max = 100; r.value = Math.round((state.simWiper[c.id] != null ? state.simWiper[c.id] : 0.5) * 100);
      r.addEventListener('input', function () { state.simWiper[c.id] = r.value / 100; renderPaper(); });
      l.append(c.id + ' wiper', r);
      els.simControls.appendChild(l);
    });
  }
  function initSim() {
    els.simBtn.addEventListener('click', function () { setSim(!state.sim); });
    els.simTable.addEventListener('click', function (e) {   // a row's name selects its part (#317)
      var b = e.target.closest && e.target.closest('.sim-pick'), tr = b && b.closest('tr[data-id]'), id = tr && tr.getAttribute('data-id');
      if (id && findComp(id)) select({ kind: 'comp', id: id });
    });
    els.spiceBtn.addEventListener('click', function () {
      if (!state.circuit || !comps().length) { toast('Nothing to export yet', 'warn'); return; }
      var net;
      try { net = Simulate.toSpice(Schematic.render(state.circuit), state.title || 'Schemata circuit', { switches: state.simOpen, wipers: state.simWiper }); }
      catch (e) { toast('Could not build the netlist', 'bad'); return; }
      download(new Blob([net], { type: 'text/plain' }), Filename.fileSlug(state.title) + '.cir');
      toast('SPICE netlist saved', 'ok');
    });
    try { state.sim = localStorage.getItem(SIM_KEY) === '1'; } catch (e) {}
    els.simBtn.setAttribute('aria-pressed', state.sim ? 'true' : 'false');
  }

  // A menu button and its role=menu list (Export, and the command bar's ⋯ at 800px and less). The menu only opens, closes
  // (a pick, Escape, Tab, a click elsewhere) and moves focus with the arrow keys, Home and End; each item keeps its own
  // click handler. onOpen runs before the list shows (the ⋯ menu copies its buttons' state there).
  function wireMenu(btn, list, rootSel, onOpen, fallback) {
    if (!btn || !list) return null;
    var items = function () { return [].slice.call(list.querySelectorAll('.menu-item')).filter(function (b) { return !b.hidden && !b.disabled && b.getClientRects().length; }); };
    function open(focusFirst) {
      if (onOpen) onOpen();
      list.hidden = false; btn.setAttribute('aria-expanded', 'true');
      Motion.scrollIntoView(list);   // a short window: bring all of it into view
      if (focusFirst) { var it = items(); if (it[0]) it[0].focus(); }
    }
    function close(refocus) {
      if (list.hidden) return;
      list.hidden = true; btn.setAttribute('aria-expanded', 'false');
      if (refocus) { var back = btn.getClientRects().length || !fallback ? btn : fallback(); if (back) back.focus(); }
    }
    btn.addEventListener('click', function () { if (list.hidden) open(false); else close(false); });
    btn.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); open(true); }
      else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); close(true); }
    });
    list.addEventListener('click', function (e) { if (e.target.closest('.menu-item')) close(true); });   // after the item's own handler: focus back on the menu button (#226)
    list.addEventListener('keydown', function (e) {
      var it = items(), i = it.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); var n = it.length; if (n) it[(i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n].focus(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); if (it.length) it[e.key === 'Home' ? 0 : it.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === 'Tab') close(false);
    });
    document.addEventListener('pointerdown', function (e) { if (!list.hidden && !e.target.closest(rootSel)) close(false); });
    return { open: open, close: close };
  }
  // Export menu: SVG / PDF / LaTeX / SPICE under one button, the secondary half of the Save PNG split.
  var EXPORT_MENU = null;   // opened from More's Export item at 600px and less (#400)
  function initExportMenu() {
    var btn = document.getElementById('exportBtn'), list = document.getElementById('exportList');
    if (!btn || !list) return;
    var exportMenu = wireMenu(document.getElementById('exportBtn'), document.getElementById('exportList'), '#exportMenu', null, function () { return document.getElementById('moreBtn'); });
    EXPORT_MENU = exportMenu;
    // Copy LaTeX / SPICE straight to the clipboard; the button says whether it worked (never a ✓ that didn't happen).
    var label = btn.querySelector('.menu-label'), flashTimer = 0;
    function flash(msg, ok) {   // the button keeps its size (a short word on it); the toast, announced, says it in full
      clearTimeout(flashTimer); if (!flashTimer) btn.style.width = btn.offsetWidth + 'px';
      label.textContent = ok ? '✓ Copied' : '✕ Failed'; btn.classList.toggle('flash-ok', ok); btn.classList.toggle('flash-bad', !ok); toast(msg, ok ? 'ok' : 'bad');
      flashTimer = setTimeout(function () { flashTimer = 0; label.textContent = 'Export'; btn.style.width = ''; btn.classList.remove('flash-ok', 'flash-bad'); }, 2000);
    }
    function copyText(text) {   // the Clipboard API (browser, and Electron with clipboard-sanitized-write), else execCommand
      var fallback = function () {
        var ta = document.createElement('textarea'), ok = false, had = document.activeElement; ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(ta); ta.select(); try { ok = document.execCommand('copy'); } catch (e) {} ta.remove();
        if (had && had.focus && document.contains(had)) had.focus();   // the textarea took the focus: give it back (#226)
        return ok;
      };
      return navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text).then(function () { return true; }, fallback) : Promise.resolve(fallback());
    }
    function copyOut(what, make) {
      return function () {
        btn.focus();
        if (!state.circuit || !comps().length) { toast('Nothing to export yet', 'warn'); return; }
        var text; try { text = make(); } catch (e) { text = ''; }
        if (!text) { flash('Couldn\'t copy', false); return; }
        copyText(text).then(function (ok) { flash(ok ? what + ' copied' : 'Couldn\'t copy', ok); });
      };
    }
    document.getElementById('copyLatexBtn').addEventListener('click', copyOut('LaTeX', function () {
      var r = LatexExport.generate(Schematic.exportGeometry(state.circuit), els.latexAnnotations.checked); return r.error ? '' : r.code;
    }));
    document.getElementById('copySpiceBtn').addEventListener('click', copyOut('Netlist', function () {
      return Simulate.toSpice(Schematic.render(state.circuit), state.title || 'Schemata circuit', { switches: state.simOpen, wipers: state.simWiper });
    }));
  }

  // The command bar at 800px and less (#314): Recent, Undo edits and Start over in a ⋯ menu. Each item stands for a real
  // button (data-for): it shows and enables as that button does, and a pick clicks it, so shortcuts and handlers stay single.
  function initMoreMenu() {
    var list = document.getElementById('moreList');
    if (!list) return;
    var target = function (it) { return document.getElementById(it.getAttribute('data-for')); };
    wireMenu(document.getElementById('moreBtn'), document.getElementById('moreList'), '#moreMenu', function () {
      [].forEach.call(list.querySelectorAll('[data-for]'), function (it) { var b = target(it); it.hidden = !b || b.hidden; it.disabled = !b || b.disabled; });
    });
    list.addEventListener('click', function (e) {
      var it = e.target.closest('[data-for]'), b = it && target(it);
      if (!b || b.disabled) return;
      if (b.id === 'exportBtn' && EXPORT_MENU) EXPORT_MENU.open(true);   // its button is off the bar: open its list, the first item focused
      else b.click();
    });
  }
  function savePng() {
    if (!state.circuit || !comps().length) { toast('Nothing to save yet', 'warn'); return; }
    var d = Schematic.render(state.circuit);
    var scale = Math.min(4, Math.max(2, 2400 / Math.max(d.width, d.height)));
    svgToPng(d.svg, d.width, d.height, scale, state.description && els.descInPng.checked ? notesText() : '')
      .then(function (b) { download(b, Filename.fileSlug(state.title) + '.png'); toast('PNG saved', 'ok'); })
      .catch(function (e) { toast(e.message, 'bad'); });
  }

  // The schematic as a vector file (it is drawn as SVG already: self-contained, white background), with the notes
  // as a caption under it when they go into the PNG too.
  function svgForExport() {   // { svg, width, height }: the drawing, with the notes under it when they go into the PNG
    var d = Schematic.render(state.circuit), svg = d.svg, extra = 0;
    var caption = state.description && els.descInPng.checked ? notesText() : '';
    if (caption) {
      var vb = (svg.match(/viewBox="([^"]+)"/) || [])[1], v = vb ? vb.split(/\s+/).map(Number) : [0, 0, d.width, d.height];
      var fs = 14, lh = 20, pad = 22, m = document.createElement('canvas').getContext('2d');
      m.font = fs + 'px "Helvetica Neue", Helvetica, Arial, sans-serif';   // the drawing's own font, which the caption inherits
      var lines = wrapText(m, caption, v[2] - 2 * pad), y0 = v[1] + v[3];
      extra = pad + lines.length * lh + Math.round(pad * 0.6);
      var esc = function (t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
      var text = '<rect x="' + v[0] + '" y="' + y0 + '" width="' + v[2] + '" height="' + extra + '" fill="#ffffff"/>'
        + '<text fill="#514941" font-size="' + fs + '">' + lines.map(function (ln, i) {
          return '<tspan x="' + (v[0] + pad) + '" y="' + (y0 + pad + i * lh + fs) + '">' + esc(ln) + '</tspan>';
        }).join('') + '</text>';
      svg = svg.replace(/viewBox="[^"]+"/, 'viewBox="' + [v[0], v[1], v[2], v[3] + extra].join(' ') + '"')
        .replace(/height="[\d.]+"/, 'height="' + (d.height + extra) + '"')
        .replace(/<\/svg>\s*$/, text + '</svg>');
    }
    return { svg: svg, width: d.width, height: d.height + extra };
  }
  function saveSvg() {
    if (!state.circuit || !comps().length) { toast('Nothing to save yet', 'warn'); return; }
    download(new Blob([svgForExport().svg], { type: 'image/svg+xml;charset=utf-8' }), Filename.fileSlug(state.title) + '.svg');
    toast('SVG saved', 'ok');
  }
  // A PDF (desktop app): the same vector drawing, titled, on a Letter page turned to suit it; printed by the main process.
  function savePdf() {
    if (!state.circuit || !comps().length) { toast('Nothing to save yet', 'warn'); return; }
    if (!desktop || !desktop.exportPdf) return;
    var x = svgForExport(), esc = function (t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;'); };
    var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>'
      + 'body{margin:0;font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;color:#24211e}'
      + 'h1{font-size:15pt;font-weight:600;margin:0 0 12pt}'
      + 'svg{display:block;width:100%;height:auto;max-height:' + (x.width >= x.height ? '6.3in' : '8.9in') + '}'
      + '</style></head><body><h1>' + esc(state.title || 'Schematic') + '</h1>' + x.svg + '</body></html>';
    desktop.exportPdf(html, x.width >= x.height)
      .then(function (bytes) { download(new Blob([bytes], { type: 'application/pdf' }), Filename.fileSlug(state.title) + '.pdf'); toast('PDF saved', 'ok'); })
      .catch(function (e) { toast('Could not make the PDF: ' + e.message, 'bad'); });
  }

  // ---------- LaTeX export
  function initLatexExport() {
    var snapshot = null, revision = 0;
    function update() {
      revision++;
      els.latexCode.value = '';
      els.latexWarnings.replaceChildren();
      els.latexWarnings.hidden = true;
      els.latexStatus.textContent = '';
      els.latexCopy.disabled = true;
      try {
        var result = LatexExport.generate(snapshot, els.latexAnnotations.checked);
        if (result.error) { els.latexStatus.textContent = result.error; return; }
        els.latexCode.value = result.code;
        result.warnings.forEach(function (warning) {
          var item = document.createElement('li'); item.textContent = warning; els.latexWarnings.appendChild(item);
        });
        els.latexWarnings.hidden = !result.warnings.length;
        els.latexCopy.disabled = !result.code;
      } catch (e) { els.latexStatus.textContent = 'Could not generate LaTeX.'; }
    }
    els.latexBtn.addEventListener('click', function () {
      if (!state.circuit || !comps().length) { toast('Nothing to export yet', 'warn'); return; }
      if (typeof LatexExport === 'undefined') { toast('LaTeX exporter is unavailable', 'bad'); return; }
      try { snapshot = Schematic.exportGeometry(state.circuit); }
      catch (e) { toast('Could not read schematic for export', 'bad'); return; }
      update();
      rememberOpener(els.latexDialog);
      els.latexDialog.showModal();
    });
    els.latexClose.addEventListener('click', function () { els.latexDialog.close(); });
    els.latexDialog.addEventListener('close', function () {
      if (!els.latexDialog.open) { snapshot = null; revision++; }
      returnFocus(els.latexDialog);   // where it was opened from: Export, or More at phone width (#226, #412)
    });
    els.latexAnnotations.addEventListener('change', update);
    els.latexCopy.addEventListener('click', async function () {
      var code = els.latexCode.value, current = revision;
      if (!code || els.latexCopy.disabled) return;
      els.latexCopy.disabled = true;
      var copied = false;
      try { await navigator.clipboard.writeText(code); copied = true; } catch (e) {}
      if (current !== revision || !els.latexDialog.open) return;
      if (!copied) {
        els.latexCode.focus(); els.latexCode.select();
        try { copied = document.execCommand('copy'); } catch (e) {}
      }
      els.latexStatus.textContent = copied ? 'LaTeX copied' : 'Copy unavailable. Select and copy the code manually.';
      els.latexCopy.disabled = false;
    });
  }

  // ---------- settings sheet (desktop app)
  var sheet = null, sheetOpener = null;   // sheetOpener: what had focus when the sheet opened; it gets focus back on close
  function renderSettings(st, note) {
    $('#setModel').value = st.model;
    $('#setEffort').value = st.effort;
    $('#setLive').value = st.liveFast ? '1' : '0';
    $('#setKey').value = '';
    $('#setKey').placeholder = st.hasKey ? 'Leave blank to keep the saved key' : 'sk-ant-…';
    $('#keyStatus').textContent = st.hasKey ? 'Saved key ending in ' + st.keyHint.slice(-4) + (st.keyFromConfig ? '' : ' (from the environment)') : 'No key saved yet';
    $('#setRemove').hidden = !st.keyFromConfig;
    $('#keySteps').hidden = !!st.hasKey; $('#keyHint').hidden = true;
    if (state.noKey !== !st.hasKey) { state.noKey = !st.hasKey; renderPaper(); }
    $('#setFast').checked = st.fastFirst !== false;
    $('#setThinking').checked = st.showThinking !== false;
    $('#setNotes').checked = autoNotes();
    $('#setWords').checked = !!state.words;
    var cp = camParams(); $('#setSteady').checked = !!Number(cp.liveStack); $('#setClean').checked = !!Number(cp.clean);
    renderUsage();
    $('#setVersion').textContent = st.version ? 'Schemata ' + st.version : '';
    var n = $('#settingsNote'); n.hidden = !note; n.textContent = note || '';
  }
  function openSettings(note) {
    if (!desktop) return;
    if (sheet.hidden) sheetOpener = document.activeElement !== document.body ? document.activeElement : null;
    desktop.getSettings().then(function (st) { renderSettings(st, note); showKeyTest(null); $('#setAlert').hidden = true; sheet.hidden = false; $('#setKey').focus(); }).catch(function (e) { toast(SettingsActions.plain(e, 'load'), 'bad'); });
  }
  function closeSettings() {
    if (sheet.hidden) return;
    sheet.hidden = true;
    var back = sheetOpener && document.contains(sheetOpener) && sheetOpener.getClientRects().length ? sheetOpener : els.settingsBtn;
    sheetOpener = null;
    if (back && !back.hidden) back.focus();
  }
  // Tab and Shift+Tab go round the sheet's own controls while it is open (public/focustrap.js), as in a real dialog
  function trapTab(e) {
    var list = [].slice.call(sheet.querySelectorAll('a[href], button, input, select, textarea, [tabindex]'))
      .filter(function (el) { return !el.disabled && el.tabIndex >= 0 && el.getClientRects().length; });
    var i = FocusTrap.nextFocus(list.length, list.indexOf(document.activeElement), e.shiftKey);
    e.preventDefault();
    if (i >= 0) list[i].focus();
  }
  var SET = { actions: null, keepForm: false };
  function saveSettings() {
    var patch = { model: $('#setModel').value, effort: $('#setEffort').value, liveFast: $('#setLive').value === '1', fastFirst: $('#setFast').checked, showThinking: $('#setThinking').checked };
    // these two live in this window, not in the config file
    var notesOn = $('#setNotes').checked, wordsOn = $('#setWords').checked;
    try { localStorage.setItem(NOTES_KEY, notesOn ? '1' : '0'); } catch (e) {}
    var cp = camParams(), steady = $('#setSteady').checked ? 1 : 0, clean = $('#setClean').checked ? 1 : 0, cam = {};
    if (steady !== Number(cp.liveStack)) cam.liveStack = steady;
    if (clean !== Number(cp.clean)) cam.clean = clean;
    if (Object.keys(cam).length) { setCamParams(cam); syncDbg(); }
    if (wordsOn !== !!state.words) setWords(wordsOn);
    else if (notesOn && state.frozen && comps().length && !state.description && !state.describing) describe();
    renderDesc();
    var k = KeyShape.forSave($('#setKey').value), keyOdd = k.odd;   // the other settings still save; the key waits until it looks like one
    if (k.key) patch.key = k.key;
    SET.keepForm = keyOdd;   // an odd key stays in the field for the user to fix: no re-render of the form
    SET.actions.save(patch).then(function (r) {
      SET.keepForm = false;
      if (!r.ok) return;   // the sheet's alert line says why, in plain words
      var st = r.result;
      if (keyOdd) { $('#keyHint').hidden = false; $('#setKey').focus(); toast('Other settings saved. The key wasn’t: it doesn’t look like an Anthropic key' + (st.hasKey ? '. Your saved key is still in use.' : '.'), 'warn'); }
      else { closeSettings(); showError(null); toast(st.hasKey ? 'Settings saved' : 'Saved, but no API key yet', st.hasKey ? 'ok' : 'warn'); }
      if (st.hasKey && !state.live) setLive(true);
      if (st.capture !== state.source || (st.camera || '') !== CAM.device) {   // a new picture source: switch over now
        state.source = st.capture; CAM.device = st.camera || '';
        if (!state.frozen) startSource(); else state.running = false;
      }
    });
  }
  function showKeyTest(r) {
    var box = $('#keyTest');
    box.hidden = !r; if (!r) return;
    box.className = 'key-test' + (r.busy ? '' : r.ok ? ' ok' : ' bad');
    box.textContent = r.message;
  }
  function testKey() {
    var btn = $('#setTest');
    btn.disabled = true; showKeyTest({ busy: true, message: 'Checking with Anthropic…' });
    SET.actions.test(KeyShape.clean($('#setKey').value), $('#setModel').value).then(function (r) {
      showKeyTest(r.ok ? r.result : null);   // a failure to check at all is in the alert line, in plain words
      btn.disabled = false;
    });
  }
  function initDesktop() {
    if (!desktop) return;
    sheet = $('#settingsSheet');
    SET.actions = SettingsActions.create({   // public/settingsactions.js: failures in plain words, in the sheet (#227)
      api: desktop,
      show: function (m) {   // cleared, then set on the next frame: the same failure twice is read out twice
        var a = $('#setAlert'); a.textContent = ''; a.hidden = !m;
        if (m) requestAnimationFrame(function () { a.textContent = m; });
      },
      render: function (st) { if (!SET.keepForm) renderSettings(st, null); },
    });
    els.settingsBtn.hidden = false;
    els.settingsBtn.addEventListener('click', function () { openSettings(null); });
    sheet.addEventListener('click', function (e) { if (e.target === sheet || e.target.closest('[data-close]')) closeSettings(); });
    $('#setSave').addEventListener('click', saveSettings);
    $('#setTest').addEventListener('click', testKey);
    $('#setReveal').addEventListener('click', function () { desktop.revealConfig(); });
    $('#setKey').addEventListener('input', function () { showKeyTest(null); var v = KeyShape.clean(this.value), bad = !!v && !KeyShape.ok(v); $('#keyHint').hidden = !bad; });   // the main process saves only this shape
    $('#setKey').addEventListener('keydown', function (e) { if (e.key === 'Enter') saveSettings(); });
    els.privacyBtn.addEventListener('click', function () { desktop.openPrivacy(state.source === 'camera' ? 'camera' : 'screen'); });
    $('#setRemove').addEventListener('click', function () {
      SET.actions.remove().then(function (r) { if (r.ok) toast('Key removed', 'ok'); });   // a failure leaves the key status as it was
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !sheet.hidden) closeSettings();
      if (e.key === 'Tab' && !sheet.hidden && !e.metaKey && !e.ctrlKey && !e.altKey) trapTab(e);
      if (e.metaKey && e.key === ',') { e.preventDefault(); if (sheet.hidden) openSettings(null); }
    });
    desktop.getSettings().then(function (st) { if (!st.hasKey) { state.noKey = true; renderPaper(); openSettings('Add your Anthropic API key to read circuits.'); } }).catch(function () {});
  }

  // ---------- wiring
  function init() {
    bindEls();
    // pointing at a part in the live read's card, small schematic or picture marks it in all three
    els.rcList.addEventListener('mouseover', function (e) { var r = e.target.closest('.rc-row'); liveHl(r ? r.getAttribute('data-id') : null); });
    els.rcList.addEventListener('mouseleave', function () { liveHl(null); });
    els.rcMini.addEventListener('mouseover', function (e) { var g = e.target.closest('g.comp'); liveHl(g ? g.getAttribute('data-id') : null); });
    els.rcMini.addEventListener('mouseleave', function () { liveHl(null); });
    els.tags.addEventListener('mouseover', function (e) { if (!LIVE.on) return; var t = e.target.closest('.tag'); liveHl(t ? t.getAttribute('data-id') : null); });
    els.tags.addEventListener('mouseout', function (e) { if (LIVE.on && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.tag'))) liveHl(null); });
    initZoom();
    initEditor();
    initDesktop();
    initDbg();
    initSetup();
    els.shutterBtn.addEventListener('click', freeze);
    els.retakeBtn.addEventListener('click', function () { if (els.retakeBtn.getAttribute('aria-disabled') === 'true') return; retake(); });   // the web: nothing to go back to (#302)
    els.camChip.addEventListener('click', function () { els.retakeBtn.click(); });
    $('#errSettings').addEventListener('click', function () { openSettings(null); });
    els.paper.addEventListener('click', function (e) { var b = e.target.closest('[data-empty-act]'), a = b && b.getAttribute('data-empty-act'); if (a === 'add') { if (!state.frozen) freeze(); if (state.frozen) els.addType.focus(); } else if (a === 'settings') openSettings(null); else if (a === 'retry') retryRead(); else if (a === 'live') retake(); });
    els.errRetry.addEventListener('click', retryRead);
    els.descRefresh.addEventListener('click', function () { describe(true); });
    try { state.words = localStorage.getItem(WORDS_KEY) === '1'; els.descInPng.checked = localStorage.getItem(DESC_PNG_KEY) !== '0'; } catch (e) {}
    setWordsChip();
    els.descInPng.addEventListener('change', function () { try { localStorage.setItem(DESC_PNG_KEY, els.descInPng.checked ? '1' : '0'); } catch (e) {} });
    setInterval(renderAge, 30000);   // the status line's "2 min ago" (#318)
    (function () {   // #400: the ask bar's placeholder fits a phone
      var q = window.matchMedia ? window.matchMedia('(max-width: 600px)') : null, long = els.askInput.getAttribute('placeholder');
      els.askInput.setAttribute('aria-label', long.replace(/\s*\(.*$/, '') + ', or change the schematic');
      function fit() { els.askInput.setAttribute('placeholder', q && q.matches ? 'Ask, or “R2 is 30 kΩ”' : long); }
      fit(); if (q) (q.addEventListener ? q.addEventListener('change', fit) : q.addListener(fit));
    })();
    state.live = true;   // always live: there is no pause switch any more
    document.addEventListener('keydown', function (e) {
      if (els.latexDialog.open || els.recentDialog.open) return;
      var tag = (e.target.tagName || '').toLowerCase();
      if (e.altKey && e.code === 'KeyD' && !e.metaKey && !e.ctrlKey && tag !== 'input' && tag !== 'textarea') { e.preventDefault(); toggleDbg(); }
      var ctx = { settingsOpen: !!(sheet && !sheet.hidden), dialogOpen: false, setupOpen: SETUP.open, canExportPdf: !!(desktop && desktop.exportPdf) };
      var act = Shortcuts.shortcutFor(e, ctx);   // public/shortcuts.js; a held Space or S only toggles once
      if (!act && e.repeat && Shortcuts.shortcutFor({ key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, target: e.target }, ctx)) e.preventDefault();   // held: no page scroll either
      if (!act) return;
      e.preventDefault();
      if (act === 'freeze') { if (state.frozen) { if (deskView()) retake(); } else freeze(); }   // no live camera on the web (#302)
      else if (act === 'sim') setSim(!state.sim);
      else if (act === 'png') savePng(); else if (act === 'svg') saveSvg(); else if (act === 'pdf') savePdf();
      else if (act === 'recent') els.recentBtn.click();
    });
    renderPaper(); renderMeta(); setChip();
    requestAnimationFrame(traceLoop);
    setPhase('scan');
    setInterval(liveTick, 250);
    setInterval(function () { if (!state.busy) renderMeta(); }, 5000);
    // The picture source comes from the settings (the desktop app); in a browser the test hook below feeds frames.
    if (desktop) desktop.getSettings().then(function (st) { state.source = st.capture || 'camera'; CAM.device = st.camera || ''; startSource(); }).catch(function () { startSource(); });
    else startSource();
    // Test hook: feed frames from a canvas or image when there is no Desk View (dev server in a browser).
    window.__cs = { feed: function (src) { state.running = true; takeFrame(src); }, state: state, cam: CAM, setFit: setFit, SETUP: SETUP, HOME: HOME, LIVE: LIVE, GATE: GATE, TR: TR, PHASE: PHASE, HOMEK: HOMEK, openDeskSetup: openDeskSetup, showError: showError, finishDeskSetup: finishDeskSetup, renderFlow: renderFlow, FLOW: FLOW, SCAN: SCAN, flow: flowDispatch, openSetup: openSetup, closeSetup: closeSetup, status: function (s) { CAM.status = s; renderSetup(s); liveHints(s); }, scanNow: function () { return scan({ live: true, thumb: thumbOf() }); }, LV: LV, TR: TR, describe: describe, setWords: setWords, renderPng: function () { var d = Schematic.render(state.circuit); return svgToPng(d.svg, d.width, d.height, 2, state.description && els.descInPng.checked ? notesText() : ''); }, ask: function (t) { els.askInput.value = t; askAI(); }, richText: richText, plainMath: plainMath };
    // Test-only synthetic camera (#398), only when the page's URL has ?camera=synthetic (the screenshots and their tests):
    // window.__cs.camera(bytes, fps) sends the given JPEG bytes as camera frames through onCamFrame, the path the Desk
    // View helper's frames take, so the desk set-up shows a real picture, mesh and HUD; it returns a function that stops
    // them. Without the flag it is not defined.
    // stop = camera(bytes, fps): the bytes as frames, fps a second (none with fps 0). stop.frame() sends one frame now and
    // resolves once it is the picture; stop.status(s) passes s on as a message from the camera helper (a lid angle, the
    // desk's outline, a page seen), so a fixed clock can step the set-up flow one frame at a time.
    if (SYNTHETIC_CAMERA) window.__cs.camera = function (bytes, fps) {
      var data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      CAM.wanted = true; state.running = true; state.source = 'camera';
      var timer = fps === 0 ? 0 : setInterval(function () { onCamFrame(data); }, Math.round(1000 / (fps || 15)));
      var stop = function () { clearInterval(timer); };
      stop.frame = function () { return Promise.resolve(takeFrame(new Blob([data], { type: 'image/jpeg' }))); };
      stop.status = function (s) { onCamStatus(s); };
      return stop;
    };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
