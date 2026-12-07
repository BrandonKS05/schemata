// #453 review round 1 (#436): with the Try again button showing, the banner's visible text never ends by asking to try again: not the help, not the
// server's own message (api_error's detail), not the app's uncoded timeout or closed-connection messages. Every code in public/states.js is walked through
// the real banner (window.__cs.showError); the closed connection is also driven end to end: a frozen read whose stream ends without its "done" event.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { withBrowser } = require('./helpers/browser.js');
const { startDevServer } = require('./helpers/dev-server.js');
const S = require('../public/states.js');

const ROOT = path.join(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const STATES = fs.readFileSync(path.join(ROOT, 'public', 'states.js'), 'utf8');
const APP = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const CODES = [...STATES.matchAll(/^\s+(\w+): \{ kind: '/gm)].map((m) => m[1]);
const ENDS = /try again(?: in a moment)?\.?\s*$/i;
// the app's own uncoded messages, read from app.js so the test follows them
const TIMEOUT = (APP.match(/AbortError' \? '([^']+)'/) || [])[1];
const CLOSED = (APP.match(/throw new Error\('(The connection closed[^']+)'\)/) || [])[1];

test('withoutRetry: drops only an ending that asks to try again, and the rest still reads as a sentence (#436)', () => {
  assert.equal(S.withoutRetry('Wait a moment, then try again.'), 'Wait a moment.');
  assert.equal(S.withoutRetry('Check the internet connection, then try again.'), 'Check the internet connection.');
  assert.equal(S.withoutRetry('It’s on Anthropic’s side. Try again in a moment.'), 'It’s on Anthropic’s side.');
  assert.equal(S.withoutRetry('The Anthropic service had a problem: overloaded. Try again.'), 'The Anthropic service had a problem: overloaded.');
  assert.equal(S.withoutRetry('Try again.'), '');
  assert.equal(S.withoutRetry('Try again, or with a closer shot of a smaller part.'), 'Try again, or with a closer shot of a smaller part.');   // asks for more than the button
  assert.equal(S.withoutRetry('Try again; if it keeps happening, try another shot.'), 'Try again; if it keeps happening, try another shot.');
  assert.equal(S.withoutRetry('It came back garbled.'), 'It came back garbled.');
  assert.equal(S.withoutRetry(undefined), '');
});

test('the banner never ends with "Try again." beside its Try again button: every code, the server\'s message, the timeout, a closed connection (#436)', { timeout: 60000 }, (t) => withBrowser(t, async (browser) => {
  assert.ok(CODES.length >= 15, 'codes found in states.js: ' + CODES.length);
  assert.ok(TIMEOUT && CLOSED, `the app's timeout (${TIMEOUT}) and closed-connection (${CLOSED}) messages are found in app.js`);
  const srv = await startDevServer();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    let stream = false;
    await ctx.route('**/api/**', (r) => (stream
      ? r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'text', field: 'reply', delta: 'Half' }) + '\n' })   // no "done": the connection closed
      : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ reply: 'ok', changed: false, result: null }) })));
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
    await p.goto(srv.url + '/'); await p.waitForSelector('#shutterBtn', { state: 'attached', timeout: 10000 }); await wait(500);
    const banner = () => p.evaluate(() => {
      const box = document.getElementById('errorBox'), vis = (e) => e && !e.hidden && e.getClientRects().length > 0;
      return { on: vis(box), retry: vis(document.getElementById('errRetry')), words: ['.err-h', '.err-text', '.err-help'].map((s) => box.querySelector(s)).filter(vis).map((e) => e.textContent.trim()).filter(Boolean) };
    });
    const show = (msg, code) => p.evaluate(([m, c]) => { window.__cs.showError(null); window.__cs.showError(m, c); }, [msg, code]);
    const problems = [];
    const look = (where, b, wantRetry) => {
      if (!b.on) return problems.push(`${where}: no banner`);
      if (wantRetry && !b.retry) problems.push(`${where}: no Try again button`);
      if (b.retry) b.words.forEach((w) => { if (ENDS.test(w)) problems.push(`${where}: "${w}" ends with Try again beside the button`); });
    };
    // every code, with a server message that ends "Try again." (only the detail codes show it)
    for (const code of CODES) { await show('The server said no. Try again.', code); look(code, await banner(), false); }
    await show('The Anthropic service had a problem: overloaded. Try again.', 'api_error');
    const api = await banner(); look('api_error with the server\'s message', api, true);
    if (!api.words.some((w) => /The Anthropic service had a problem: overloaded\.$/.test(w))) problems.push('api_error keeps the server\'s sentence without its ending: ' + JSON.stringify(api.words));
    await show(TIMEOUT); const tb = await banner(); look('uncoded timeout', tb, true);
    if (!tb.words.some((w) => /timed out/.test(w))) problems.push('the timeout still says it timed out: ' + JSON.stringify(tb.words));
    // the closed connection, end to end: live, freeze, the read's stream stops before "done"
    await p.evaluate(() => window.__cs.showError(null));
    stream = true;
    await p.evaluate(async () => { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 640, 480); g.strokeRect(200, 150, 240, 180); window.__fm = setInterval(() => window.__cs.feed(c), 100); });
    await wait(1200); await p.click('#shutterBtn'); await wait(2000);
    await p.evaluate(() => clearInterval(window.__fm));
    const cb = await banner(); look('closed connection (a frozen read)', cb, true);
    if (!cb.words.some((w) => /connection closed/i.test(w))) problems.push('the closed connection says so: ' + JSON.stringify(cb.words));
    await ctx.close();
    assert.deepEqual([...problems, ...errs], []);
  } finally { srv.stop(); }
}));
