'use strict';
// Phone width: form fields are 16px so iOS does not zoom in (#428), shared by tests/field-size-390.test.js, tests/field-size-360.test.js and
// tests/field-size-wide.test.js. Headless Chromium through tests/helpers/browser.js (skips without a browser; fails under SCHEMATA_BROWSER_REQUIRED=1);
// one dev server (tests/helpers/dev-server.js) and one browser per file; /api/* is answered with canned JSON; the drawing opens from a seeded Recent entry.
// Every visible text input (text, search, number, email, url, password, tel, no type), textarea and select is enumerated, not sampled, in six states:
// editing (a part selected), simulating, chat (the ask bar over a conversation), and with Recent, LaTeX and Settings open. Settings is the desktop app's
// sheet, which the web page never opens by itself, so its hidden attribute is taken off. Not counted: hidden controls, checkboxes, radios, buttons.
// At <= 600px each field must have: computed font-size >= 16px; height >= 47.5px (the 48px of #414); for inputs and selects scrollHeight <= clientHeight (+1);
// and with each field focused, documentElement.scrollWidth <= innerWidth. Offenders are listed by id (or name, or aria-label, or tag).
// Above 600px (1024 and 1440): each field's font-size equals what it is on the page with every max-width: 600px rule deleted from the stylesheets (same run),
// and equals main's, kept below by id; heights and sizes of everything else are #414's concern.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { withBrowser } = require('./browser.js');
const { startDevServer } = require('./dev-server.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const divider = { components: [
  { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
  { id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 },
  { id: 'R2', type: 'resistor', value: '1k', x: 60, y: 40, rotation: 90 }],
  wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'V1.2' }] };

const STATES = ['editing, a part selected', 'simulating', 'chat: the ask bar over a conversation', 'Recent open', 'LaTeX open', 'Settings open'];

async function openState(browser, srv, vp, state) {
  const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
  await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); localStorage.setItem('schemata.sim', '0'); }, divider);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(srv.url + '/'); await wait(800);
  const openRecent = () => p.evaluate(() => {
    const b = ['recentStartBtn', 'recentBtn'].map((i) => document.getElementById(i)).find((e) => e && e.offsetParent !== null);
    if (b) return b.click();
    document.getElementById('moreBtn').click();
    [...document.querySelectorAll('#moreList [role=menuitem]')].find((m) => /Recent/.test(m.textContent)).click();
  });
  await openRecent(); await wait(300);
  if (state === 'Recent open') return { ctx, p, errs };   // the dialog is the state
  await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(800);
  await p.keyboard.press('Escape'); await wait(150);
  if (state.startsWith('editing')) { await p.click('g.comp[data-id="R1"]', { force: true }); await wait(300); }
  if (state === 'simulating') { await p.evaluate(() => document.getElementById('simBtn').click()); await wait(800); await p.click('g.comp[data-id="R2"]', { force: true }); await wait(300); }
  if (state.startsWith('chat')) await p.evaluate(() => {
    const log = document.getElementById('chatLog'); log.hidden = false;
    ChatLog.render(log, [{ q: 'What is the voltage across R2?', a: 'About 1.84 V.', changed: false }, { q: 'Make R1 4.7k', a: 'R1 is now 4.7k.', changed: true }], { esc: (s) => String(s), rich: (s) => String(s) });
  });
  if (state === 'LaTeX open') {
    await p.evaluate(() => document.getElementById('exportBtn').click()); await wait(200);
    await p.evaluate(() => document.getElementById('latexBtn').click()); await wait(500);
  }
  if (state === 'Settings open') { await p.evaluate(() => { const s = document.getElementById('settingsSheet'); s.hidden = false; s.classList.add('open'); }); await wait(300); }
  await wait(200);
  return { ctx, p, errs };
}

// every visible field: its id, computed font-size, box and clipping
const MEASURE = () => {
  const TEXT = /^(text|search|number|email|url|password|tel|)$/;
  return [...document.querySelectorAll('input, textarea, select')]
    .filter((e) => (e.tagName !== 'INPUT' || TEXT.test(e.getAttribute('type') || '')) && !e.closest('#paper') && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
    .map((e, i) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { key: e.id || e.getAttribute('name') || e.getAttribute('aria-label') || `${e.tagName.toLowerCase()}#${i}`, tag: e.tagName.toLowerCase(), size: parseFloat(cs.fontSize), h: r.height, w: r.width, clipped: e.tagName !== 'TEXTAREA' && e.scrollHeight > e.clientHeight + 1 }; });
};

// one file for one viewport: a server and a browser, then one subtest per state
function suite(vp) {
  test(`field font size ${vp.width}x${vp.height} (#428)`, { timeout: 280000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      for (const state of STATES) {
        await t.test(`${state}: every visible field is 16px or more, 48px high, unclipped, and focusing it does not scroll the page sideways`, async () => {
          const a = await openState(browser, srv, vp, state);
          const fields = await a.p.evaluate(MEASURE);
          assert.ok(fields.length >= 1 || state === 'Recent open', 'the state has fields to measure: ' + fields.length);   // the Recent dialog itself holds a list, no field
          const small = fields.filter((f) => f.size < 16).map((f) => `${f.key} (${f.size}px)`);
          const short = fields.filter((f) => f.h < 47.5).map((f) => `${f.key} (${Math.round(f.h * 10) / 10}px high)`);
          const clipped = fields.filter((f) => f.clipped).map((f) => f.key);
          const sideways = [];
          for (const f of fields) {
            const ok = await a.p.evaluate((key) => {
              const e = document.getElementById(key) || document.querySelector(`[name="${key}"], [aria-label="${key}"]`);
              if (!e) return true;
              e.focus(); return document.documentElement.scrollWidth <= innerWidth;
            }, f.key);
            if (!ok) sideways.push(f.key);
          }
          await a.ctx.close();
          assert.deepEqual(small, [], `${fields.length} fields measured (${fields.map((f) => f.key)}); under 16px`);
          assert.deepEqual(short, [], 'under 48px high');
          assert.deepEqual(clipped, [], 'text clipped (scrollHeight > clientHeight)');
          assert.deepEqual(sideways, [], 'focusing these scrolls the page sideways');
          assert.deepEqual(a.errs, []);
        });
      }
    } finally { srv.stop(); }
  }));
}

// font sizes of the fields on main (b3c27d5, every state): px by id, at 1024 and 1440
const MAIN_FIELDS = { addType: 13, askInput: 13, popType: 13, popId: 13, popValue: 13, latexCode: 12.5, setKey: 13.5, setModel: 13.5, setLive: 13.5, setEffort: 13.5 };

function wideSuite() {
  test('field font size: above 600px every field keeps its size, and matches the page without the phone rules (#428)', { timeout: 280000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      for (const width of [1024, 1440]) {
        for (const state of STATES.filter((x) => !/^(chat|Recent)/.test(x))) {   // the ask bar is in every state; Recent holds no field: keeps the file well under 60 s
          const a = await openState(browser, srv, { width, height: 900 }, state);
          const before = await a.p.evaluate(MEASURE);
          const removed = await a.p.evaluate(() => {
            let n = 0;
            const is600 = (r) => r.type === 4 && /max-width:\s*600px/.test(r.conditionText || (r.media && r.media.mediaText) || '');
            const strip = (list, del) => { for (let i = list.length - 1; i >= 0; i--) { const r = list[i]; if (is600(r)) { del(i); n++; } else if (r.cssRules) strip(r.cssRules, (j) => r.deleteRule(j)); } };
            for (const sh of document.styleSheets) { try { strip(sh.cssRules, (j) => sh.deleteRule(j)); } catch (e) { /* cross-origin sheet */ } }
            return n;
          });
          await wait(150);
          const after = await a.p.evaluate(MEASURE);
          await a.ctx.close();
          assert.ok(removed >= 1, `${width} ${state}: the page has max-width: 600px rules to take out (found ${removed})`);
          assert.deepEqual(before.map((f) => [f.key, f.size]), after.map((f) => [f.key, f.size]), `${width} ${state}: font sizes differ without the phone rules`);
          for (const f of before) if (f.key in MAIN_FIELDS) assert.equal(f.size, MAIN_FIELDS[f.key], `${width} ${state}: ${f.key} is ${f.size}px, main gives ${MAIN_FIELDS[f.key]}`);
        }
      }
    } finally { srv.stop(); }
  }));
}

module.exports = { suite, wideSuite, openState, MEASURE, STATES };
