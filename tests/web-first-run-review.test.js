// #445 round 1: the web start's flag redeclared NO_CAMERA (the camera-permission sentence) and set it to false, so a
// desktop app without camera access showed an empty message. Two checks:
//   - app.js declares no name twice at the top of its closure (var or function, two-space indent);
//   - in a browser, with a mocked desktop bridge (window.schemata) whose camera answers "permission", the camera message
//     reads the permission sentence.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { withBrowser } = require('./helpers/browser.js');
const { startDevServer } = require('./helpers/dev-server.js');

const root = path.join(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// the names a top-level `var a = …, b = …;` line declares: identifiers before "=" at bracket depth 0
function declared(line) {
  const out = []; let depth = 0, start = 0;
  const body = line.replace(/^ {2}var /, '').replace(/\/\/.*$/, '');
  const parts = [];
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (ch === ',' && depth === 0) { parts.push(body.slice(start, i)); start = i + 1; }
  }
  parts.push(body.slice(start));
  for (const p of parts) { const m = /^\s*([A-Za-z_$][\w$]*)\s*(=|;|$)/.exec(p); if (m) out.push(m[1]); }
  return out;
}

test('app.js: no name is declared twice at the top of the closure (var or function)', () => {
  const lines = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8').split('\n');
  const seen = new Map(), twice = [];
  lines.forEach((l, i) => {
    let names = [];
    if (/^ {2}var /.test(l)) names = declared(l);
    else { const m = /^ {2}function ([A-Za-z_$][\w$]*)\s*\(/.exec(l); if (m) names = [m[1]]; }
    for (const n of names) { if (seen.has(n)) twice.push(`${n} (lines ${seen.get(n)} and ${i + 1})`); else seen.set(n, i + 1); }
  });
  assert.ok(seen.has('NO_CAMERA') && seen.has('PHASE'), 'the parser sees top-level names');
  assert.deepEqual(twice, []);
});

test('in a browser: the desktop app without camera access shows the permission sentence', { timeout: 60000 }, (t) => withBrowser(t, async (browser) => {
  const srv = await startDevServer();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    await ctx.addInitScript(() => {
      const noop = () => {};
      window.schemata = {
        getSettings: () => Promise.resolve({ capture: 'camera' }),
        camera: { onFrame: noop, onStatus: noop, onStill: noop, stop: noop, start: () => Promise.resolve({ ok: false, code: 'permission' }), permission: () => Promise.resolve('denied') },
      };
    });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
    await p.goto(srv.url + '/'); await wait(1200);
    const msg = await p.evaluate(() => document.getElementById('cameraMsgText').textContent);
    assert.match(msg, /Allow Schemata in System Settings/, 'the camera message: ' + JSON.stringify(msg));
    assert.equal(await p.evaluate(() => document.getElementById('privacyBtn').hidden), false, 'the System Settings button shows');
    assert.deepEqual(errs, []);
    await ctx.close();
  } finally { srv.stop(); }
}));
