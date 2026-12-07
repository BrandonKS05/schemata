// What the empty drawing area and the error box say, and which action they offer (public/states.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const S = require('../public/states.js');

test('errorView: a missing or refused key says so and offers settings', () => {
  for (const m of ['401 invalid x-api-key', 'Add your Anthropic API key to read circuits.', 'ANTHROPIC_API_KEY is not set', '{"type":"authentication_error","message":"invalid x-api-key"}']) {
    assert.deepStrictEqual(S.errorView(m), { kind: 'key', heading: 'Check your API key', settings: true }, m);
  }
});

test('errorView: clear network failures say Anthropic can\'t be reached and offer settings', () => {
  for (const m of ['fetch failed: getaddrinfo ENOTFOUND api.anthropic.com', 'TypeError: Failed to fetch', 'connect ECONNREFUSED 127.0.0.1:443', 'read ECONNRESET', 'Connection error.', 'NetworkError when attempting to fetch resource.', 'socket hang up']) {
    assert.deepStrictEqual(S.errorView(m), { kind: 'net', heading: 'Can’t reach Anthropic', settings: true }, m);
  }
});

test('errorView: a local timeout is its own kind, with no settings', () => {
  assert.deepStrictEqual(S.errorView('The read timed out. Try again.'), { kind: 'timeout', heading: 'The read took too long', settings: false });
});

test('errorView: other errors, even ones that mention a network or a socket in passing, are plain', () => {
  for (const m of ['The model returned no circuit.', 'Could not parse the network list in the reply', 'The socket diagram had no parts', 'Image too large']) {
    assert.deepStrictEqual(S.errorView(m), { kind: 'other', heading: 'The read didn’t work', settings: false }, m);
  }
  assert.strictEqual(S.errorView(''), null);
  assert.strictEqual(S.errorView(null), null);
});

test('emptyFor: each state of the drawing area', () => {
  const base = { busy: false, circuit: false, live: true, noKey: false, canEdit: false };
  const e = (o) => S.emptyFor(Object.assign({}, base, o));
  assert.deepStrictEqual(e({ noKey: true }), { msg: 'Add your Anthropic API key to start reading circuits.', act: 'settings' });
  assert.deepStrictEqual(e({ busy: true }), { msg: 'Reading the drawing…' });
  assert.deepStrictEqual(e({ busy: true, noKey: true }), { msg: 'Reading the drawing…' });
  assert.deepStrictEqual(e({ circuit: true, canEdit: true }), { msg: 'Nothing to draw yet.', act: 'add' });
  assert.deepStrictEqual(e({ circuit: true, canEdit: false }), { msg: 'No parts found yet. Hold the drawn circuit in view.' });   // no dead "Add a part"
  assert.deepStrictEqual(e({}), { msg: 'Waiting for the first read. Hold a drawn circuit in view.' });
  assert.deepStrictEqual(e({ live: false }), { msg: 'Live reading is paused until the API key works.', act: 'settings' });
  // frozen, the sheet says what happened to this photo, never the live words (#436)
  assert.deepStrictEqual(e({ frozen: true, failed: true }), { msg: 'The read didn’t finish.', acts: ['retry'] });
  assert.deepStrictEqual(e({ frozen: true, circuit: true, canEdit: true, failed: true }), { msg: 'The read didn’t finish.', acts: ['retry'] });
  assert.deepStrictEqual(e({ frozen: true, emptyRead: true, canLive: true }), { msg: 'No parts found in this photo.', acts: ['retry', 'live'] });
  assert.deepStrictEqual(e({ frozen: true, emptyRead: true, canLive: false }), { msg: 'No parts found in this photo.', acts: ['retry'] });   // no camera, no Back to live
  assert.deepStrictEqual(e({ frozen: true, circuit: true, canEdit: true }), { msg: 'Nothing to draw yet.', act: 'add' });   // emptied by hand, or opened from Recent
  assert.deepStrictEqual(e({ frozen: true }), { msg: 'Nothing to draw yet.', act: 'add' });
  assert.deepStrictEqual(e({ frozen: true, busy: true, failed: true }), { msg: 'Reading the drawing…' });   // a retry under way
  for (const o of [{ frozen: true }, { frozen: true, failed: true }, { frozen: true, emptyRead: true }]) assert.doesNotMatch(e(o).msg, /Waiting for the first read|Hold a drawn circuit/);
});

test('the help as the banner shows it beside its Try again button does not end with "Try again." (#436); the source keeps it for places with no button', () => {
  for (const code of ['server_error', 'bad_json', 'timeout', 'rate_limited', 'network', 'bad_request', 'api_error', 'cut_off', 'refused']) {
    const v = S.errorView('x', code);
    if (v.retry !== false) assert.doesNotMatch(S.withoutRetry(v.help), /try again(?: in a moment)?\.?\s*$/i, code + ': ' + v.help);
  }
});

test('app.js draws these, and "Add a part" opens the editor before it focuses the picker', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(app, /States\.errorView\(msg\)/);
  assert.match(app, /States\.emptyFor\(\{[^}]*canEdit: state\.frozen \|\| !!state\.frames/);
  assert.match(app, /if \(a === 'add'\) \{ if \(!state\.frozen\) freeze\(\); if \(state\.frozen\) els\.addType\.focus\(\); \}/);
});

test('errorView: the server\'s 502 "could not reach" text is a network error that offers settings (#45)', () => {
  assert.deepStrictEqual(S.errorView('Could not reach the Anthropic API. Check the network and try again.'), { kind: 'net', heading: 'Can’t reach Anthropic', settings: true });
});

test('errorView: the 429 rate-limit text is the new kind "rate", with no settings (#45)', () => {
  const v = S.errorView('Rate limited by the Anthropic API. Wait a moment and try again.');
  assert.strictEqual(v.kind, 'rate');
  assert.match(v.heading, /busy/i);
  assert.strictEqual(v.settings, false);
});

test('errorView: the 529 Overloaded text is also kind "rate" (#45)', () => {
  const v = S.errorView('Anthropic API error (529): Overloaded');
  assert.strictEqual(v.kind, 'rate');
  assert.match(v.heading, /busy/i);
  assert.strictEqual(v.settings, false);
});

// metaLine (#113): the summary line. Same order and wording as renderMeta today:
// "N part(s) · M wire(s)", then " · read <readAgo>" if readAgo is non-empty, then " · editing" if frozen.
test('metaLine: singular and plural parts and wires', () => {
  assert.strictEqual(S.metaLine({ parts: 1, wires: 1 }), '1 part · 1 wire');
  assert.strictEqual(S.metaLine({ parts: 2, wires: 0 }), '2 parts · 0 wires');
  assert.strictEqual(S.metaLine({ parts: 0, wires: 2 }), '0 parts · 2 wires');
  assert.strictEqual(S.metaLine({ parts: 12, wires: 1 }), '12 parts · 1 wire');
});

test('metaLine: "read …" follows the counts when there is one', () => {
  assert.strictEqual(S.metaLine({ parts: 3, wires: 4, readAgo: '2 min ago' }), '3 parts · 4 wires · read 2 min ago');
  assert.strictEqual(S.metaLine({ parts: 1, wires: 1, readAgo: 'just now' }), '1 part · 1 wire · read just now');
});

test('metaLine: an empty or missing readAgo leaves no "read"', () => {
  assert.strictEqual(S.metaLine({ parts: 3, wires: 4, readAgo: '' }), '3 parts · 4 wires');
  assert.strictEqual(S.metaLine({ parts: 3, wires: 4 }), '3 parts · 4 wires');
});

test('metaLine: frozen adds " · editing" last', () => {
  assert.strictEqual(S.metaLine({ parts: 1, wires: 0, frozen: true }), '1 part · 0 wires · editing');
  assert.strictEqual(S.metaLine({ parts: 2, wires: 1, readAgo: '5 s ago', frozen: true }), '2 parts · 1 wire · read 5 s ago · editing');
  assert.strictEqual(S.metaLine({ parts: 2, wires: 1, frozen: false }), '2 parts · 1 wire');
});

test('metaLine: app.js renderMeta uses States.metaLine', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const i = app.indexOf('function renderMeta');
  assert.ok(/States\.metaLine\(/.test(app.slice(i, app.indexOf('function showError', i))));
});
