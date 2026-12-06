#!/usr/bin/env node
'use strict';
// Standard headless screenshots of the app (#373), for reviewing UI pull requests:
//   node scripts/screenshots.js --out <dir>
// Serves public/ on a free local port (/api/* gets canned replies: no network, no key), opens each state in headless
// Chromium (tests/helpers/browser.js) at each size, in light and in dark, and saves <state>-<width>-<theme>.png and a
// manifest.json listing the files and every page error seen. It exits 1 if any page error occurred.
//
// The states (STATES below): the sample circuit while editing, Simulate open, a part selected in the inspector, the
// scan (camera) phase fed a fixture image (tests/fixtures/desk-page.jpg, through the page's own frame hook,
// window.__cs.feed), the empty start, and an error (the shutter pressed with /api answering a server error).
// Each state is opened once; its sizes and themes are taken on that page (setViewportSize, emulateMedia).
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SIZES = [[1440, 900], [1024, 700], [390, 844]];
const THEMES = ['light', 'dark'];
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'desk-page.jpg');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sample = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'sample.json'), 'utf8')).circuit;

// Opens the sample drawing from Recent (the way a user comes back to one).
async function openSample(page) {
  await page.evaluate(() => (document.getElementById('recentStartBtn').offsetParent ? document.getElementById('recentStartBtn') : document.getElementById('recentBtn')).click());
  await page.waitForSelector('#recentList .recent-row .btn.primary', { state: 'visible', timeout: 5000 });
  await page.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click());
  await wait(900);
  await page.keyboard.press('Escape');
  await wait(200);
}

// Each state: what to put in place before the page loads (recent: the sample in Recent; camera: the camera bridge
// stand-in), then how to get there once it has.
const STATES = [
  { name: 'editing', recent: true, async go(page) { await openSample(page); } },
  { name: 'simulate', recent: true, async go(page) {
    await openSample(page);
    await page.click('#simBtn');
    await page.waitForSelector('#simPanel', { state: 'visible', timeout: 5000 });
    await wait(400);
  } },
  { name: 'inspector', recent: true, async go(page) {
    await openSample(page);
    // select the first part on the drawing, as a click on it does
    const box = await page.evaluate(() => {
      const g = document.querySelector('#paper [data-id]');
      if (!g) return null;
      const r = g.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    if (!box) throw new Error('no part on the drawing to select');
    await page.mouse.click(box.x, box.y);
    await page.waitForSelector('#inspector:not([hidden])', { timeout: 5000 });
    await wait(300);
  } },
  { name: 'camera', async go(page, jpeg) { await feed(page, jpeg); await wait(1500); } },
  { name: 'empty', async go() {} },
  { name: 'error', api: 'error', async go(page, jpeg) {
    await feed(page, jpeg); await wait(1200);
    await page.click('#shutterBtn');
    await page.waitForSelector('text=Something went wrong', { timeout: 8000 });
    await stopFeed(page);
  } },
];

// Sends the fixture JPEG to the page as camera frames, through its own test hook (window.__cs.feed).
async function feed(page, jpeg) {
  await page.evaluate(async (b64) => {
    const img = new Image(); img.src = 'data:image/jpeg;base64,' + b64; await img.decode();
    window.__shotsFeed = setInterval(() => window.__cs.feed(img), 100);
  }, jpeg);
}
const stopFeed = (page) => page.evaluate(() => clearInterval(window.__shotsFeed));

// Every shot the run takes, in order: one per state, size and theme.
function plan() {
  const shots = [];
  for (const s of STATES) for (const [width, height] of SIZES) for (const theme of THEMES) {
    shots.push({ state: s.name, width, height, theme, file: fileName(s.name, width, theme) });
  }
  return shots;
}
const fileName = (state, width, theme) => `${state}-${width}-${theme}.png`;

// Canned /api replies: the bundled sample as an analysis, a short chat reply; or, for the error state, a server error.
function apiRoute(kind) {
  return async (route) => {
    if (kind === 'error') {
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'The server could not read this circuit (a canned error for the screenshots).', code: 'server_error' }) });
    }
    const body = JSON.parse(route.request().postData() || '{}');
    if (body.want === 'chat') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ reply: 'A canned reply.', changed: false, result: null }) });
    const circuit = sample();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ kind: 'schematic', circuit }) });
  };
}

// opts: states, sizes, themes (default: all of each, for a test to take fewer), log (one line per shot).
async function shoot(browser, url, outDir, opts = {}) {
  const { states = STATES, sizes = SIZES, themes = THEMES, log = () => {} } = opts;
  const shots = [];
  const jpeg = fs.readFileSync(FIXTURE).toString('base64');
  for (const s of states) {
    const [w0, h0] = sizes[0];
    const ctx = await browser.newContext({ viewport: { width: w0, height: h0 }, colorScheme: themes[0], reducedMotion: 'reduce', deviceScaleFactor: 1 });
    const errors = [];   // page errors while this state is open
    let failed = null;   // the script could not reach the state: every shot of it fails
    let page;
    try {
      await ctx.route('**/api/**', apiRoute(s.api));
      if (s.recent) {
        await ctx.addInitScript((c) => {
          localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Sample', at: Date.now(), circuit: c, notes: null }]));
        }, sample());
      }
      page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(String((e && e.message) || e)));
      await page.goto(url);
      await page.waitForSelector('#shutterBtn', { state: 'attached', timeout: 10000 });
      await wait(500);
      await s.go(page, jpeg);
      await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));   // a passing toast would cover the page
    } catch (e) {
      failed = 'screenshot script: ' + String((e && e.message) || e).split('\n')[0];
    }
    for (const [width, height] of sizes) {
      for (const theme of themes) {
        const file = fileName(s.name, width, theme);
        const before = errors.length;
        const shotErrors = failed ? [failed] : [];
        if (!failed) {
          try {
            await page.setViewportSize({ width, height });
            await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
            await wait(250);
            await page.screenshot({ path: path.join(outDir, file) });
          } catch (e) {
            shotErrors.push('screenshot script: ' + String((e && e.message) || e).split('\n')[0]);
          }
        }
        shotErrors.push(...errors.slice(width === w0 && theme === themes[0] ? 0 : before));
        shots.push({ file, state: s.name, width, height, theme, errors: shotErrors });
        log(`${file}${shotErrors.length ? ': ' + shotErrors.join('; ') : ''}`);
      }
    }
    await ctx.close();
  }
  return shots;
}

function parseArgs(argv) {
  const i = argv.indexOf('--out');
  if (i < 0 || !argv[i + 1] || argv.length !== 2) throw new Error('usage: node scripts/screenshots.js --out <dir>');
  return { out: argv[i + 1] };
}

async function main() {
  const { out } = parseArgs(process.argv.slice(2));
  fs.mkdirSync(out, { recursive: true });
  const { listen } = require(path.join(ROOT, 'lib', 'server'));
  const { launch } = require(path.join(ROOT, 'tests', 'helpers', 'browser'));
  process.env.MOCK_ANALYSIS = process.env.MOCK_ANALYSIS || '1';   // in case a request slips past the route: no key, no network
  const { server, url } = await listen({ port: 0, host: '127.0.0.1' });
  let browser;
  const t0 = Date.now();
  try {
    browser = await launch();
    const shots = await shoot(browser, url + '/', out, { log: (line) => console.log(line) });
    const errors = shots.reduce((n, s) => n + s.errors.length, 0);
    fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ shots, errors, seconds: Math.round((Date.now() - t0) / 1000) }, null, 2) + '\n');
    console.log(`${shots.length} screenshots in ${out}, ${errors} page error${errors === 1 ? '' : 's'} (${Math.round((Date.now() - t0) / 1000)} s)`);
    if (errors) process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

module.exports = { STATES, SIZES, THEMES, plan, fileName, parseArgs, shoot };

if (require.main === module) main().catch((e) => { console.error(String(e && e.message || e)); process.exit(1); });
