'use strict';
// Phone width: selecting a part brings its inspector into view (#427), shared by tests/inspector-view-390.test.js, tests/inspector-view-360.test.js and
// tests/inspector-view-wide.test.js. Headless Chromium through tests/helpers/browser.js (skips without a browser; fails under SCHEMATA_BROWSER_REQUIRED=1);
// one dev server (tests/helpers/dev-server.js, a port the OS picks) and one browser per file; /api/* is answered with canned JSON; the drawing is opened
// from a seeded Recent entry. Every point is measured with getBoundingClientRect against the viewport (innerWidth x innerHeight).
// "The inspector's header" is #popRef, #popKind, #popRotate and #popDelete: all four must be shown and fully inside the viewport.
// "Scrolls once per walk": scrollY is read after every step of a 5-step Tab walk; at most one step may have changed it, and the focus stays on a part
// in the drawing (g.comp), never in the inspector. With reduced motion the scroll is a jump: the final scrollY is already there 60 ms after the key.
// Above 600px: scrollY stays 0 through tap, Tab and ]; every element's box matches the page with every max-width: 600px rule deleted (0.5 px).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { withBrowser } = require('./browser.js');
const { startDevServer } = require('./dev-server.js');
const { ready, settled, until } = require('./settle.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function circuit() {   // 25 resistors in 5 rows: a drawing tall enough that the page is longer than the screen
  const components = [{ id: 'V1', type: 'battery', value: '9V', x: 10, y: 20, rotation: 90 }], wires = [];
  for (let i = 1; i <= 36; i++) components.push({ id: 'R' + i, type: 'resistor', value: '0.5', x: 20 + ((i - 1) % 3) * 14, y: 10 + Math.floor((i - 1) / 3) * 12, rotation: 0 });
  wires.push({ from: 'V1.1', to: 'R1.1' });
  for (let i = 1; i < 36; i++) wires.push({ from: 'R' + i + '.2', to: 'R' + (i + 1) + '.1' });
  wires.push({ from: 'R36.2', to: 'V1.2' });
  return { components, wires };
}

async function openApp(browser, srv, vp, { reduced = true } = {}) {
  const ctx = await browser.newContext({ viewport: vp, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); localStorage.setItem('schemata.sim', '0'); }, circuit());
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(srv.url + '/'); await ready(p);
  await p.evaluate(() => {
    const b = ['recentStartBtn', 'recentBtn'].map((i) => document.getElementById(i)).find((e) => e && e.offsetParent !== null);
    if (b) return b.click();
    document.getElementById('moreBtn').click();
    [...document.querySelectorAll('#moreList [role=menuitem]')].find((m) => /Recent/.test(m.textContent)).click();
  }); await until(p, () => document.getElementById('recentDialog').open);
  await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await settled(p);
  await p.keyboard.press('Escape'); await settled(p);
  await p.evaluate(() => window.scrollTo(0, 0)); await settled(p);
  const k = {
    ctx, p, errs,
    sel: () => p.evaluate(() => (window.__cs && window.__cs.state.sel && window.__cs.state.sel.id) || null),
    y: () => p.evaluate(() => Math.round(window.scrollY)),
    // the header of the inspector against the viewport: [] when it is all in view, else what is not
    headerOut: () => p.evaluate(() => ['popRef', 'popKind', 'popRotate', 'popDelete'].map((id) => {
      const e = document.getElementById(id), r = e.getBoundingClientRect(), shown = e.getClientRects().length > 0 && r.width > 0;
      return shown && r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5 ? null : `${id} ${shown ? [r.top, r.bottom, r.left, r.right].map(Math.round) : 'not shown'} (viewport ${innerWidth}x${innerHeight})`;
    }).filter(Boolean)),
    partOut: (id) => p.evaluate((id) => { const e = document.querySelector(`g.comp[data-id="${id}"]`), r = e.getBoundingClientRect(); return r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5 ? null : `${id} ${[r.top, r.bottom, r.left, r.right].map(Math.round)} (viewport ${innerWidth}x${innerHeight})`; }, id),
    focusPart: () => p.evaluate(() => { const a = document.activeElement, g = a && a.closest && a.closest('g.comp'); if (g) return g.getAttribute('data-id'); const id = document.getElementById('paper').getAttribute('aria-activedescendant'), t = id && document.getElementById(id); const h = t && (t.closest('g.comp') || t); return a && a.id === 'paper' && h ? h.getAttribute('data-id') : null; }),
    key: async (...keys) => { for (const x of keys) { await p.keyboard.press(x); await settled(p); } },
  };
  return k;
}

const CASES = [];
function inspectorCase(name, fn) { CASES.push({ name, fn }); }

inspectorCase('a tap on a part brings the inspector header into view', async ({ k, check, vp }) => {
  assert.equal(await k.y(), 0);
  const box = await k.p.locator('#paper g.comp[data-id="R1"]').first().boundingBox();   // a tap at the part's centre, without Playwright scrolling first
  await k.p.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await settled(k.p);
  check(await k.sel() === 'R1', 'R1 is selected');
  check(await k.p.evaluate(() => document.getElementById('popRef').getBoundingClientRect().top + scrollY > innerHeight), 'the inspector header starts below the first screen of the page (fixture)');
  check((await k.y()) > 0, 'the page scrolled (scrollY ' + (await k.y()) + ')');
  for (const m of await k.headerOut()) check(false, 'after a tap: ' + m);
});

inspectorCase('Tab and "]" select a part and bring the inspector header into view', async ({ k, check }) => {
  for (const key of ['Tab', ']']) {
    await k.p.evaluate(() => { window.scrollTo(0, 0); }); await settled(k.p);
    await k.p.focus('#paper'); await k.key('Escape'); await k.p.focus('#paper');
    await k.p.evaluate(() => window.scrollTo(0, 0)); await settled(k.p);
    await k.p.keyboard.press(key); await settled(k.p);
    check(!!(await k.sel()), key + ' selects a part');
    check((await k.y()) > 0, key + ': the page scrolled (scrollY ' + (await k.y()) + ')');
    for (const m of await k.headerOut()) check(false, 'after ' + key + ': ' + m);
  }
});

inspectorCase('a 5-step walk scrolls at most once, and the focus stays on the part, not the inspector', async ({ k, check }) => {
  await k.p.focus('#paper'); await k.p.evaluate(() => window.scrollTo(0, 0)); await settled(k.p);
  const ys = [], seen = [];
  for (let i = 0; i < 5; i++) {
    await k.p.keyboard.press('Tab'); await settled(k.p);
    ys.push(await k.y()); seen.push(await k.sel());
    check(await k.p.evaluate(() => !!document.activeElement.closest('#paper') && !document.activeElement.closest('#inspector')), `step ${i + 1}: the focus is in the drawing, not the inspector`);
    check((await k.focusPart()) === seen[i], `step ${i + 1}: the focus is on the selected part ${seen[i]}, is on ${await k.focusPart()}`);
  }
  check(new Set(seen).size === 5, 'five different parts: ' + seen);
  let changes = ys[0] !== 0 ? 1 : 0;
  for (let i = 1; i < ys.length; i++) if (Math.abs(ys[i] - ys[i - 1]) > 1) changes++;
  check(changes <= 1, `scrolled ${changes} times over the walk: scrollY ${ys}`);
  for (const m of await k.headerOut()) check(false, 'after the walk: ' + m);
});

inspectorCase('Escape from the inspector brings the part back into view with the focus on it', async ({ k, check }) => {
  await k.p.focus('#paper'); await k.key('Tab', 'Tab');
  const id = await k.sel();
  await k.key('Enter'); await settled(k.p);
  check(await k.p.evaluate(() => document.activeElement.id) === 'popValue', 'Enter focuses Value');
  await k.p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await settled(k.p);   // the user reads the inspector, the part is out of sight
  await k.key('Escape'); await settled(k.p);
  check(await k.focusPart() === id, `Escape returns the focus to ${id}, it is on ${await k.focusPart()}`);
  const out = await k.partOut(id); check(!out, 'the part is back in view: ' + out);
});

inspectorCase('Enter and Escape out of Value bring the part back into view with the focus on it', async ({ k, check }) => {
  for (const leave of ['Enter', 'Escape']) {
    await k.p.focus('#paper'); await k.key('Escape'); await k.p.focus('#paper'); await k.p.evaluate(() => window.scrollTo(0, 0)); await settled(k.p);
    await k.key('Tab', 'Tab');
    const id = await k.sel();
    await k.p.focus('#popValue'); await settled(k.p);
    await k.p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await settled(k.p);
    await k.key(leave); await settled(k.p);
    check(await k.focusPart() === id, `${leave} out of Value: the focus is on ${id}, it is on ${await k.focusPart()}`);
    const out = await k.partOut(id); check(!out, `${leave} out of Value: the part is in view: ${out}`);
  }
});

function suite(vp) {
  test(`inspector into view ${vp.width}x${vp.height} (#427)`, { timeout: 280000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      for (const { name, fn } of CASES) {
        await t.test(name, async () => {
          const problems = [];
          const tag = `${vp.width}x${vp.height}`;
          const check = (cond, msg) => { if (!cond) problems.push(tag + ': ' + msg); };
          const k = await openApp(browser, srv, vp);
          await fn({ k, check, vp });
          check(k.errs.length === 0, 'page errors: ' + k.errs);
          await k.ctx.close();
          assert.deepEqual(problems, []);
        });
      }
      await t.test('with reduced motion the scroll is a jump: the final position is there 60 ms after the key', async () => {
        const k = await openApp(browser, srv, vp, { reduced: true });
        await k.p.focus('#paper'); await k.p.evaluate(() => window.scrollTo(0, 0)); await settled(k.p);
        await k.p.keyboard.press('Tab'); await wait(60);   // a fixed wait on purpose: the test measures timing, 60 ms after the key (#442)
        const early = await k.y(); await wait(900); /* timing again: early (60 ms) against late (900 ms) is what is measured (#442) */ const late = await k.y();
        assert.ok(late > 0, 'the page scrolled: ' + late);
        assert.ok(Math.abs(early - late) <= 1, `jumped: ${early} at 60 ms, ${late} at rest`);
        assert.deepEqual(await k.headerOut(), []);
        await k.ctx.close();
      });
      await t.test('without reduced motion the inspector header still ends up in view', async () => {
        const k = await openApp(browser, srv, vp, { reduced: false });
        await k.p.focus('#paper'); await k.p.evaluate(() => window.scrollTo(0, 0)); await settled(k.p);
        await k.p.keyboard.press('Tab'); await wait(1500);   // a fixed wait on purpose: without reduced motion the scroll is smooth and takes its time; the test gives it 1.5 s (#442)
        assert.ok((await k.y()) > 0, 'the page scrolled');
        assert.deepEqual(await k.headerOut(), []);
        await k.ctx.close();
      });
    } finally { srv.stop(); }
  }));
}

// above 600px nothing scrolls and nothing changes
function wideSuite() {
  test('inspector into view: above 600px nothing scrolls and no box differs from the page without the phone rules (#427)', { timeout: 280000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      for (const width of [1024, 1440]) {
        const k = await openApp(browser, srv, { width, height: 900 });
        const xy = () => k.p.evaluate(() => [Math.round(window.scrollX), Math.round(window.scrollY)]);
        const start = await xy();
        const box = await k.p.locator('#paper g.comp[data-id="R1"]').first().boundingBox();
        await k.p.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await settled(k.p);
        assert.deepEqual(await xy(), start, `${width}: a tap does not scroll`);
        await k.p.focus('#paper'); await k.key('Escape'); await k.p.focus('#paper');
        for (const key of ['Tab', ']', 'Tab', 'Tab']) { await k.p.keyboard.press(key); await settled(k.p); assert.deepEqual(await xy(), start, `${width}: ${key} does not scroll`); }
        const measureAll = `(() => [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return [(e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.getAttribute('class') || '').replace(/\\s+/g, '.')), r.left, r.top, r.width, r.height]; }))()`;
        const before = await k.p.evaluate(measureAll);
        const removed = await k.p.evaluate(() => {
          let n = 0;
          const test = (r) => r.type === 4 && /max-width:\s*600px/.test(r.conditionText || (r.media && r.media.mediaText) || '');
          const strip = (list, del) => { for (let i = list.length - 1; i >= 0; i--) { const r = list[i]; if (test(r)) { del(i); n++; } else if (r.cssRules) strip(r.cssRules, (j) => r.deleteRule(j)); } };
          for (const sh of document.styleSheets) { try { strip(sh.cssRules, (j) => sh.deleteRule(j)); } catch (e) { /* cross-origin sheet */ } }
          return n;
        });
        await settled(k.p);
        const after = await k.p.evaluate(measureAll);
        assert.ok(removed >= 1, `${width}: the page has max-width: 600px rules to take out (found ${removed})`);
        assert.equal(after.length, before.length, `${width}: the same elements are on screen without the phone rules`);
        for (let i = 0; i < before.length; i++) {
          const d = [1, 2, 3, 4].map((j) => Math.abs(before[i][j] - after[i][j]));
          assert.ok(Math.max(...d) <= 0.5, `${width}: ${before[i][0]} is ${before[i].slice(1).map(Math.round)} as is and ${after[i].slice(1).map(Math.round)} without the phone rules`);
        }
        assert.deepEqual(k.errs, []);
        await k.ctx.close();
      }
    } finally { srv.stop(); }
  }));
}

module.exports = { suite, wideSuite, openApp };
