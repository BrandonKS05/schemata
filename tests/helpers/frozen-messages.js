'use strict';
// Frozen with nothing read: one clear message, not three (#436), shared by tests/frozen-messages-failed.test.js, -empty.test.js and -live.test.js.
// Headless Chromium through tests/helpers/browser.js (skips without a browser; fails under SCHEMATA_BROWSER_REQUIRED=1); the server is
// tests/helpers/dev-server.js; /api/* is answered from a canned `mode`: 'fail' (500, code server_error, the screenshots' error), 'empty' (a schematic with no parts)
// or 'ok' (public/sample.json), both as the ndjson stream the app reads; chat questions get a short reply. The camera is the page's own test hook, as scripts/screenshots.js drives it: window.__cs.feed(img) sends
// tests/fixtures/desk-page.jpg as frames, "live" is that, and the shutter (#shutterBtn) freezes and reads.
// Assumed (flag on #436 if it should differ):
//   - the sheet message is the text of "#paper .empty" (its <p>), the sheet's actions are the buttons inside "#paper .empty" found by their text
//     ("Try again", "Back to live"); the banner is #errorBox, its words are .err-h, .err-text and .err-help, its button is #errRetry;
//   - after a failed read the sheet says "The read didn't finish." (curly or straight apostrophe) and has a "Try again" button; after an empty read it says
//     "No parts found in this photo." and has "Try again" and "Back to live" (a camera exists here: the feed); while live it says "Waiting for the first read"
//     and "Hold a drawn circuit in view"; neither of those two phrases appears frozen;
//   - the banner's words end with "on our side." and do not end with "Try again." when #errRetry is shown;
//   - Try again (sheet or banner) makes exactly one more /api/analyze call after it, and focus ends inside the first part (#paper g.comp) when the retry reads
//     parts, or inside the sheet message (#paper .empty) when it does not;
//   - no state shows contradictory texts: the sheet never says "Waiting for the first read" or "Hold a drawn circuit in view" while frozen or while the error
//     banner is shown; "The read didn't finish" and "No parts found in this photo" never show together; the error banner and "No parts found in this photo" never
//     show together.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { withBrowser } = require('./browser.js');
const { startDevServer } = require('./dev-server.js');

const ROOT = path.join(__dirname, '..', '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const JPEG = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'desk-page.jpg')).toString('base64');
const SAMPLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'sample.json'), 'utf8')).circuit;
// a click that gives up after 2 s and says so, instead of hanging a file for 30 s on a button that is not there
const press = async (p, selector) => { try { await p.click(selector, { timeout: 2000 }); return null; } catch (e) { return `no ${selector} to click`; } };
// after a Try again: wait for the one new /api call (up to 3 s), then for the read to finish (up to 6 s), then a beat
const settleRetry = async (p, st, before) => { for (let i = 0; i < 30 && st.calls <= before; i++) await wait(100); try { await p.waitForFunction(() => !window.__cs.state.busy, null, { timeout: 6000 }); } catch (e) { /* reported by the checks */ } await wait(500); };
const apos = (s) => s.replace(/'/g, "['’]");

async function openPage(browser, srv, vp, scheme, mode, { query = '', recent = null } = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, reducedMotion: 'reduce' });
  const st = { mode, calls: 0, errs: [] };
  await ctx.route('**/api/**', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (body.want === 'chat') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ reply: 'A canned reply.', changed: false, result: null }) });
    if (body.want !== 'describe') st.calls++;   // only reads count: a chat question or the description that follows a good read is not a retry
    if (st.mode === 'hang') return new Promise(() => {});   // a read that never answers: nothing finishes while the test looks
    if (st.mode === 'fail') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'The server could not read this circuit (canned).', code: 'server_error' }) });
    // /api/analyze is read only as an ndjson stream (readStream in public/app.js): one JSON event per line, ending with {"type":"done","result":{...}}
    const done = (circuit) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'done', result: { kind: 'schematic', circuit } }) + '\n' });
    if (st.mode === 'empty') return done({ components: [], wires: [] });
    return done(SAMPLE);
  });
  if (recent) await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Test', at: Date.now(), circuit: c, notes: null }])); }, recent);
  const p = await ctx.newPage(); p.on('pageerror', (e) => st.errs.push(String(e)));
  await p.goto(srv.url + '/' + query); await p.waitForSelector('#shutterBtn', { state: 'attached', timeout: 10000 }); await wait(500);
  return { ctx, p, st };
}
const camera = (p) => p.evaluate((b64) => { const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)); window.__fmCam = window.__cs.camera(bytes, 15); }, JPEG);   // ?camera=synthetic only
const feed = (p) => p.evaluate(async (b64) => { const img = new Image(); img.src = 'data:image/jpeg;base64,' + b64; await img.decode(); window.__fm = setInterval(() => window.__cs.feed(img), 100); }, JPEG);
const stopFeed = (p) => p.evaluate(() => clearInterval(window.__fm));
// live with the feed, then freeze and read with the canned mode: resolves once the sheet or the drawing has settled
async function freezeAndRead(p) {
  await feed(p); await wait(1200);
  await p.click('#shutterBtn'); await wait(1800);
  await stopFeed(p);
}
// everything the page says about the empty drawing: the sheet message and its buttons, the banner, whether a part is drawn
const READ = (p) => p.evaluate(() => {
  const vis = (e) => e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const sheet = document.querySelector('#paper .empty'), box = document.getElementById('errorBox');
  const bannerOn = vis(box) && !box.hidden;
  const words = bannerOn ? ['.err-h', '.err-text', '.err-help'].map((s) => { const e = box.querySelector(s); return e && vis(e) ? e.textContent.trim() : ''; }).filter(Boolean) : [];
  const active = document.activeElement;
  return {
    sheet: sheet && vis(sheet) ? (sheet.querySelector('p') || sheet).textContent.trim() : null,
    sheetButtons: sheet && vis(sheet) ? [...sheet.querySelectorAll('button')].filter(vis).map((b) => b.textContent.trim()) : [],
    banner: bannerOn, bannerWords: words, bannerRetry: bannerOn && vis(document.getElementById('errRetry')),
    parts: document.querySelectorAll('#paper g.comp').length,
    focusPart: !!(active && active.closest && active.closest('#paper g.comp')), focusSheet: !!(active && active.closest && active.closest('#paper .empty')),
    frozen: window.__cs.state.frozen, live: window.__cs.state.live,
  };
});
// the checks every state must pass: no contradictory texts
function contradictions(r, where) {
  const out = [];
  const s = r.sheet || '';
  if (/Waiting for the first read/i.test(s) && (r.banner || r.frozen)) out.push(`${where}: "Waiting for the first read" while ${r.banner ? 'the error banner shows' : 'frozen'}`);
  if (/Hold a drawn circuit in view/i.test(s) && (r.banner || r.frozen)) out.push(`${where}: "Hold a drawn circuit in view" while ${r.banner ? 'the error banner shows' : 'frozen'}`);
  if (/read didn['’]t finish/i.test(s) && /No parts found in this photo/i.test(s)) out.push(`${where}: two messages in one`);
  if (/No parts found in this photo/i.test(s) && r.banner) out.push(`${where}: "No parts found" with an error banner: ${r.bannerWords.join(' / ')}`);
  return out;
}

const SIZES = [[{ width: 1440, height: 900 }, 'light'], [{ width: 390, height: 844 }, 'light'], [{ width: 1440, height: 900 }, 'dark']];
// run fn(env) in a subtest per size and theme; env: { open(mode, opts), check, problems }
function suite(title, fn, sizes = SIZES) {
  test(`${title} (#436)`, { timeout: 150000 }, (t) => withBrowser(t, async (browser) => {
    const srv = await startDevServer();
    try {
      for (const [vp, scheme] of sizes) {
        await t.test(`${vp.width}x${vp.height} ${scheme}`, async () => {
          const problems = [], tag = `${vp.width}x${vp.height} ${scheme}`, pages = [];
          const env = {
            problems, tag, vp,
            check: (cond, msg) => { if (!cond) problems.push(tag + ': ' + msg); },
            open: async (mode, opts) => { const o = await openPage(browser, srv, vp, scheme, mode, opts); pages.push(o); return o; },
          };
          await fn(env);
          for (const o of pages) { problems.push(...o.st.errs.map((e) => tag + ': page error: ' + e)); await o.ctx.close(); }
          assert.deepEqual(problems, []);
        });
      }
    } finally { srv.stop(); }
  }));
}

module.exports = { SIZES, settleRetry, camera, press, suite, freezeAndRead, READ, contradictions, apos, wait, feed, stopFeed };
