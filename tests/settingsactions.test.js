// Settings save / remove / test failures (public/settingsactions.js, #227), driven with a stubbed window.schemata. No DOM.
// Assumed interface:
//   SettingsActions.plain(err) -> plain-words string. Strips Electron's "Error invoking remote method '...': " (and a following "Error: "),
//     turns EACCES/EPERM into a sentence about not being able to write the settings file, and fetch/network failures (fetch failed,
//     ENOTFOUND, ECONNREFUSED, ETIMEDOUT) into one about not reaching Anthropic. Any other message is kept, with the prefix stripped.
//     Never empty, never contains "Error invoking", "settings:" or a bare errno code.
//   SettingsActions.create({ api, show, render }) -> { save(patch), remove(), test(key, model) }; api has the methods of window.schemata
//     (saveSettings(patch), testKey(key, model)). Each action returns a promise that never rejects, resolving { ok: true, result } or
//     { ok: false, message }. On failure show(message) is called with the plain message (shown in a role=alert line inside the sheet);
//     on success show('') clears it. save and remove call render(settings) with the new settings on success only; remove is
//     api.saveSettings({ key: '' }); a failed remove leaves the key status alone (no render).
// Static: the sheet has a role="alert" line, and the toast is stacked above the sheet. Not covered (needs a browser): that the line is next to the buttons.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const SettingsActions = require('../public/settingsactions.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

const IPC = (m, ch = 'settings:testKey') => new Error(`Error invoking remote method '${ch}': Error: ${m}`);
const bare = (s) => !/Error invoking|settings:|\bEACCES\b|\bEPERM\b|\bENOTFOUND\b|\bECONN\w+|fetch failed/.test(s);

test('plain: the Electron prefix is stripped everywhere', () => {
  assert.equal(SettingsActions.plain(IPC('Something odd happened', 'settings:save')), 'Something odd happened');
  assert.equal(SettingsActions.plain(new Error('Something odd happened')), 'Something odd happened');
  assert.equal(SettingsActions.plain("Error invoking remote method 'settings:get': Error: nope"), 'nope');
});

test('plain: a failed test through the network reads as plain words', () => {
  const m = SettingsActions.plain(IPC('fetch failed'));
  assert.ok(/reach|connect|network|internet/i.test(m), m);
  assert.ok(bare(m), m);
});

test('plain: a failed save to disk reads as plain words', () => {
  const m = SettingsActions.plain(IPC("EACCES: permission denied, open '/Users/me/Library/Application Support/Schemata/config.json'", 'settings:save'));
  assert.ok(/permission|couldn.t (save|write)|can.t (save|write)/i.test(m), m);
  assert.ok(bare(m), m);
});

test('plain: nothing in gives a sentence out', () => {
  for (const e of [undefined, null, '', {}, new Error('')]) assert.ok(SettingsActions.plain(e).length > 3);
});

function harness(api) {
  const shown = [], rendered = [];
  const a = SettingsActions.create({ api, show: (m) => shown.push(m), render: (s) => rendered.push(s) });
  return { a, shown, rendered };
}

test('save failing shows a plain message and does not render or reject', async () => {
  const h = harness({ saveSettings: async () => { throw IPC('EACCES: permission denied, open x', 'settings:save'); } });
  const r = await h.a.save({ model: 'm' });
  assert.equal(r.ok, false);
  assert.equal(h.shown.length, 1);
  assert.ok(h.shown[0] && bare(h.shown[0]), h.shown[0]);
  assert.deepEqual(h.rendered, []);
});

test('remove failing is caught, shown plainly, and leaves the key status alone', async () => {
  let called = null;
  const h = harness({ saveSettings: async (p) => { called = p; throw IPC('disk is full', 'settings:save'); } });
  const r = await h.a.remove();
  assert.deepEqual(called, { key: '' });
  assert.equal(r.ok, false);
  assert.deepEqual(h.shown, ['disk is full']);
  assert.deepEqual(h.rendered, [], 'the key status is not re-rendered');
});

test('test failing shows plain words, with no IPC prefix', async () => {
  const h = harness({ testKey: async () => { throw IPC('fetch failed'); } });
  const r = await h.a.test('sk-ant-123', 'm');
  assert.equal(r.ok, false);
  assert.ok(h.shown[0] && bare(h.shown[0]), h.shown[0]);
});

test('a failure that is not an Error object (a string, an object with a message) is shown too', async () => {
  const h1 = harness({ saveSettings: async () => Promise.reject('plain string failure') });
  await h1.a.save({});
  assert.equal(h1.shown[0], 'plain string failure');
  const h2 = harness({ saveSettings: async () => Promise.reject({ message: 'object failure' }) });
  await h2.a.remove();
  assert.equal(h2.shown[0], 'object failure');
});

test('an api that throws synchronously is also caught', async () => {
  const h = harness({ saveSettings: () => { throw new Error('sync boom'); } });
  const r = await h.a.save({});
  assert.deepEqual([r.ok, h.shown[0]], [false, 'sync boom']);
});

test('success clears the message, and save and remove render the new settings', async () => {
  const st = { hasKey: false, keyHint: '' };
  const h = harness({ saveSettings: async () => st, testKey: async () => ({ ok: true }) });
  const r1 = await h.a.save({ model: 'm' });
  const r2 = await h.a.remove();
  const r3 = await h.a.test('k', 'm');
  assert.deepEqual([r1.ok, r2.ok, r3.ok], [true, true, true]);
  assert.deepEqual(h.rendered, [st, st]);
  assert.deepEqual(h.shown, ['', '', '']);
});

test('the sheet has a role=alert line, and toasts stack above the sheet', () => {
  const html = read('index.html'), css = read('style.css');
  const a = html.indexOf('id="setSave"');
  assert.ok(a > 0);
  const sheetStart = html.lastIndexOf('class="sheet', a);
  assert.ok(/role="alert"/.test(html.slice(sheetStart, html.indexOf('</div>\n    </div>', a) > 0 ? html.indexOf('</div>\n    </div>', a) : a + 2000)), 'a role=alert line inside the sheet');
  const z = (sel) => Number((new RegExp('(?:^|\\n)\\.' + sel + '\\s*\\{[^}]*z-index:\\s*(\\d+)').exec(css) || [])[1]);
  assert.ok(z('toast') > z('sheet'), `toast ${z('toast')} above sheet ${z('sheet')}`);
});

test('app.js builds the settings actions and no longer calls desktop.saveSettings({ key: \'\' }) without a catch', () => {
  const app = read('app.js');
  assert.ok(/SettingsActions\.create\(/.test(app));
  assert.ok(!/desktop\.saveSettings\(\{ key: '' \}\)\.then\([^\n]*\);\s*\n/.test(app) || /\.catch\(/.test(app.slice(app.indexOf("$('#setRemove').addEventListener"), app.indexOf("$('#setRemove').addEventListener") + 300)));
});
