/* Schemata - the file name of a download, from the drawing's title (tests/filename.test.js).
   fileSlug(title): lowercase letters and digits joined by "-", at most 48 characters, never starting or ending in "-".
   Accents fold to their base letter first ("Schéma" -> "schema"); a title with nothing usable gives "circuit". */
(function (global) {
  'use strict';
  function fileSlug(title) {
    var s = String(title == null ? '' : title).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    s = s.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');
    return s || 'circuit';
  }
  var api = { fileSlug: fileSlug };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Filename = api;
})(typeof window !== 'undefined' ? window : globalThis);
