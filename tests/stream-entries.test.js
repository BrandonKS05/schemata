'use strict';

// The streaming path of api/analyze.js must not send a malformed component, wire or label to the page mid-scan (#143).
// The Anthropic SDK is replaced by a fake whose stream "writes" a scripted reply in small chunks; nothing is sent anywhere.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
const { cleanComponent } = require('../lib/values');

class APIError extends Error {}
const FakeAnthropic = class { constructor() { this.beta = { messages: { stream: (body) => FakeAnthropic.stream(body) } }; } };
Object.assign(FakeAnthropic, { APIError, RateLimitError: class extends APIError {}, APIConnectionError: class extends APIError {}, BadRequestError: class extends APIError {}, AuthenticationError: class extends APIError {} });
require.cache[require.resolve('@anthropic-ai/sdk')] = { id: require.resolve('@anthropic-ai/sdk'), filename: require.resolve('@anthropic-ai/sdk'), loaded: true, exports: FakeAnthropic };
process.env.ANTHROPIC_API_KEY = 'test-key';
delete process.env.MOCK_ANALYSIS;
const analyze = require('../api/analyze.js');

// Run one streaming request whose reply is `reply`; resolves to the events the page would have received.
const stream = async (reply, chunk = 17) => {
  const text = JSON.stringify(reply);
  FakeAnthropic.stream = () => {
    const handlers = {};
    return {
      on(ev, cb) { (handlers[ev] = handlers[ev] || []).push(cb); return this; },
      async finalMessage() {
        for (let i = 0; i < text.length; i += chunk) (handlers.text || []).forEach(cb => cb(text.slice(i, i + chunk)));
        return { stop_reason: 'end_turn', model: 'fake', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } };
      },
    };
  };
  let buf = '';
  const res = { writableEnded: false, writeHead() {}, setHeader() {}, write(s) { buf += s; return true; }, end(s) { if (s) buf += s; this.writableEnded = true; } };
  await analyze({ method: 'POST', body: { image: 'data:image/png;base64,iVBORw0KGgo=', stream: true, want: 'circuit', mode: 'schematic' } }, res);
  return buf.split('\n').filter(Boolean).map(l => JSON.parse(l));
};
const ofType = (events, type) => events.filter(e => e.type === type);

const R1 = { id: 'R1', type: 'resistor', value: '1k', x: 10, y: 20, rotation: 0, notes: '' };
const R2 = { id: 'R2', type: 'resistor', value: 'R2 4.7u', x: 30, y: 20, rotation: 0, notes: '' };
const W1 = { from: 'R1.2', to: 'R2.1', via: [] };

test('a well-formed stream sends the same events as today (guard)', async () => {
  const reply = { kind: 'schematic', title: 'T', confidence: 0.8, circuit: { components: [R1, R2], wires: [W1], labels: [{ text: 'Vin', x: 1, y: 2 }] } };
  const events = await stream(reply);
  assert.deepEqual(ofType(events, 'component').map(e => e.component), [cleanComponent(R1), cleanComponent(R2)]);
  assert.deepEqual(ofType(events, 'wire').map(e => e.wire), [W1]);
  assert.deepEqual(ofType(events, 'label').map(e => e.label), [{ text: 'Vin', x: 1, y: 2 }]);
  const done = ofType(events, 'done');
  assert.equal(done.length, 1);
  assert.deepEqual(done[0].result, normalize(reply), 'the final result is unchanged');
});

test('a malformed component is never streamed', async () => {
  const reply = { kind: 'schematic', circuit: { components: [null, 'x', 7, [], {}, { id: '' }, { id: 5 }, R1, { id: null, type: 'led' }, R2], wires: [], labels: [] } };
  const events = await stream(reply);
  assert.deepEqual(ofType(events, 'component').map(e => e.component.id), ['R1', 'R2']);
  assert.deepEqual(ofType(events, 'done')[0].result.circuit.components.map(c => c.id), ['R1', 'R2'], 'and the final result is as before');
});

test('a streamed component gets an empty type and value when they are missing, as in the final result', async () => {
  const events = await stream({ kind: 'schematic', circuit: { components: [{ id: 'X1' }], wires: [], labels: [] } });
  const sent = ofType(events, 'component').map(e => e.component);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, '');
  assert.equal(sent[0].value, '');
});

test('a malformed wire is never streamed', async () => {
  const reply = { kind: 'schematic', circuit: { components: [R1, R2], wires: [null, 'w', { from: 'R1.1' }, { to: 'R1.2' }, { from: 1, to: 2 }, W1, { from: 'R1.1', to: null }], labels: [] } };
  const events = await stream(reply);
  assert.deepEqual(ofType(events, 'wire').map(e => e.wire), [W1]);
  assert.deepEqual(ofType(events, 'done')[0].result.circuit.wires, [W1]);
});

test('a label that is not an object is never streamed', async () => {
  const reply = { kind: 'schematic', circuit: { components: [R1], wires: [], labels: [7, 'a', null, { text: 'GND', x: 1, y: 2 }] } };
  const events = await stream(reply);
  assert.deepEqual(ofType(events, 'label').map(e => e.label), [{ text: 'GND', x: 1, y: 2 }]);
});

test('malformed entries do not stop the good ones that follow, whatever the chunking', async () => {
  const reply = { kind: 'schematic', circuit: { components: [null, R1, 'x', R2], wires: [null, W1], labels: [] } };
  for (const size of [1, 5, 64, 100000]) {
    const events = await stream(reply, size);
    assert.deepEqual(ofType(events, 'component').map(e => e.component.id), ['R1', 'R2'], 'chunk ' + size);
    assert.deepEqual(ofType(events, 'wire').map(e => e.wire), [W1], 'chunk ' + size);
  }
});
