/* Schemata - the toast: one short message at a time in a role=status element (tests/toast.test.js).
   createToast(el, { setTimeout, clearTimeout, ms }) -> { show(msg) }. The timers are passed in, so tests can fake them.
   show(msg) clears the text, then sets it on the next tick: a repeat of the same message ("Nothing to undo" twice) is
   then a real change, and screen readers say it again. The toast hides `ms` after the last message (a new message
   cancels the hide that was pending). The message is only ever set as text, never as HTML.
   With { stay: true } (the status line, #318) it never hides: the message stays until the next one. */
(function (global) {
  'use strict';
  function createToast(el, opt) {
    opt = opt || {};
    var later = opt.setTimeout || global.setTimeout.bind(global), cancel = opt.clearTimeout || global.clearTimeout.bind(global);
    var ms = opt.ms > 0 ? opt.ms : 2400, setT = null, hideT = null;
    function show(msg) {
      if (setT !== null) cancel(setT);
      if (hideT !== null) { cancel(hideT); hideT = null; }
      el.textContent = '';
      setT = later(function () {
        setT = null;
        el.textContent = String(msg == null ? '' : msg);
        el.hidden = false;
        if (!opt.stay) hideT = later(function () { hideT = null; el.hidden = true; }, ms);
      }, 0);
    }
    return { show: show };
  }
  var api = { createToast: createToast };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Toast = api;
})(typeof window !== 'undefined' ? window : globalThis);
