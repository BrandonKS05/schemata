// The old HOME start screen is gone (#152): static checks on the source, no DOM, no app.
// Based on the branch of PR #162 (the new screens are not on main yet).
// Assumed: "gone" means no `function openHome`/`closeHome`/`renderHome`/`lidStatus` and no mention of homeLidView, createLidAngleView,
// lid-angle-view, no <... id="home"> block or its #home / .home / .home-* CSS, and public/lid-angle-view.js deleted.
// (#homeBtn, the toolbar "Desk" button, and the HOME state object are not part of the old screen's markup and may stay.)
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === 'vendor' || e.name === 'fixtures' ? [] : walk(path.join(dir, e.name))) : [path.join(dir, e.name)]);
const sources = [...walk('public'), ...walk('electron'), ...walk('tests')].filter(f => /\.(js|html|css)$/.test(f) && !/setup-removal\.test\.js$/.test(f));

test('public/lid-angle-view.js is deleted and no page loads it', () => {
  assert.ok(!fs.existsSync(path.join(root, 'public', 'lid-angle-view.js')));
  assert.ok(!/lid-angle-view/.test(read('public/index.html')));
});

test('nothing in public/, electron/ or tests/ refers to the old screen\'s code', () => {
  for (const f of sources) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    for (const re of [/\bfunction\s+openHome\b/, /\bfunction\s+closeHome\b/, /\bfunction\s+renderHome\b/, /\bfunction\s+lidStatus\b/, /\bopenHome\s*\(/, /\bcloseHome\s*\(/, /\brenderHome\b/,
      /\blidStatus\b/, /\bhomeLidView\b/, /\bcreateLidAngleView\b/, /lid-angle-view/]) {
      assert.ok(!re.test(s), `${f} still has ${re}`);
    }
  }
});

test('index.html has no #home block and none of its ids', () => {
  const html = read('public/index.html');
  assert.ok(!/id="home"/.test(html));
  assert.ok(!/id="home(Lid|LidView|Deg|LidHint|LidReadout|Meter|MeterFill|LightRow|Light|AngleRow|Angle|PaperRow|Paper|Start|Anyway)"/.test(html));
  assert.ok(!/class="[^"]*\bhome(-[\w-]+)?\b/.test(html), 'no home-* classes in the markup');
});

test('style.css has no selector for #home or .home / .home-*', () => {
  const css = read('public/style.css');
  assert.ok(!/#home\b(?!Btn)/.test(css), '#home selector');
  assert.ok(!/(^|[^\w-])\.home(-[\w-]+)?\b/m.test(css), '.home or .home-* selector');
});

test('app.js no longer looks up the old screen\'s elements', () => {
  const app = read('public/app.js');
  assert.ok(!/['"]home(Lid|LidView|Deg|LidHint|LidReadout|Meter|MeterFill|LightRow|Light|AngleRow|Angle|PaperRow|Paper|Start|Anyway)['"]/.test(app));
  assert.ok(!/els\.home(?!Btn)\w*/.test(app), 'els.home* (other than homeBtn)');
});

test('the Settings shortcut list names the new screen for Return', () => {
  const html = read('public/index.html');
  const i = html.indexOf('Return');
  const rows = html.split('\n').filter(l => /Return/.test(l) && /<(li|tr|dt|dd|div|p)/i.test(l));
  assert.ok(i >= 0 && rows.length > 0, 'a Return row exists');
  assert.ok(rows.some(l => /desk alignment|alignment|room scan|desk set-?up/i.test(l) && !/start screen|Set up Desk View/i.test(l)), rows.join('\n'));
});

test('the launch check (SCHEMATA_SMOKE=desk) only looks up ids that exist in index.html', () => {
  const main = read('electron/main.js');
  const html = read('public/index.html');
  const start = main.indexOf("SCHEMATA_SMOKE === 'desk'");
  assert.ok(start > 0);
  const block = main.slice(start);
  const ids = new Set();
  for (const m of block.matchAll(/getElementById\('([\w-]+)'\)/g)) ids.add(m[1]);
  for (const m of block.matchAll(/\[((?:'[\w-]+',?\s*)+)\]\.map\(\(id\) => document\.getElementById/g)) for (const x of m[1].matchAll(/'([\w-]+)'/g)) ids.add(x[1]);
  assert.ok(ids.size >= 5, 'found the ids the check uses: ' + [...ids]);
  for (const id of ids) assert.ok(new RegExp(`id="${id}"`).test(html), `#${id} is in index.html`);
  assert.ok(![...ids].some(id => /^home/.test(id) && id !== 'homeBtn'), 'no old home ids');
});
