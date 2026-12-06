// Redesign phase 2, one command bar (#314; docs/design/spec.md §2 "Buttons" and "Command bar", §3, §4, §5 phase 2).
// Reads public/index.html, public/style.css and public/app.js; no DOM. Assumed:
// - the result card's .tools move into header.topbar, in the spec's order: the history group (.hist: Recent, Undo edits,
//   Start over, quiet), a hairline (.sep), Simulate, the Save PNG + Export split (.split), the "⋯" menu, Settings;
//   .result-h keeps only the title and meta (they move into the sheet in phase 3);
// - the editing screen (the bar and the result card) has one .btn.primary, Save PNG: Send is secondary, Refresh is quiet
//   and stays quiet when the notes are stale;
// - Simulate is a .toggle-btn with a .lamp, lit by aria-pressed="true" (accent fill, accent wash on the button);
// - the history buttons carry an icon, their label in .lbl-long and the same text as aria-label; below 1280px the label
//   hides; at 800px and less the group hides and a "⋯" menu (#moreMenu) offers the same three, each clicking the real button;
// - both menus share one helper in app.js (open, close, arrows, Home/End, Escape, Tab, a click elsewhere);
// - the bar's tools are hidden on the first (scan) screen, where the result card is hidden and #recentStartBtn shows;
// - the focus ring is the two-ring box-shadow of §1.4; the button sizes and fills follow §2.
// The rest (one primary visible, menu keys, the widths) is checked headless in the PR.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');

const header = /<header class="topbar">([\s\S]*?)<\/header>/.exec(html)[1];
const resultCard = /<section class="panel result" id="resultCard">([\s\S]*?)<\/section>/.exec(html)[1];
// #315 moved #title and #meta into the sheet's title strip; the result header is gone
const resultH = (/<div class="titleblock"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<div class="chat"/.exec(html) || [, ''])[1];   // #316: the ask bar follows the sheet
const tag = (src, id) => { const m = new RegExp('<(\\w+)[^>]*\\bid="' + id + '"[^>]*>').exec(src); return m ? m[0] : null; };
const cls = (t) => (/class="([^"]*)"/.exec(t || '') || [, ''])[1].split(/\s+/);
const rule = (sel) => { const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const m = new RegExp('(?:^|[\\n}])\\s*' + esc + '\\s*\\{([^}]*)\\}').exec(css); return m ? m[1] : null; };

test('the tools are in the command bar, in the spec order; the title and meta stay out of it', () => {
  const ids = ['recentBtn', 'undoBtn', 'clearBtn', 'simBtn', 'pngBtn', 'exportBtn', 'moreBtn', 'settingsBtn'];
  const at = ids.map((id) => header.indexOf('id="' + id + '"'));
  ids.forEach((id, i) => assert.ok(at[i] >= 0, id + ' is in header.topbar'));
  for (let i = 1; i < at.length; i++) assert.ok(at[i - 1] < at[i], `${ids[i - 1]} comes before ${ids[i]}`);
  for (const id of ids) assert.ok(!resultCard.includes('id="' + id + '"'), id + ' is no longer in the result card');
  assert.doesNotMatch(resultH, /class="tools"/);
  assert.match(resultH, /id="title"/); assert.match(resultH, /id="meta"/);
  const hist = /<span class="hist"[^>]*>([\s\S]*?)<\/span>\s*<span class="sep/.exec(header);
  assert.ok(hist, 'a .hist group, then a .sep hairline');
  for (const id of ['recentBtn', 'undoBtn', 'clearBtn']) assert.ok(hist[1].includes('id="' + id + '"'), id + ' in .hist');
});

test('one primary on the editing screen: Save PNG; Send secondary, Refresh quiet even when stale', () => {
  const editing = header + resultCard;
  const primaries = [...editing.matchAll(/<button[^>]*class="[^"]*\bprimary\b[^"]*"[^>]*>/g)].map((m) => (/id="([^"]+)"/.exec(m[0]) || [, '?'])[1]);
  assert.deepEqual(primaries, ['pngBtn']);
  assert.ok(!cls(tag(html, 'askBtn')).includes('primary'), 'Send is secondary');
  assert.ok(cls(tag(html, 'descRefresh')).includes('quiet'), 'Refresh is quiet');
  assert.doesNotMatch(app, /descRefresh\.classList\.toggle\('primary'/, 'a stale Refresh does not turn primary');
});

test('Save PNG and Export are one .split group: Save PNG primary, then the Export menu', () => {
  const m = /<span class="split"[^>]*>([\s\S]*?)<\/span>\s*<div class="menu" id="moreMenu"/.exec(header);
  assert.ok(m, 'a .split group before the ⋯ menu');
  const split = m[1];
  assert.ok(split.indexOf('id="pngBtn"') >= 0 && split.indexOf('id="pngBtn"') < split.indexOf('id="exportMenu"'), 'Save PNG, then the Export menu');
  assert.ok(cls(tag(split, 'pngBtn')).includes('primary'));
  assert.ok(!cls(tag(split, 'exportBtn')).includes('primary'));
  assert.match(tag(split, 'exportBtn'), /aria-haspopup="menu"/);
  assert.match(css, /\.split \.btn:first-child\s*\{[^}]*border-top-right-radius:\s*0/);
  assert.match(css, /\.split [^{]*\+[^{]*\{[^}]*border-top-left-radius:\s*0/);
});

test('Simulate is a lamp toggle: hollow off, accent when aria-pressed="true"', () => {
  const sim = tag(header, 'simBtn');
  assert.ok(cls(sim).includes('toggle-btn'));
  assert.match(sim, /aria-pressed="false"/);
  assert.match(/<button[^>]*id="simBtn"[^>]*>([\s\S]*?)<\/button>/.exec(header)[1], /<span class="lamp"/);
  const on = rule('.toggle-btn[aria-pressed="true"]');
  assert.ok(on, '.toggle-btn[aria-pressed="true"] rule');
  assert.match(on, /border-color:\s*var\(--accent\)/); assert.match(on, /color:\s*var\(--accent\)/); assert.match(on, /background:\s*var\(--accent-wash\)/);
  assert.match(css, /\[aria-pressed="true"\] \.lamp[^{]*\{[^}]*background:\s*var\(--accent\)/);
  const lamp = rule('.lamp');
  assert.ok(lamp); assert.match(lamp, /width:\s*8px/); assert.match(lamp, /border-radius:\s*var\(--r-pill\)/);
  assert.doesNotMatch(css, /#simBtn\[aria-pressed="true"\]\s*\{[^}]*background:\s*var\(--accent\)/, 'no longer a solid accent fill');
});

test('buttons per §2: 30px (26 small), 6px radius, secondary outline, quiet, primary', () => {
  const btn = rule('.btn');
  assert.match(btn, /height:\s*30px/); assert.match(btn, /border-radius:\s*var\(--r-btn\)/);
  assert.match(btn, /border:\s*1px solid var\(--rule-strong\)/); assert.match(btn, /background:\s*transparent/); assert.match(btn, /color:\s*var\(--ink\)/);
  assert.match(rule('.btn:hover') || '', /background:\s*var\(--raised\)/);
  assert.match(css, /\.btn\.small,\s*\.btn\.sm\s*\{[^}]*height:\s*26px/);
  const q = rule('.btn.quiet');
  assert.ok(q); assert.match(q, /border-color:\s*transparent/); assert.match(q, /color:\s*var\(--ink-2\)/);
  assert.match(rule('.btn.quiet:hover') || '', /background:\s*var\(--sunk\)/);
  assert.match(rule('.btn.quiet:disabled') || '', /opacity:\s*\.5/);
  assert.match(rule('.btn.primary') || '', /font-weight:\s*600/);
});

test('the history buttons: an icon, a label that hides below 1280px, and an aria-label', () => {
  for (const [id, label] of [['recentBtn', 'Recent'], ['undoBtn', 'Undo edits'], ['clearBtn', 'Start over']]) {
    const t = tag(header, id), inner = new RegExp('<button[^>]*id="' + id + '"[^>]*>([\\s\\S]*?)</button>').exec(header)[1];
    assert.ok(cls(t).includes('quiet'), id + ' is quiet');
    assert.match(t, new RegExp('aria-label="' + label + '"'), id + ' aria-label');
    assert.match(inner, /<svg[^>]*aria-hidden="true"/, id + ' has an icon');
    assert.match(inner, new RegExp('<span class="lbl-long">' + label + '</span>'), id + ' label');
  }
  assert.match(css, /@media \(max-width: 1279px\)\s*\{[^@]*\.topbar \.lbl-long\s*\{\s*display:\s*none/);
});

test('at 800px and less the history group becomes a "⋯" menu with the same three', () => {
  const more = tag(header, 'moreBtn');
  assert.match(more, /aria-haspopup="menu"/); assert.match(more, /aria-expanded="false"/); assert.match(more, /aria-controls="moreList"/); assert.match(more, /aria-label="More"/);
  const list = /<div class="menu-list" id="moreList" role="menu"[^>]*hidden>([\s\S]*?)<\/div>/.exec(header);
  assert.ok(list, '#moreList, a hidden role=menu list');
  const fors = [...list[1].matchAll(/<button class="menu-item" role="menuitem" data-for="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(fors, ['recentBtn', 'undoBtn', 'clearBtn']);
  assert.match(rule('#moreMenu') || '', /display:\s*none/);
  assert.match(css, /@media \(max-width: 800px\)\s*\{[^@]*\.topbar \.hist,\s*\.topbar \.sep\s*\{\s*display:\s*none/);
  assert.match(css, /@media \(max-width: 800px\)\s*\{[^@]*#moreMenu\s*\{\s*display:\s*inline-flex/);
  assert.match(app, /data-for/, 'app.js maps each item to its button');
  assert.match(app, /\.hidden = [^;]*\.hidden/, 'an item follows its button hidden');
  assert.match(app, /\.disabled = [^;]*\.disabled/, 'and disabled');
});

test('one menu helper wires Export and ⋯; a pick still returns focus to the menu button', () => {
  assert.match(app, /function wireMenu\(btn, list, rootSel/);
  assert.match(app, /wireMenu\(document\.getElementById\('exportBtn'\), document\.getElementById\('exportList'\), '#exportMenu'/);
  assert.match(app, /wireMenu\(document\.getElementById\('moreBtn'\), document\.getElementById\('moreList'\), '#moreMenu'/);
  const body = app.slice(app.indexOf('function wireMenu('), app.indexOf('function initExportMenu'));
  for (const k of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Tab', 'pointerdown']) assert.ok(body.includes(k), 'wireMenu handles ' + k);
  assert.match(body, /list\.addEventListener\('click'[^\n]*close\(true\)/);
});

test('the bar tools hide on the first screen, with the result card', () => {
  assert.match(header, /<div class="bar-tools" id="barTools">/);
  assert.match(app, /'barTools'/, 'els.barTools');
  const sp = app.slice(app.indexOf('function setPhase('), app.indexOf('function renderBadge'));
  assert.match(sp, /els\.barTools\.hidden = p === 'scan'/);
});

test('focus: the two-ring box-shadow of §1.4 on every control, and the menus are clickable in the drag strip', () => {
  const f = rule(':focus-visible');
  assert.match(f, /outline:\s*none/);
  assert.match(f, /box-shadow:\s*0 0 0 2px var\(--desk\),\s*0 0 0 4px var\(--accent\)/);
  assert.match(css, /\.topbar \.menu-list\s*\{[^}]*-webkit-app-region:\s*no-drag/);
});
