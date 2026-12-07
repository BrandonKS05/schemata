'use strict';
// The camera bar at zoom > 1 (#474), shared by tests/zoom-bar-390.test.js, -360, -320 and -wide.
// Live state as tests/helpers/live-touch.js enters it (?camera=synthetic, frames through window.__cs.camera), then Zoom in is pressed until the zoom is
// above 1, which shows Reset (and Page and Desk, shown whenever the camera is on). Each visible bar control is then held to: its box inside the
// viewfinder's and the viewport's, the bar itself not clipping (scrollWidth within clientWidth, scrollHeight within clientHeight), #414's measure
// (tests/helpers/touch-targets.js), and an elementFromPoint sweep (every whole pixel inside a control's drawn box, at three heights, hits that control).
// At zoom = 1 the bar is as on main with #467's 48px targets: one row, centred at the foot of the viewfinder (GUARD below).
// Wide: with every max-width: 600px rule deleted, every element's box is the same within 0.5px (as tests/helpers/live-touch.js does), at zoom 2.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { withBrowser } = require('./browser.js');
const { startDevServer } = require('./dev-server.js');
const { ready, settled, until } = require('./settle.js');
const { measure } = require('./touch-targets.js');

const FIXTURE = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'desk-page.jpg')).toString('base64');

const GUARD = { gap: 10, h: 36, w: 250 };   // the zoom = 1 bar on main with #467 (390x844, 320x568: the same)

async function openLive(browser, srv, vp) {
  const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
  await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(srv.url + '/?camera=synthetic'); await ready(p);
  await p.evaluate((b) => { const bytes = Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0)); window.__liveCamera = window.__cs.camera(bytes, 15); }, FIXTURE);
  await until(p, () => { const z = document.getElementById('zoomBar'), s = document.getElementById('shutterBtn'); return !!z && !!s && z.offsetParent !== null && s.offsetParent !== null; });
  await until(p, () => !document.getElementById('phaseBadge').hidden);
  await settled(p, { watch: ['#zoomBar', '#liveControls'] });
  return { ctx, p, errs };
}

async function zoomIn(p) {   // Zoom in twice (x1.25 each): the zoom is 1.6, so Reset shows. A real camera also shows Page, Desk and the Steady mark (the synthetic one is not source 'camera'): shown here, worst case
  await p.evaluate(() => { for (const id of ['setupBtn', 'homeBtn', 'steadyMark']) document.getElementById(id).hidden = false; });
  for (let i = 0; i < 2; i++) await p.evaluate(() => document.querySelector('#zoomBar [data-zoom="+"]').click());
  await until(p, () => !document.getElementById('zoomReset').hidden);
  await settled(p, { watch: ['#zoomBar', '#liveControls'] });
}

// every visible control of the bar and what the page does with it
const barState = () => {
  const bar = document.getElementById('zoomBar'), vf = document.getElementById('viewfinder');
  const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
  const name = (e) => e.id || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30) || e.tagName.toLowerCase();
  const ctl = [...bar.querySelectorAll('button, input, span')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none');
  const o = [];
  const vfr = R(vf), br = R(bar), vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  const out = (n, r, box, what) => { const d = [Math.max(0, box.l - r.l), Math.max(0, r.r - box.r), Math.max(0, box.t - r.t), Math.max(0, r.b - box.b)]; if (d.some((x) => x > 0.5)) o.push(`${n} sticks out of ${what} (${d.map((x) => Math.round(x * 10) / 10).join('/')} px left/right/top/bottom)`); };
  if (!bar.hidden) { out('the bar', br, vfr, 'the viewfinder'); }
  for (const e of ctl) { const r = R(e), n = name(e); out(n, r, vfr, 'the viewfinder'); out(n, r, { l: 0, r: vw, t: 0, b: vh }, 'the screen'); }
  if (bar.scrollWidth > bar.clientWidth + 1) o.push(`the bar is clipped sideways (scrollWidth ${bar.scrollWidth} > clientWidth ${bar.clientWidth})`);
  if (vf.scrollWidth > vf.clientWidth + 1) o.push(`the viewfinder is scrolled sideways (scrollWidth ${vf.scrollWidth} > clientWidth ${vf.clientWidth})`);
  // the sweep: a whole pixel inside a control's drawn box, at its top+1, middle and bottom-1, hits that control (or something inside it)
  const sweep = [];
  const hit = ctl.filter((e) => e.tagName !== 'SPAN' || e.id === 'zoomLabel');
  for (const e of hit) {
    const r = e.getBoundingClientRect();
    for (const y of [r.top + 1, (r.top + r.bottom) / 2, r.bottom - 1]) {
      for (let x = Math.ceil(r.left); x < Math.floor(r.right); x += 1) {
        if (x < 0 || x >= vw || y < 0 || y >= vh) continue;   // off the screen: the containment check has it
        const got = document.elementFromPoint(x, y);
        if (!got || !(e.contains(got) || got.contains(e) && got === bar)) { sweep.push(`(${x}, ${Math.round(y)}) is inside ${name(e)} but hits ${got ? name(got) : 'nothing'}`); break; }
      }
    }
  }
  return { names: ctl.map(name), out: o, sweep: [...new Set(sweep)].slice(0, 12), bar: { ...br, w: br.r - br.l, h: br.b - br.t }, vf: vfr };
};

function suite(vp) {
  test(`the camera bar at zoom > 1 fits inside the viewfinder at ${vp.width}x${vp.height} (#474)`, { timeout: 40000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      await t.test('every visible control is inside the viewfinder, the bar does not clip, and the sweep hits the drawn controls', async () => {
        const a = await openLive(browser, srv, vp); await zoomIn(a.p);
        const s = await a.p.evaluate(barState);
        await a.ctx.close();
        for (const need of ['zoomReset', 'setupBtn', 'homeBtn', 'zoomLabel', 'zoomRange']) assert.ok(s.names.some((n) => n === need), `the bar shows ${need}: ${s.names.join(', ')}`);
        assert.deepEqual(s.out, [], `at ${vp.width}x${vp.height}, zoom > 1; viewfinder ${Math.round(s.vf.l)}..${Math.round(s.vf.r)}, bar ${Math.round(s.bar.l)}..${Math.round(s.bar.r)}`);
        assert.deepEqual(s.sweep, []);
        assert.deepEqual(a.errs, []);
      });
      await t.test('each control passes the 44 x 44 hit-area measure', async () => {
        const a = await openLive(browser, srv, vp); await zoomIn(a.p);
        const controls = await measure(a.p, '#zoomBar');
        await a.ctx.close();
        for (const need of ['#zoomReset', '#setupBtn', '#homeBtn', '#zoomRange', 'Zoom out', 'Zoom in']) assert.ok(controls.some((c) => c.label === need || c.label === need.replace('#', '')), `${need} is measured: ${controls.map((c) => c.label).join(', ')}`);
        const bad = controls.filter((c) => c.bad.length).map((c) => `${c.label} (${c.w}x${c.h} ${c.tag}; misses ${c.bad.join(', ')})`);
        assert.deepEqual(bad, []);
        assert.deepEqual(a.errs, []);
      });
      await t.test('at zoom = 1 the bar is one row centred at the foot of the viewfinder, as on main', async () => {
        const a = await openLive(browser, srv, vp);
        const s = await a.p.evaluate(() => {
          const bar = document.getElementById('zoomBar'), vf = document.getElementById('viewfinder').getBoundingClientRect(), r = bar.getBoundingClientRect();
          const rows = new Set([...bar.querySelectorAll('button, input')].filter((e) => e.getClientRects().length).map((e) => { const q = e.getBoundingClientRect(); return Math.round((q.top + q.bottom) / 8); }));
          return { rows: rows.size, h: r.height, w: r.width, centre: (r.left + r.right) / 2 - (vf.left + vf.right) / 2, gap: vf.bottom - r.bottom, reset: !document.getElementById('zoomReset').hidden, zoom: document.getElementById('zoomLabel').textContent, names: [...bar.querySelectorAll('button, input')].filter((e) => e.getClientRects().length).map((e) => e.id || e.getAttribute('aria-label')) };
        });
        await a.ctx.close();
        assert.equal(s.zoom, '1.0×'); assert.equal(s.reset, false, 'Reset is hidden at zoom 1');
        assert.equal(s.rows, 1, `one row: ${s.names.join(', ')}`);
        assert.ok(Math.abs(s.centre) <= 1, `centred (${s.centre} px off)`);
        assert.ok(Math.abs(s.gap - GUARD.gap) <= 1, `the bar sits ${s.gap} px above the viewfinder's foot, want ${GUARD.gap}`);
        assert.ok(Math.abs(s.w - GUARD.w) <= 1, `the bar is ${s.w} px wide, want ${GUARD.w}`);
        assert.ok(Math.abs(s.h - GUARD.h) <= 1, `the bar is ${s.h} px high, want ${GUARD.h}`);
      });
    } finally { srv.stop(); }
  }));
}



function wideSuite() {
  test('the camera bar at zoom > 1 above 600px keeps the sizes the page gives it without the phone rules (#474)', { timeout: 40000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      for (const width of [1024, 1440]) {
        const a = await openLive(browser, srv, { width, height: 900 }); await zoomIn(a.p);
        const measureAll = `(() => [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return [(e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.getAttribute('class') || '').replace(/\\s+/g, '.')), r.left, r.top, r.width, r.height]; }))()`;
        const before = await a.p.evaluate(measureAll);
        const s = await a.p.evaluate(barState);
        const removed = await a.p.evaluate(() => {
          let n = 0;
          const strip = (rules) => { for (let i = rules.length - 1; i >= 0; i--) { const r = rules[i]; if (r.type === 4 && /max-width:\s*600px/.test(r.conditionText || (r.media && r.media.mediaText) || '')) { r.parentRule ? r.parentRule.deleteRule(i) : null; n++; } else if (r.cssRules && r.type !== 4) strip(r.cssRules); } };
          for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (let i = rules.length - 1; i >= 0; i--) { const r = rules[i]; if (r.type === 4 && /max-width:\s*600px/.test(r.conditionText || r.media.mediaText)) { sh.deleteRule(i); n++; } else if (r.cssRules) strip(r.cssRules); } }
          return n;
        });
        await settled(a.p, { watch: ['#zoomBar', '#liveControls'] });
        const after = await a.p.evaluate(measureAll);
        await a.ctx.close();
        assert.ok(removed >= 1, `${width}: the page has max-width: 600px rules to take out (found ${removed})`);
        assert.ok(s.names.includes('zoomReset'), `${width}: Reset is shown at zoom > 1`);
        assert.deepEqual(s.out, [], `${width}: the bar fits as it is`);
        assert.deepEqual(after.map((x) => x[0]), before.map((x) => x[0]), `${width}: the same elements are on screen with the phone rules removed`);
        for (let i = 0; i < before.length; i++) {
          const d = [1, 2, 3, 4].map((k) => Math.abs(before[i][k] - after[i][k]));
          assert.ok(Math.max(...d) <= 0.5, `${width}: ${before[i][0]} is ${before[i].slice(1).map((x) => Math.round(x * 10) / 10)} as is and ${after[i].slice(1).map((x) => Math.round(x * 10) / 10)} without the phone rules`);
        }
      }
    } finally { srv.stop(); }
  }));
}

module.exports = { suite, wideSuite, barState, openLive, zoomIn };
