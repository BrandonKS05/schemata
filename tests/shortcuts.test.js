// Which action a keydown triggers (public/shortcuts.js, #47). Event: { key, code, metaKey, ctrlKey, shiftKey, altKey,
// repeat, target: { tagName } }. ctx: { settingsOpen, dialogOpen, canExportPdf }.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { shortcutFor } = require('../public/shortcuts');

const ev = (o) => Object.assign({ key: '', code: '', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, repeat: false, target: { tagName: 'BODY' } }, o);
const SPACE = { key: ' ', code: 'Space' };
const S = { key: 's', code: 'KeyS' };
const ctx = (o) => Object.assign({ settingsOpen: false, dialogOpen: false, canExportPdf: false }, o);

test('Space freezes and S toggles the simulation', () => {
  assert.equal(shortcutFor(ev(SPACE), ctx()), 'freeze');
  assert.equal(shortcutFor(ev(S), ctx()), 'sim');
  assert.equal(shortcutFor(ev({ key: 'S', code: 'KeyS', shiftKey: true }), ctx()), 'sim');
});

test('a held key (repeat) does nothing for Space and S', () => {
  assert.equal(shortcutFor(ev(Object.assign({ repeat: true }, SPACE)), ctx()), null);
  assert.equal(shortcutFor(ev(Object.assign({ repeat: true }, S)), ctx()), null);
});

test('typing in an input, textarea or select does nothing', () => {
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT', 'input', 'textarea', 'select']) {
    assert.equal(shortcutFor(ev(Object.assign({ target: { tagName } }, SPACE)), ctx()), null, tagName);
    assert.equal(shortcutFor(ev(Object.assign({ target: { tagName } }, S)), ctx()), null, tagName);
  }
});

test('the settings sheet or a dialog being open does nothing', () => {
  for (const c of [ctx({ settingsOpen: true }), ctx({ dialogOpen: true })]) {
    assert.equal(shortcutFor(ev(SPACE), c), null);
    assert.equal(shortcutFor(ev(S), c), null);
  }
});

test('⌘S is the PNG and ⇧⌘S the SVG (Ctrl works too)', () => {
  assert.equal(shortcutFor(ev(Object.assign({ metaKey: true }, S)), ctx()), 'png');
  assert.equal(shortcutFor(ev(Object.assign({ ctrlKey: true }, S)), ctx()), 'png');
  assert.equal(shortcutFor(ev(Object.assign({ metaKey: true, shiftKey: true }, S)), ctx()), 'svg');
});

test('⌘P is the PDF only when the desktop app can export one', () => {
  const P = { key: 'p', code: 'KeyP', metaKey: true };
  assert.equal(shortcutFor(ev(P), ctx({ canExportPdf: true })), 'pdf');
  assert.equal(shortcutFor(ev(P), ctx({ canExportPdf: false })), null);
});

test('⌘O opens the recent drawings, but not over the settings sheet or a dialog', () => {
  const O = { key: 'o', code: 'KeyO', metaKey: true };
  assert.equal(shortcutFor(ev(O), ctx()), 'recent');
  assert.equal(shortcutFor(ev(O), ctx({ settingsOpen: true })), null);
  assert.equal(shortcutFor(ev(O), ctx({ dialogOpen: true })), null);
});

test('other keys do nothing', () => {
  assert.equal(shortcutFor(ev({ key: 'a', code: 'KeyA' }), ctx()), null);
  assert.equal(shortcutFor(ev({ key: 's', code: 'KeyS', altKey: true }), ctx()), null);
});
