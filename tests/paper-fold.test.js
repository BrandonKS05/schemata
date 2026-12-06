// #302 / #316, in a real browser: at 640x400 with a drawing open from Recent and no live camera, the top of #paper is inside
// the first viewport; at 1440x900 the page itself does not scroll (the columns do) and the camera row is at most 48px tall.
// It needs playwright-core and a Chromium: set PLAYWRIGHT_CORE (the package's folder) and CHROME (the browser binary), or have
// playwright-core installed. Without them it is skipped with one line, like the ngspice check. Headless; no window opens.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.join(__dirname, '..');
let pw = null;
try { pw = require(process.env.PLAYWRIGHT_CORE || 'playwright-core'); } catch (e) { pw = null; }
const chrome = process.env.CHROME && fs.existsSync(process.env.CHROME) ? process.env.CHROME : undefined;
const skip = !pw ? 'playwright-core is not installed (set PLAYWRIGHT_CORE)' : false;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function up(port) {
  return new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); });
}

test('#paper starts inside the first viewport at 640x400; the editing columns fit the window at 1440x900', { skip, timeout: 90000 }, async () => {
  const port = 3700 + Math.floor(Math.random() * 200);
  const srv = spawn(process.execPath, [path.join(root, 'scripts', 'dev.js')], { cwd: root, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 50 && !(await up(port)); i++) await wait(100);
    browser = await pw.chromium.launch({ executablePath: chrome, headless: true });
    const circuit = JSON.parse(fs.readFileSync(path.join(root, 'public', 'sample.json'), 'utf8')).circuit;
    async function open(width, height) {
      const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
      await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Sample', at: Date.now(), circuit: c, notes: null }])); }, circuit);
      const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
      await p.goto('http://127.0.0.1:' + port + '/'); await wait(800);
      await p.evaluate(() => (document.getElementById('recentStartBtn').offsetParent ? document.getElementById('recentStartBtn') : document.getElementById('recentBtn')).click()); await wait(300);
      await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(800);
      await p.keyboard.press('Escape'); await wait(150);
      return { ctx, p, errs };
    }
    const small = await open(640, 400);
    const top = await small.p.evaluate(() => document.getElementById('paper').getBoundingClientRect().top);
    assert.ok(top < 400, '#paper top ' + top + ' is inside the 400px viewport');
    assert.deepEqual(small.errs, []);
    await small.ctx.close();

    const big = await open(1440, 900);
    const m = await big.p.evaluate(() => {
      const cam = document.querySelector('section.camera'), fc = document.getElementById('frozenControls');
      const camTop = cam.getBoundingClientRect().top + parseFloat(getComputedStyle(cam).paddingTop);
      return { scroll: document.documentElement.scrollHeight - innerHeight, camRow: fc.getBoundingClientRect().bottom - camTop, noCam: document.querySelector('main').classList.contains('no-cam') };
    });
    assert.ok(m.noCam, 'no live camera');
    assert.ok(m.scroll <= 1, 'the page does not scroll (' + m.scroll + 'px)');
    assert.ok(m.camRow <= 48, 'the camera row is ' + m.camRow + 'px');
    assert.deepEqual(big.errs, []);
    await big.ctx.close();
  } finally {
    if (browser) await browser.close();
    srv.kill();
  }
});
