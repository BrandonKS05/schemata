/* Schemata - what an Anthropic API key looks like. One rule for the settings sheet (public/app.js) and the
   main process (electron/main.js, which refuses to save anything else), so the page never promises what
   saving won't do. A pasted key loses all its whitespace first: keys copied out of a wrapped email or PDF
   often carry a line break or a space in the middle. */
(function (global) {
  'use strict';
  var SHAPE = /^sk-ant-[A-Za-z0-9_-]{20,}$/;
  function clean(s) { return typeof s === 'string' ? s.replace(/\s+/g, '') : ''; }
  function ok(s) { return SHAPE.test(clean(s)); }
  // What Save sends for the key field: { key } when it looks like a key; no key when it's empty, or when it doesn't
  // look like one (odd: the other settings still save, the key waits).
  function forSave(raw) { var k = clean(raw); return !k ? { odd: false } : ok(k) ? { key: k, odd: false } : { odd: true }; }
  // The main process, before it changes anything: the key to store ('' removes it), or an error for a bad shape,
  // so a key saved earlier is kept.
  function check(raw) {
    var k = clean(raw);
    if (k && !ok(k)) throw new Error('That does not look like an Anthropic API key (they start with sk-ant-).');
    return k;
  }
  var api = { SHAPE: SHAPE, clean: clean, ok: ok, forSave: forSave, check: check };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.KeyShape = api;
})(typeof window !== 'undefined' ? window : globalThis);
