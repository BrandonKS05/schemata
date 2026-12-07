/* Schemata - which edit action a keydown triggers on a frozen drawing (tests/editkeys.test.js); public/app.js runs it.
   Returns 'undo' (⌘Z / Ctrl+Z), 'redo' (⇧⌘Z, ⌘Y, Ctrl+Y), 'escape', and, with a part selected, 'delete' (Delete or
   Backspace), 'rotate' (R) or 'move:dx,dy' (Alt+arrows, one grid step of 2; #401); otherwise null. The plain arrows,
   like Tab, walk the parts on the drawing (public/app.js, partNavKey).
   e: a keydown (key, metaKey, ctrlKey, shiftKey, altKey, target).
   ctx: { frozen, hasSel, wiring, dialogOpen, settingsOpen, setupOpen }.
   Nothing fires when not frozen, while a dialog or sheet is open (its own keys win), while typing in a field, or for
   R or Delete with ⌘, Ctrl or Alt held, or the arrows with ⌘ or Ctrl: ⌘R reloads, ⌘⌫ and ⌘-arrows belong to the system.
   fieldKeyFor(e): in a part's Value, Id or Text field, 'commit' for Enter and 'cancel' for Escape, otherwise null;
   null too while an input method is composing (its Enter picks a word) or with ⌘, Ctrl or Alt held (#139). */
(function (global) {
  'use strict';
  var MOVES = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] };
  function editKeyFor(e, ctx) {
    ctx = ctx || {};
    if (!ctx.frozen || ctx.dialogOpen || ctx.settingsOpen || ctx.setupOpen) return null;
    var tag = String((e.target && e.target.tagName) || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return null;
    var k = e.key, cmd = !!(e.metaKey || e.ctrlKey);
    if (k === 'Escape') return 'escape';
    if (cmd && !e.altKey) {
      if (k === 'z' || k === 'Z') return e.shiftKey ? 'redo' : 'undo';
      if (k === 'y' || k === 'Y') return 'redo';
      return null;
    }
    if (cmd || !ctx.hasSel) return null;
    if (e.altKey) return MOVES[k] ? 'move:' + MOVES[k][0] + ',' + MOVES[k][1] : null;   // a nudge (#401)
    if (k === 'Delete' || k === 'Backspace') return 'delete';
    if (k === 'r' || k === 'R') return 'rotate';
    return null;
  }
  function fieldKeyFor(e) {
    if (!e || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return null;   // 229: Safari ends a composition with isComposing false (#219)
    if (e.key === 'Enter') return 'commit';
    if (e.key === 'Escape') return 'cancel';
    return null;
  }
  var api = { editKeyFor: editKeyFor, fieldKeyFor: fieldKeyFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.EditKeys = api;
})(typeof window !== 'undefined' ? window : globalThis);
