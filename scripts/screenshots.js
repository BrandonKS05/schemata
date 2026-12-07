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
//
// The desk set-up flow (#398): setup-scan (Room Scan mid-scan: the darkened picture, mesh, HUD, prompt ring, status
// lines and progress), setup-morph, setup-align (Desk Alignment) and setup-locked, at 1440 and 1024 only. The page is
// opened with ?camera=synthetic, which gives it a test-only camera (window.__cs.camera) that sends the fixture through
// the camera's own frame path, so every number is real, and passes on the camera helper's messages (the lid at 90°,
// the desk's outline, the page it sees). Each shot has its own page on a fixed clock (Playwright's page.clock), stepped
// one frame at a time, so two runs give the same pixels: the scan at 60%, the morph at 680 of its 800 ms, Desk
// Alignment with the camera and the angle ticked (the paper not yet placed), and Locked once all three checks have held
// for a second. Each is taken only once its own content is there (setupContent), with motion on. Locked is held on
// screen through the flow's own timing (FLOW.LOCK_MS).
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SIZES = [[1440, 900], [1024, 700], [390, 844]];
const SETUP_SIZES = [[1440, 900], [1024, 700]];   // the set-up flow is a desktop screen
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
  ...setupScenes(),
];

// Sends the fixture JPEG to the page as camera frames, through its own test hook (window.__cs.feed).
async function feed(page, jpeg) {
  await page.evaluate(async (b64) => {
    const img = new Image(); img.src = 'data:image/jpeg;base64,' + b64; await img.decode();
    window.__shotsFeed = setInterval(() => window.__cs.feed(img), 100);
  }, jpeg);
}
const stopFeed = (page) => page.evaluate(() => clearInterval(window.__shotsFeed));

// The desk set-up scenes (#398); see the top of this file.
function setupScenes() {
  // fresh: a page per shot, so each one starts from the same moment; clock: on Playwright's fixed clock (see open())
  const base = { sizes: SETUP_SIZES, query: '?camera=synthetic', motion: true, content: true, fresh: true, clock: true };
  const open = async (page, jpeg, hold) => {
    await page.clock.pauseAt(CLOCK_T0 + 10000);   // from here on, time moves only when the steps below move it
    await startSyntheticCamera(page, jpeg, 0);
    await page.evaluate((h) => { Object.assign(window.__cs.FLOW, h || {}); window.__cs.openDeskSetup(true); }, hold);
  };
  // the Room Scan driven to pct (SCAN_PCT for the scan and the morph; Desk Alignment needs only a mesh to morph from)
  const scanTo = async (page, pct = SCAN_PCT) => {
    await steps(page, 900, { until: (c) => c.phase === 'scan' && c.hudRows > 0 && c.pct >= pct, what: `the Room Scan at ${pct}%` });
    await gate(page, (c) => c.phase === 'scan' && c.picture, 'the Room Scan with its picture');
  };
  // then on through the app's own event for the scan's end, to Desk Alignment
  const toAlign = async (page) => {
    await scanTo(page, ALIGN_SCAN_PCT); await page.evaluate(() => window.__cs.flow('scan-done'));
    await steps(page, 60, { until: (c) => c.phase === 'align', what: 'Desk Alignment' });
  };
  return [
    { ...base, name: 'setup-scan', async go(page, jpeg) { await open(page, jpeg); await scanTo(page); } },
    { ...base, name: 'setup-morph', async go(page, jpeg) {
      await open(page, jpeg); await scanTo(page); await page.evaluate(() => window.__cs.flow('scan-done'));
      await page.clock.runFor(MORPH_AT_MS);
      await gate(page, (c) => c.phase === 'morph', 'the morph');
    } },
    { ...base, name: 'setup-align', async go(page, jpeg) {   // the camera and the angle ticked; the paper not placed yet
      await open(page, jpeg, { STABLE_MS: 1e9 }); await toAlign(page);
      await steps(page, 15);
      await gate(page, (c) => c.phase === 'align' && c.checks.camera && c.checks.angle && /\d+°/.test(c.angleText) && c.alignHud > 0,
        'Desk Alignment with the camera and the angle ticked and its HUD');
    } },
    { ...base, name: 'setup-locked', async go(page, jpeg) {   // the page seen in the outline: all three hold for a second, and it locks
      await open(page, jpeg, { STABLE_MS: 1e9, LOCK_MS: 1e9 }); await toAlign(page);
      await steps(page, 60, { seen: true, until: (c) => c.phase === 'locked', what: 'Locked' });
      await steps(page, 9, { seen: true });
      await gate(page, (c) => c.phase === 'locked' && c.badge && c.checks.camera && c.checks.angle && c.checks.paper && c.alignHud > 0,
        'Locked with its badge and all three checks ticked');
    } },
  ];
}

// The set-up scenes run on a fixed clock (Playwright's page.clock: Date, performance, timers and animation frames), so
// each run draws the same pictures: the scan stopped at the same progress, the morph at the same moment, the typed
// lines at the same letter. Nothing in the scan or its mesh is random.
const CLOCK_T0 = Date.UTC(2026, 0, 15, 10, 0, 0);
const STEP_MS = 67;          // one camera frame, at 15 a second
const SCAN_PCT = 60;
const ALIGN_SCAN_PCT = 20;   // the scan's end for Desk Alignment and Locked: fewer steps of the clock, each slower than real time
const MORPH_AT_MS = 680;   // k 0.85 of its 800 ms: the points in place and the wireframe half drawn in
// The fixture's page (tests/fixtures/desk-page.jpg), as shares of the picture, and the desk's outline around it: what
// the camera helper would report, so the paper check sees the page in the outline.
const PAGE_QUAD = [[0.270, 0.482], [0.706, 0.443], [0.730, 0.893], [0.293, 0.932]];
const OUTLINE = (() => {
  const cx = PAGE_QUAD.reduce((a, p) => a + p[0], 0) / 4, cy = PAGE_QUAD.reduce((a, p) => a + p[1], 0) / 4;
  return PAGE_QUAD.map(([x, y]) => [cx + (x - cx) * 1.15, cy + (y - cy) * 1.15]);
})();
// n steps of the clock: each moves the clock one frame on, then reads the screen (without the canvas's pixels: see
// contentNow), sends one frame and waits for it to be the picture, and passes the helper's status (the lid at 90°, the
// desk's outline) and, with seen, the page it sees. Two round trips a step. Stops once until(content) holds, and throws
// if it never does.
async function steps(page, n, { seen = false, until = null, what = '' } = {}) {
  let c = null;
  await page.evaluate(`window.__shotsContent = ${contentNow}`);
  const send = (first) => page.evaluate(async ({ seen: s, quad, outline, first: f }) => {
    const now = f ? null : window.__shotsContent(false), cam = window.__shotsCamera;
    await cam.frame();
    cam.status({ type: 'status', lid: 90, outline });
    if (s) cam.status({ type: 'seen', page: quad });
    return now;
  }, { seen, quad: PAGE_QUAD, outline: OUTLINE, first });
  await send(true);
  for (let i = 0; i < n; i++) {
    await page.clock.runFor(STEP_MS);
    c = await send(false);   // what the step showed; the next frame is sent, but the clock has not moved on
    if (until && until(c)) return c;
  }
  if (until) throw new Error(`${what} never showed: ${JSON.stringify(c)}`);
  return c;
}
async function gate(page, ok, what) {
  const c = await setupContent(page);
  if (!ok(c)) throw new Error(`${what} is not on screen: ${JSON.stringify(c)}`);
  return c;
}

// What the set-up screen shows now: its phase, whether a frame reached state.bitmap, whether the Room Scan canvas shows
// a picture (enough sampled pixels clearly brighter than its dark background, which alone paints near #05090B),
// the HUD's rows and the bar's percent; and Desk Alignment's checks, angle, HUD rows and the Locked badge.
function setupContent(page) { return page.evaluate(contentNow, true); }
// in the page: the content above; withPicture false skips reading the canvas's pixels (picture and lit are then null)
function contentNow(withPicture) {
  const flow = document.getElementById('setupFlow'), c = document.getElementById('sfScanCanvas');
  let lit = 0, seen = 0;
  const x = withPicture && c && c.width && c.height ? c.getContext('2d') : null;
  if (x) {
    const d = x.getImageData(0, 0, c.width, c.height).data, step = Math.max(1, Math.floor(d.length / 4 / 4000));
    for (let i = 0; i < d.length / 4; i += step) { seen++; if (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2] > 40) lit++; }
  }
  const checks = {};
  document.querySelectorAll('#sfChecks [data-key]').forEach((li) => { checks[li.dataset.key] = li.classList.contains('ok'); });
  const badge = document.getElementById('sfBadge');
  return { phase: flow.hidden ? 'closed' : flow.dataset.phase, bitmap: !!(window.__cs && window.__cs.state.bitmap),
           picture: withPicture ? seen > 0 && lit / seen > 0.02 : null, lit: withPicture ? (seen ? Math.round(lit / seen * 1000) / 1000 : 0) : null,
           hudRows: document.querySelectorAll('#sfScanHud li').length, pct: parseFloat(document.getElementById('sfScanFill').style.width) || 0,
           checks, angleText: (document.getElementById('sfAngle') || {}).textContent || '',
           alignHud: document.querySelectorAll('#sfHud li').length, badge: !!badge && !badge.hidden };
}
// The fixture as camera frames through the page's test-only camera (?camera=synthetic): fps a second (15 by default),
// or with fps 0 none by itself, only those steps() sends.
async function startSyntheticCamera(page, b64, fps = 15) {
  await page.evaluate(([b, f]) => {
    const bytes = Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0));
    window.__shotsCamera = window.__cs.camera(bytes, f);
  }, [b64, fps]);
}

// The sizes a state is taken at: its own (the set-up scenes) among the run's, else the run's.
const sizesOf = (s, sizes) => (s.sizes ? sizes.filter(([w]) => s.sizes.some(([w2]) => w2 === w)) : sizes);

// Every shot the run takes, in order: one per state, size and theme.
function plan() {
  const shots = [];
  for (const s of STATES) for (const [width, height] of sizesOf(s, SIZES)) for (const theme of THEMES) {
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
// Each shot: { file, state, width, height, theme, errors, content? } (content: what a set-up scene showed when taken).
// what the status line holds as a shot is taken (#450), for the manifest: its mark, message and age, as shown
function statusLineNow(page) {
  return page.evaluate(() => {
    const text = (id) => { const e = document.getElementById(id); return e && e.offsetParent !== null ? e.textContent.trim() : ''; };
    return { mark: text('stMark'), message: text('toast'), age: text('stAge') };
  });
}

async function shoot(browser, url, outDir, opts = {}) {
  const { states = STATES, sizes = SIZES, themes = THEMES, log = () => {} } = opts;
  const shots = [];
  const jpeg = fs.readFileSync(FIXTURE).toString('base64');
  // a new page for state s at one size and theme, taken to the state: { ctx, page, errors, failed }
  const open = async (s, [w, h], theme) => {
    const motion = s.motion ? 'no-preference' : 'reduce';
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, reducedMotion: motion, deviceScaleFactor: 1 });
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
      if (s.clock) await page.clock.install({ time: CLOCK_T0 });
      await page.goto(url + (s.query || ''));
      await page.waitForSelector('#shutterBtn', { state: 'attached', timeout: 10000 });
      await wait(500);
      await s.go(page, jpeg);
      // the status line is left as it is (#450): since #399 the toast is its message, which stays until the next one in
      // the footer, over nothing; removing it left a lone mark and age ("✓ just now") in every shot
    } catch (e) {
      failed = 'screenshot script: ' + String((e && e.message) || e).split('\n')[0];
    }
    return { ctx, page, errors, failed, motion };
  };
  for (const s of states) {
    const sz = sizesOf(s, sizes);
    if (!sz.length) continue;
    let at = s.fresh ? null : await open(s, sz[0], themes[0]);
    for (const [width, height] of sz) {
      for (const theme of themes) {
        if (s.fresh) at = await open(s, [width, height], theme);
        const file = fileName(s.name, width, theme);
        const before = s.fresh ? 0 : at.errors.length;
        const shotErrors = at.failed ? [at.failed] : [];
        let content, statusLine;
        if (!at.failed) {
          try {
            if (!s.fresh) {
              await at.page.setViewportSize({ width, height });
              await at.page.emulateMedia({ colorScheme: theme, reducedMotion: at.motion });
              await wait(250);
            }
            if (s.content) content = await setupContent(at.page);
            statusLine = await statusLineNow(at.page);
            await at.page.screenshot({ path: path.join(outDir, file), ...(s.clock ? { animations: 'disabled' } : {}) });
          } catch (e) {
            shotErrors.push('screenshot script: ' + String((e && e.message) || e).split('\n')[0]);
          }
        }
        shotErrors.push(...at.errors.slice(s.fresh || (width === sz[0][0] && theme === themes[0]) ? 0 : before));
        shots.push({ file, state: s.name, width, height, theme, errors: shotErrors, ...(content ? { content } : {}), ...(statusLine ? { statusLine } : {}) });
        log(`${file}${shotErrors.length ? ': ' + shotErrors.join('; ') : ''}`);
        if (s.fresh) await at.ctx.close();
      }
    }
    if (!s.fresh) await at.ctx.close();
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

module.exports = { STATES, SIZES, SETUP_SIZES, THEMES, plan, fileName, parseArgs, shoot, setupContent, startSyntheticCamera };

if (require.main === module) main().catch((e) => { console.error(String(e && e.message || e)); process.exit(1); });
