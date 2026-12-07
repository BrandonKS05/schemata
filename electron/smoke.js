'use strict';
// The launch check CI runs on the built app (#397): SCHEMATA_SMOKE set to 1, SCHEMATA_SMOKE_RESULT to a file, then Schemata.app...
// main.js creates the window hidden (show: false) and hands it to startCheck, which waits for the page's load and its
// first paint (ready-to-show, which a hidden window still fires), asks the page whether its main UI is laid out and
// which app version it was given, collects renderer errors, writes the result as JSON and quits: 0 if all is well, 1 on
// any problem, or after 60 s. scripts/check-app-smoke.js reads the result in the App build workflow.
// It needs no Electron import, so tests drive it with a fake window. Without SCHEMATA_SMOKE, main.js only calls
// smokeMode (which reads the env and does nothing else) and never calls startCheck.
const fs = require('fs');

const TIMEOUT_MS = 60000;

// the check's mode: null unless SCHEMATA_SMOKE is set ('1' is this check; 'desk' and 'dvprobe' are main.js's camera ones)
function smokeMode(env) {
  const v = env && env.SCHEMATA_SMOKE;
  return typeof v === 'string' && v !== '' ? v : null;
}

// runs in the page: is the main UI laid out, and which version did the app hand the page
const PROBE = `(async () => {
  const st = window.schemata ? await window.schemata.getSettings() : {};
  const shown = (id) => { const e = document.getElementById(id); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  return { title: document.title, bridge: typeof window.schemata, version: st.version || null,
           mainUi: shown('viewfinder') && !!document.getElementById('settingsBtn') };
})()`;

function startCheck({ win, version, resultPath, exit, timeoutMs = TIMEOUT_MS, settleMs = 1000, setTimeout: later = setTimeout }) {
  const wc = win.webContents;
  const r = { ok: false, loaded: false, painted: false, mainUi: false, version: null, expectedVersion: version, title: null,
              errors: [], problems: [], timedOut: false };
  let done = false, probed = false;
  const finish = (why) => {
    if (done) return;
    done = true;
    if (why) r.problems.push(why);
    if (r.errors.length) r.problems.push(`${r.errors.length} renderer error(s)`);
    r.ok = r.problems.length === 0;
    try { if (resultPath) fs.writeFileSync(resultPath, JSON.stringify(r, null, 2) + '\n'); }
    catch (e) { console.error('smoke: could not write ' + resultPath + ': ' + e.message); }
    console.log('SMOKE_RESULT ' + JSON.stringify(r));
    exit(r.ok ? 0 : 1);
  };
  // level 3 is an error, which is what an uncaught exception in the page logs as
  wc.on('console-message', (event, level, message, line, sourceId) => {
    if (level >= 3) r.errors.push(`${message} (${sourceId || 'page'}:${line || 0})`);
  });
  wc.on('preload-error', (event, preloadPath, error) => r.errors.push(`preload ${preloadPath}: ${error && error.message}`));
  wc.on('did-fail-load', (event, code, description, url) => finish(`the page did not load: ${description} (${code}) ${url || ''}`.trim()));
  wc.on('render-process-gone', (event, details) => finish(`the renderer is gone: ${details && details.reason} (exit ${details && details.exitCode})`));
  const probe = async () => {
    if (probed || !r.loaded || !r.painted) return;
    probed = true;
    try {
      const p = await wc.executeJavaScript(PROBE);
      Object.assign(r, { title: p.title, version: p.version, mainUi: !!p.mainUi });
      if (p.bridge !== 'object') r.problems.push(`the preload bridge is ${p.bridge}`);
      if (!p.mainUi) r.problems.push('the main UI is not laid out (#viewfinder, #settingsBtn)');
      if (p.version !== version) r.problems.push(`the page was given version ${p.version}, package.json says ${version}`);
    } catch (e) { r.problems.push('probing the page failed: ' + (e && e.message)); }
    // errors the page throws just after it loads still count
    later(() => finish(null), settleMs);
  };
  wc.on('did-finish-load', () => { r.loaded = true; probe(); });
  win.once('ready-to-show', () => { r.painted = true; probe(); });
  later(() => { r.timedOut = true; finish(`no result within ${Math.round(timeoutMs / 1000)} s (loaded: ${r.loaded}, painted: ${r.painted})`); }, timeoutMs).unref?.();
}

module.exports = { smokeMode, startCheck, TIMEOUT_MS };
