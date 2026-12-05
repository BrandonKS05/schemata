/* Schemata - what the empty drawing area and the error box say, and which action they offer. Plain functions of the
   app's state and of an error message, so tests can pin them (tests/states.test.js); public/app.js draws the result. */
(function (global) {
  'use strict';
  // An error message -> { kind, heading, settings }. rate: Anthropic is busy (rate limit, overloaded); wait and retry. key: the API key was refused or is missing. net: Anthropic couldn't
  // be reached (only clear signs of that: DNS, refused or reset connections, a failed fetch). timeout: the read took
  // too long here, which says nothing about the network or the key. settings: offer Open settings (key or network).
  var KEY = /API key|ANTHROPIC_API_KEY|\b401\b|authentication_error|invalid x-api-key/i;
  var NET = /Could not reach the Anthropic API|fetch failed|Failed to fetch|NetworkError|^Connection error|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|socket hang up|getaddrinfo/i;
  var SLOW = /timed out|timeout/i;
  // rate: Anthropic is rate limiting this key (429) or overloaded (529): nothing to fix in settings, just wait.
  var RATE = /Rate limited|rate_limit_error|\b429\b|\b529\b|Overloaded|overloaded_error/i;
  var HEADINGS = { key: 'Check your API key', net: 'Can’t reach Anthropic', timeout: 'The read took too long', rate: 'Anthropic is busy', other: 'The read didn’t work' };
  function errorView(msg) {
    if (!msg) return null;
    var kind = KEY.test(msg) ? 'key' : RATE.test(msg) ? 'rate' : NET.test(msg) ? 'net' : SLOW.test(msg) ? 'timeout' : 'other';
    return { kind: kind, heading: HEADINGS[kind], settings: kind === 'key' || kind === 'net' };
  }
  // The empty drawing area -> { msg, act } (act: 'add', 'settings' or none). s: { busy, circuit, live, noKey, canEdit }.
  // canEdit: the drawing is frozen, or can be (a picture to freeze), so "Add a part" can open the editor.
  function emptyFor(s) {
    if (s.noKey && !s.circuit && !s.busy) return { msg: 'Add your Anthropic API key to start reading circuits.', act: 'settings' };
    if (s.busy) return { msg: 'Reading the drawing…' };
    if (s.circuit) return s.canEdit ? { msg: 'Nothing to draw yet.', act: 'add' } : { msg: 'No parts found yet. Hold the drawn circuit in view.' };
    if (s.live) return { msg: 'Waiting for the first read. Hold a drawn circuit in view.' };
    return { msg: 'Live reading is paused until the API key works.', act: 'settings' };   // only a refused key pauses it
  }
  // The line under the schematic: "1 part · 1 wire" or "2 parts · 0 wires", then " · read <readAgo>" when there is a
  // reading time, then " · editing" when the drawing is frozen. Plain text; the "to check" button is the page's own.
  function metaLine(m) {
    var n = m.parts || 0, w = m.wires || 0;
    return n + ' part' + (n === 1 ? '' : 's') + ' · ' + w + ' wire' + (w === 1 ? '' : 's') +
      (m.readAgo ? ' · read ' + m.readAgo : '') + (m.frozen ? ' · editing' : '');
  }
  // The Ask bar (#228): questions are about a photo, so with none (a drawing reopened from Recent) it stays where it is
  // but is off, with the reason beside it, instead of a Send that only answers with a toast.
  function askBar(s) {
    if (s && s.hasPhoto) return { hidden: false, disabled: false, reason: '' };
    return { hidden: false, disabled: true, reason: 'Questions are about a photo. Go back to live and freeze the page to ask.' };
  }
  var api = { errorView: errorView, emptyFor: emptyFor, metaLine: metaLine, askBar: askBar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.States = api;
})(typeof window !== 'undefined' ? window : globalThis);
