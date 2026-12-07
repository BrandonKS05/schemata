#!/usr/bin/env node
'use strict';
// The set-up screenshots are repeatable (#398, #406): takes the set-up scenes again and compares each with the first
// capture's PNG of the same name.
//   node scripts/screenshots-repeat.js --against <first capture's dir> --out <dir>
// A pair matches when its PNGs are identical, or (decoded in the browser) under 0.1% of their pixels differ. Exits 1
// when any pair differs, a file is missing, or a page error occurred. The Screenshots workflow runs it after
// scripts/screenshots.js, on every pull request that can change the shots (#456; its path filter is pinned in
// tests/screenshots-paths.test.js). tests/setup-shots-repeatable.test.js tests the compare and pins that step.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { STATES, shoot } = require('./screenshots');

const ROOT = path.join(__dirname, '..');
const MAX_DIFF = 0.001;
const SETUP_STATES = STATES.filter((s) => /^setup-/.test(s.name));
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

// the share of pixels that differ between two PNGs, decoded in the browser (no PNG decoder in the repo); 1 when their
// sizes differ
async function pixelDiff(browser, a, b) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async ([x, y]) => {
      const load = async (b64) => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode(); return img; };
      const [p, q] = [await load(x), await load(y)];
      if (p.width !== q.width || p.height !== q.height) return 1;
      const px = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
      const [d, e] = [px(p), px(q)];
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] !== e[i] || d[i + 1] !== e[i + 1] || d[i + 2] !== e[i + 2]) n++;
      return n / (d.length / 4);
    }, [fs.readFileSync(a).toString('base64'), fs.readFileSync(b).toString('base64')]);
  } finally { await page.close(); }
}

// { file, same: true|false, identical, diff } for one pair; a missing file counts as different
async function compare(browser, a, b) {
  const file = path.basename(b);
  if (!fs.existsSync(a) || !fs.existsSync(b)) return { file, same: false, missing: true };
  if (sha(a) === sha(b)) return { file, same: true, identical: true, diff: 0 };
  const diff = await pixelDiff(browser, a, b);
  return { file, same: diff < MAX_DIFF, identical: false, diff };
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!['--against', '--out'].includes(argv[i]) || !argv[i + 1]) throw new Error('usage: node scripts/screenshots-repeat.js --against <dir> --out <dir>');
    o[argv[i].slice(2)] = argv[i + 1];
  }
  if (!o.against || !o.out || argv.length !== 4) throw new Error('usage: node scripts/screenshots-repeat.js --against <dir> --out <dir>');
  return o;
}

async function main() {
  const { against, out } = parseArgs(process.argv.slice(2));
  fs.mkdirSync(out, { recursive: true });
  const { listen } = require(path.join(ROOT, 'lib', 'server'));
  const { launch } = require(path.join(ROOT, 'tests', 'helpers', 'browser'));
  process.env.MOCK_ANALYSIS = process.env.MOCK_ANALYSIS || '1';
  const { server, url } = await listen({ port: 0, host: '127.0.0.1' });
  let browser;
  const t0 = Date.now();
  try {
    browser = await launch();
    const shots = await shoot(browser, url + '/', out, { states: SETUP_STATES });
    let bad = 0;
    for (const s of shots) {
      const r = await compare(browser, path.join(against, s.file), path.join(out, s.file));
      const ok = r.same && !s.errors.length;
      if (!ok) bad++;
      console.log(`${ok ? 'same' : 'DIFFERS'} ${s.file}${r.missing ? ' (missing)' : r.identical ? ' (identical)' : r.diff != null ? ` (${(r.diff * 100).toFixed(3)}% of pixels differ)` : ''}${s.errors.length ? ': ' + s.errors.join('; ') : ''}`);
    }
    console.log(`${shots.length} set-up shots taken again and compared, ${bad} differ (${Math.round((Date.now() - t0) / 1000)} s)`);
    if (bad || !shots.length) process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

module.exports = { SETUP_STATES, MAX_DIFF, compare, pixelDiff, parseArgs };

if (require.main === module) main().catch((e) => { console.error(String(e && e.message || e)); process.exit(1); });
