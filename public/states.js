/* Schemata - what the empty drawing area and the error box say, and which action they offer. Plain functions of the
   app's state and of an error message, so tests can pin them (tests/states.test.js); public/app.js draws the result. */
(function (global) {
  'use strict';
  // An error message (no code) -> { kind, heading, settings }. rate: Anthropic is busy (rate limit, overloaded); wait and retry. key: the API key was refused or is missing. net: Anthropic couldn't
  // be reached (only clear signs of that: DNS, refused or reset connections, a failed fetch). timeout: the read took
  // too long here, which says nothing about the network or the key. settings: offer Open settings (key or network).
  var KEY = /API key|ANTHROPIC_API_KEY|\b401\b|authentication_error|invalid x-api-key/i;
  var NET = /Could not reach the Anthropic API|fetch failed|Failed to fetch|NetworkError|^Connection error|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|socket hang up|getaddrinfo/i;
  var SLOW = /timed out|timeout/i;
  // rate: Anthropic is rate limiting this key (429) or overloaded (529): nothing to fix in settings, just wait.
  var RATE = /Rate limited|rate_limit_error|\b429\b|\b529\b|Overloaded|overloaded_error/i;
  var HEADINGS = { key: 'Check your API key', net: 'Can’t reach Anthropic', timeout: 'The read took too long', rate: 'Anthropic is busy', other: 'The read didn’t work' };
  // The API's error code (#253) decides, when there is one (#260): a heading, one line of help (plain text, no links),
  // settings: offer Open settings, retry: offer Try again; detail: the server's message names a reason worth showing too (the
  // others are stock sentences the help says better). No code, or one not known here: the message match below.
  var CODES = {
    bad_key: { kind: 'key', heading: 'Check your API key', help: 'Anthropic didn’t accept the key. Paste a new one in Settings.', settings: true, retry: false },
    no_key: { kind: 'key', heading: 'Add your API key', help: 'Reading circuits needs an Anthropic API key. Add one in Settings.', settings: true, retry: false },
    forbidden: { kind: 'access', heading: 'No permission for this model', help: 'The account can’t use this model. Choose another one in Settings.', settings: true, retry: false },
    model_not_found: { kind: 'access', heading: 'Model not found', help: 'Check the model name in Settings.', settings: true, retry: false },
    request_too_large: { kind: 'image', heading: 'The picture is too large', help: 'Try a closer or smaller shot of the drawing.', settings: false, retry: false },
    image_too_large: { kind: 'image', heading: 'The picture is too large', help: 'Try a closer or smaller shot of the drawing.', settings: false, retry: false },
    rate_limited: { kind: 'rate', heading: 'Anthropic is busy', help: 'Wait a moment, then try again.', settings: false, retry: true },
    overloaded: { kind: 'rate', heading: 'Anthropic is busy', help: 'Wait a moment, then try again.', settings: false, retry: true },
    no_credit: { kind: 'credit', heading: 'Out of API credit', help: 'Add credit under Plans & Billing in the Anthropic Console.', settings: false, retry: false },
    timeout: { kind: 'timeout', heading: 'The read took too long', help: 'Try again, or with a closer shot of a smaller part.', settings: false, retry: true },
    network: { kind: 'net', heading: 'Can’t reach Anthropic', help: 'Check the internet connection, then try again.', settings: true, retry: true },
    bad_request: { kind: 'other', heading: 'The request was refused', help: 'Try again; if it keeps happening, try another shot.', settings: false, retry: true, detail: true },
    api_error: { kind: 'other', heading: 'Anthropic had a problem', help: 'It’s on Anthropic’s side. Try again in a moment.', settings: false, retry: true, detail: true },
    // the analyze endpoint's own codes (api/analyze.js), not the API's
    cut_off: { kind: 'cut', heading: 'Claude’s answer was cut off', help: 'Your drawing is unchanged. Try a closer shot or a shorter question.', settings: false, retry: true },
    refused: { kind: 'other', heading: 'Claude declined to read this', help: 'Try another shot of the drawing.', settings: false, retry: true, detail: true },
    bad_json: { kind: 'other', heading: 'Couldn’t read Claude’s answer', help: 'It came back garbled. Try again.', settings: false, retry: true },
    server_error: { kind: 'other', heading: 'Something went wrong in Schemata', help: 'An unexpected error on our side. Try again.', settings: false, retry: true },
  };
  function errorView(msg, code) {
    var known = typeof code === 'string' && Object.prototype.hasOwnProperty.call(CODES, code) ? CODES[code] : null;
    if (known) {
      var v = { code: code }; for (var k in known) v[k] = known[k];
      return v;
    }
    if (!msg) return null;
    var kind = KEY.test(msg) ? 'key' : RATE.test(msg) ? 'rate' : NET.test(msg) ? 'net' : SLOW.test(msg) ? 'timeout' : 'other';
    return { kind: kind, heading: HEADINGS[kind], settings: kind === 'key' || kind === 'net' };
  }
  // The empty drawing area -> { msg, act } (act: 'add', 'settings' or none), or { msg, acts } for a frozen photo's read
  // (acts: 'retry', 'live'). s: { busy, circuit, live, noKey, canEdit, frozen, failed, emptyRead, canLive }.
  // canEdit: the drawing is frozen, or can be (a picture to freeze), so "Add a part" can open the editor.
  // Frozen, the sheet says what happened to this photo, never the live "Waiting for the first read" (#436): failed: its
  // read did not finish; emptyRead: it finished with no parts; canLive: a camera has sent frames, so Back to live works.
  function emptyFor(s) {
    if (s.noKey && !s.circuit && !s.busy) return { msg: 'Add your Anthropic API key to start reading circuits.', act: 'settings' };
    if (s.busy) return { msg: 'Reading the drawing…' };
    if (s.frozen && s.failed) return { msg: 'The read didn’t finish.', acts: ['retry'] };
    if (s.frozen && s.emptyRead) return { msg: 'No parts found in this photo.', acts: s.canLive ? ['retry', 'live'] : ['retry'] };
    if (s.frozen) return { msg: 'Nothing to draw yet.', act: 'add' };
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
  // The banner's Try again button already says it (#436): a message or help that ends by asking to try again loses that
  // ending, whoever wrote it (a stock help, the server's own message, the app's timeout). "Wait a moment, then try again."
  // keeps "Wait a moment."; "Try again, or with a closer shot…" asks for more than the button does and stays.
  function withoutRetry(s) {
    return String(s == null ? '' : s)
      .replace(/,\s*then try again\.?\s*$/i, '.')
      .replace(/(^|[.!?…]\s+)try again(?: in a moment)?\.?\s*$/i, '$1')
      .trim();
  }
  var api = { errorView: errorView, emptyFor: emptyFor, metaLine: metaLine, askBar: askBar, withoutRetry: withoutRetry };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.States = api;
})(typeof window !== 'undefined' ? window : globalThis);
