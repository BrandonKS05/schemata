'use strict';
// The desk set-up flow's controls are touch-sized (#475), shared by tests/setup-touch-390.test.js, -360 and -wide.
// The flow is opened as tests/sflow-title-focus.test.js does (?camera=synthetic, window.__cs.openDeskSetup(true)). The three steps are shown by hand, the way that
// test shows the Desk Alignment panel (the flow only gets there after real camera frames): scan (as opened), align (data-phase="align", #sfScan hidden,
// #sfAlign shown, Start scanning and Start anyway enabled) and locked (as align, with data-phase="locked" and the Locked badge shown). In each step every visible
// control in #setupFlow is measured with #414's measure (tests/helpers/touch-targets.js): the centre and the corners of a 44 x 44 box around it must hit the control.
// measure() takes every control on the page, so the controls outside #setupFlow are made inert first (measure skips those). The flow must also not scroll sideways.
// Wide (the animated progress fills, rings and canvases are left out): every element's box is measured as the page is and again with every max-width: 600px rule deleted (as tests/helpers/live-touch.js does), 1024 and 1440.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { withBrowser } = require('./browser.js');
const { startDevServer } = require('./dev-server.js');
const { ready, settled } = require('./settle.js');
const { measure } = require('./touch-targets.js');

async function openFlow(browser, srv, vp) {
  const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
  await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(srv.url + '/?camera=synthetic'); await ready(p);
  await p.evaluate(() => window.__cs.openDeskSetup(true));
  await settled(p, { watch: ['#setupFlow'] });
  return { ctx, p, errs };
}

const STEPS = {
  scan: () => {},
  align: () => { const f = document.getElementById('setupFlow'); f.setAttribute('data-phase', 'align'); document.getElementById('sfScan').hidden = true; document.getElementById('sfAlign').hidden = false; document.getElementById('sfStart').disabled = false; document.getElementById('sfAnyway').disabled = false; },
  locked: () => { const f = document.getElementById('setupFlow'); f.setAttribute('data-phase', 'locked'); document.getElementById('sfScan').hidden = true; document.getElementById('sfAlign').hidden = false; document.getElementById('sfBadge').hidden = false; document.getElementById('sfStart').disabled = false; document.getElementById('sfAnyway').disabled = false; },
};

function suite(vp) {
  test(`the desk set-up flow's controls are touch-sized at ${vp.width}x${vp.height} (#475)`, { timeout: 40000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      const a = await openFlow(browser, srv, vp);
      for (const step of ['scan', 'align', 'locked']) {
        await t.test(`${step}: every visible control in #setupFlow has a 44 x 44 hit area and a centre that hits it, and the flow does not scroll sideways`, async () => {
          await a.p.evaluate(`(${STEPS[step]})()`);
          await a.p.evaluate(() => { const f = document.getElementById('setupFlow'); document.querySelectorAll('button, a[href], input, select, textarea, [role=button], [tabindex="0"]').forEach((e) => { if (!f.contains(e)) e.setAttribute('inert', ''); }); });
          await settled(a.p, { watch: ['#setupFlow'] });
          const controls = await measure(a.p);
          const side = await a.p.evaluate(() => { const f = document.getElementById('setupFlow'); return f.scrollWidth - f.clientWidth; });
          for (const need of ['#sfSkip']) assert.ok(controls.some((c) => c.label === need), `${step}: ${need} is measured: ${controls.map((c) => c.label).join(', ')}`);
          if (step !== 'scan') for (const need of ['#sfStart', '#sfAnyway']) assert.ok(controls.some((c) => c.label === need), `${step}: ${need} is measured: ${controls.map((c) => c.label).join(', ')}`);
          const bad = controls.filter((c) => c.bad.length).map((c) => `${c.label} (${c.w}x${c.h} ${c.tag}; misses ${c.bad.join(', ')})`);
          assert.deepEqual(bad, [], `${vp.width}x${vp.height}, ${step}: ${controls.length} controls measured; these have a hit area under 44 x 44, are overlapped by a neighbour or are covered`);
          assert.ok(side <= 1, `${step}: the flow scrolls sideways by ${side}px`);
        });
      }
      await a.ctx.close();
      assert.deepEqual(a.errs, []);
    } finally { srv.stop(); }
  }));
}

function wideSuite() {
  test('the desk set-up flow above 600px keeps the sizes the page gives it without the phone rules (#475)', { timeout: 40000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      for (const width of [1024, 1440]) {
        for (const step of ['scan', 'align', 'locked']) {
          const a = await openFlow(browser, srv, { width, height: 900 });
          await a.p.evaluate(`(${STEPS[step]})()`);
          await settled(a.p, { watch: ['#setupFlow'] });
          const measureAll = `(() => [...document.querySelectorAll('#setupFlow, #setupFlow *')].filter((e) => e.getClientRects().length && !/Fill$|^sf(Ring|Arrow|Scan|Scene|Morph|Lines|Hud)|sflow-(ring|arrow|scan-canvas|morph-canvas|scene|lines)/.test(e.id + ' ' + String(e.getAttribute('class') || '')) && !e.closest('canvas, svg, ol.sflow-lines')).map((e) => { const r = e.getBoundingClientRect(); return [(e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + String(e.getAttribute('class') || '').replace(/\\s+/g, '.')), r.left, r.top, r.width, r.height]; }))()`;
          const before = await a.p.evaluate(measureAll);
          const removed = await a.p.evaluate(() => {
            let n = 0;
            const strip = (rules) => { for (let i = rules.length - 1; i >= 0; i--) { const r = rules[i]; if (r.type === 4 && /max-width:\s*600px/.test(r.conditionText || (r.media && r.media.mediaText) || '')) { r.parentRule ? r.parentRule.deleteRule(i) : null; n++; } else if (r.cssRules && r.type !== 4) strip(r.cssRules); } };
            for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (let i = rules.length - 1; i >= 0; i--) { const r = rules[i]; if (r.type === 4 && /max-width:\s*600px/.test(r.conditionText || r.media.mediaText)) { sh.deleteRule(i); n++; } else if (r.cssRules) strip(r.cssRules); } }
            return n;
          });
          await settled(a.p, { watch: ['#setupFlow'] });
          const after = await a.p.evaluate(measureAll);
          await a.ctx.close();
          assert.ok(removed >= 1, `${width} ${step}: the page has max-width: 600px rules to take out (found ${removed})`);
          assert.ok(before.length >= 5, `${width} ${step}: the flow has elements to compare (${before.length})`);
          assert.deepEqual(after.map((x) => x[0]), before.map((x) => x[0]), `${width} ${step}: the same elements are on screen with the phone rules removed`);
          for (let i = 0; i < before.length; i++) {
            const d = [1, 2, 3, 4].map((k) => Math.abs(before[i][k] - after[i][k]));
            assert.ok(Math.max(...d) <= 0.5, `${width} ${step}: ${before[i][0]} is ${before[i].slice(1).map((x) => Math.round(x * 10) / 10)} as is and ${after[i].slice(1).map((x) => Math.round(x * 10) / 10)} without the phone rules`);
          }
        }
      }
    } finally { srv.stop(); }
  }));
}

module.exports = { suite, wideSuite };
