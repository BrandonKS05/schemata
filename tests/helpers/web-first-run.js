'use strict';
// The web first run (#435): with no camera, the empty start is one line of --ink-2 text and two buttons, not a black viewfinder. Shared by
// tests/web-first-run-1440.test.js, -1024 and -390. Headless Chromium through tests/helpers/browser.js (skips without a browser; fails under
// SCHEMATA_BROWSER_REQUIRED=1); the server is tests/helpers/dev-server.js; /api/* is answered with canned JSON. One server and one browser per file.
// Assumed (flag on #435 if it should differ):
//   - the two buttons are found by their accessible names: "Open the sample drawing" and "Recent drawings" (case-insensitive, role=button); the old "Recent"
//     link may stay in the bar, it is not one of them;
//   - the message is the smallest visible element whose text contains "Desk View only works" (the wording of main), and its colour is that of --ink-2
//     (compared with a probe element coloured var(--ink-2)); one line = its height under 1.5 line-heights at 1440 and 1024, under 2.5 at 390 (the
//     sentence wraps there at 14px: the point is a single text element, not a stack);
//   - "no black box": #viewfinder, #zoomBar, .hud-corners and #shutterBtn have no layout box (display none, hidden or zero size), or are not visible;
//   - "frozen, editable, undo empty": after opening, window.__cs.state.frozen is true, state.circuit has as many parts as public/sample.json, #undoBtn is
//     disabled, and a click on a part selects it (state.sel);
//   - "first button has focus on load": document.activeElement is the "Open the sample drawing" button once the page has settled (1 s), with no key pressed;
//   - the camera path: with ?camera=synthetic and the synthetic camera started (scripts/screenshots.js startSyntheticCamera), #viewfinder is visible
//     and #shutterBtn is shown (the live controls), as on main.
// Above 600px (the 1440 and 1024 files): every element's box on the empty start is compared with the page with every max-width: 600px rule deleted from the
// stylesheets, in the same run (0.5 px); no fixed sizes, so fonts do not matter.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { withBrowser } = require('./browser.js');
const { startDevServer } = require('./dev-server.js');

const ROOT = path.join(__dirname, '..', '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'sample.json'), 'utf8'));
const divider = { components: [{ id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 }, { id: 'R1', type: 'resistor', value: '1k', x: 40, y: 30, rotation: 0 }], wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'V1.2' }] };

async function open(browser, srv, vp, scheme, { recent = false, query = '' } = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, reducedMotion: 'reduce' });
  await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  if (recent) await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); }, divider);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(srv.url + '/' + query); await wait(1000);
  return { ctx, p, errs };
}

// the buttons by accessible name, and the pieces of the old start
const BTN = (p, re) => p.evaluate((src) => {
  const re = new RegExp(src, 'i');
  const e = [...document.querySelectorAll('button, [role=button], a[href]')].find((b) => b.getClientRects().length && re.test((b.getAttribute('aria-label') || b.textContent || '').trim()));
  if (!e) return null;
  const r = e.getBoundingClientRect(); return { h: r.height, w: r.width, focused: document.activeElement === e, id: e.id || null };
}, re.source);
const PIECES = (p) => p.evaluate(() => ['#viewfinder', '#zoomBar', '.hud-corners', '#shutterBtn'].map((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return e.getClientRects().length && r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' ? `${s} ${Math.round(r.width)}x${Math.round(r.height)}` : null; }).filter(Boolean));
const MESSAGE = (p) => p.evaluate(() => {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n, best = null;
  while ((n = w.nextNode())) { if (!/Desk View only works/i.test(n.textContent)) continue; const e = n.parentElement; if (e.getClientRects().length) best = e; }
  if (!best) return null;
  const cs = getComputedStyle(best), probe = document.createElement('span'); probe.style.color = 'var(--ink-2)'; document.body.appendChild(probe);
  const ink2 = getComputedStyle(probe).color; probe.remove();
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4, r = best.getBoundingClientRect();
  return { color: cs.color, ink2, lines: r.height / lh, text: best.textContent.trim().slice(0, 80) };
});

function suite(vp, { wide = false } = {}) {
  test(`web first run ${vp.width}x${vp.height} (#435)`, { timeout: 200000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      for (const scheme of ['light', 'dark']) {
        await t.test(`${scheme}: no camera, no black box; one line of --ink-2 text; the sample button has focus and opens the sample frozen and editable with undo empty`, async () => {
          const { ctx, p, errs } = await open(browser, srv, vp, scheme);
          const problems = [];
          problems.push(...(await PIECES(p)).map((x) => 'still drawn: ' + x));
          const m = await MESSAGE(p);
          if (!m) problems.push('the message "Desk View only works…" is not on screen');
          else {
            if (m.color !== m.ink2) problems.push(`message colour ${m.color} is not --ink-2 ${m.ink2}`);
            if (m.lines > (vp.width <= 600 ? 2.5 : 1.5)) problems.push(`message is ${m.lines.toFixed(1)} lines high`);
          }
          const sampleBtn = await BTN(p, /open the sample drawing/);
          if (!sampleBtn) problems.push('no "Open the sample drawing" button');
          else {
            if (!sampleBtn.focused) problems.push('the sample button does not have focus on load');
            if (vp.width <= 600 && sampleBtn.h < 47.5) problems.push(`the sample button is ${Math.round(sampleBtn.h)}px high, want 48`);
          }
          if (await BTN(p, /^recent drawings$/)) problems.push('"Recent drawings" is shown with no drawings in Recent');
          // by keyboard: Enter on the focused button
          if (sampleBtn) {
            await p.keyboard.press('Enter'); await wait(1200);
            const s = await p.evaluate((n) => { const st = window.__cs.state; return { frozen: st.frozen, parts: st.circuit ? st.circuit.components.length : 0, undo: document.getElementById('undoBtn').disabled, want: n }; }, sample.circuit.components.length);
            if (!s.frozen) problems.push('the sample did not open frozen');
            if (s.parts !== sample.circuit.components.length) problems.push(`the sample has ${s.parts} parts, want ${sample.circuit.components.length}`);
            if (!s.undo) problems.push('undo is not empty after opening the sample');
            const id = sample.circuit.components[0].id;
            await p.click(`#paper g.comp[data-id="${id}"]`, { force: true }).catch((e) => problems.push('cannot click a part: ' + e.message.split('\n')[0])); await wait(300);
            if ((await p.evaluate(() => window.__cs.state.sel && window.__cs.state.sel.id)) !== id) problems.push(`clicking ${id} does not select it: the drawing is not editable`);
            problems.push(...(await PIECES(p)).filter((x) => /viewfinder|zoomBar|hud-corners/.test(x)).map((x) => 'after opening: ' + x));
          }
          problems.push(...errs);
          await ctx.close();
          assert.deepEqual(problems.map((x) => `${scheme}: ${x}`), []);
        });
        await t.test(`${scheme}: with drawings in Recent, "Recent drawings" sits beside the sample button, 48px at phone width, and opens Recent by keyboard`, async () => {
          const { ctx, p, errs } = await open(browser, srv, vp, scheme, { recent: true });
          const problems = [];
          const a = await BTN(p, /open the sample drawing/), b = await BTN(p, /^recent drawings$/);
          if (!a) problems.push('no "Open the sample drawing" button');
          if (!b) problems.push('no "Recent drawings" button with an entry in Recent');
          if (a && !a.focused) problems.push('the sample button does not have focus on load');
          if (a && b && vp.width <= 600) for (const [n, x] of [['sample', a], ['Recent drawings', b]]) if (x.h < 47.5) problems.push(`the ${n} button is ${Math.round(x.h)}px high, want 48`);
          if (a && b) {
            await p.keyboard.press('Tab'); await wait(100);
            if (!(await BTN(p, /^recent drawings$/)).focused) problems.push('Tab from the sample button does not reach "Recent drawings"');
            await p.keyboard.press('Enter'); await wait(500);
            if (!(await p.evaluate(() => document.getElementById('recentDialog').open))) problems.push('Enter on "Recent drawings" does not open the Recent dialog');
          }
          problems.push(...errs);
          await ctx.close();
          assert.deepEqual(problems.map((x) => `${scheme}: ${x}`), []);
        });
      }
      await t.test('the camera path is unchanged: with the synthetic camera the viewfinder and the shutter still show', async () => {
        const { startSyntheticCamera } = require(path.join(ROOT, 'scripts', 'screenshots.js'));
        const frame = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'desk-page.jpg')).toString('base64');
        const { ctx, p, errs } = await open(browser, srv, vp, 'light', { query: '?camera=synthetic' });
        await startSyntheticCamera(p, frame); await wait(800);
        const shown = await PIECES(p);
        assert.ok(shown.some((x) => x.startsWith('#viewfinder')), 'the viewfinder shows: ' + shown);
        assert.ok(shown.some((x) => x.startsWith('#shutterBtn')), 'the shutter shows: ' + shown);
        assert.deepEqual(errs, []);
        await ctx.close();
      });
      if (wide) await t.test('above 600px: no box on the empty start differs from the page with the phone rules removed', async () => {
        const { ctx, p } = await open(browser, srv, vp, 'light', { recent: true });
        const measureAll = `(() => [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return [(e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.getAttribute('class') || '').replace(/\\s+/g, '.')), r.left, r.top, r.width, r.height]; }))()`;
        const before = await p.evaluate(measureAll);
        const removed = await p.evaluate(() => {
          let n = 0;
          const is600 = (r) => r.type === 4 && /max-width:\s*600px/.test(r.conditionText || (r.media && r.media.mediaText) || '');
          const strip = (list, del) => { for (let i = list.length - 1; i >= 0; i--) { const r = list[i]; if (is600(r)) { del(i); n++; } else if (r.cssRules) strip(r.cssRules, (j) => r.deleteRule(j)); } };
          for (const sh of document.styleSheets) { try { strip(sh.cssRules, (j) => sh.deleteRule(j)); } catch (e) { /* cross-origin sheet */ } }
          return n;
        });
        await wait(200);
        const after = await p.evaluate(measureAll);
        await ctx.close();
        assert.ok(removed >= 1, `the page has max-width: 600px rules to take out (found ${removed})`);
        assert.equal(after.length, before.length, 'the same elements are on screen without the phone rules');
        for (let i = 0; i < before.length; i++) {
          const d = [1, 2, 3, 4].map((j) => Math.abs(before[i][j] - after[i][j]));
          assert.ok(Math.max(...d) <= 0.5, `${before[i][0]} is ${before[i].slice(1).map(Math.round)} as is and ${after[i].slice(1).map(Math.round)} without the phone rules`);
        }
      });
    } finally { srv.stop(); }
  }));
}

module.exports = { suite };
