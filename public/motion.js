/* Schemata - scrolling the page from code (#305). Every programmatic scroll goes through here, so smooth scrolling stops when the
   user has asked for less motion (System Settings > Accessibility > Display > Reduce motion), as the CSS animations already do.
   - scrollIntoView(el, opts, win): el.scrollIntoView(opts), { block: 'nearest' } unless opts says otherwise; a 'smooth' behavior
     becomes 'auto' under prefers-reduced-motion: reduce. win defaults to window. A missing element does nothing. */
(function (global) {
  'use strict';
  function reduced(win) {
    try { return !!(win && win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }
  function scrollIntoView(el, opts, win) {
    if (!el || typeof el.scrollIntoView !== 'function') return;
    var o = { block: 'nearest' }, k;
    for (k in (opts || {})) o[k] = opts[k];
    if (o.behavior === 'smooth' && reduced(win === undefined ? global : win)) o.behavior = 'auto';
    el.scrollIntoView(o);
  }
  var api = { scrollIntoView: scrollIntoView, reduced: reduced };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else global.Motion = api;
})(typeof window !== 'undefined' ? window : globalThis);
