// What the page is told when the Anthropic API fails (#244). The SDK is replaced by a stub whose stream throws the real SDK error classes;
// nothing goes to the network and no key is read.
// Assumed interface:
//   - a failed request answers { error, code }; when streaming, the final event is { type: 'error', status, error, code };
//   - `code` is a short snake_case string; a genuine 401 is 'bad_key'; every other failure has a different code (not 'bad_key');
//   - the messages are one plain sentence (no JSON, no "Anthropic API error (…)"), and only the 401 message may say "API key".
//   - public/app.js decides to open Settings from that code, not from a /API key/ regex on the message.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const Real = require('@anthropic-ai/sdk');
const A = Real.default || Real;
let behaviour = () => { throw new Error('no stub'); };
class Fake extends A { constructor() { super({ apiKey: 'x' }); this.beta = { messages: { stream: (b, o) => behaviour(b, o) } }; } }
Object.assign(Fake, A);
const sdkPath = require.resolve('@anthropic-ai/sdk');
require.cache[sdkPath].exports = Fake; Fake.default = Fake;
process.env.ANTHROPIC_API_KEY = 'test-key';
delete process.env.MOCK_ANALYSIS;
const handler = require('../api/analyze.js');

const img = 'data:image/jpeg;base64,/9j/AAAA';
async function call(body, beh) {
  if (beh) behaviour = beh;
  const req = { method: 'POST', body: JSON.stringify(Object.assign({ image: img, mode: 'schematic' }, body)) };
  const res = Object.assign(new EventEmitter(), { headers: {}, chunks: [], writableEnded: false, setHeader(k, v) { this.headers[k] = v; }, writeHead(s) { this.statusCode = s; }, write(c) { this.chunks.push(c); return true; }, end(c) { if (c) this.chunks.push(c); this.writableEnded = true; } });
  await handler(req, res);
  return res;
}
const fail = (err) => () => ({ on() {}, abort() {}, finalMessage: async () => { throw err; } });
// the failure as the page gets it: {status, error, code}, plain or streamed
async function outcome(err, stream = false) {
  const res = await call({ want: 'circuit', stream }, fail(err));
  const text = res.chunks.join('').trim();
  if (!stream) return Object.assign({ status: res.statusCode }, JSON.parse(text));
  const last = JSON.parse(text.split('\n').pop());
  assert.equal(last.type, 'error', text);
  return last;
}
const H = new Headers();
const gen = (status, type, message, top) => A.APIError.generate(status, { type: 'error', error: { type, message } }, top, H);
const CASES = {
  overloaded: gen(529, 'overloaded_error', 'Overloaded', 'Overloaded'),
  timeout: new A.APIConnectionTimeoutError(),
  unauthorized: gen(401, 'authentication_error', 'invalid x-api-key'),
  forbidden: gen(403, 'permission_error', 'Your API key does not have permission to use the specified resource.'),
  nomodel: gen(404, 'not_found_error', 'model: claude-opus-9'),
  toolarge: gen(413, 'request_too_large', 'Request exceeds the maximum allowed number of bytes.'),
  credit: gen(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.'),
  bigimage: gen(400, 'invalid_request_error', 'messages.0.content.0.image.source.base64: image exceeds 5 MB maximum: 6000000 bytes > 5242880 bytes'),
};
const plain = (s) => typeof s === 'string' && s.length > 10 && s.length < 200 && !/[{}\n]/.test(s) && !/"type"|error"\s*:|Anthropic API error|undefined|\b(40\d|413|529)\b/.test(s);

test('each failure maps to a plain one-sentence message with no JSON and no status numbers (#244)', async () => {
  for (const [name, err] of Object.entries(CASES)) {
    const o = await outcome(err);
    assert.ok(plain(o.error), `${name}: ${JSON.stringify(o.error)}`);
  }
});

test('the eight failures have eight distinct messages and eight distinct codes (#244)', async () => {
  const msgs = new Set(), codes = new Set();
  for (const [name, err] of Object.entries(CASES)) {
    const o = await outcome(err);
    assert.equal(typeof o.code, 'string', name + ' has a code');
    assert.match(o.code, /^[a-z][a-z0-9_]*$/, name);
    msgs.add(o.error); codes.add(o.code);
  }
  assert.equal(msgs.size, 8, [...msgs].join(' | '));
  assert.equal(codes.size, 8, [...codes].join(' | '));
});

test('each message says what went wrong (#244)', async () => {
  const say = async (n) => (await outcome(CASES[n])).error;
  assert.match(await say('overloaded'), /busy|overloaded/i);
  assert.match(await say('timeout'), /time|slow|long/i);
  assert.doesNotMatch(await say('timeout'), /network/i, 'a timeout is not a network failure');
  assert.match(await say('unauthorized'), /key/i);
  assert.match(await say('forbidden'), /permission|access|allowed/i);
  assert.match(await say('nomodel'), /model/i);
  assert.match(await say('toolarge'), /large|big|size|smaller/i);
  assert.match(await say('credit'), /credit|balance|billing/i);
  assert.match(await say('bigimage'), /image/i);
  assert.match(await say('bigimage'), /large|big|size|smaller|5 MB/i);
});

test('only a genuine 401 is a key problem: code bad_key, and no other message says "API key" (#244)', async () => {
  assert.equal((await outcome(CASES.unauthorized)).code, 'bad_key');
  for (const name of Object.keys(CASES)) {
    if (name === 'unauthorized') continue;
    const o = await outcome(CASES[name]);
    assert.notEqual(o.code, 'bad_key', name);
    assert.doesNotMatch(o.error, /API key|ANTHROPIC_API_KEY/i, `${name}: would trip the old /API key/ test: ${o.error}`);
  }
});

test('the same mapping and codes arrive on the stream error event (#244)', async () => {
  for (const name of ['overloaded', 'unauthorized', 'forbidden', 'credit']) {
    const plainOut = await outcome(CASES[name]), streamed = await outcome(CASES[name], true);
    assert.equal(streamed.error, plainOut.error, name);
    assert.equal(typeof streamed.code, 'string', name + ' has a code on the stream');
    assert.equal(streamed.code, plainOut.code, name);
  }
});

test('where the SDK message is nested JSON, the inner error.message is used (#244)', async () => {
  const nested = new A.APIError(500, undefined, '500 {"type":"error","error":{"type":"api_error","message":"Internal glitch on our side"}}', H);
  const o = await outcome(nested);
  assert.match(o.error, /Internal glitch on our side/);
  assert.ok(!/[{}]|"type"/.test(o.error), o.error);
  const body = A.APIError.generate(502, { type: 'error', error: { type: 'api_error', message: 'Upstream hiccup' } }, undefined, H);
  assert.match((await outcome(body)).error, /Upstream hiccup/);
});

test('a rate limit still reads as one and keeps its status (#244 guard)', async () => {
  const o = await outcome(gen(429, 'rate_limit_error', 'x'));
  assert.equal(o.status, 429);
  assert.match(o.error, /rate|wait|moment/i);
});

test('a genuine 401 keeps its status (#244 guard)', async () => {
  assert.equal((await outcome(CASES.unauthorized)).status, 401);
});

test('an image whose base64 is over 5 MB is caught locally, before any request, with a plain message (#244)', async () => {
  let called = 0;
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(5 * 1024 * 1024 + 8);   // ~3.9 MB of bytes, but the API counts the base64 text
  const res = await call({ want: 'circuit', image: big }, () => { called++; return fail(new Error('x'))(); });
  assert.equal(called, 0, 'the API was called');
  assert.equal(res.statusCode, 413);
  const o = JSON.parse(res.chunks.join(''));
  assert.ok(plain(o.error) || /5 MB/.test(o.error) && !/[{}]/.test(o.error), o.error);
  assert.match(o.error, /large|big|size|smaller|5 MB/i);
});

test('an image just under the base64 limit still goes through (#244 guard)', async () => {
  let called = 0;
  const ok = 'data:image/jpeg;base64,' + 'A'.repeat(5 * 1024 * 1024 - 8);
  await call({ want: 'circuit', image: ok }, () => { called++; return fail(new A.APIConnectionError({ message: 'x' }))(); });
  assert.ok(called >= 1, 'the request was made');
});

test('app.js opens Settings from the error code, not from a /API key/ regex on the message (#244)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(!/\/[^/\n]*API key[^/\n]*\/\.test/.test(src), 'a regex still tests the message for "API key"');
  assert.match(src, /bad_key/, 'app.js must key off the bad_key code');
  assert.match(src, /\.code\b/, 'the code must be carried to where the decision is made');
});
