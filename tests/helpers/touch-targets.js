'use strict';
// Touch targets at phone width (#414), shared by tests/touch-targets-390.test.js, tests/touch-targets-360.test.js and tests/touch-targets-wide.test.js.
// Headless Chromium through tests/helpers/browser.js (skips without a browser; fails under SCHEMATA_BROWSER_REQUIRED=1); one dev server (a port in
// 5900-5999, only that process is killed) and one browser per file; /api/* is answered with canned JSON.
//
// The check enumerates EVERY visible interactive control (button, a[href], input, select, textarea, [role=button], [tabindex="0"]) in the editing, the
// simulating and the chat states, rather than sampling. For each one it scrolls it into view and measures its hit area with elementFromPoint at the centre and
// at the four corners of a 44 x 44 box around the control's centre (points outside the viewport are skipped): each must land on the control itself (or on
// something inside it, or on its label). A corner that lands elsewhere means the hit area is under 44 x 44 or overlapped by a neighbour; the centre landing
// elsewhere means the control is covered. Offenders are listed by id, aria-label or text, with their size.
// Not counted: the drawing's own parts inside #paper (they scale with the drawing, and are not page controls), hidden controls, closed dialogs.
// The chat state is the ask bar with a conversation in the log: a real answer needs a photo, so the log is filled through ChatLog.render.
//
// Above 600px nothing changes: at 1024 and 1440, in the simulating state, every element's box is measured as the page is and again with every
// max-width: 600px rule deleted from the stylesheets (same run, so the same fonts): they must match within 0.5 px. Rules leaked outside the query change both
// alike, so main's sizes (below, taken on main ba3b4e0) still stand guard: heights within 0.5 px, widths within 4% or 2 px, which a font set cannot move.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { withBrowser } = require('./browser.js');

const root = path.join(__dirname, '..', '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = (port) => new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); });
const divider = { components: [
  { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
  { id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 },
  { id: 'R2', type: 'resistor', value: '1k', x: 60, y: 40, rotation: 90 }],
  wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'V1.2' }] };

// main's sizes [width, height] at 1024 and 1440, simulating, editing a divider (main ba3b4e0)
const MAIN_SIZES = {
  1024: { addBtn: [65.1, 26], askBtn: [45.4, 26], simBtn: [93.8, 30], exportBtn: [89.4, 30], pngBtn: [84.8, 30], undoBtn: [30, 30], clearBtn: [30, 30], recentBtn: [30, 30], addType: [130, 28], '.sim-pick': [15.3, 17.4] },
  1440: { addBtn: [65.1, 26], askBtn: [45.4, 26], simBtn: [93.8, 30], exportBtn: [89.4, 30], pngBtn: [84.8, 30], undoBtn: [104.8, 30], clearBtn: [98.4, 30], recentBtn: [81.2, 30], addType: [130, 28], '.sim-pick': [15.3, 17.4] },
};

async function openApp(browser, port, vp, { sim = false, select = null, chat = false } = {}) {
  const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
  await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); localStorage.setItem('schemata.sim', '0'); }, divider);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto('http://127.0.0.1:' + port + '/'); await wait(800);
  await p.evaluate(() => {
    const b = ['recentStartBtn', 'recentBtn'].map((i) => document.getElementById(i)).find((e) => e && e.offsetParent !== null);
    if (b) return b.click();
    document.getElementById('moreBtn').click();
    [...document.querySelectorAll('#moreList [role=menuitem]')].find((m) => /Recent/.test(m.textContent)).click();
  }); await wait(300);
  await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(800);
  await p.keyboard.press('Escape'); await wait(150);
  if (select) { await p.click(`g.comp[data-id="${select}"]`, { force: true }); await wait(300); }
  if (sim) { await p.evaluate(() => document.getElementById('simBtn').click()); await wait(800); }
  if (chat) await p.evaluate(() => {
    const log = document.getElementById('chatLog'); log.hidden = false;
    ChatLog.render(log, [{ q: 'What is the voltage across R2?', a: 'About 1.84 V.', changed: false }, { q: 'Make R1 4.7k', a: 'R1 is now 4.7k.', changed: true }], { esc: (s) => String(s), rich: (s) => String(s) });
  });
  await wait(200);
  return { ctx, p, errs };
}

// every visible control, measured in the page
function measure(p, scope) {   // scope (#460): only the controls inside elements matching this selector; the whole page without it
  return p.evaluate((scope) => {
    const SEL = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [tabindex="0"]';
    const seen = new Set(), out = [];
    for (const el of document.querySelectorAll(SEL)) {
      if (scope && !el.closest(scope)) continue;
      if (seen.has(el) || el.closest('#paper, svg, [inert], dialog:not([open])') || el.hasAttribute('hidden') || el.closest('[hidden]')) continue;
      if (typeof el.checkVisibility === 'function' ? !el.checkVisibility({ checkVisibilityCSS: true }) : el.offsetParent === null) continue;
      seen.add(el);
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2, bad = [];
      const hits = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (el.contains(h) || [...(el.labels || [])].some((l) => l.contains(h))); };
      for (const [name, dx, dy] of [['centre', 0, 0], ['top-left', -22, -22], ['top-right', 22, -22], ['bottom-left', -22, 22], ['bottom-right', 22, 22]]) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
        if (!hits(x, y)) bad.push(name);
      }
      const label = el.id ? '#' + el.id : (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 30) || el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '');
      out.push({ label, tag: el.tagName.toLowerCase(), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, bad });
    }
    return out;
  }, scope);
}

// one file for one viewport: a server and a browser, then three subtests (editing, simulating, chat) that fail listing every offender
function suite(vp) {
  test(`touch targets ${vp.width}x${vp.height} (#414)`, { timeout: 280000 }, (t) => withBrowser(t, async (browser) => {
    const port = 5900 + Math.floor(Math.random() * 100);
    const srv = spawn(process.execPath, [path.join(root, 'scripts', 'dev.js')], { cwd: root, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
    try {
      let ok = false;
      for (let i = 0; i < 100 && !(ok = await up(port)); i++) await wait(100);
      assert.ok(ok, 'the dev server answers on port ' + port);
      for (const [name, opts] of [['editing, a part selected', { select: 'R1' }], ['simulating, a part selected', { sim: true, select: 'R2' }], ['chat: the ask bar over a conversation', { chat: true }]]) {
        await t.test(`${name}: every visible control has a 44 x 44 hit area and a centre that hits it`, async () => {
          const a = await openApp(browser, port, vp, opts);
          const controls = await measure(a.p);
          await a.ctx.close();
          assert.ok(controls.length >= 5, 'the state has controls to measure: ' + controls.length);
          const small = controls.filter((c) => c.bad.some((b) => b !== 'centre')), covered = controls.filter((c) => c.bad.includes('centre'));
          const list = (xs) => xs.map((c) => `${c.label} (${c.w}x${c.h} ${c.tag}; misses ${c.bad.join(', ')})`);
          assert.deepEqual(list(small), [], `${controls.length} controls measured; these have a hit area under 44 x 44 or overlapped by a neighbour`);
          assert.deepEqual(list(covered), [], 'these are covered at their centre');
          assert.deepEqual(a.errs, []);
        });
      }
    } finally { srv.kill(); }
  }));
}

// above 600px nothing changes: the sizes at 1024 and 1440 are main's
function wideSuite() {
  test('touch targets: above 600px the controls keep the sizes main gives them (#414)', { timeout: 280000 }, (t) => withBrowser(t, async (browser) => {
    const port = 5900 + Math.floor(Math.random() * 100);
    const srv = spawn(process.execPath, [path.join(root, 'scripts', 'dev.js')], { cwd: root, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
    try {
      let ok = false;
      for (let i = 0; i < 100 && !(ok = await up(port)); i++) await wait(100);
      assert.ok(ok, 'the dev server answers on port ' + port);
      for (const width of [1024, 1440]) {
        const a = await openApp(browser, port, { width, height: 900 }, { sim: true });
        const measureAll = `(() => [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return [(e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.getAttribute('class') || '').replace(/\\s+/g, '.')), r.left, r.top, r.width, r.height]; }))()`;
        const got = await a.p.evaluate((fx) => {
          const out = {};
          for (const key of Object.keys(fx)) { const e = key[0] === '.' ? document.querySelector('#simTable ' + key) : document.getElementById(key); if (e && e.offsetParent !== null) { const r = e.getBoundingClientRect(); out[key] = [Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10]; } }
          return out;
        }, MAIN_SIZES[width]);
        // same run, same fonts: every element's box with the page as it is, then with every max-width: 600px rule taken out of the stylesheets
        const before = await a.p.evaluate(measureAll);
        const removed = await a.p.evaluate(() => {
          let n = 0;
          const strip = (rules) => { for (let i = rules.length - 1; i >= 0; i--) { const r = rules[i]; if (r.type === 4 && /max-width:\s*600px/.test(r.conditionText || (r.media && r.media.mediaText) || '')) { r.parentRule ? r.parentRule.deleteRule(i) : null; n++; } else if (r.cssRules && r.type !== 4) strip(r.cssRules); } };
          for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (let i = rules.length - 1; i >= 0; i--) { const r = rules[i]; if (r.type === 4 && /max-width:\s*600px/.test(r.conditionText || r.media.mediaText)) { sh.deleteRule(i); n++; } else if (r.cssRules) strip(r.cssRules); } }
          return n;
        });
        await wait(200);
        const after = await a.p.evaluate(measureAll);
        await a.ctx.close();
        assert.ok(removed >= 1, `${width}: the page has max-width: 600px rules to take out (found ${removed})`);
        assert.equal(after.length, before.length, `${width}: the same elements are on screen with the phone rules removed`);
        for (let i = 0; i < before.length; i++) {
          const d = [1, 2, 3, 4].map((k) => Math.abs(before[i][k] - after[i][k]));
          assert.ok(Math.max(...d) <= 0.5, `${width}: ${before[i][0]} is ${before[i].slice(1).map((x) => Math.round(x * 10) / 10)} as is and ${after[i].slice(1).map((x) => Math.round(x * 10) / 10)} without the phone rules`);
        }
        // a rule that leaked outside the query changes both pages alike, so main's sizes still stand guard: heights to 0.5 px (fonts do not change them),
        // widths to 4% or 2 px (a font set differs by about 2%; a grown control by 15% or more)
        for (const [key, [w, h]] of Object.entries(MAIN_SIZES[width])) {
          assert.ok(got[key], `${width}: ${key} is on screen`);
          assert.ok(Math.abs(got[key][1] - h) <= 0.5, `${width}: ${key} is ${got[key][1]} px high, main gives ${h}`);
          assert.ok(Math.abs(got[key][0] - w) <= Math.max(2, w * 0.04), `${width}: ${key} is ${got[key][0]} px wide, main gives ${w}`);
        }
      }
    } finally { srv.kill(); }
  }));
}

module.exports = { suite, wideSuite, measure };
