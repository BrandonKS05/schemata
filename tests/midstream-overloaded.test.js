// An SSE `error` event after the 200 has started makes the SDK throw APIError(undefined, {type:'overloaded_error'}): no status, and not an
// OverloadedError (#243). The SDK is a stub; nothing goes to the network and no key is read.
// Assumed: the plain message is exactly "Claude is busy right now. Try again in a moment." (from the issue); a retry is the same request
// without `speed`; careful reads (careful:true, want:'circuit') start as fast-mode requests.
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
async function call(body, beh) {
  behaviour = beh;
  const req = { method: 'POST', body: JSON.stringify(Object.assign({ image: img, mode: 'schematic' }, body)) };
  const res = Object.assign(new EventEmitter(), { headers: {}, chunks: [], writableEnded: false, setHeader(k, v) { this.headers[k] = v; }, writeHead(s) { this.statusCode = s; }, write(c) { this.chunks.push(c); return true; }, end(c) { if (c) this.chunks.push(c); this.writableEnded = true; } });
  await handler(req, res);
  return res;
}
const midstream = (type) => new A.APIError(undefined, { type, message: type === 'overloaded_error' ? 'Overloaded' : 'Internal server error' }, undefined, new Headers());
const OK = { stop_reason: 'end_turn', model: 'm', content: [{ type: 'text', text: '{"kind":"schematic","title":"t","confidence":0.5,"circuit":{"components":[],"wires":[],"labels":[]}}' }] };
const lastEvent = (res) => JSON.parse(res.chunks.join('').trim().split('\n').pop());
const BUSY = 'Claude is busy right now. Try again in a moment.';

test('a mid-stream APIError (no status, overloaded_error) on a fast request is retried at standard speed (#243)', async () => {
  const calls = [];
  const res = await call({ want: 'circuit', careful: true, stream: true }, (body) => { calls.push(body.speed || 'standard'); return { on() {}, abort() {}, finalMessage: async () => { if (body.speed) throw midstream('overloaded_error'); return OK; } }; });
  assert.deepEqual(calls, ['fast', 'standard'], 'requests: ' + calls);
  assert.equal(lastEvent(res).type, 'done');
});

test('so is a mid-stream api_error (#243)', async () => {
  const calls = [];
  const res = await call({ want: 'circuit', careful: true, stream: true }, (body) => { calls.push(body.speed || 'standard'); return { on() {}, abort() {}, finalMessage: async () => { if (body.speed) throw midstream('api_error'); return OK; } }; });
  assert.deepEqual(calls, ['fast', 'standard']);
  assert.equal(lastEvent(res).type, 'done');
});

test('the retry tells the page to drop what the failed request streamed (#243)', async () => {
  const res = await call({ want: 'circuit', careful: true, stream: true }, (body) => ({ on() {}, abort() {}, finalMessage: async () => { if (body.speed) throw midstream('overloaded_error'); return OK; } }));
  const events = res.chunks.join('').trim().split('\n').map(l => JSON.parse(l));
  assert.ok(events.some(e => e.type === 'status' && e.restart === true), JSON.stringify(events.map(e => e.type)));
});

test('with no fast mode the failure reads as "Claude is busy", never "(undefined)" (#243)', async () => {
  for (const type of ['overloaded_error', 'api_error']) {
    for (const stream of [true, false]) {
      const res = await call({ want: 'circuit', stream }, () => ({ on() {}, abort() {}, finalMessage: async () => { throw midstream(type); } }));
      const text = res.chunks.join('').trim();
      const o = JSON.parse(stream ? text.split('\n').pop() : text);
      assert.equal(o.error, BUSY, `${type} stream=${stream}`);
      assert.ok(!/undefined/.test(text.split('\n').pop()), text);
    }
  }
});

test('after the retry also fails the message is the same plain one (#243)', async () => {
  const calls = [];
  const res = await call({ want: 'circuit', careful: true, stream: true }, (body) => { calls.push(body.speed || 'standard'); return { on() {}, abort() {}, finalMessage: async () => { throw midstream('overloaded_error'); } }; });
  assert.deepEqual(calls, ['fast', 'standard']);
  const o = lastEvent(res);
  assert.equal(o.type, 'error');
  assert.equal(o.error, BUSY);
});

test('no user-facing error text contains "undefined", for an error with no status and any type (#243)', async () => {
  for (const type of ['overloaded_error', 'api_error', 'something_new', undefined]) {
    const res = await call({ want: 'circuit', stream: true }, () => ({ on() {}, abort() {}, finalMessage: async () => { throw new A.APIError(undefined, type ? { type, message: 'm' } : undefined, undefined, new Headers()); } }));
    const o = lastEvent(res);
    assert.equal(o.type, 'error');
    assert.ok(!/undefined/.test(o.error), `${type}: ${o.error}`);
  }
});

test('an HTTP 529 on a fast request is still retried at standard speed (#243 guard)', async () => {
  const calls = [];
  const e = A.APIError.generate(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, undefined, new Headers());
  const res = await call({ want: 'circuit', careful: true, stream: true }, (body) => { calls.push(body.speed || 'standard'); return { on() {}, abort() {}, finalMessage: async () => { if (body.speed) throw e; return OK; } }; });
  assert.deepEqual(calls, ['fast', 'standard']);
  assert.equal(lastEvent(res).type, 'done');
});

test('a 4xx error on a fast request is not retried (#243 guard)', async () => {
  const calls = [];
  const e = A.APIError.generate(403, { type: 'error', error: { type: 'permission_error', message: 'no' } }, undefined, new Headers());
  const res = await call({ want: 'circuit', careful: true, stream: true }, (body) => { calls.push(body.speed || 'standard'); return { on() {}, abort() {}, finalMessage: async () => { throw e; } }; });
  assert.deepEqual(calls, ['fast']);
  assert.equal(lastEvent(res).type, 'error');
});
