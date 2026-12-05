/* Schemata - which action a keydown triggers, as a plain function so it can be tested (tests/shortcuts.test.js);
   public/app.js runs the action. Returns 'freeze' (Space: freeze, or retake when frozen), 'sim' (S), 'png' (⌘S),
   'svg' (⇧⌘S), 'pdf' (⌘P, desktop app only), 'recent' (⌘O), or null.
   e: a keydown (key, code, metaKey, ctrlKey, shiftKey, altKey, repeat, target).
   ctx: { settingsOpen, dialogOpen (the LaTeX or Recent dialog), setupOpen (the Desk View set-up), canExportPdf }.
   A held Space or S repeats keydowns: only the first one toggles. */
(function (global) {
  'use strict';
  function shortcutFor(e, ctx) {
    ctx = ctx || {};
    if (ctx.dialogOpen) return null;
    var tag = String((e.target && e.target.tagName) || '').toLowerCase();
    var typing = tag === 'input' || tag === 'select' || tag === 'textarea';
    if (e.key === ' ') return !e.repeat && !typing && tag !== 'button' && !ctx.settingsOpen && !ctx.setupOpen ? 'freeze' : null;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !ctx.settingsOpen) {
      if (e.code === 'KeyS') return e.shiftKey ? 'svg' : 'png';
      if (e.code === 'KeyP' && !e.shiftKey && ctx.canExportPdf) return 'pdf';
      if (e.code === 'KeyO' && !e.shiftKey) return 'recent';
    }
    if ((e.key === 's' || e.key === 'S') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && !typing && !ctx.settingsOpen && !ctx.setupOpen) return 'sim';
    return null;
  }
  var api = { shortcutFor: shortcutFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Shortcuts = api;
})(typeof window !== 'undefined' ? window : globalThis);
