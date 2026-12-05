/* Schemata - a reply or read that the token limit cut off (#258; tests/cutoff.test.js). Since #245 the API sends what it had,
   as a success marked `truncated: true` with a `note`; this reads that, and app.js shows the note under what arrived.
   CutOff.read(body): the plain JSON body or the stream's `done` event -> { truncated, note }. Only `truncated: true` counts;
     the note is the server's, or a default sentence; anything else is { truncated: false, note: '' }.
   CutOff.fromStream(text): the same from a streamed reply's NDJSON text (its `done` line).
   CutOff.circuitNote(note, parts): "Cut off after N parts. Try a closer shot of a smaller part.", N from the server's note
     ("cut off after 3 parts") or else `parts`. */
(function (global) {
  'use strict';
  var NONE = function () { return { truncated: false, note: '' }; };
  var DEFAULT = 'The answer was cut off before it finished.';
  function read(body) {
    if (!body || typeof body !== 'object' || body.truncated !== true) return NONE();
    var note = typeof body.note === 'string' ? body.note.trim() : '';
    return { truncated: true, note: note || DEFAULT };
  }
  function fromStream(text) {
    var done = null;
    String(text == null ? '' : text).split('\n').forEach(function (line) {
      if (!line.trim()) return;
      var ev; try { ev = JSON.parse(line); } catch (e) { return; }
      if (ev && (ev.type === 'done' || ev.type === 'error')) done = ev;
    });
    return done && done.type === 'done' ? read(done) : NONE();
  }
  function circuitNote(note, parts) {
    var m = /cut off after (\d+) part/i.exec(typeof note === 'string' ? note : '');
    var n = m ? Number(m[1]) : Math.max(0, Math.floor(Number(parts) || 0));
    return 'Cut off after ' + n + ' part' + (n === 1 ? '' : 's') + '. Try a closer shot of a smaller part.';
  }
  var CutOff = { read: read, fromStream: fromStream, circuitNote: circuitNote };
  if (typeof module !== 'undefined' && module.exports) module.exports = CutOff;
  else global.CutOff = CutOff;
})(typeof window !== 'undefined' ? window : globalThis);
