// Redesign phase 4, columns not cards (#316, which also fixes #302; docs/design/spec.md §3, §4, §5 phase 4).
// Reads public/index.html, public/style.css and public/app.js; no DOM. Assumed:
// - while editing (main.phase-locked) main is three columns on --desk: the rail (section.camera, 248px: the camera, then the
//   notes), the centre (#resultCard: edit bar, sheet, ask bar) and the instruments (aside#instruments, 320px: #inspector, then
//   #simPanel), divided by 1px --rule column rules; the .panel cards lose their background and border; main fills the window
//   under the bar and the rail and the instruments scroll by themselves;
// - with no live camera (state.frozen && !state.capture: a drawing from Recent, or the web) the viewfinder hides and the camera
//   is one row (main.no-cam): a lamp, the state, Back to live;
// - 1024 to 1279 (and down to 801): no rail, the camera is #camChip in the bar (thumbnail, lamp, state, Back to live, clicking
//   #retakeBtn); the instruments are 288px; #descBox moves to the foot of the instruments (one matchMedia listener; a move, not
//   a copy); at 800 and less everything stacks, the sheet is at least 56vw tall and the page scrolls;
// - on the web build (no Desk View) Back to live stays focusable but is aria-disabled with a click guard, and aria-describedby
//   points at the visible reason (#302; ceo: a disabled button can't be focused and its title is never announced);
// - the scan phase keeps the camera filling the window; the trace phase keeps camera | schematic; neither shows the
//   instruments.
// The measured criteria (borders with backgrounds, the 48px camera row, #paper in the first viewport at 640x400 and 900px,
// the chip at 1024x700, the stacked page at 800) are checked headless in the PR.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('public/index.html'), app = read('public/app.js');
const css = read('public/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (sel) => { const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const m = new RegExp('(?:^|[\\n}])\\s*' + esc + '\\s*\\{([^}]*)\\}').exec(css); return m ? m[1] : null; };
const media = (q) => { const i = css.indexOf('@media (' + q + ')'); assert.ok(i >= 0, '@media (' + q + ')'); let d = 0, j = css.indexOf('{', i); for (let k = j; k < css.length; k++) { if (css[k] === '{') d++; else if (css[k] === '}' && --d === 0) return css.slice(j + 1, k); } return ''; };
const mainHtml = /<main>([\s\S]*?)<\/main>/.exec(html)[1];

test('three columns in main: the rail, the centre, the instruments', () => {
  const at = ['<section class="panel camera"', '<section class="panel result" id="resultCard"', '<aside class="instruments" id="instruments"'].map((s) => mainHtml.indexOf(s));
  at.forEach((i, k) => assert.ok(i >= 0, ['rail', 'centre', 'instruments'][k]));
  assert.ok(at[0] < at[1] && at[1] < at[2], 'in that order');
  const inst = mainHtml.slice(at[2]);
  assert.ok(inst.indexOf('id="inspector"') >= 0 && inst.indexOf('id="inspector"') < inst.indexOf('id="simPanel"'), 'the inspector, then the sim table, in the instruments');
  const centre = mainHtml.slice(at[1], at[2]);
  for (const id of ['editbar', 'paper', 'chat', 'errorBox']) assert.ok(centre.includes('id="' + id + '"'), id + ' in the centre');
  const rail = mainHtml.slice(at[0], at[1]);
  assert.ok(rail.includes('id="descBox"'), 'the notes start in the rail');
  assert.ok(rail.indexOf('id="frozenControls"') < rail.indexOf('id="descBox"'), 'under the camera');
  assert.match(css, /--rail-w:\s*248px/); assert.match(css, /--inst-w:\s*320px/);
});

test('editing: the grid of §3, column rules, no cards, the window filled', () => {
  const l = rule('main.phase-locked');
  assert.ok(l, 'main.phase-locked rule');
  assert.match(l, /grid-template-columns:\s*var\(--rail-w\) minmax\(0,\s*1fr\) var\(--inst-w\)/);
  assert.match(l, /height:\s*calc\(100dvh - var\(--chrome-h\)/);
  const p = rule('.panel');
  assert.match(p, /background:\s*transparent/); assert.match(p, /border:\s*0/); assert.match(p, /border-radius:\s*0/);
  assert.match(css, /main\.phase-locked \.camera\s*\{[^}]*border-right:\s*1px solid var\(--rule\)/);
  assert.match(css, /main\.phase-locked \.instruments\s*\{[^}]*border-left:\s*1px solid var\(--rule\)/);
  assert.match(css, /main\.phase-locked > \*\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*auto/, 'each column scrolls by itself');
  assert.doesNotMatch(css, /@media \(max-width: 899px\)\s*\{\s*main\.phase-locked\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/, 'the old 900px stack (#302) is gone');
});

test('no live camera: the viewfinder hides and the camera is one row', () => {
  assert.match(app, /function renderCam\(\)/);
  const body = app.slice(app.indexOf('function renderCam('), app.indexOf('\n  }', app.indexOf('function renderCam(')));
  assert.match(body, /classList\.toggle\('no-cam', [^)]*state\.frozen && !state\.capture/);
  assert.match(css, /main\.no-cam \.viewfinder\s*\{\s*display:\s*none/);
  const fc = /<div class="controls" id="frozenControls"[^>]*>([\s\S]*?)<\/div>/.exec(html)[1];
  assert.match(fc, /<span class="lamp still"/); assert.match(fc, /id="camState"/); assert.match(fc, /id="retakeBtn"/);
  for (const f of ['function freeze(', 'function retake(', 'function openRecent(', 'function setPhase(']) {
    const i = app.indexOf(f), b = app.slice(i, app.indexOf('\n  function ', i + 10));
    assert.match(b, /renderCam\(\)/, f + ' calls renderCam');
  }
});

test('the camera chip in the bar: thumbnail, lamp, state, Back to live; it clicks #retakeBtn', () => {
  const header = /<header class="topbar">([\s\S]*?)<\/header>/.exec(html)[1];
  const chip = /<button class="cam-chip" id="camChip"[^>]*>([\s\S]*?)<\/button>/.exec(header);
  assert.ok(chip, '#camChip in the bar');
  assert.ok(header.indexOf('id="camChip"') > header.indexOf('class="brand"') && header.indexOf('id="camChip"') < header.indexOf('class="spacer"'), 'after the brand, before the gap');
  for (const re of [/class="thumb"/, /class="lamp still"/, /id="camChipState"/, /Back to live/]) assert.match(chip[1], re);
  assert.match(app, /els\.camChip\.addEventListener\('click', function \(\) \{ els\.retakeBtn\.click\(\); \}\)/);
  assert.match(rule('.cam-chip') || '', /display:\s*none/);
});

test('1024 to 1279: no rail, the chip, 288px instruments, the notes at the foot of the instruments', () => {
  const m = media('max-width: 1279px');
  assert.match(m, /--inst-w:\s*288px/);
  assert.match(m, /main\.phase-locked\s*\{\s*grid-template-columns:\s*0 minmax\(0,\s*1fr\) var\(--inst-w\)/);
  assert.match(m, /main\.phase-locked \.camera\s*\{\s*display:\s*none/);
  assert.match(m, /main\.phase-locked ~ \* \.cam-chip|body:has\(main\.phase-locked\) \.cam-chip|\.topbar \.cam-chip:not\(\[hidden\]\)\s*\{\s*display:\s*inline-flex/);
  assert.match(app, /matchMedia\('\(max-width: 1279px\)'\)/);
  assert.match(app, /function placeNotes\(narrow, lastFocus\)/);
});

// placeNotes(), run from app.js's source on a stand-in DOM: a move, not a copy, so the ids and listeners survive a round
// trip, and focus inside the notes comes back after the move (ceo)
function placeNotesWith(env) {
  const i = app.indexOf('function placeNotes('); assert.ok(i >= 0);
  let d = 0, j = app.indexOf('{', i), k = j;
  for (; k < app.length; k++) { if (app[k] === '{') d++; else if (app[k] === '}' && --d === 0) break; }
  return new Function('els', 'document', app.slice(i, k + 1) + '\nreturn placeNotes;')(env.els, env.document);
}
function fakeDom() {
  const document = { activeElement: null };
  const node = (name) => ({ name, parentNode: null, kids: [], listeners: { click: [function () {}] }, id: name,
    appendChild(c) { if (c.parentNode) c.parentNode.kids.splice(c.parentNode.kids.indexOf(c), 1); c.parentNode = this; this.kids.push(c); if (document.activeElement && c.contains(document.activeElement)) document.activeElement = null; return c; },
    contains(x) { return x === this || this.kids.some((c) => c.contains(x)); }, focus() { document.activeElement = this; } });
  const rail = node('rail'), instruments = node('instruments'), descBox = node('descBox'), refresh = node('descRefresh');
  rail.appendChild(descBox); descBox.appendChild(refresh);
  return { document, els: { rail, instruments, descBox }, refresh };
}

test('the notes move on a resize round trip: same node, same ids and listeners, focus kept', () => {
  const env = fakeDom(), place = placeNotesWith(env), box = env.els.descBox, ls = box.listeners;
  env.refresh.focus();
  place(true);
  assert.equal(box.parentNode, env.els.instruments); assert.equal(env.document.activeElement, env.refresh, 'focus restored after the move');
  place(false);
  assert.equal(box.parentNode, env.els.rail); assert.equal(env.els.descBox, box); assert.equal(box.id, 'descBox'); assert.equal(box.listeners, ls);
  assert.equal(env.document.activeElement, env.refresh);
  assert.equal(env.els.rail.kids.filter((c) => c.id === 'descBox').length + env.els.instruments.kids.filter((c) => c.id === 'descBox').length, 1, 'one copy');
  place(false); assert.equal(box.parentNode, env.els.rail, 'idempotent');
});

test('round 1: the field was blurred before the move (the rail hid first): the last focused one comes back, unless focus went elsewhere', () => {
  const env = fakeDom(), place = placeNotesWith(env), body = { name: 'body' };
  env.document.body = body;
  env.refresh.focus(); env.document.activeElement = body;   // CSS hid the rail: the browser blurred the field
  place(true, env.refresh);
  assert.equal(env.els.descBox.parentNode, env.els.instruments);
  assert.equal(env.document.activeElement, env.refresh, 'restored from lastFocus');
  const other = { name: 'askInput' };
  env.document.activeElement = other;   // the user is typing in another field
  place(false, env.refresh);
  assert.equal(env.document.activeElement, other, 'focus elsewhere is left alone');
  env.document.activeElement = body;
  place(true, null);
  assert.equal(env.document.activeElement, body, 'nothing to restore');
});

test('round 1: the change listener passes the last element focused in the notes', () => {
  assert.match(app, /els\.descBox\.addEventListener\('focusin', function \(e\) \{ notesFocus = e\.target; \}\)/);
  assert.match(app, /narrowMq\.addEventListener\('change', function \(e\) \{ placeNotes\(e\.matches, notesFocus\); \}\)/);
});

test('round 1: the camera state ends in an ellipsis, not a clip, with the whole text in title', () => {
  assert.match(css, /#camState\s*\{[^}]*min-width:\s*0;[^}]*white-space:\s*nowrap;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis/);
  assert.match(app, /els\.camState\.title = els\.camState\.textContent/);
});

test('800 and less: one column, the sheet at least 56vw, the page scrolls', () => {
  const m = media('max-width: 800px');
  assert.match(m, /main\.phase-locked\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(m, /main\.phase-locked\s*\{[^}]*height:\s*auto/);
  assert.match(m, /main\.phase-locked > \*\s*\{[^}]*overflow:\s*visible/);
  assert.match(m, /\.paper-wrap\s*\{[^}]*min-height:\s*56vw/);
});

test('web build: Back to live is focusable, aria-disabled, says why, and a click does nothing (#302)', () => {
  const i = app.indexOf('function renderCam('), b = app.slice(i, app.indexOf('\n  }', i));
  for (const el of ['retakeBtn', 'camChip']) {
    assert.match(b, new RegExp("els\\." + el + "\\.setAttribute\\('aria-disabled', noLive \\? 'true' : 'false'\\)"), el + ' aria-disabled');
    assert.doesNotMatch(app, new RegExp('els\\.' + el + '\\.disabled = '), el + ' never the disabled attribute');
  }
  assert.match(b, /noLive = !deskView\(\)/);
  assert.match(html, /<span class="cam-why" id="camWhy"[^>]*>Live camera needs the desktop app<\/span>/);   // one line in the 248px rail; the title has the full sentence
  assert.match(b, /setAttribute\('aria-describedby', 'camWhy'\)/);
  // the guard is on the click (openRecent still calls retake() to drop a frozen photo): an aria-disabled button does nothing
  assert.match(app, /els\.retakeBtn\.addEventListener\('click', function \(\) \{ if \(els\.retakeBtn\.getAttribute\('aria-disabled'\) === 'true'\) return; retake\(\); \}\)/);
  assert.doesNotMatch(app, /els\.retakeBtn\.addEventListener\('click', retake\)/);
});

test('the scan phase still fills the window; neither scan nor trace shows the instruments', () => {
  assert.match(rule('main.phase-scan') || '', /grid-template-columns:\s*minmax\(0,\s*1fr\) 0 0/);
  assert.match(css, /main\.phase-scan \.instruments,\s*main\.phase-trace \.instruments\s*\{\s*display:\s*none/);
  assert.match(rule('main.phase-trace') || '', /grid-template-columns:\s*minmax\(0,\s*38fr\) minmax\(0,\s*62fr\);/, 'two tracks: no empty gutter (round 1)');
});
