/* Schemata - keeping Tab inside an open dialog-like sheet (tests/focustrap.test.js).
   nextFocus(count, index, shift): the index of the element Tab (or Shift+Tab, shift true) moves to among `count`
   focusable elements, wrapping round at both ends. An index outside the list (focus not in the sheet) goes to the
   first, or with Shift to the last; no focusable elements gives -1. */
(function (global) {
  'use strict';
  function nextFocus(count, index, shift) {
    if (!(count > 0)) return -1;
    if (!(index >= 0 && index < count)) return shift ? count - 1 : 0;
    return shift ? (index - 1 + count) % count : (index + 1) % count;
  }
  var api = { nextFocus: nextFocus };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.FocusTrap = api;
})(typeof window !== 'undefined' ? window : globalThis);
