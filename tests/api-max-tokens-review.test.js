'use strict';

// Review of #256 (#245; core's tests, test-writer's are in tests/api-max-tokens.test.js): a cut-off reply never replaces
// the user's own circuit with a fragment, and a chat cut before a word reads as the cut-off sentence, not as nothing.
// The SDK is a stub, as in test-writer's file: nothing goes to the network and no key is read.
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
const cut = (text) => () => ({ on() {}, abort() {}, finalMessage: async () => ({ stop_reason: 'max_tokens', model: 'm', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 16000 } }) });
async function answer(body, text) {
  behaviour = cut(text);
  const req = { method: 'POST', body: JSON.stringify(Object.assign({ image: img, mode: 'schematic' }, body)) };
  const res = Object.assign(new EventEmitter(), { headers: {}, chunks: [], writableEnded: false, setHeader(k, v) { this.headers[k] = v; }, writeHead(s) { this.statusCode = s; }, write(c) { this.chunks.push(c); return true; }, end(c) { if (c) this.chunks.push(c); this.writableEnded = true; } });
  await handler(req, res);
  const raw = res.chunks.join('').trim();
  if (!body.stream) return { status: res.statusCode, body: JSON.parse(raw) };
  const last = JSON.parse(raw.split('\n').pop());
  return { status: last.type === 'done' ? 200 : last.status, body: last };
}
const SENTENCE = 'The answer was cut off. Ask for a shorter one.';
const C = (id, x) => ({ id, type: 'resistor', value: '1k', x, y: 20, rotation: 0, notes: '' });
const MINE = { components: [C('R1', 10), C('R2', 30), C('R3', 50), C('R4', 70)], wires: [{ from: 'R1.2', to: 'R2.1', via: [] }], labels: [] };
// the model got as far as one part before it was cut off
const ONE_PART = '{"kind":"schematic","title":"Mine","circuit":{"components":[' + JSON.stringify(C('R1', 10)) + ',{"id":"R2","ty';

test('a read of the user\'s own circuit, cut off, keeps all of it: never a one-part fragment', async () => {
  for (const stream of [false, true]) {
    const a = await answer({ want: 'circuit', circuit: MINE, stream }, ONE_PART);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual(a.body.result.circuit.components.map(c => c.id), ['R1', 'R2', 'R3', 'R4'], 'stream=' + stream);
    assert.equal(a.body.result.circuit.wires.length, 1);
    assert.equal(a.body.truncated, true);
    assert.match(a.body.note, /cut off/);
  }
});

test('an edit of the user\'s circuit, cut off, changes nothing: a 502 that says so', async () => {
  const a = await answer({ want: 'circuit', circuit: MINE, instruction: 'make R2 2k' }, ONE_PART);
  assert.equal(a.status, 502);
  assert.match(a.body.error, /cut off/);
  assert.match(a.body.error, /unchanged/);
  assert.ok(!a.body.result);
});

test('a live frame merged into the circuit so far, cut off, changes nothing: a 502', async () => {
  const a = await answer({ want: 'circuit', prior: MINE }, ONE_PART);
  assert.equal(a.status, 502);
  assert.match(a.body.error, /unchanged/);
});

test('a chat cut off before any reply text reads as the cut-off sentence, not an empty answer', async () => {
  for (const [text, stream] of [['', false], ['', true], ['{"reply":"', false], ['{"rep', false]]) {
    const a = await answer({ want: 'chat', message: 'q', stream }, text);
    assert.equal(a.status, 200);
    assert.equal(a.body.reply, SENTENCE, JSON.stringify(text));
    assert.equal(a.body.truncated, true);
  }
});

test('notes cut off before any text read as the sentence too; a chat with text keeps its text (guard)', async () => {
  const d = await answer({ want: 'describe' }, '{"descr');
  assert.equal(d.body.description, SENTENCE);
  const c = await answer({ want: 'chat', message: 'q' }, '{"reply":"Half an ans');
  assert.equal(c.body.reply, 'Half an ans');
});

test('a fresh read with no circuit of the user\'s still keeps its complete parts (guard)', async () => {
  const a = await answer({ want: 'circuit' }, ONE_PART);
  assert.equal(a.status, 200);
  assert.deepEqual(a.body.result.circuit.components.map(c => c.id), ['R1']);
  assert.match(a.body.note, /\b1 part\b/);
});
