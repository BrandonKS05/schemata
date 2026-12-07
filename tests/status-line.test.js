// #318, Drafting table phase 6: the status line, dialogs, motion, and the inputs and selects left over from phase 5 (spec §2
// Status line, Menus and dialogs, Inputs and selects, Motion; §5 phase 6). Written before the build. Assumed, where the spec
// leaves it open:
// - the status line is footer.statusline#statusLine, in the page's flow after main (never fixed or absolute): a mark (#stMark),
//   the message (#toast, still role=status aria-live=polite, still written by toast.js), its age (#stAge), then the key hints
//   (.st-keys) that move out of .editbar-hint;
// - toast.js gets a `stay` option: the message stays until the next one (the old 2.4 s hide stays the default, tests/toast.test.js);
// - public/statusline.js: kindOf(msg) -> 'bad' | 'warn' | 'ok' (× in --danger, ! in --warn-text, ✓ in --ok), and ago(ms) ->
//   'just now' / '1 min ago' / 'N min ago' / 'N h ago';
// - the Recent dialog's rows: only the first one that can be opened is primary, the rest secondary, so a dialog has one primary
//   whenever there is something to open;
// - the editing columns' height leaves room for the status line (--status-h, 28px);
// - the ask bar's input is part of the ask bar (its own component in the spec), not a .field.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { withBrowser } = require('./helpers/browser.js');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const app = read('public/app.js'), css = read('public/style.css'), html = read('public/index.html');

function body(name) {
  const i = app.indexOf('function ' + name + '(');
  assert.ok(i >= 0, 'function ' + name);
  return app.slice(i, app.indexOf('\n  function ', i + 10));
}
function rule(sel) {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp('(?:^|\\n|\\}|,)\\s*' + esc + '\\s*(?:,[^{]*)?\\{([^}]*)\\}').exec(css);
  return m ? m[1] : null;
}

// ---- the status line

test('index.html: a footer status line after main, with the mark, the message (role=status, polite), its age and the keys', () => {
  const i = html.indexOf('</main>'), f = html.indexOf('<footer class="statusline" id="statusLine"');
  assert.ok(f > i, 'the footer comes after main');
  const foot = html.slice(f, html.indexOf('</footer>', f));
  assert.match(foot, /id="stMark"[^>]*aria-hidden="true"/);
  assert.match(foot, /<div[^>]*id="toast"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(foot, /id="stAge"/);
  assert.match(foot, /class="st-keys"/);
  for (const k of ['R', '⌫', 'S', 'Space']) assert.match(foot, new RegExp('<kbd>' + k + '</kbd>'), k);
  assert.doesNotMatch(html, /class="editbar-hint"/, 'the hints moved out of the edit bar');
});

test('at 800px and below the key hints leave the status line (spec §3)', () => {
  const m = [...css.matchAll(/@media \(max-width: 800px\) \{([\s\S]*?)\n\}/g)].map((x) => x[1]).join('\n');
  assert.match(m, /\.st-keys\s*\{[^}]*display:\s*none/);
});

test('the status line never floats: in the flow, 28px, and the columns leave room for it', () => {
  const s = rule('.statusline') || '';
  assert.match(s, /height:\s*var\(--status-h\)/);
  assert.doesNotMatch(s, /position:\s*(fixed|absolute)/);
  assert.match(css, /--status-h:\s*28px/);
  assert.doesNotMatch(rule('.toast') || '', /position:\s*(fixed|absolute)/, 'the message is not a floating toast');
  const l = rule('main.phase-locked') || '';
  assert.match(l, /var\(--status-h\)/);
});

test('toast.js: with stay, a message stays until the next one', () => {
  const Toast = require('../public/toast.js');
  const timers = []; const el = { textContent: '', hidden: true };
  const t = Toast.createToast(el, { stay: true, setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: () => {} });
  t.show('Saved');
  while (timers.length) timers.shift().f();
  assert.equal(el.textContent, 'Saved'); assert.equal(el.hidden, false, 'not hidden after the time');
});

test('statusline.js: the mark for a kind the caller gives, neutral by default, and the age', () => {
  // #399 round 1: the kind is never guessed from the words (that gave ✓ to failures); a message with no kind has no mark
  const St = require('../public/statusline.js');
  assert.equal(St.kindOf, undefined, 'no guessing from the words');
  assert.deepEqual(St.mark('ok'), { glyph: '✓', cls: 'ok' });
  assert.deepEqual(St.mark('warn'), { glyph: '!', cls: 'warn' });
  assert.deepEqual(St.mark('bad'), { glyph: '×', cls: 'bad' });
  for (const k of [undefined, '', 'info', 'Could not build the netlist']) assert.deepEqual(St.mark(k), { glyph: '', cls: '' }, 'neutral for ' + k);
  assert.equal(St.ago(5000), 'just now');
  assert.equal(St.ago(61000), '1 min ago');
  assert.equal(St.ago(5 * 60000), '5 min ago');
  assert.equal(St.ago(2 * 3600000 + 5), '2 h ago');
  const a = html.indexOf('statusline.js'), b = html.indexOf('src="/app.js"');
  assert.ok(a > 0 && a < b, 'statusline.js loads before app.js');
});

test('app.js: toast(msg, kind) keeps its message (stay), marks the kind it is given and ages it', () => {
  const f = body('toast');
  assert.match(f, /^function toast\(msg, kind\)/);
  assert.match(f, /stay: true/);
  assert.match(f, /StatusLine\.mark\(kind\)/);
  assert.match(f, /els\.stMark/);
  assert.match(app, /StatusLine\.ago\(/);
});

// #399 round 1: every message in public/ with its kind. A failure is 'bad' (×), nothing happened and why is 'warn' (!), a thing done
// is 'ok' (✓), and news that is neither has no kind (no mark). A call not listed here must have no kind: it shows neutral, never ✓.
const KINDS = {
  "'Page set'": "'ok'",
  'turn.cut': "'warn'",
  "'Schematic changed'": "'ok'",
  'state.readCut': "'warn'",
  "'Read in ' + Math.round((last.ms || 0) / 1000) + ' s'": "'ok'",
  "'Still reading, one moment'": null,
  "'Opened ' + item.title": "'ok'",
  "'Freezing this view to answer…'": null,
  "'Questions are about a photo: go back to live and freeze the page'": "'warn'",
  "'Still reading the picture, one moment'": null,
  "on ? 'Reading the words on the page too' : 'Words off'": null,
  'state.descCut': "'warn'",
  "'Type a pin name first, like 8 or vcc'": "'warn'",
  "'A pin name has no dots or spaces'": "'warn'",
  "d < 0 ? 'Nothing to undo' : 'Nothing to redo'": "'warn'",
  "d < 0 ? 'Undo' : 'Redo'": "'ok'",
  'ok.why': "'bad'",
  "'Back to what was read'": "'ok'",
  "'Cleared'": "'ok'",
  "c.id + ' checked'": "'ok'",
  "'Nothing to export yet'": "'warn'",
  "'Could not build the netlist'": "'bad'",
  "'SPICE netlist saved'": "'ok'",
  'msg': "ok ? 'ok' : 'bad'",
  "'Nothing to save yet'": "'warn'",
  "'PNG saved'": "'ok'",
  'e.message': "'bad'",
  "'SVG saved'": "'ok'",
  "'PDF saved'": "'ok'",
  "'Could not make the PDF: ' + e.message": "'bad'",
  "'LaTeX exporter is unavailable'": "'bad'",
  "'Could not read schematic for export'": "'bad'",
  "SettingsActions.plain(e, 'load')": "'bad'",
  "'Other settings saved. The key wasn’t: it doesn’t look like an Anthropic key' + (st.hasKey ? '. Your saved key is still in use.' : '.')": "'warn'",
  "st.hasKey ? 'Settings saved' : 'Saved, but no API key yet'": "st.hasKey ? 'ok' : 'warn'",
  "'Key removed'": "'ok'",
};
// toast( ... ) calls in public/*.js, split into the message and the kind at the top-level comma
function toastCalls() {
  const out = [];
  for (const f of fs.readdirSync(path.join(root, 'public')).filter((n) => /\.js$/.test(n) && n !== 'latex-export.js')) {
    const src = read('public/' + f);
    for (const m of src.matchAll(/(^|[^\w.])toast\(/g)) {
      let i = m.index + m[0].length, depth = 1, q = null, comma = -1; const start = i;
      for (; i < src.length && depth; i++) {
        const c = src[i];
        if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
        if (c === "'" || c === '"' || c === '`') q = c;
        else if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') depth--;
        else if (c === ',' && depth === 1 && comma < 0) comma = i;
      }
      const args = src.slice(start, i - 1);
      if (/^msg, kind$/.test(args.trim()) && /function toast\($/.test(src.slice(m.index - 9, m.index + m[0].length))) continue;   // the definition
      const msg = (comma < 0 ? args : src.slice(start, comma)).trim(), kind = comma < 0 ? null : src.slice(comma + 1, i - 1).trim();
      out.push({ file: f, msg, kind });
    }
  }
  return out;
}
test('every message in public/ has the kind its words mean; an unlisted one has no kind (neutral, never ✓)', () => {
  const calls = toastCalls();
  assert.ok(calls.length >= 40, 'found the toast calls: ' + calls.length);
  const wrong = calls.filter((c) => (c.msg in KINDS ? KINDS[c.msg] : null) !== c.kind);
  assert.deepEqual(wrong, [], 'kinds to fix (expected: ' + JSON.stringify(wrong.map((c) => KINDS[c.msg] === undefined ? null : KINDS[c.msg])) + ')');
  const seen = new Set(calls.map((c) => c.msg));
  assert.deepEqual(Object.keys(KINDS).filter((k) => !seen.has(k)), [], 'every listed message is still sent');
});

// ---- dialogs

test('dialogs: --raised, --r-float, --shadow-float, a --rule border, 24px padding, an 18/700 title', () => {
  for (const sel of ['.sheet-card', '.latex-dialog']) {
    const r = rule(sel) || '';
    assert.match(r, /background:\s*var\(--raised\)/, sel);
    assert.match(r, /border-radius:\s*var\(--r-float\)/, sel);
    assert.match(r, /box-shadow:\s*var\(--shadow-float\)/, sel);
    assert.match(r, /border:\s*1px solid var\(--rule\)/, sel);
  }
  assert.match(rule('.card-h') || '', /font:\s*700 18px/);
  assert.match(rule('.card-b') || '', /padding:\s*24px/);
});

test('Settings (the desktop app\'s) has one primary, Save', () => {
  const i = html.indexOf('id="settingsSheet"'), sheet = html.slice(i, html.indexOf('\n  </div>', i));
  assert.equal((sheet.match(/class="btn[^"]*\bprimary\b/g) || []).length, 1);
  assert.match(sheet, /class="btn primary" id="setSave"/);
});

test('Recent: only the first row that can be opened is primary', () => {
  const f = body('renderRecent');
  assert.match(f, /primary/);
  assert.match(f, /firstOpen/);
  assert.doesNotMatch(f, /open\.className = 'btn small primary';/, 'not every row');
});

// ---- inputs and selects (left over from phase 5)

test('inputs and selects: 28px, 4px radius, --raised, a --rule-strong border, 13px; selects draw their own caret per theme', () => {
  const r = rule('.field') || '';
  for (const re of [/height:\s*28px/, /border-radius:\s*var\(--r-input\)/, /background-color:\s*var\(--raised\)/, /border:\s*1px solid var\(--rule-strong\)/, /font-size:\s*13px/]) assert.match(r, re);
  const s = rule('select.field') || '';
  assert.match(s, /appearance:\s*none/);
  assert.match(s, /background-image:\s*var\(--caret\)/);
  assert.equal((css.match(/--caret:\s*url\(/g) || []).length >= 2, true, 'a caret for each theme');
  assert.match(rule('.field:focus-visible') || '', /var\(--accent/);
  for (const id of ['addType', 'popType', 'newPinPart', 'popId', 'popValue', 'newPinName', 'popText', 'popSize']) assert.match(html, new RegExp('id="' + id + '"[^>]*class="[^"]*\\bfield\\b|class="[^"]*\\bfield\\b[^"]*"[^>]*id="' + id + '"'), id + ' is a .field');
});

// ---- motion

test('.field is only the input style: nothing but inputs and selects carries it', () => {
  // the Settings sheet's labelled rows once used .field too, and took the input's 28px box and border (#318)
  const tags = [...read('public/index.html').matchAll(/<(\w+)[^>]*\sclass="(?:[^"]*\s)?field(?:\s[^"]*)?"/g)].map((m) => m[1]);
  assert.ok(tags.length >= 8, 'the controls carry .field: ' + tags.length);
  assert.deepEqual([...new Set(tags)].sort(), ['input', 'select']);
});

test('reduced motion stops every animation and transition', () => {
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ animation: none !important; transition: none !important; \}/);
});

// ---- in a real browser

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function up(port) {
  return new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); });
}
const divider = { components: [
  { id: 'V1', type: 'battery', value: '9V', x: 20, y: 40, rotation: 90 },
  { id: 'R1', type: 'resistor', value: '3.9k', x: 40, y: 30, rotation: 0 },
  { id: 'R2', type: 'resistor', value: '1k', x: 60, y: 40, rotation: 90 } ],
  wires: [{ from: 'V1.1', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R2.2', to: 'V1.2' }] };
const overlap = (a, b) => a && b && a.width && b.width && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test('in a browser: the status line covers nothing, dialogs have one primary and give focus back, reduced motion runs no animation', { timeout: 180000 }, (t) => withBrowser(t, async (browser) => {
  const port = 3700 + Math.floor(Math.random() * 200);
  const srv = spawn(process.execPath, [path.join(root, 'scripts', 'dev.js')], { cwd: root, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  try {
    let ok = false;
    for (let i = 0; i < 100 && !(ok = await up(port)); i++) await wait(100);
    assert.ok(ok, 'the dev server answers on port ' + port);
    for (const [width, height] of [[1440, 900], [1024, 700]]) {
      const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
      await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Divider', at: Date.now(), circuit: c, notes: null }, { id: 't2', title: 'Other', at: Date.now() - 60000, circuit: c, notes: null }])); localStorage.setItem('schemata.sim', '0'); }, divider);
      const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
      await p.goto('http://127.0.0.1:' + port + '/'); await wait(800);
      await p.evaluate(() => (document.getElementById('recentStartBtn').offsetParent ? document.getElementById('recentStartBtn') : document.getElementById('recentBtn')).click()); await wait(300);
      // Recent: one primary (the first row), the second row secondary
      const prim = await p.evaluate(() => document.querySelectorAll('#recentDialog .btn.primary').length);
      assert.equal(prim, 1, 'Recent has one primary at ' + width);
      await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(800);
      await p.click('#simBtn'); await wait(500);
      // a message is showing ("Opened Divider" or the Simulate one): it covers nothing
      const r = await p.evaluate(() => {
        const box = (id) => { const e = document.getElementById(id); if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width }; };
        const st = document.getElementById('toast');
        return { st: box('statusLine'), paper: box('paper'), ask: box('askbar'), sim: box('simTable'), text: st.textContent, role: st.getAttribute('role'), live: st.getAttribute('aria-live'), anims: document.getAnimations().length, scroll: document.documentElement.scrollHeight - innerHeight };
      });
      assert.ok(r.st && r.st.width > 0, 'the status line is shown');
      assert.ok(r.text.length > 0, 'it holds the last message');
      assert.equal(r.role, 'status'); assert.equal(r.live, 'polite');
      for (const k of ['paper', 'ask', 'sim']) assert.ok(!overlap(r.st, r[k]), 'the status line does not cover #' + k + ' at ' + width + ': ' + JSON.stringify([r.st, r[k]]));
      assert.ok(r.scroll <= 1, 'the page does not scroll at ' + width + ' (' + r.scroll + 'px)');
      assert.equal(r.anims, 0, 'no animation runs with reduced motion while simulating');
      // the message stays (no hide after 2.4 s)
      await wait(2800);
      assert.ok((await p.evaluate(() => document.getElementById('toast').textContent)).length > 0, 'the message stays');
      // Settings and LaTeX: one primary each, Escape closes, focus goes back to the button that opened it
      for (const [opener, dlg] of [['#latexBtn', '#latexDialog']]) {   // Settings is the desktop app's: checked in the markup above
        if (opener === '#latexBtn') { await p.click('#exportBtn'); await wait(150); }
        await p.click(opener); await wait(400);
        const n = await p.evaluate((d) => [...document.querySelectorAll(d + ' .btn.primary')].filter((b) => b.getClientRects().length).length, dlg);
        assert.equal(n, 1, dlg + ' has one primary');
        const inside = await p.evaluate((d) => document.querySelector(d).contains(document.activeElement), dlg);
        assert.ok(inside, 'focus is inside ' + dlg);
        await p.keyboard.press('Escape'); await wait(300);
        const back = await p.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.className));
        assert.ok(/latexBtn|exportBtn/.test(back), dlg + ': focus went back to ' + back);
      }
      assert.deepEqual(errs, []);
      await ctx.close();
    }
    // #399 round 1: at 390 the message has the line to itself, at least 200px (the key hints are gone below 800)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await ctx.addInitScript((c) => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('cs.recent', JSON.stringify([{ id: 't1', title: 'Divider', at: Date.now(), circuit: c, notes: null }])); }, divider);
    const p = await ctx.newPage();
    await p.goto('http://127.0.0.1:' + port + '/'); await wait(800);
    await p.evaluate(() => (document.getElementById('recentStartBtn').offsetParent ? document.getElementById('recentStartBtn') : document.getElementById('recentBtn')).click()); await wait(300);
    await p.evaluate(() => document.querySelector('#recentList .recent-row .btn.primary').click()); await wait(800);
    const text = await p.evaluate(() => document.getElementById('toast').textContent);
    assert.ok(text.length > 0, 'a message shows at 390');
    // the room a long message gets: the line's message part holds a 200-character message, ellipsized at what is left
    const w = await p.evaluate(() => { const t = document.getElementById('toast'); t.textContent = 'x'.repeat(200); return { msg: t.getBoundingClientRect().width, keys: document.querySelector('.st-keys').getClientRects().length }; });
    assert.ok(w.msg >= 200, 'the message has at least 200px at 390: ' + JSON.stringify(w));
    assert.equal(w.keys, 0, 'no key hints at 390');
    await ctx.close();
  } finally {
    srv.kill();
  }
}));
