/* Schemata - what an Anthropic API key looks like. One rule for the settings sheet (public/app.js) and the
   main process (electron/main.js, which refuses to save anything else), so the page never promises what
   saving won't do. A pasted key loses all its whitespace first: keys copied out of a wrapped email or PDF
   often carry a line break or a space in the middle. */
(function (global) {
  'use strict';
  var SHAPE = /^sk-ant-[A-Za-z0-9_-]{20,}$/;
  function clean(s) { return typeof s === 'string' ? s.replace(/\s+/g, '') : ''; }
  function ok(s) { return SHAPE.test(clean(s)); }
  var api = { SHAPE: SHAPE, clean: clean, ok: ok };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.KeyShape = api;
})(typeof window !== 'undefined' ? window : globalThis);
