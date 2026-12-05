// #258 follow-up (review of #273): the header's "cut off" note is about the read as it came back; once the drawing is edited
// (by hand or through the chat, both go through changed()) it no longer describes what is on screen, so the first edit clears it.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

test('changed() clears the read\'s cut-off note before it redraws the header', () => {
  const m = app.match(/function changed\(key\) \{([^\n]*)\}/);
  assert.ok(m, 'changed(key) is one line');
  const body = m[1];
  assert.match(body, /state\.readCut = ''/);
  assert.ok(body.indexOf("state.readCut = ''") < body.indexOf('renderMeta()'), 'cleared before renderMeta');
});
