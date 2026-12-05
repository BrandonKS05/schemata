/* Schemata - what the Settings sheet's Save, Remove key and Test key do when they fail (#227; tests/settingsactions.test.js).
   SettingsActions.plain(err, action): the failure in plain words (action 'load': reading the settings, not saving). Electron's "Error invoking remote method '<channel>': Error: "
     prefix goes; a file-permission error (EACCES, EPERM, EROFS) says the settings file couldn't be written; a network
     failure (fetch failed, ENOTFOUND, ECONNREFUSED, ...) says Anthropic couldn't be reached; anything else is kept as it
     is. Never empty.
   SettingsActions.create({ api, show, render }) -> { save(patch), remove(), test(key, model) }
     api: window.schemata (saveSettings(patch), testKey(key, model)). Each action's promise never rejects: it resolves
     { ok: true, result } or { ok: false, message }. A failure calls show(message), the line inside the sheet; a success
     calls show('') to clear it. save and remove call render(settings) with the new settings, on success only, so a
     failed Remove leaves the key status as it was. remove is saveSettings({ key: '' }).
   No DOM. */
(function (global) {
  'use strict';
  var IPC = /^Error invoking remote method '[^']*':\s*/;
  function messageOf(err) {
    if (err == null) return '';
    if (typeof err === 'string') return err;
    if (typeof err.message === 'string') return err.message;
    return '';
  }
  // action: 'load' when the settings were being read (the sheet opening); otherwise a save, remove or test.
  function plain(err, action) {
    var m = messageOf(err).trim().replace(IPC, '').replace(/^(Error:\s*)+/, '').trim();
    if (action === 'load' && /\b(EACCES|EPERM|EROFS)\b/.test(m)) return 'Couldn’t read your settings. Schemata doesn’t have permission to open its settings file.';
    if (/\b(EACCES|EPERM|EROFS)\b/.test(m)) return 'Couldn’t save your settings. Schemata doesn’t have permission to write its settings file.';
    if (/\bENOSPC\b/.test(m)) return 'Couldn’t save your settings. The disk is full.';
    if (/fetch failed|\bENOTFOUND\b|\bECONN\w+|\bETIMEDOUT\b|\bEAI_AGAIN\b|\bENETUNREACH\b|network/i.test(m)) return 'Couldn’t reach Anthropic. Check the internet connection and try again.';
    return m || 'Something went wrong. Please try again.';
  }
  function create(o) {
    o = o || {};
    var api = o.api || {}, show = o.show || function () {}, render = o.render || function () {};
    function run(call, onOk) {
      return new Promise(function (resolve) { resolve(call()); }).then(function (result) {
        show(''); if (onOk) onOk(result);
        return { ok: true, result: result };
      }, function (err) {
        var message = plain(err); show(message);
        return { ok: false, message: message };
      });
    }
    return {
      save: function (patch) { return run(function () { return api.saveSettings(patch); }, render); },
      remove: function () { return run(function () { return api.saveSettings({ key: '' }); }, render); },
      test: function (key, model) { return run(function () { return api.testKey(key, model); }); },
    };
  }
  var SettingsActions = { plain: plain, create: create };
  if (typeof module !== 'undefined' && module.exports) module.exports = SettingsActions;
  else global.SettingsActions = SettingsActions;
})(typeof window !== 'undefined' ? window : globalThis);
