// Which edit action a keydown triggers (public/editkeys.js, #91). Event as in tests/shortcuts.test.js.
// ctx: { frozen, hasSel, wiring, dialogOpen, settingsOpen, setupOpen }.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { editKeyFor } = require('../public/editkeys');

const ev = (o) => Object.assign({ key: '', code: '', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, repeat: false, target: { tagName: 'BODY' } }, o);
const ctx = (o) => Object.assign({ frozen: true, hasSel: true, wiring: false, dialogOpen: false, settingsOpen: false, setupOpen: false }, o);
const key = (k, o) => ev(Object.assign({ key: k }, o));

test('Ctrl/⌘+Z undoes, ⇧ redoes, Ctrl/⌘+Y redoes', () => {
  assert.equal(editKeyFor(key('z', { ctrlKey: true }), ctx()), 'undo');
  assert.equal(editKeyFor(key('z', { metaKey: true }), ctx()), 'undo');
  assert.equal(editKeyFor(key('Z', { metaKey: true, shiftKey: true }), ctx()), 'redo');
  assert.equal(editKeyFor(key('y', { ctrlKey: true }), ctx()), 'redo');
  assert.equal(editKeyFor(key('y', { metaKey: true }), ctx()), 'redo');
  assert.equal(editKeyFor(key('z', { ctrlKey: true }), ctx({ hasSel: false })), 'undo');
});

test('Delete and Backspace delete the selected part', () => {
  assert.equal(editKeyFor(key('Delete'), ctx()), 'delete');
  assert.equal(editKeyFor(key('Backspace'), ctx()), 'delete');
  assert.equal(editKeyFor(key('Delete'), ctx({ hasSel: false })), null);
});

test('R and r rotate the selected part', () => {
  assert.equal(editKeyFor(key('r'), ctx()), 'rotate');
  assert.equal(editKeyFor(key('R', { shiftKey: true }), ctx()), 'rotate');
  assert.equal(editKeyFor(key('r'), ctx({ hasSel: false })), null);
});

test('the arrows move the selected part by 2', () => {
  // #401: Alt+arrows nudge one grid step; the plain arrows walk the parts (app.js), so they are not an edit
  assert.equal(editKeyFor(key('ArrowLeft', { altKey: true }), ctx()), 'move:-2,0');
  assert.equal(editKeyFor(key('ArrowRight', { altKey: true }), ctx()), 'move:2,0');
  assert.equal(editKeyFor(key('ArrowUp', { altKey: true }), ctx()), 'move:0,-2');
  assert.equal(editKeyFor(key('ArrowDown', { altKey: true }), ctx()), 'move:0,2');
  assert.equal(editKeyFor(key('ArrowLeft', { altKey: true }), ctx({ hasSel: false })), null);
  for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) assert.equal(editKeyFor(key(k), ctx()), null, k + ' alone walks, it does not move');
  for (const mod of ['metaKey', 'ctrlKey']) assert.equal(editKeyFor(key('ArrowLeft', { [mod]: true, altKey: true }), ctx()), null, mod + '+Alt+arrow is the system\'s');
});

test('Escape is escape, with or without a selection or a wire in progress', () => {
  assert.equal(editKeyFor(key('Escape'), ctx()), 'escape');
  assert.equal(editKeyFor(key('Escape'), ctx({ hasSel: false })), 'escape');
  assert.equal(editKeyFor(key('Escape'), ctx({ wiring: true })), 'escape');
});

test('nothing fires outside edit mode (not frozen)', () => {
  for (const e of [key('z', { ctrlKey: true }), key('Delete'), key('r'), key('ArrowUp'), key('Escape')]) {
    assert.equal(editKeyFor(e, ctx({ frozen: false })), null, e.key);
  }
});

test('nothing fires while a dialog, the settings sheet or the setup sheet is open', () => {
  const evs = [key('z', { ctrlKey: true }), key('y', { ctrlKey: true }), key('Delete'), key('Backspace'), key('r'),
    key('ArrowLeft'), key('Escape')];
  for (const c of [ctx({ dialogOpen: true }), ctx({ settingsOpen: true }), ctx({ setupOpen: true })]) {
    for (const e of evs) assert.equal(editKeyFor(e, c), null, e.key + ' ' + JSON.stringify(c));
  }
});

test('typing in an input, textarea or select does nothing', () => {
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT', 'input', 'textarea', 'select']) {
    for (const e of [key('z', { ctrlKey: true }), key('Backspace'), key('r'), key('ArrowLeft'), key('Escape')]) {
      assert.equal(editKeyFor(Object.assign({}, e, { target: { tagName } }), ctx()), null, tagName + ' ' + e.key);
    }
  }
});

test('a plain-letter key with ⌘, Ctrl or Alt held does nothing (⌘R must not rotate)', () => {
  for (const mod of ['metaKey', 'ctrlKey', 'altKey']) {
    assert.equal(editKeyFor(key('r', { [mod]: true }), ctx()), null, mod);
    assert.equal(editKeyFor(key('R', { [mod]: true, shiftKey: true }), ctx()), null, mod);
  }
});

test('Z and Y without ⌘/Ctrl do nothing', () => {
  assert.equal(editKeyFor(key('z'), ctx()), null);
  assert.equal(editKeyFor(key('y'), ctx()), null);
});

test('other keys do nothing', () => {
  assert.equal(editKeyFor(key('a'), ctx()), null);
  assert.equal(editKeyFor(key('Enter'), ctx()), null);
});

test('wiring: app.js uses editKeyFor and index.html loads editkeys.js before app.js', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(app, /editKeyFor/);
  const a = html.indexOf('/editkeys.js'), b = html.indexOf('/app.js');
  assert.ok(a !== -1 && a < b, 'editkeys.js before app.js');
});

// ---- Enter and Escape in a part field (#139) ----
// EditKeys.fieldKeyFor(e): 'commit' for Enter, 'cancel' for Escape, null otherwise; null while composing (an IME) or with Cmd/Ctrl/Alt held.
const fieldKeyFor = (...a) => { const f = require('../public/editkeys').fieldKeyFor; assert.equal(typeof f, 'function', 'EditKeys.fieldKeyFor is exported'); return f(...a); };

test('fieldKeyFor: Enter commits, Escape cancels, anything else is null', () => {
  assert.equal(fieldKeyFor(key('Enter', { target: { tagName: 'INPUT' } })), 'commit');
  assert.equal(fieldKeyFor(key('Escape', { target: { tagName: 'INPUT' } })), 'cancel');
  for (const k of ['a', 'r', 'Delete', 'Backspace', 'Tab', ' ', 'ArrowLeft', 'Shift', 'Process', '4', 'Return']) assert.equal(fieldKeyFor(key(k)), null, k);
});

test('fieldKeyFor: nothing while an input method is composing (isComposing)', () => {
  assert.equal(fieldKeyFor(key('Enter', { isComposing: true })), null);
  assert.equal(fieldKeyFor(key('Escape', { isComposing: true })), null);
});

test('fieldKeyFor: nothing with Cmd, Ctrl or Alt held', () => {
  for (const mod of ['metaKey', 'ctrlKey', 'altKey']) {
    assert.equal(fieldKeyFor(key('Enter', { [mod]: true })), null, mod + ' Enter');
    assert.equal(fieldKeyFor(key('Escape', { [mod]: true })), null, mod + ' Escape');
  }
});

test('fieldKeyFor: it does not care where the key is pressed', () => {
  assert.equal(fieldKeyFor(key('Enter', { target: { tagName: 'TEXTAREA' } })), 'commit');
  assert.equal(fieldKeyFor(key('Enter', { target: undefined })), 'commit');
  assert.equal(fieldKeyFor(key('Escape', { target: { tagName: 'SELECT' } })), 'cancel');
});

test('edit keys are unchanged (guard): Enter is still not an edit key, and typing in a field still blocks them', () => {
  assert.equal(editKeyFor(key('Enter'), ctx()), null);
  assert.equal(editKeyFor(key('r', { target: { tagName: 'INPUT' } }), ctx()), null);
  assert.equal(editKeyFor(key('Delete', { target: { tagName: 'INPUT' } }), ctx()), null);
  assert.equal(editKeyFor(key('Escape'), ctx()), 'escape');
});

test('app.js uses fieldKeyFor for the Value, Id and Text fields', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(src, /fieldKeyFor/);
});

// ---- Safari's IME Enter (#219) ----
test('fieldKeyFor: an Enter or Escape that ends an IME composition (keyCode 229, isComposing false, as Safari sends it) does nothing', () => {
  assert.equal(fieldKeyFor(key('Enter', { keyCode: 229, isComposing: false })), null);
  assert.equal(fieldKeyFor(key('Escape', { keyCode: 229, isComposing: false })), null);
  assert.equal(fieldKeyFor(key('Enter', { keyCode: 13 })), 'commit', 'a plain Enter still commits');
  assert.equal(fieldKeyFor(key('Escape', { keyCode: 27 })), 'cancel', 'a plain Escape still cancels');
});
