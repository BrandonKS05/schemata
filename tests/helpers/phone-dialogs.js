'use strict';
// Phone width: the dialogs (Recent, LaTeX, Settings) are usable by finger (#449), shared by tests/phone-dialogs-390.test.js, -360 and -wide.
// Headless Chromium through tests/helpers/browser.js (skips without a browser; fails under SCHEMATA_BROWSER_REQUIRED=1); the server is tests/helpers/dev-server.js;
// /api/* is answered with canned JSON. Recent is seeded through the app's own storage format (cs.recent: [{ id, title, at, circuit, notes }], newest first): one
// "Voltage divider", one with a 120-character title, one untitled.
// #414's measure (tests/helpers/touch-targets.js, imported, not copied) walks every visible control: elementFromPoint at the centre and the corners of a 44 x 44
// box must land on the control. Here it is run with everything outside the dialog made inert, so only the dialog's own controls are enumerated; offenders are
// listed by id, aria-label or text. Settings is the desktop app's sheet, which the web page never opens by itself: its hidden attribute is taken off.
// Assumed (flag on #449 if it should differ):
//   - a row is ".recent-row"; its title is the <b> in ".recent-info", the date and part count the <small> beside it, its buttons are "Open" and the "Remove" button;
//   - "one line" is a height under 1.5 line-heights; "two lines at most" is under 2.5; a title that would take more than two lines is cut by a line clamp or an
//     ellipsis (-webkit-line-clamp: 2, or text-overflow: ellipsis with the box clipped), never by letting the row grow;
//   - Tab order in a row: anything tabbable that is not a button first (the thumbnail or title, if it is a control), then Open, then Remove.
// Above 600px (the wide file, 1024 and 1440): each dialog's boxes are compared with the page with every max-width: 600px rule deleted from the stylesheets (same
// run, 0.5 px): no fixed sizes.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { withBrowser } = require('./browser.js');
const { startDevServer } = require('./dev-server.js');
const { measure } = require('./touch-targets.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const divider = { components: [
  { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
  { id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 },
  { id: 'R2', type: 'resistor', value: '1k', x: 60, y: 40, rotation: 90 }],
  wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'V1.2' }] };
const LONG = 'A drawing of a rather long and winding circuit, kept from a photo of a bench with a bird-feeder, three lamps and a dozen notes about each of them';
const now = Date.now();
const SEED = [
  { id: 'a1', title: 'Voltage divider', at: now - 3600e3, circuit: divider, notes: null },
  { id: 'a2', title: LONG, at: now - 86400e3, circuit: divider, notes: null },
  { id: 'a3', title: '', at: now - 5 * 86400e3, circuit: divider, notes: null },
];

async function openApp(browser, srv, vp) {
  const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
  await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await ctx.addInitScript((list) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify(list)); }, SEED);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(srv.url + '/'); await wait(1000);
  return { ctx, p, errs };
}
const openRecent = async (p) => {
  await p.evaluate(() => {
    const b = ['recentStartBtn', 'recentBtn'].map((i) => document.getElementById(i)).find((e) => e && e.offsetParent !== null);
    if (b) return b.click();
    document.getElementById('moreBtn').click();
    [...document.querySelectorAll('#moreList [role=menuitem]')].find((m) => /Recent/.test(m.textContent)).click();
  }); await wait(400);
};
// the dialog by name: opens it and returns the selector of its container
async function openDialog(p, name) {
  if (name === 'Recent') { await openRecent(p); return '#recentDialog'; }
  if (name === 'LaTeX') {
    await openRecent(p);
    await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(900);
    await p.keyboard.press('Escape'); await wait(150);
    await p.evaluate(() => document.getElementById('exportBtn').click()); await wait(200);
    await p.evaluate(() => document.getElementById('latexBtn').click()); await wait(600);
    return '#latexDialog';
  }
  await p.evaluate(() => { const s = document.getElementById('settingsSheet'); s.hidden = false; s.classList.add('open'); }); await wait(400);
  return '#settingsSheet';
}
// everything outside the dialog is inert, so measure() sees the dialog's own controls only
const isolate = (p, sel) => p.evaluate((s) => { const d = document.querySelector(s); document.querySelectorAll('body *').forEach((e) => { if (e !== d && !d.contains(e) && !e.contains(d)) e.inert = true; }); }, sel);

const NAMES = ['Recent', 'LaTeX', 'Settings'];

function suite(vp) {
  test(`phone dialogs ${vp.width}x${vp.height} (#449)`, { timeout: 200000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      for (const name of NAMES) {
        await t.test(`${name}: every visible control passes the 48px hit test, the dialog fits, nothing scrolls sideways`, async () => {
          const { ctx, p, errs } = await openApp(browser, srv, vp);
          const sel = await openDialog(p, name);
          const fit = await p.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, r: r.right, w: document.documentElement.scrollWidth, iw: innerWidth, shown: r.width > 0 }; }, sel);
          await isolate(p, sel);
          const controls = await measure(p);
          await ctx.close();
          assert.ok(fit.shown, `${name} is open`);
          assert.ok(fit.l >= -0.5 && fit.r <= fit.iw + 0.5, `${name} fits the viewport: ${fit.l}..${fit.r} of ${fit.iw}`);
          assert.ok(fit.w <= fit.iw, `${name}: the page scrolls sideways (scrollWidth ${fit.w} > ${fit.iw})`);
          assert.ok(controls.length >= 1, 'controls to measure: ' + controls.length);
          const bad = controls.filter((c) => c.bad.length).map((c) => `${c.label} (${c.w}x${c.h} ${c.tag}${c.bad.length ? '; misses ' + c.bad.join(', ') : ''})`);
          assert.deepEqual(bad, [], `${controls.length} controls measured in ${name}`);
          assert.deepEqual(errs, []);
        });
      }
      await t.test('Recent: titles show in full on at most two lines then "…", "Voltage divider" is on one line, date and count on one line, Tab goes Open then Remove', async () => {
        const { ctx, p, errs } = await openApp(browser, srv, vp);
        await openDialog(p, 'Recent');
        const rows = await p.evaluate(() => [...document.querySelectorAll('#recentList .recent-row')].map((row) => {
          const b = row.querySelector('.recent-info b'), sm = row.querySelector('.recent-info small'), lh = (e) => parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.3;
          const cs = getComputedStyle(b);
          const clone = b.cloneNode(true); clone.style.cssText = 'position:absolute;visibility:hidden;width:' + b.getBoundingClientRect().width + 'px;display:block;-webkit-line-clamp:none;overflow:visible;max-height:none;white-space:normal'; b.parentElement.appendChild(clone);
          const natural = clone.getBoundingClientRect().height / lh(b); clone.remove();
          const tab = [...row.querySelectorAll('button, a[href], [tabindex]')].filter((e) => e.getAttribute('tabindex') !== '-1' && !e.disabled).map((e) => (e.getAttribute('aria-label') || e.textContent).trim());
          return { title: b.textContent.trim(), lines: b.getBoundingClientRect().height / lh(b), natural, clamp: cs.webkitLineClamp, overflow: cs.overflow, ellipsis: cs.textOverflow, cut: b.scrollWidth > b.clientWidth + 1, subLines: sm.getBoundingClientRect().height / lh(sm), sub: sm.textContent.trim(), tab };
        }));
        await ctx.close();
        const problems = [];
        if (rows.length !== 3) problems.push('three rows seeded, ' + rows.length + ' shown');
        for (const r of rows) {
          const tag = JSON.stringify(r.title.slice(0, 30));
          if (r.lines > 2.5) problems.push(`${tag} takes ${r.lines.toFixed(1)} lines, at most 2`);
          if (r.natural > 2.5 && !(r.clamp === '2' || (r.ellipsis === 'ellipsis' && /hidden|clip/.test(r.overflow)))) problems.push(`${tag} would take ${r.natural.toFixed(1)} lines and is not clamped to 2 with an ellipsis (line-clamp ${r.clamp}, text-overflow ${r.ellipsis})`);
          if (r.subLines > 1.5) problems.push(`${tag}: the date and part count take ${r.subLines.toFixed(1)} lines: ${r.sub}`);
          const open = r.tab.findIndex((x) => /^Open/.test(x)), rem = r.tab.findIndex((x) => /^Remove/.test(x));
          if (open < 0 || rem < 0 || open > rem) problems.push(`${tag}: Tab order is ${JSON.stringify(r.tab)}, want ... Open, Remove`);
          if (r.tab.slice(0, Math.max(open, 0)).some((x) => /^(Open|Remove)/.test(x))) problems.push(`${tag}: ${JSON.stringify(r.tab)}`);
        }
        const vd = rows.find((r) => r.title === 'Voltage divider');
        if (!vd) problems.push('no "Voltage divider" row');
        else { if (vd.lines > 1.5) problems.push(`"Voltage divider" takes ${vd.lines.toFixed(1)} lines`); if (vd.cut) problems.push('"Voltage divider" is cut off'); }
        const long = rows.find((r) => r.title.startsWith('A drawing of a rather'));
        if (long && long.natural <= 2.5) problems.push('the long title is not long enough here to need a clamp: ' + long.natural.toFixed(1) + ' lines');
        problems.push(...errs);
        assert.deepEqual(problems.map((x) => `${vp.width}x${vp.height}: ${x}`), []);
      });
    } finally { srv.stop(); }
  }));
}

function wideSuite() {
  test('phone dialogs: above 600px no box in Recent, LaTeX or Settings differs from the page with the phone rules removed (#449)', { timeout: 200000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      for (const width of [1024, 1440]) {
        for (const name of NAMES) {
          const { ctx, p } = await openApp(browser, srv, { width, height: 900 });
          const sel = await openDialog(p, name);
          const measureAll = `(() => [...document.querySelectorAll(${JSON.stringify(sel)} + ' *')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return [(e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.getAttribute('class') || '').replace(/\\s+/g, '.')), r.left, r.top, r.width, r.height]; }))()`;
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
          assert.ok(removed >= 1, `${width} ${name}: the page has max-width: 600px rules to take out (found ${removed})`);
          assert.ok(before.length >= 3, `${width} ${name}: boxes to compare: ${before.length}`);
          assert.equal(after.length, before.length, `${width} ${name}: the same elements are on screen without the phone rules`);
          for (let i = 0; i < before.length; i++) {
            const d = [1, 2, 3, 4].map((j) => Math.abs(before[i][j] - after[i][j]));
            assert.ok(Math.max(...d) <= 0.5, `${width} ${name}: ${before[i][0]} is ${before[i].slice(1).map(Math.round)} as is and ${after[i].slice(1).map(Math.round)} without the phone rules`);
          }
        }
      }
    } finally { srv.stop(); }
  }));
}

module.exports = { suite, wideSuite };
