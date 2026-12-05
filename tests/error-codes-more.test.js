// Follow-up to #260 (review of #282): the four codes the analyze endpoint sends besides the API's own (api/analyze.js):
// cut_off, refused, bad_json and server_error get their own heading and help instead of the generic "The read didn't work".
// Same shape as tests/error-codes.test.js: { code, kind, heading, help, settings, retry, detail? }.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const S = require('../public/states.js');

const TABLE = {
  cut_off:      { heading: /cut off/i, help: /closer|shorter|smaller/i, unchanged: true, retry: true },
  refused:      { heading: /declined|wouldn.t|won.t/i, help: /shot|photo|drawing/i, retry: true, detail: true },
  bad_json:     { heading: /couldn.t read|garbled|didn.t make sense|unreadable/i, help: /try again/i, retry: true },
  server_error: { heading: /Schemata|server|went wrong/i, help: /try again/i, retry: true },
};

for (const [code, want] of Object.entries(TABLE)) {
  test(`errorView(${code}) has its own heading, not the generic one`, () => {
    const v = S.errorView('Some message.', code);
    assert.equal(v.code, code);
    assert.match(v.heading, want.heading);
    assert.notEqual(v.heading, S.errorView('Some message.').heading);
    assert.match(v.help, want.help);
    if (want.unchanged) assert.match(v.help, /unchanged|kept|as it was/i);
    assert.equal(v.settings, false);
    assert.equal(v.retry, want.retry);
    assert.equal(!!v.detail, !!want.detail, 'detail');
    assert.ok(!/https?:|www\.|<|>/.test(v.help) && v.help.length < 120 && !/\n/.test(v.help), v.help);
  });
}
