// When the client goes away (res 'close' before the response has ended) the handler aborts the Claude call and starts nothing more (#246).
// The SDK is a stub whose stream can be aborted; nothing goes to the network and no key is read.
// Assumed: the disconnect is seen as res.on('close') with res.writableEnded still false; the handler calls stream.abort() on the stream of
// the request in flight; a request that has already ended or a 'close' after a normal end aborts nothing.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');

const Real = require('@anthropic-ai/sdk');
const A = Real.default || Real;
let behaviour = () => { throw new Error('no stub'); };
class Fake extends A { constructor() { super({ apiKey: 'x' }); this.beta = { messages: { stream: (b, o) => behaviour(b, o) } }; } }
Object.assign(Fake, A);
require.cache[require.resolve('@anthropic-ai/sdk')].exports = Fake; Fake.default = Fake;
process.env.ANTHROPIC_API_KEY = 'test-key';
delete process.env.MOCK_ANALYSIS;
const handler = require('../api/analyze.js');

const img = 'data:image/jpeg;base64,/9j/AAAA';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function start(body, beh) {
  behaviour = beh;
  const req = { method: 'POST', body: JSON.stringify(Object.assign({ image: img, mode: 'schematic' }, body)) };
  const res = Object.assign(new EventEmitter(), { headers: {}, chunks: [], writableEnded: false, setHeader(k, v) { this.headers[k] = v; }, writeHead(s) { this.statusCode = s; }, write(c) { this.chunks.push(c); return true; }, end(c) { if (c) this.chunks.push(c); this.writableEnded = true; } });
  return { res, done: handler(req, res) };
}
const OK = { stop_reason: 'end_turn', model: 'm', content: [{ type: 'text', text: '{"kind":"schematic","title":"t","confidence":0.5,"circuit":{"components":[],"wires":[],"labels":[]}}' }] };
// a stream that takes `ms` to finish, ends early with the SDK's abort error when abort() is called, and says what happened
function slow(log, ms, thenReject) {
  return (body) => {
    log.calls.push(body.speed || 'standard');
    let rej;
    const p = new Promise((resolve, reject) => { rej = reject; setTimeout(() => thenReject ? reject(thenReject) : resolve(OK), ms); });
    return { on() {}, abort() { log.aborts++; rej(new A.APIUserAbortError()); }, controller: { abort() { log.aborts++; rej(new A.APIUserAbortError()); } }, finalMessage: () => p };
  };
}

test('a disconnect while the call is running aborts it (streaming) (#246)', async () => {
  const log = { calls: [], aborts: 0 };
  const { res, done } = start({ want: 'circuit', careful: true, stream: true }, slow(log, 400));
  await sleep(30); res.emit('close');
  await done;
  assert.ok(log.aborts >= 1, 'abort was not called');
});

test('a disconnect aborts a plain (non-streaming) request too (#246)', async () => {
  const log = { calls: [], aborts: 0 };
  const { res, done } = start({ want: 'circuit' }, slow(log, 400));
  await sleep(30); res.emit('close');
  await done;
  assert.ok(log.aborts >= 1);
});

test('after the disconnect nothing more is written (#246)', async () => {
  const log = { calls: [], aborts: 0 };
  const { res, done } = start({ want: 'circuit', careful: true, stream: true }, slow(log, 200));
  await sleep(30); res.emit('close');
  const before = res.chunks.length;
  await done;
  assert.equal(res.chunks.length, before, res.chunks.slice(before).join(''));
});

test('no fast-to-standard retry starts after a disconnect, even for an error that would normally retry (#246)', async () => {
  const log = { calls: [], aborts: 0 };
  const rate = A.APIError.generate(429, { type: 'error', error: { type: 'rate_limit_error', message: 'x' } }, undefined, new Headers());
  // the fast request fails with a retryable error just after the client has left, without the abort reaching it
  const { res, done } = start({ want: 'circuit', careful: true, stream: true }, (body) => { log.calls.push(body.speed || 'standard'); return { on() {}, abort() { log.aborts++; }, finalMessage: async () => { await sleep(80); throw rate; } }; });
  await sleep(20); res.emit('close');
  await done; await sleep(50);
  assert.deepEqual(log.calls, ['fast'], 'requests: ' + log.calls);
  assert.ok(log.aborts >= 1);
});

test('no retry for the "grammar" fallback after a disconnect either (#246)', async () => {
  const log = { calls: [], aborts: 0 };
  const bad = A.APIError.generate(400, { type: 'error', error: { type: 'invalid_request_error', message: 'The compiled grammar is too large' } }, undefined, new Headers());
  const { res, done } = start({ want: 'circuit' }, (body) => { log.calls.push(1); return { on() {}, abort() { log.aborts++; }, finalMessage: async () => { await sleep(80); throw bad; } }; });
  await sleep(20); res.emit('close');
  await done; await sleep(50);
  assert.equal(log.calls.length, 1);
});

test('a normal call, with a close after it ends, is not aborted (#246 guard)', async () => {
  const log = { calls: [], aborts: 0 };
  const { res, done } = start({ want: 'circuit', careful: true, stream: true }, slow(log, 20));
  await done;
  assert.equal(JSON.parse(res.chunks.join('').trim().split('\n').pop()).type, 'done');
  res.emit('close');
  assert.equal(log.aborts, 0);
});

test('a normal call with no disconnect still retries a rate-limited fast request (#246 guard)', async () => {
  const log = { calls: [], aborts: 0 };
  const rate = A.APIError.generate(429, { type: 'error', error: { type: 'rate_limit_error', message: 'x' } }, undefined, new Headers());
  const { res, done } = start({ want: 'circuit', careful: true, stream: true }, (body) => { log.calls.push(body.speed || 'standard'); return { on() {}, abort() { log.aborts++; }, finalMessage: async () => { if (body.speed) throw rate; return OK; } }; });
  await done;
  assert.deepEqual(log.calls, ['fast', 'standard']);
  assert.equal(log.aborts, 0);
});
