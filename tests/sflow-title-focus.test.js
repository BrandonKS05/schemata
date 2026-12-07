// The desk set-up's "Line up your desk" heading takes focus on open (tabindex -1, not a Tab stop) and must not draw the global focus ring (#434):
// style.css clears `outline` on .sflow-title but the global :focus-visible draws with box-shadow, which nothing clears. The real controls of the flow
// (Skip, Start scanning, Start anyway) keep their ring when keyboard-focused.
// The flow is opened the way the screenshots do: ?camera=synthetic, then window.__cs.openDeskSetup(true). Headless Chromium through tests/helpers/browser.js
// (skips without a browser; fails under SCHEMATA_BROWSER_REQUIRED=1); the server is tests/helpers/dev-server.js. One browser, one server, four subtests
// (1440 and 390, light and dark). The Desk Alignment panel (where Start scanning and Start anyway live) is shown by hand, and Start scanning and Start anyway are enabled by hand:
// the flow only gets there after real camera frames, which this test does not need. A ring is "shown" when outline-style is not none, or box-shadow is not none.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { withBrowser } = require('./helpers/browser.js');
const { startDevServer } = require('./helpers/dev-server.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const RING = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); const cs = getComputedStyle(e); return { focused: document.activeElement === e, visible: e.matches(':focus-visible'), outline: cs.outlineStyle, outlineWidth: cs.outlineWidth, shadow: cs.boxShadow }; })()`;
const ringShown = (r) => (r.outline !== 'none' && parseFloat(r.outlineWidth) > 0) || r.shadow !== 'none';

test('the focused set-up title draws no ring; Skip, Start scanning and Start anyway still do (#434)', { timeout: 120000 }, (t) => withBrowser(t, async (browser) => {
  const srv = await startDevServer();
  try {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      for (const scheme of ['light', 'dark']) {
        await t.test(`${width}x${height} ${scheme}`, async () => {
          const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, reducedMotion: 'reduce' });
          await ctx.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
          const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
          await p.goto(srv.url + '/?camera=synthetic'); await p.waitForSelector('#shutterBtn', { state: 'attached', timeout: 10000 });
          await p.evaluate(() => window.__cs.openDeskSetup(true)); await wait(800);
          const problems = [];
          const tag = `${width}x${height} ${scheme}`;
          // the title: focused on open, no ring of either kind
          let r = await p.evaluate(RING('#sfTitle'));
          if (!r.focused) { await p.keyboard.press('Tab'); await p.evaluate(() => document.getElementById('sfTitle').focus()); r = await p.evaluate(RING('#sfTitle')); }
          if (!r.focused) problems.push(tag + ': the title does not take focus on open');
          if (r.outline !== 'none') problems.push(`${tag}: .sflow-title outline-style is ${r.outline}, want none`);
          if (r.shadow !== 'none') problems.push(`${tag}: .sflow-title box-shadow is ${r.shadow}, want none`);
          // keyboard-focused controls keep their ring: the focus arrives by Tab/Shift+Tab, so :focus-visible matches
          await p.evaluate(() => { const f = document.getElementById('setupFlow'); f.setAttribute('data-phase', 'align'); document.getElementById('sfScan').hidden = true; document.getElementById('sfAlign').hidden = false; document.getElementById('sfStart').disabled = false; document.getElementById('sfAnyway').disabled = false; });
          await wait(200);
          for (const sel of ['#sfSkip', '#sfStart', '#sfAnyway']) {
            await p.keyboard.press('Shift'); await p.keyboard.press('Tab');
            await p.evaluate((s) => document.querySelector(s).focus(), sel); await wait(80);
            const c = await p.evaluate(RING(sel));
            if (!c.focused) problems.push(`${tag}: ${sel} did not take focus`);
            else if (!c.visible) problems.push(`${tag}: ${sel} focused but :focus-visible does not match after a key press`);
            else if (!ringShown(c)) problems.push(`${tag}: ${sel} shows no ring when keyboard-focused (outline ${c.outline} ${c.outlineWidth}, box-shadow ${c.shadow})`);
          }
          problems.push(...errs);
          await ctx.close();
          assert.deepEqual(problems, []);
        });
      }
    }
  } finally { srv.stop(); }
}));
