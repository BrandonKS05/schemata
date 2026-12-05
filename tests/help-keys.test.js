'use strict';

// The "Keyboard shortcuts" help (public/index.html, <details class="set-keys">) must list every key the app handles (#138).
// REQUIRED is the list kept here; a second test reads the key literals out of shortcuts.js and editkeys.js and fails when
// one of them has no row in REQUIRED (so a new key cannot be added without a help entry and a line here).

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const strip = (s) => s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// the help rows: [{ dt, dd }]
const helpRows = () => {
  const html = read('index.html');
  const start = html.indexOf('class="set-keys"');
  assert.ok(start > 0, 'the keyboard shortcuts <details class="set-keys"> is in index.html');
  const dl = /<dl>([\s\S]*?)<\/dl>/.exec(html.slice(start));
  assert.ok(dl, 'a <dl> of keys');
  const rows = [], re = /<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g;
  let m; while ((m = re.exec(dl[1]))) rows.push({ dt: strip(m[1]), dd: strip(m[2]) });
  return rows;
};

// name -> a row must exist whose key text matches `dt` (and whose description matches `dd`, when given)
const REQUIRED = {
  space: { dt: /Space/, dd: /freeze|live/i },
  sim: { dt: /^S$/, dd: /simulat/i },
  rotate: { dt: /^R$/, dd: /rotate/i },
  backspace: { dt: /⌫|Backspace/, dd: /delete/i },
  delete: { dt: /Delete|Del\b|⌦/, dd: /delete/i },
  arrows: { dt: /←.*↑.*→.*↓|Arrow/, dd: /nudge.*selected part|selected part.*nudge/i },
  undo: { dt: /⌘ ?Z/, dd: /undo/i },
  redo: { dt: /⇧|Y/, dd: /redo/i },
  escape: { dt: /Esc/, dd: /cancel|clear/i },
  savePng: { dt: /⌘ ?S/, dd: /PNG/i },
  savePdf: { dt: /⌘ ?P/, dd: /PDF/i },
  recent: { dt: /⌘ ?O/, dd: /recent/i },
  settings: { dt: /⌘ ?,/, dd: /settings/i },
  startScan: { dt: /Return/, dd: /scanning/i },
  tuning: { dt: /⌥ ?D/, dd: /tuning/i },
  // the keys #105 added, which the help left out
  prevNext: { dt: /\[.*\]|\].*\[/, dd: /previous.*next|next.*previous|before.*after|after.*before/i },
  enterPart: { dt: /Enter|Return/, dd: /part/i, not: /scanning/i },
  tabIn: { dt: /Tab/, dd: /drawing/i },
  homeEnd: { dt: /Home/, dd: /first|start|beginning|last|end/i },
  homeEndBoth: { dt: /End/ },
  // Return and Esc inside a part's Value, Id or Text field (#139)
  fieldKeys: { dt: /Return.*Esc.*field|Esc.*Return.*field/i, dd: /Value/i },
};
const hasRow = (rows, spec) => rows.some(r => spec.dt.test(r.dt) && (!spec.dd || spec.dd.test(r.dd)) && (!spec.not || !spec.not.test(r.dd)) && r.dd.length > 0);

test('the help lists every key it did before (guard)', () => {
  const rows = helpRows();
  for (const k of ['space', 'sim', 'rotate', 'backspace', 'undo', 'redo', 'escape', 'savePng', 'savePdf', 'recent', 'settings', 'startScan', 'tuning']) assert.ok(hasRow(rows, REQUIRED[k]), 'a row for ' + k);
  assert.ok(rows.length >= 13, '13 rows today: ' + rows.length);
  assert.ok(hasRow(rows, REQUIRED.fieldKeys), 'a row naming both Return and Esc in a field');
});

test('the help lists [ and ] for the previous and next part', () => {
  assert.ok(hasRow(helpRows(), REQUIRED.prevNext), JSON.stringify(helpRows().map(r => r.dt)));
});

test('the help lists Enter on a focused part, with a short description', () => {
  assert.ok(hasRow(helpRows(), REQUIRED.enterPart), JSON.stringify(helpRows().map(r => r.dt + ' = ' + r.dd)));
});

test('the help lists Tab into the drawing, and Home and End to move between parts', () => {
  const rows = helpRows();
  assert.ok(hasRow(rows, REQUIRED.tabIn), 'Tab');
  assert.ok(hasRow(rows, REQUIRED.homeEnd), 'Home');
  assert.ok(hasRow(rows, REQUIRED.homeEndBoth), 'End');
  assert.ok(rows.some(r => /Home/.test(r.dt + ' ' + r.dd) && /End/.test(r.dt + ' ' + r.dd)), 'Home and End are described together');
});

test('the help lists Delete as well as ⌫', () => {
  assert.ok(hasRow(helpRows(), REQUIRED.delete), JSON.stringify(helpRows().map(r => r.dt)));
});

test('the arrow line says it nudges the selected part', () => {
  assert.ok(hasRow(helpRows(), REQUIRED.arrows), JSON.stringify(helpRows().find(r => /←/.test(r.dt))));
});

test('every row has a key and a non-empty description', () => {
  for (const r of helpRows()) { assert.ok(r.dt.length > 0, 'a key'); assert.ok(r.dd.length >= 3, r.dt + ' has a description'); }
});

// every key literal the handlers look for has a row in REQUIRED above
const HANDLED = {
  ' ': 'space', s: 'sim', S: 'sim', KeyS: 'savePng', KeyP: 'savePdf', KeyO: 'recent',
  Enter: 'fieldKeys', Escape: 'escape', z: 'undo', Z: 'undo', y: 'redo', Y: 'redo', Delete: 'delete', Backspace: 'backspace', r: 'rotate', R: 'rotate',
  ArrowLeft: 'arrows', ArrowRight: 'arrows', ArrowUp: 'arrows', ArrowDown: 'arrows',
};
test('a key handled by shortcuts.js or editkeys.js has an entry in the help (and in this test\'s list)', () => {
  const rows = helpRows();
  const literals = new Set();
  for (const f of ['shortcuts.js', 'editkeys.js']) {
    const src = read(f);
    for (const m of src.matchAll(/(?:\bk|e\.key|e\.code)\s*===\s*'([^']*)'/g)) literals.add(m[1]);
    for (const m of src.matchAll(/\b(Arrow(?:Left|Right|Up|Down)):/g)) literals.add(m[1]);
  }
  assert.ok(literals.size >= 10, 'found the handled keys: ' + [...literals]);
  for (const lit of literals) {
    assert.ok(HANDLED[lit], `key ${JSON.stringify(lit)} is handled by the code but not in this test's HANDLED list: add a REQUIRED row for it`);
    assert.ok(hasRow(rows, REQUIRED[HANDLED[lit]]), `key ${JSON.stringify(lit)} (${HANDLED[lit]}) has no entry in the help`);
  }
});
