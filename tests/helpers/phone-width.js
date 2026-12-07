// Phone width (#400): the editing screen fits at 390 x 844 and 360 x 740, in light and dark. Written against behaviour, not against #399's class
// names: only ids that exist on main (#recentBtn/#recentStartBtn, #moreBtn, #exportBtn, #latexBtn, #simBtn, #askInput, #inspector, #simTable,
// #latexDialog, #latexCode, #latexCopy, #popRotate) are used; everything else is found by visible text or by role.
// Headless Chromium through tests/helpers/browser.js (skips without a browser; fails under SCHEMATA_BROWSER_REQUIRED=1). The dev server is started
// on a port in 5900-5999 and only that process is killed; /api/* is answered with canned JSON, so nothing leaves the machine. The drawing is
// loaded the way tests/instruments.test.js does: through "Recent" with a seeded cs.recent entry.
// Assumed: "More" (#moreBtn) is the one menu for Recent, Undo edits, Start over and Export at these widths, its items are role=menuitem with those
// words in their text, Enter on #moreBtn opens it, ArrowDown moves to an item, Escape closes it and puts the focus back on #moreBtn.
// Assumed: below 600px no element other than the inspector and the sim table shows the part's "<id> · <value> <type>" tooltip text.
// The checks live in tests/helpers/phone-width.js and run once per file (tests/phone-width-<width>-<scheme>.test.js), so each file stays well under the
// 60 s a test file may take in CI (scripts/test.js --test-timeout). Each Done-when item is its own subtest (its own server and browser) and collects every width/theme problem before failing.
// "Not clipped" for the ask bar: with the value set to the placeholder, scrollWidth <= clientWidth (or the placeholder was shortened).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { withBrowser } = require('./browser.js');
const { startDevServer } = require('./dev-server.js');
const { ready, settled, until } = require('./settle.js');

const root = path.join(__dirname, '..', '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = (port) => new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); });

const divider = { components: [
  { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
  { id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 },
  { id: 'R2', type: 'resistor', value: '1k', x: 60, y: 40, rotation: 90 }],
  wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'V1.2' }] };
function chain() {
  const components = [{ id: 'V1', type: 'battery', value: '9V', x: 10, y: 20, rotation: 90 }], wires = [];
  for (let i = 1; i <= 25; i++) components.push({ id: 'R_LONG_NAME_' + i, type: 'resistor', value: '0.5', x: 20 + ((i - 1) % 5) * 14, y: 10 + Math.floor((i - 1) / 5) * 12, rotation: 0 });
  wires.push({ from: 'V1.1', to: 'R_LONG_NAME_1.1' });
  for (let i = 1; i < 25; i++) wires.push({ from: 'R_LONG_NAME_' + i + '.2', to: 'R_LONG_NAME_' + (i + 1) + '.1' });
  wires.push({ from: 'R_LONG_NAME_25.2', to: 'V1.2' });
  return { components, wires };
}

// a suite for one viewport and one colour scheme: ONE server and ONE browser for the whole file, each Done-when item a subtest; check(cond, message) collects
// every problem of a subtest before it fails
const CASES = [];
function phone(name, fn) { CASES.push({ name, fn }); }
function suite(vp, scheme) {
  test(`phone width ${vp.width}x${vp.height} ${scheme} (#400)`, { timeout: 280000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer(); const port = srv.port;
    try {
      for (const { name, fn } of CASES) {
        await t.test(name, async () => {
          const problems = [];
          const tag = `${vp.width}x${vp.height} ${scheme}`;
          const check = (cond, msg) => { if (!cond) problems.push(tag + ': ' + msg); };
          // a fresh page; load = false stays on the scan screen, else the drawing is opened from Recent
          async function open(circuit, load = true) {
            const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, reducedMotion: 'reduce' });
            await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
            await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); localStorage.setItem('schemata.sim', '0'); }, circuit);
            const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(tag + ': page error: ' + e));
            await p.goto('http://127.0.0.1:' + port + '/'); await ready(p);
            if (load) {
              await openRecent(p);
              await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await settled(p);
              await p.keyboard.press('Escape'); await settled(p);
            }
            return { ctx, p };
          }
          const sideways = async (p, what) => { const f = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth })); check(f.sw <= f.iw, `${what}: scrollWidth ${f.sw} > innerWidth ${f.iw}`); };
          await fn({ open, check, sideways, vp, scheme });
          assert.deepEqual(problems, []);
        });
      }
    } finally { srv.stop(); }
  }));
}
// the Recent dialog, from whichever control is on screen: the start-screen button, the bar button or the More menu item
async function openRecent(p) {
  await p.evaluate(() => {
    const b = ['recentStartBtn', 'recentBtn'].map((i) => document.getElementById(i)).find((e) => e && e.offsetParent !== null);
    if (b) return b.click();
    document.getElementById('moreBtn').click();
    [...document.querySelectorAll('#moreList [role=menuitem]')].find((m) => /Recent/.test(m.textContent)).click();
  }); await until(p, () => document.getElementById('recentDialog').open);
}
// the Export menu: its own button when it is on the bar, else More's Export item
async function openExport(p) {
  await p.evaluate(() => {
    const b = document.getElementById('exportBtn');
    if (b && b.offsetParent !== null) return b.click();
    document.getElementById('moreBtn').click();
    const item = [...document.querySelectorAll('[role=menuitem]')].find((m) => /^\s*Export/.test(m.textContent) && m.offsetParent !== null);
    if (item) item.click();
  }); await settled(p);
}
const sim = (p) => p.evaluate(() => document.getElementById('simBtn').click()).then(() => settled(p, { watch: ['#paper', '#inspector', '#simTable'] }));

phone('the page never scrolls sideways: scan screen, editing, simulating, Recent, Export menu and LaTeX open', async ({ open, sideways, check }) => {
  const s = await open(divider, false); await sideways(s.p, 'the scan screen'); await s.ctx.close();
  const a = await open(divider);
  await sideways(a.p, 'editing');
  await sim(a.p); await sideways(a.p, 'simulating'); await sim(a.p);
  await openRecent(a.p); await sideways(a.p, 'Recent open'); await a.p.keyboard.press('Escape'); await settled(a.p);
  await openExport(a.p); await sideways(a.p, 'the Export menu open');
  const menus = await a.p.evaluate(() => [...document.querySelectorAll('[role=menu]')].filter((m) => !m.hidden && m.offsetParent !== null).map((m) => { const r = m.getBoundingClientRect(); return { l: r.left, r: r.right, w: innerWidth }; }));
  check(menus.length > 0 && menus.every((m) => m.l >= 0 && m.r <= m.w), 'the open Export menu is inside the viewport: ' + JSON.stringify(menus));
  await a.p.evaluate(() => document.getElementById('latexBtn').click()); await until(a.p, () => { const d = document.getElementById('latexDialog'); return !!d && d.open && document.getElementById('latexCode').value.length > 0; });
  await sideways(a.p, 'the LaTeX dialog open');
  await a.ctx.close();
});

phone('every top-bar control is inside the viewport and at least 44 x 44', async ({ open, check }) => {
  for (const load of [false, true]) {
    const a = await open(divider, load);
    const bad = await a.p.evaluate(() => [...document.querySelectorAll('header button, header select, header a, header [role=button]')]
      .filter((e) => e.offsetParent !== null).map((e) => { const r = e.getBoundingClientRect(); return { id: e.id || e.textContent.trim().slice(0, 20), l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), iw: innerWidth }; })
      .filter((r) => r.w > 0 && (r.l < 0 || r.r > r.iw || r.t < 0 || r.w < 44 || r.h < 44)));
    check(bad.length === 0, (load ? 'editing' : 'scan screen') + ': controls outside the viewport or under 44x44: ' + JSON.stringify(bad));
    await a.ctx.close();
  }
});

phone('the More menu holds Recent, Undo edits, Start over and Export, works by keyboard, and gives the focus back on Escape', async ({ open, check }) => {
  const a = await open(divider);
  await a.p.click('g.comp[data-id="R1"]', { force: true }); await settled(a.p);
  await a.p.evaluate(() => document.getElementById('popRotate').click()); await settled(a.p);   // an edit, so Undo edits exists
  const vis = await a.p.evaluate(() => { const b = document.getElementById('moreBtn'); return b && b.offsetParent !== null; });
  check(vis, 'the More button shows');
  if (vis) {
    await a.p.focus('#moreBtn'); await a.p.keyboard.press('Enter'); await settled(a.p);
    const more = await a.p.evaluate(() => ({ open: document.getElementById('moreBtn').getAttribute('aria-expanded'), items: [...document.querySelectorAll('[role=menu]:not([hidden]) [role=menuitem]')].filter((m) => m.offsetParent !== null).map((m) => m.textContent.trim()) }));
    check(more.open === 'true', 'Enter opens the More menu');
    for (const word of ['Recent', 'Undo edits', 'Start over', 'Export']) check(more.items.some((x) => x.startsWith(word)), `More holds "${word}": ${JSON.stringify(more.items)}`);
    await a.p.keyboard.press('ArrowDown'); await settled(a.p);
    check(await a.p.evaluate(() => document.activeElement.getAttribute('role')) === 'menuitem', 'ArrowDown moves onto an item');
    await a.p.keyboard.press('Escape'); await settled(a.p);
    check(await a.p.evaluate(() => document.activeElement.id) === 'moreBtn', 'Escape returns the focus to More');
    check(await a.p.evaluate(() => document.getElementById('moreBtn').getAttribute('aria-expanded')) === 'false', 'Escape closes the menu');
  }
  await a.ctx.close();
});

phone('the ask bar placeholder is not clipped', async ({ open, check }) => {
  const a = await open(divider);
  const ask = await a.p.evaluate(() => { const i = document.getElementById('askInput'); i.value = i.placeholder; const r = { sw: i.scrollWidth, cw: i.clientWidth, shown: i.offsetParent !== null }; i.value = ''; return r; });
  check(ask.shown, 'the ask bar shows while editing');
  check(ask.sw <= ask.cw, 'the ask-bar placeholder is clipped: ' + JSON.stringify(ask));
  await a.ctx.close();
});

phone('no part tooltip on selection below 600px, and none on hover covers the selected part', async ({ open, check }) => {
  const a = await open(divider);
  await a.p.click('g.comp[data-id="R1"]', { force: true }); await settled(a.p);
  await a.p.hover('g.comp[data-id="R2"]', { force: true }); await settled(a.p);
  const tip = await a.p.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.offsetParent !== null && !e.closest('#inspector, #simTable, #instruments, svg') && e.children.length === 0 && /R[12]\s*·\s*\d/.test(e.textContent)).map((e) => e.className || e.tagName));
  check(tip.length === 0, 'a part tooltip shows: ' + JSON.stringify(tip));
  await a.ctx.close();
});

phone('the Simulate table and the inspector keep a 12px gutter, and rows stay at most 48px with 26 parts', async ({ open, check }) => {
  const a = await open(divider);
  await a.p.click('g.comp[data-id="R1"]', { force: true }); await settled(a.p);
  const insp = await a.p.evaluate(() => { const r = document.getElementById('inspector').getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(innerWidth - r.right) }; });
  check(insp.l >= 12 && insp.r >= 12, 'the inspector keeps a 12px gutter: ' + JSON.stringify(insp));
  await a.ctx.close();
  const b = await open(chain());
  await sim(b.p);
  const m = await b.p.evaluate(() => {
    const tb = document.getElementById('simTable').getBoundingClientRect(), rows = [...document.querySelectorAll('#simTable tr[data-id]')];
    return { l: Math.round(tb.left), r: Math.round(innerWidth - tb.right), rows: rows.length, tallest: Math.round(Math.max(...rows.map((tr) => tr.getBoundingClientRect().height))) };
  });
  check(m.rows === 26, 'the 26 rows: ' + m.rows);
  check(m.l >= 12 && m.r >= 12, 'the Simulate table keeps a 12px gutter: ' + JSON.stringify(m));
  check(m.tallest <= 48, `rows are at most 48px (tallest ${m.tallest}px)`);
  await b.ctx.close();
});

phone('the LaTeX dialog keeps 12px margins, its code scrolls inside, and Copy LaTeX stays visible without scrolling the page', async ({ open, check }) => {
  const a = await open(divider);
  await a.p.evaluate(() => document.getElementById('latexBtn').click()); await until(a.p, () => { const d = document.getElementById('latexDialog'); return !!d && d.open && document.getElementById('latexCode').value.length > 0; });
  const d = await a.p.evaluate(() => {
    const dg = document.getElementById('latexDialog'), r = dg.getBoundingClientRect(), c = document.getElementById('latexCopy').getBoundingClientRect(), code = document.getElementById('latexCode').getBoundingClientRect();
    return { open: dg.open, l: Math.round(r.left), r: Math.round(innerWidth - r.right), t: Math.round(r.top), b: Math.round(innerHeight - r.bottom), copy: [Math.round(c.left), Math.round(c.top), Math.round(c.right), Math.round(c.bottom)], codeRight: Math.round(code.right), scrollY: Math.round(scrollY), iw: innerWidth, ih: innerHeight };
  });
  check(d.open, 'the LaTeX dialog opens');
  check(d.l >= 12 && d.r >= 12, 'the dialog keeps 12px side margins: ' + JSON.stringify(d));
  check(d.copy[0] >= 0 && d.copy[1] >= 0 && d.copy[2] <= d.iw && d.copy[3] <= d.ih, 'Copy LaTeX is visible without scrolling: ' + JSON.stringify(d));
  check(d.codeRight <= d.iw - 12, 'the code area stays inside the dialog: ' + JSON.stringify(d));
  check(d.scrollY === 0, 'the page did not scroll');
  await a.ctx.close();
});

module.exports = { suite };
