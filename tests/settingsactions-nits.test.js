// Follow-ups to #227 from #240's review. Pure helper plus static checks on app.js; no DOM.
// Assumed: SettingsActions.plain(err, action): action 'load' (reading the settings when the sheet opens) words a
// permission error as not being able to read the settings; save, remove and test keep "Couldn't save". The sheet's
// alert line is cleared and then set again on the next frame, so the same failure twice is announced twice.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const SettingsActions = require('../public/settingsactions.js');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const IPC = (m, ch) => new Error(`Error invoking remote method '${ch}': Error: ${m}`);

test('a failed load says the settings could not be read, not saved', () => {
  const m = SettingsActions.plain(IPC("EACCES: permission denied, open '/x/config.json'", 'settings:get'), 'load');
  assert.match(m, /read|open|load/i);
  assert.doesNotMatch(m, /save|write/i);
  assert.doesNotMatch(m, /EACCES|Error invoking/);
});

test('a failed save keeps the save wording, with or without an action', () => {
  const e = IPC('EPERM: operation not permitted', 'settings:save');
  assert.match(SettingsActions.plain(e), /save/i);
  assert.match(SettingsActions.plain(e, 'save'), /save/i);
});

test('a network failure reads the same whatever the action', () => {
  assert.equal(SettingsActions.plain(IPC('fetch failed', 'settings:get'), 'load'), SettingsActions.plain(IPC('fetch failed', 'settings:testKey')));
});

test('opening the sheet words its failure as a load', () => {
  const i = app.indexOf('desktop.getSettings()');
  assert.ok(i >= 0);
  assert.match(app.slice(i, i + 400), /SettingsActions\.plain\([^)]*'load'\)/);
});

test('the alert line is cleared, then set on the next frame, so a repeat is announced', () => {
  const i = app.indexOf('show: function (m)');
  assert.ok(i >= 0);
  const body = app.slice(i, app.indexOf('\n', app.indexOf('render: function', i)));
  assert.match(body, /textContent = ''/);
  assert.match(body, /requestAnimationFrame\(/);
});
