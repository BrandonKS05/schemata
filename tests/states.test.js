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
