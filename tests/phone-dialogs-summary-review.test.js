// #454 review round 1 (#449): the disclosure summaries, which #414's selector list does not enumerate, pass its hit test at phone width: Settings'
// "Keyboard shortcuts" and the simulator's "Assumed". The test is #414's own (tests/helpers/touch-targets.js): elementFromPoint at the centre and the corners of
// a 44 x 44 box around the control's centre must land on the control. The disclosure marker stays: the summary is still a list item.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { withBrowser } = require('./helpers/browser.js');
const { startDevServer } = require('./helpers/dev-server.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const divider = { components: [
  { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
  { id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 },
  { id: 'R2', type: 'resistor', value: '1k', x: 60, y: 40, rotation: 90 }],
  wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'V1.2' }] };

// #414's measure, for the given elements: the centre and the corners of a 44 x 44 box must land on the element (points off screen are skipped)
const hit = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].map((el) => {
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, bad = [];
  const on = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && el.contains(h); };
  if (!on(cx, cy)) bad.push('centre');
  for (const [n, dx, dy] of [['top-left', -22, -22], ['top-right', 22, -22], ['bottom-left', -22, 22], ['bottom-right', 22, 22]]) {
    const x = cx + dx, y = cy + dy;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
    if (!on(x, y)) bad.push(n);
  }
  return { text: el.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height * 10) / 10, bad, marker: getComputedStyle(el).display };
}), sel);

for (const vp of [{ width: 390, height: 844 }, { width: 360, height: 740 }]) {
  test(`summaries pass #414's hit test at ${vp.width}x${vp.height} (#449)`, { timeout: 60000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
      await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
      await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); }, divider);
      const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
      await p.goto(srv.url + '/'); await wait(1000);
      // Settings, as tests/helpers/phone-dialogs.js opens it, with everything else inert
      await p.evaluate(() => { const s = document.getElementById('settingsSheet'); s.hidden = false; s.classList.add('open'); }); await wait(400);
      await p.evaluate(() => { const d = document.getElementById('settingsSheet'); document.querySelectorAll('body *').forEach((e) => { if (e !== d && !d.contains(e) && !e.contains(d)) e.inert = true; }); });
      const keys = await hit(p, '#settingsSheet .set-keys summary');
      await ctx.close();
      // the simulator's "Assumed", in the simulating state of a reopened drawing
      const c2 = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
      await c2.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
      await c2.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); localStorage.setItem('schemata.sim', '0'); }, divider);
      const q = await c2.newPage(); q.on('pageerror', (e) => errs.push(String(e)));
      await q.goto(srv.url + '/'); await wait(1000);
      await q.evaluate(() => { const b = ['recentStartBtn', 'recentBtn'].map((i) => document.getElementById(i)).find((e) => e && e.offsetParent !== null); if (b) return b.click(); document.getElementById('moreBtn').click(); [...document.querySelectorAll('#moreList [role=menuitem]')].find((m) => /Recent/.test(m.textContent)).click(); }); await wait(400);
      await q.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(900);
      await q.keyboard.press('Escape'); await wait(150);
      await q.evaluate(() => document.getElementById('simBtn').click()); await wait(800);
      await q.evaluate(() => { const b = document.getElementById('simAssumeBox'); b.hidden = false; if (!b.querySelector('li')) b.querySelector('ul').innerHTML = '<li>An ideal source.</li>'; }); await wait(100);
      const assumed = await hit(q, '#simAssumeBox summary');
      await c2.close();
      const problems = [];
      for (const [name, list] of [['Keyboard shortcuts', keys], ['Assumed', assumed]]) {
        if (list.length !== 1) { problems.push(`${name}: ${list.length} summaries found, want 1`); continue; }
        const s = list[0];
        if (s.h < 44) problems.push(`${name} is ${s.w}x${s.h}, under 44 tall`);
        if (s.bad.length) problems.push(`${name} (${s.w}x${s.h}) misses ${s.bad.join(', ')}`);
        if (s.marker !== 'list-item') problems.push(`${name} is display: ${s.marker}, which drops the disclosure marker`);
      }
      assert.deepEqual([...problems, ...errs].map((x) => `${vp.width}x${vp.height}: ${x}`), []);
    } finally { srv.stop(); }
  }));
}
