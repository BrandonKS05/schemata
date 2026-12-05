// The error box keyed on the API's error code (#260, after #253). Pure, table-driven, plus static checks on app.js.
// Assumed: States.errorView(message, code) -> { kind, heading, help, settings, retry, code } for a known code: a heading and a
// one-line help per code; settings: offer Open settings; retry: offer Try again. With no code, or one it does not know, it is
// today's message match, unchanged ({ kind, heading, settings }, as tests/states.test.js pins). No help line holds a URL or
// markup: no_credit names the billing page in plain words.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../public/states.js');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

// code -> what the box must do; heading and help are matched loosely so the wording can be tuned
const TABLE = {
  bad_key:           { kind: 'key', heading: /API key/i, help: /settings/i, settings: true, retry: false },
  no_key:            { kind: 'key', heading: /API key/i, help: /settings/i, settings: true, retry: false },
  forbidden:         { heading: /permission|not available|can.t use/i, help: /model|account/i, settings: true, retry: false },
  model_not_found:   { heading: /model/i, help: /settings/i, settings: true, retry: false },
  request_too_large: { kind: 'image', heading: /too large|too big/i, help: /closer|smaller/i, settings: false, retry: false },
  image_too_large:   { kind: 'image', heading: /too large|too big/i, help: /closer|smaller/i, settings: false, retry: false },
  rate_limited:      { kind: 'rate', heading: /busy/i, help: /try again|moment|wait/i, settings: false, retry: true },
  overloaded:        { kind: 'rate', heading: /busy/i, help: /try again|moment|wait/i, settings: false, retry: true },
  no_credit:         { heading: /credit/i, help: /billing/i, settings: false, retry: false },
  timeout:           { kind: 'timeout', heading: /too long|timed out/i, help: /try again|closer|smaller/i, settings: false, retry: true },
  network:           { kind: 'net', heading: /reach/i, help: /connection|network|internet/i, settings: true, retry: true },
  bad_request:       { heading: /refused|didn.t work/i, help: /try/i, settings: false, retry: true },
  api_error:         { heading: /problem|didn.t work|Anthropic/i, help: /try again/i, settings: false, retry: true },
};

for (const [code, want] of Object.entries(TABLE)) {
  test(`errorView(${code})`, () => {
    // a message that would match nothing (or the wrong thing) on its own: the code decides
    const v = S.errorView('Claude is busy right now. Try again in a moment.', code);
    assert.ok(v, code);
    assert.equal(v.code, code);
    if (want.kind) assert.equal(v.kind, want.kind);
    assert.match(v.heading, want.heading);
    assert.match(v.help, want.help);
    assert.equal(v.settings, want.settings, 'settings');
    assert.equal(v.retry, want.retry, 'retry');
    assert.ok(!/https?:|www\.|<|>/.test(v.help), 'plain text: ' + v.help);
    assert.ok(v.help.length > 10 && v.help.length < 120 && !/\n/.test(v.help), 'one line: ' + v.help);
  });
}

test('the busy message no longer falls to "other" once it carries its code', () => {
  assert.equal(S.errorView('Claude is busy right now. Try again in a moment.').kind, 'other', 'by message alone it is unknown');
  assert.equal(S.errorView('Claude is busy right now. Try again in a moment.', 'overloaded').heading, S.errorView('', 'rate_limited').heading);
});

test('no code, or an unknown one: today\'s message match, unchanged', () => {
  for (const m of ['401 invalid x-api-key', 'fetch failed', 'The read timed out. Try again.', 'The model returned no circuit.']) {
    assert.deepEqual(S.errorView(m, undefined), S.errorView(m));
    assert.deepEqual(S.errorView(m, 'some_new_code'), S.errorView(m));
  }
  assert.equal(S.errorView('', undefined), null);
});

test('a code with no message still gives a box', () => {
  assert.equal(S.errorView('', 'overloaded').kind, 'rate');
  assert.equal(S.errorView(null, 'no_credit').retry, false);
});

test('app.js passes err.code to the box, shows the help, and hides Try again when it cannot help', () => {
  assert.ok(/showError\([^)]*\.code\)/.test(app), 'showError gets the code');
  assert.ok(/States\.errorView\(msg, code\)/.test(app));
  assert.ok(/err-help/.test(app) || /err-help/.test(fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')));
  assert.ok(/errRetry[^\n]*hidden[^\n]*retry/.test(app), 'Try again follows v.retry');
});
