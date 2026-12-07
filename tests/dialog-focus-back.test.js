// #412 round 1: a dialog gives focus back to what opened it. At 390 the LaTeX and Recent dialogs are opened from More
// (its Export item, then LaTeX; its Recent item); the control that opened them is hidden by then, so the focus goes
// to More, never to <body>. At 1280 LaTeX still gives it back to Export.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const http = require('node:http');
const { withBrowser } = require('./helpers/browser.js');

const root = path.join(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = (port) => new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); });
const divider = { components: [
  { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
  { id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 },
  { id: 'R2', type: 'resistor', value: '1k', x: 60, y: 40, rotation: 90 }],
  wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'V1.2' }] };

test('in a browser: dialogs opened from More give focus back to More at 390; LaTeX to Export at 1280', { timeout: 180000 }, (t) => withBrowser(t, async (browser) => {
  const port = 3900 + Math.floor(Math.random() * 100);
  const srv = spawn(process.execPath, [path.join(root, 'scripts', 'dev.js')], { cwd: root, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  try {
    let ok = false;
    for (let i = 0; i < 100 && !(ok = await up(port)); i++) await wait(100);
    assert.ok(ok, 'the dev server answers');
    async function open(width) {
      const ctx = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
      await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); }, divider);
      const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
      await p.goto('http://127.0.0.1:' + port + '/'); await wait(800);
      await p.evaluate(() => document.getElementById('recentStartBtn').click()); await wait(300);
      await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(800);
      await p.keyboard.press('Escape'); await wait(150);
      return { ctx, p, errs };
    }
    const active = (p) => p.evaluate(() => (document.activeElement && (document.activeElement.id || document.activeElement.tagName)) || null);
    // pick a More item by keyboard: open More with Enter, arrow to the item, Enter
    async function moreItem(p, word) {
      await p.focus('#moreBtn'); await p.keyboard.press('Enter'); await wait(150);
      await p.keyboard.press('ArrowDown'); await wait(80);
      for (let i = 0; i < 6; i++) {
        const t = await p.evaluate(() => document.activeElement && document.activeElement.textContent);
        if (t && t.trim().startsWith(word)) break;
        await p.keyboard.press('ArrowDown'); await wait(80);
      }
      await p.keyboard.press('Enter'); await wait(300);
    }
    const a = await open(390);
    // More → Export → LaTeX → Escape
    await moreItem(a.p, 'Export');
    for (let i = 0; i < 6; i++) { const t = await a.p.evaluate(() => document.activeElement && document.activeElement.id); if (t === 'latexBtn') break; await a.p.keyboard.press('ArrowDown'); await wait(80); }
    await a.p.keyboard.press('Enter'); await wait(500);
    assert.equal(await a.p.evaluate(() => document.getElementById('latexDialog').open), true, 'LaTeX opened from More');
    await a.p.keyboard.press('Escape'); await wait(300);
    assert.equal(await active(a.p), 'moreBtn', 'LaTeX gives focus back to More at 390');
    // More → Recent → Escape
    await moreItem(a.p, 'Recent');
    assert.equal(await a.p.evaluate(() => document.getElementById('recentDialog').open), true, 'Recent opened from More');
    await a.p.keyboard.press('Escape'); await wait(300);
    assert.equal(await active(a.p), 'moreBtn', 'Recent gives focus back to More at 390');
    assert.deepEqual(a.errs, []);
    await a.ctx.close();
    // the wide bar: Export → LaTeX → Escape still goes back to Export
    const b = await open(1280);
    await b.p.focus('#exportBtn'); await b.p.keyboard.press('ArrowDown'); await wait(150);
    for (let i = 0; i < 6; i++) { const t = await b.p.evaluate(() => document.activeElement && document.activeElement.id); if (t === 'latexBtn') break; await b.p.keyboard.press('ArrowDown'); await wait(80); }
    await b.p.keyboard.press('Enter'); await wait(500);
    await b.p.keyboard.press('Escape'); await wait(300);
    assert.equal(await active(b.p), 'exportBtn', 'LaTeX gives focus back to Export at 1280');
    assert.deepEqual(b.errs, []);
    await b.ctx.close();
  } finally { srv.kill(); }
}));
