'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
const { openPins, recheckNotes } = require('../public/scanmath');
const { render, PINS } = globalThis.Schematic;

const at = (id, type, x, y, value, more) => Object.assign({ id, type, x, y, value: value || '', rotation: 0 }, more);
const mine = (note, by) => ({ unclear: note, unclearBy: by || 'pins' });

// What the app does on every hand edit: re-check, then keep a copy of the circuit for undo.
function edit(state, change) {
  change(state.circuit);
  const d = render(Object.assign({ labels: [] }, state.circuit));
  for (const n of recheckNotes(state.circuit.components, openPins(d.parts, d.connections, PINS))) {
    const c = state.circuit.components.find((k) => k.id === n.id);
    if (n.note) { c.unclear = n.note; c.unclearBy = n.by; } else { c.unclear = ''; delete c.unclearBy; }
  }
  state.hist = state.hist.slice(0, state.i + 1); state.hist.push(JSON.stringify(state.circuit)); state.i = state.hist.length - 1;
}
function undo(state) { state.i--; state.circuit = JSON.parse(state.hist[state.i]); }
const note = (state, id) => state.circuit.components.find((c) => c.id === id).unclear || '';
function start(circuit) { return { circuit, hist: [JSON.stringify(circuit)], i: 0 }; }

// emitter wire missed by the read: Q1 carries our pin note, RE the model's own note
function gapAmp() {
  return {
    components: [
      at('R1', 'resistor', 20, 30, '47k'), at('R2', 'resistor', 20, 70, '10k'), at('Q1', 'npn', 55, 55, '', mine('pin e not connected')),
      at('RE', 'resistor', 60, 80, '1k', { unclear: 'top not connected to emitter?' }), at('G', 'ground', 40, 100), at('V', 'supply', 40, 5),
    ],
    wires: [{ from: 'V', to: 'R1.1' }, { from: 'R1.2', to: 'R2.1' }, { from: 'R1.2', to: 'Q1.b' }, { from: 'V', to: 'Q1.c' }, { from: 'R2.2', to: 'G' }, { from: 'RE.2', to: 'G' }],
  };
}

test('wiring the open pin clears our note; undo brings it back; wiring again clears it', () => {
  const s = start(gapAmp());
  edit(s, (c) => c.wires.push({ from: 'Q1.e', to: 'RE.1' }));
  assert.equal(note(s, 'Q1'), '');
  assert.equal(s.circuit.components.find((c) => c.id === 'Q1').unclearBy, undefined);
  undo(s);
  assert.equal(note(s, 'Q1'), 'pin e not connected');
  edit(s, (c) => c.wires.push({ from: 'Q1.emitter', to: 'RE.1' }));   // a pin alias counts too
  assert.equal(note(s, 'Q1'), '');
});

test('the model\'s own note is never cleared by a fix', () => {
  const s = start(gapAmp());
  edit(s, (c) => c.wires.push({ from: 'Q1.e', to: 'RE.1' }));
  assert.equal(note(s, 'RE'), 'top not connected to emitter?');
});

test('a pin note names only the pins still open', () => {
  const s = start({ components: [at('Q1', 'npn', 50, 50, '', mine('pins b, e not connected')), at('R1', 'resistor', 10, 50), at('V', 'supply', 50, 10)],
    wires: [{ from: 'V', to: 'Q1.c' }, { from: 'V', to: 'R1.1' }] });
  edit(s, (c) => c.wires.push({ from: 'R1.2', to: 'Q1.b' }));
  assert.equal(note(s, 'Q1'), 'pin e not connected');
});

test('an edit adds no new pin note: a part just added is not yet wired', () => {
  const s = start({ components: [at('R1', 'resistor', 10, 10, '1k')], wires: [] });
  edit(s, (c) => c.components.push(at('R2', 'resistor', 40, 10, '2k')));
  assert.equal(note(s, 'R1'), '');
  assert.equal(note(s, 'R2'), '');
});

test('a value fixed clears our note; one typed wrong is flagged; undo brings each back', () => {
  const s = start({ components: [at('R2', 'resistor', 10, 10, '10kk', mine('10kk? doubled prefix', 'value'))], wires: [] });
  edit(s, (c) => { c.components[0].value = '10k'; });
  assert.equal(note(s, 'R2'), '');
  edit(s, (c) => { c.components[0].value = '4.7u'; });
  assert.equal(note(s, 'R2'), '4.7u on a resistor?');
  undo(s);
  assert.equal(note(s, 'R2'), '');
  undo(s);
  assert.equal(note(s, 'R2'), '10kk? doubled prefix');
});

test('"Looks right" holds for the value it confirmed, and only that value', () => {
  const sure = at('R2', 'resistor', 10, 10, '10kk', { unclear: '', sureValue: '10kk' });
  assert.deepEqual(recheckNotes([sure], []), []);
  assert.deepEqual(recheckNotes([Object.assign({}, sure, { value: '47kk' })], []), [{ id: 'R2', note: '47kk? doubled prefix', by: 'value' }]);
});

test('the model\'s note is left alone, whatever the checks find', () => {
  const own = at('R2', 'resistor', 10, 10, '10kk', { unclear: 'smudged: 10k or 1k?' });
  assert.deepEqual(recheckNotes([own], [{ id: 'R2', pins: ['1', '2'] }]), []);
});

// ---- review round 1 (PR #16)
const { carryNotes } = require('../public/scanmath');
const EDGE = 'one end not connected (input or output lead?)';   // R1 is at the edge of these small drawings

test('typing a value leaves a pin note while the pin is still open (review #16, 1)', () => {
  // what the value box does: clear the model's note only, then re-check
  const s = start({ components: [at('R1', 'resistor', 10, 10, '10k', mine(EDGE)), at('G', 'ground', 10, 30)], wires: [{ from: 'R1.1', to: 'G' }] });
  edit(s, (c) => { const r = c.components[0]; r.value = '22k'; if (r.unclear && !require('../public/scanmath').isOurNote(r)) r.unclear = ''; });
  assert.equal(note(s, 'R1'), EDGE);
});

test('a value note and a pin note are kept side by side, and each goes only with its own problem (review #16, 2)', () => {
  const s = start({ components: [at('R1', 'resistor', 10, 10, '10k', mine(EDGE)), at('G', 'ground', 10, 30)], wires: [{ from: 'R1.1', to: 'G' }] });
  edit(s, (c) => { c.components[0].value = '4.7u'; });
  assert.equal(note(s, 'R1'), '4.7u on a resistor?; ' + EDGE);
  assert.equal(s.circuit.components[0].unclearBy, 'value pins');
  edit(s, (c) => { c.components[0].value = '4.7k'; });
  assert.equal(note(s, 'R1'), EDGE);   // the value is fixed, the pin is still open
  assert.equal(s.circuit.components[0].unclearBy, 'pins');
  edit(s, (c) => c.wires.push({ from: 'R1.2', to: 'G' }));
  assert.equal(note(s, 'R1'), '');
  undo(s);
  assert.equal(note(s, 'R1'), EDGE);
});

test('a change from the conversation keeps our tags and "Looks right" where nothing changed (review #16, 4)', () => {
  const before = {
    Q1: at('Q1', 'npn', 50, 50, '', mine('pin e not connected')),
    R2: at('R2', 'resistor', 10, 10, '10kk', { unclear: '', sureValue: '10kk' }),
    R3: at('R3', 'resistor', 30, 10, '47kk', mine('47kk? doubled prefix', 'value')),
  };
  // the reply echoes Q1's note (untagged), and the server flags R2's confirmed value again
  const reply = [at('Q1', 'npn', 0, 0, '', { unclear: 'pin e not connected' }), at('R2', 'resistor', 0, 0, '10kk', { unclear: '10kk? doubled prefix', unclearBy: 'value' }),
    at('R3', 'resistor', 0, 0, '47kk', { unclear: 'smudged?' }), at('R4', 'resistor', 0, 0, '1k', { unclear: 'new part' })];
  carryNotes(before, reply);
  assert.equal(reply[0].unclearBy, 'pins');                         // still ours: it can clear itself
  assert.equal(reply[1].unclear, ''); assert.equal(reply[1].sureValue, '10kk');   // confirmed stays confirmed
  assert.equal(reply[2].unclearBy, undefined);                      // the model changed the note: now it is the model's
  assert.equal(reply[3].unclearBy, undefined);
  const changed = [at('R2', 'resistor', 0, 0, '47kk', { unclear: '47kk? doubled prefix', unclearBy: 'value' })];
  carryNotes(before, changed);
  assert.equal(changed[0].unclear, '47kk? doubled prefix');          // a new value is checked afresh
  assert.equal(changed[0].sureValue, undefined);
});
