// A reply cut off by max_tokens is handled per `want` (#245): chat and describe keep what was written and say "The answer was cut off. Ask for
// a shorter one."; a circuit read keeps the complete parts and wires and says how many parts were read, or, with none, keeps the closer-shot
// advice. The SDK is a stub; nothing goes to the network and no key is read.
// Assumed interface: a cut-off answer is a normal success (HTTP 200, or a streamed `done` event) carrying `truncated: true` and the sentence
// somewhere in the body (a `note` field is what I'd expect, but the tests only search the JSON text); the partial text is in the usual
// field (reply; description / question / answer; result.circuit); for a circuit the note contains "cut off" and "<N> part(s)".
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
const cut = (text) => () => ({ on() {}, abort() {}, finalMessage: async () => ({ stop_reason: 'max_tokens', model: 'm', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 16000 } }) });
// the final answer as the page gets it, plain or streamed
async function answer(body, text) {
  const res = await call(body, cut(text));
  const raw = res.chunks.join('').trim();
  if (!body.stream) return { status: res.statusCode, body: JSON.parse(raw), raw };
  const last = JSON.parse(raw.split('\n').pop());
  return { status: last.type === 'done' ? 200 : last.status, body: last, raw: raw.split('\n').pop() };
}
const SENTENCE = 'The answer was cut off. Ask for a shorter one.';
const CLOSER = /closer shot/i;

test('chat: a cut-off reply keeps the text written so far and says it was cut off (#245)', async () => {
  for (const stream of [false, true]) {
    const a = await answer({ want: 'chat', message: 'solve it', stream }, '{"reply":"First, the gain is');
    assert.equal(a.status, 200, a.raw);
    assert.match(a.body.reply, /First, the gain is/, 'stream=' + stream);
    assert.equal(a.body.truncated, true);
    assert.ok(a.raw.includes(SENTENCE), a.raw);
    assert.doesNotMatch(a.raw, CLOSER);
  }
});

test('chat: a reply cut inside an escape or a word still gives what is readable (#245)', async () => {
  const a = await answer({ want: 'chat', message: 'q' }, '{"reply":"Line one\\nLine tw');
  assert.equal(a.status, 200, a.raw);
  assert.match(a.body.reply, /^Line one\nLine tw/);
  assert.equal(a.body.truncated, true);
});

test('chat: nothing written yet is the cut-off sentence with an empty reply, not the closer-shot advice (#245)', async () => {
  const a = await answer({ want: 'chat', message: 'q' }, '');
  assert.doesNotMatch(a.raw, CLOSER);
  assert.ok(a.raw.includes(SENTENCE), a.raw);
});

test('describe: the notes written so far are kept, marked as cut off (#245)', async () => {
  const a = await answer({ want: 'describe' }, '{"description":"A voltage divider with R1 and R2.","question":"Find the out');
  assert.equal(a.status, 200, a.raw);
  assert.match(a.body.description, /A voltage divider with R1 and R2\./);
  assert.equal(a.body.truncated, true);
  assert.ok(a.raw.includes(SENTENCE), a.raw);
  assert.doesNotMatch(a.raw, CLOSER);
});

const C = (id, x) => ({ id, type: 'resistor', value: '1k', x, y: 20, rotation: 0, notes: '' });
const head = '{"kind":"schematic","title":"Divider","confidence":0.6,"circuit":{"components":[';

test('circuit: a read cut off in the parts keeps the complete parts and says how many (#245)', async () => {
  const text = head + JSON.stringify(C('R1', 10)) + ',' + JSON.stringify(C('R2', 30)) + ',{"id":"R3","type":"resistor","val';
  for (const stream of [false, true]) {
    const a = await answer({ want: 'circuit', stream }, text);
    assert.equal(a.status, 200, a.raw);
    assert.deepEqual(a.body.result.circuit.components.map(c => c.id), ['R1', 'R2'], 'stream=' + stream);
    assert.equal(a.body.truncated, true);
    assert.match(a.raw, /cut off/i);
    assert.match(a.raw, /\b2 parts\b/);
  }
});

test('circuit: a read cut off in the wires keeps all the parts and the complete wires (#245)', async () => {
  const text = head + JSON.stringify(C('R1', 10)) + ',' + JSON.stringify(C('R2', 30)) + '],"wires":[{"from":"R1.2","to":"R2.1","via":[]},{"from":"R2.2","to":"R1';
  const a = await answer({ want: 'circuit' }, text);
  assert.equal(a.status, 200, a.raw);
  assert.deepEqual(a.body.result.circuit.components.map(c => c.id), ['R1', 'R2']);
  assert.equal(a.body.result.circuit.wires.length, 1);
  assert.equal(a.body.truncated, true);
});

test('circuit: a read cut off before any complete part keeps today\'s closer-shot advice (#245 guard)', async () => {
  for (const text of ['', '{"kind":"schematic","title":"Divi', head + '{"id":"R1","type":"res']) {
    const a = await answer({ want: 'circuit' }, text);
    assert.equal(a.status, 502, JSON.stringify(text));
    assert.match(a.body.error, CLOSER);
  }
});

test('a normal reply is unchanged (#245 guard)', async () => {
  const ok = () => ({ on() {}, abort() {}, finalMessage: async () => ({ stop_reason: 'end_turn', model: 'm', content: [{ type: 'text', text: '{"reply":"Done.","changed":false}' }] }) });
  const res = await call({ want: 'chat', message: 'hi' }, ok);
  const b = JSON.parse(res.chunks.join(''));
  assert.equal(res.statusCode, 200);
  assert.equal(b.reply, 'Done.');
  assert.ok(!b.truncated);
});
