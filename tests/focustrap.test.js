'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

function load() {
  const m = require('../public/focustrap');
  return (m && m.nextFocus) || (globalThis.FocusTrap && globalThis.FocusTrap.nextFocus) || (globalThis.Focustrap && globalThis.Focustrap.nextFocus) || globalThis.nextFocus;
}

test('nextFocus: Tab moves to the next element', () => {
  const nextFocus = load();
  assert.equal(nextFocus(4, 0, false), 1);
  assert.equal(nextFocus(4, 1, false), 2);
  assert.equal(nextFocus(4, 2, false), 3);
});

test('nextFocus: Shift+Tab moves to the previous element', () => {
  const nextFocus = load();
  assert.equal(nextFocus(4, 3, true), 2);
  assert.equal(nextFocus(4, 1, true), 0);
});

test('nextFocus: Tab on the last element wraps to the first', () => {
  const nextFocus = load();
  assert.equal(nextFocus(4, 3, false), 0);
  assert.equal(nextFocus(1, 0, false), 0);
});

test('nextFocus: Shift+Tab on the first element wraps to the last', () => {
  const nextFocus = load();
  assert.equal(nextFocus(4, 0, true), 3);
  assert.equal(nextFocus(1, 0, true), 0);
});

test('settings sheet: role="dialog", aria-modal="true" and aria-labelledby naming an existing id', () => {
  const html = pub('index.html');
  const m = html.match(/<div\b[^>]*\bid="settingsSheet"[^>]*>/);
  assert.ok(m, 'the #settingsSheet element exists');
  const tag = m[0];
  assert.match(tag, /\brole="dialog"/);
  assert.match(tag, /\baria-modal="true"/);
  const lb = tag.match(/\baria-labelledby="([^"]+)"/);
  assert.ok(lb, 'aria-labelledby is set');
  for (const id of lb[1].trim().split(/\s+/)) {
    assert.match(html, new RegExp('\\bid="' + id + '"'), 'an element with id "' + id + '" exists');
  }
});

test('wiring: index.html loads focustrap.js before app.js, and app.js uses nextFocus', () => {
  const html = pub('index.html');
  const f = html.search(/<script[^>]+src="\/?focustrap\.js"/);
  const a = html.search(/<script[^>]+src="\/?app\.js"/);
  assert.ok(f >= 0, 'index.html loads focustrap.js');
  assert.ok(f < a, 'focustrap.js comes before app.js');
  assert.match(pub('app.js'), /nextFocus\s*\(/);
});
