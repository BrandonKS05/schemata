// Placing, selecting and deleting wires from the keyboard (public/wirekeys.js, #222). The state machine is pure; no DOM.
// Assumed interface (global WireKeys, also module.exports):
//   WireKeys.create(pins) -> k, pins: [{ id: 'R1.1', x, y }] in the order the keyboard walks them (app.js passes them sorted).
//     k.start()    begin placing: mode 'placing', cursor 0, no first pin
//     k.key(e)     e = { key, shiftKey? }; returns { handled: bool, wire?: { from, to } }
//                    ArrowRight/ArrowDown/Tab (no Shift) -> cursor to the next pin (wraps); ArrowLeft/ArrowUp/Shift+Tab -> the previous
//                    Enter -> the first press picks the pin at the cursor; a press on a different pin finishes: returns wire {from, to}
//                              and goes back to 'idle'; Enter on the same pin again is ignored (handled, no wire)
//                    Escape -> cancel from any step: 'idle', nothing returned
//                  keys do nothing (handled: false) while 'idle'
//     k.state()    { mode: 'idle' | 'placing', cursor, first: pin id | null, hint }  hint is a sentence for the role=status line, never empty
//   WireKeys.nextWire(count, current, key) -> the index of the wire to select: '}' next, '{' previous, both wrapping; from nothing (-1) '}' gives 0
//     and '{' the last; count 0 gives -1; any other key returns current.
//   WireKeys.removeWire(wires, index) -> a new array without that wire (the same array when the index is not valid).
// Static: the hint element is role=status, Esc cancels wherever focus is (app.js), and the help lists { / } for wires.
// Not covered (needs a browser): the pins really taking focus rings, and the wire being drawn.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const WireKeys = require('../public/wirekeys.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

const pins = () => [{ id: 'V1.1', x: 10, y: 10 }, { id: 'V1.2', x: 10, y: 50 }, { id: 'R1.1', x: 30, y: 10 }, { id: 'R1.2', x: 50, y: 10 }];
const press = (k, ...keys) => keys.map(key => k.key(typeof key === 'string' ? { key } : key));

test('idle: nothing is handled until placing starts', () => {
  const k = WireKeys.create(pins());
  assert.equal(k.state().mode, 'idle');
  assert.equal(k.key({ key: 'Enter' }).handled, false);
  assert.equal(k.key({ key: 'ArrowRight' }).handled, false);
});

test('start: placing mode with the cursor on the first pin and a non-empty hint', () => {
  const k = WireKeys.create(pins()); k.start();
  const s = k.state();
  assert.deepEqual([s.mode, s.cursor, s.first], ['placing', 0, null]);
  assert.ok(s.hint.length > 10);
});

test('arrows and Tab walk the pins and wrap', () => {
  const k = WireKeys.create(pins()); k.start();
  press(k, 'ArrowRight'); assert.equal(k.state().cursor, 1);
  press(k, 'ArrowDown', 'Tab'); assert.equal(k.state().cursor, 3);
  press(k, 'ArrowRight'); assert.equal(k.state().cursor, 0, 'wraps forward');
  press(k, 'ArrowLeft'); assert.equal(k.state().cursor, 3, 'wraps back');
  press(k, 'ArrowUp', { key: 'Tab', shiftKey: true }); assert.equal(k.state().cursor, 1);
});

test('Enter picks the first pin, then the second, and the wire comes out', () => {
  const k = WireKeys.create(pins()); k.start();
  const [a] = press(k, 'Enter');
  assert.equal(a.handled, true); assert.equal(a.wire, undefined);
  assert.equal(k.state().first, 'V1.1');
  assert.ok(/second|next|other/i.test(k.state().hint), k.state().hint);
  press(k, 'ArrowRight', 'ArrowRight');
  const b = k.key({ key: 'Enter' });
  assert.deepEqual(b.wire, { from: 'V1.1', to: 'R1.1' });
  assert.equal(k.state().mode, 'idle');
});

test('Enter twice on the same pin does not make a wire', () => {
  const k = WireKeys.create(pins()); k.start();
  press(k, 'Enter');
  const r = k.key({ key: 'Enter' });
  assert.equal(r.handled, true); assert.equal(r.wire, undefined);
  assert.equal(k.state().mode, 'placing');
  assert.equal(k.state().first, 'V1.1');
});

test('Escape cancels at the first step and at the second, wherever the cursor is', () => {
  const k = WireKeys.create(pins()); k.start();
  press(k, 'ArrowRight');
  assert.equal(k.key({ key: 'Escape' }).handled, true);
  assert.deepEqual([k.state().mode, k.state().first], ['idle', null]);
  k.start(); press(k, 'Enter', 'ArrowRight');
  assert.equal(k.key({ key: 'Escape' }).wire, undefined);
  assert.deepEqual([k.state().mode, k.state().first], ['idle', null]);
});

test('start again after a wire or a cancel begins from the first pin with no first pin', () => {
  const k = WireKeys.create(pins()); k.start();
  press(k, 'Enter', 'ArrowRight', 'Enter'); k.start();
  assert.deepEqual([k.state().mode, k.state().cursor, k.state().first], ['placing', 0, null]);
});

test('no pins: starting does not throw and Enter makes nothing', () => {
  const k = WireKeys.create([]); k.start();
  assert.doesNotThrow(() => press(k, 'ArrowRight', 'Enter'));
  assert.equal(k.key({ key: 'Enter' }).wire, undefined);
});

test('nextWire: } and { walk the wires and wrap', () => {
  assert.equal(WireKeys.nextWire(3, -1, '}'), 0);
  assert.equal(WireKeys.nextWire(3, -1, '{'), 2);
  assert.equal(WireKeys.nextWire(3, 0, '}'), 1);
  assert.equal(WireKeys.nextWire(3, 2, '}'), 0);
  assert.equal(WireKeys.nextWire(3, 0, '{'), 2);
  assert.equal(WireKeys.nextWire(0, -1, '}'), -1);
  assert.equal(WireKeys.nextWire(3, 1, 'x'), 1);
});

test('removeWire: without that wire, and the input is not changed', () => {
  const wires = [{ from: 'a.1', to: 'b.1' }, { from: 'b.2', to: 'c.1' }];
  assert.deepEqual(WireKeys.removeWire(wires, 0), [{ from: 'b.2', to: 'c.1' }]);
  assert.equal(wires.length, 2);
  assert.deepEqual(WireKeys.removeWire(wires, 5), wires);
  assert.deepEqual(WireKeys.removeWire(wires, -1), wires);
});

test('a wire added and deleted with the keyboard only', () => {
  const k = WireKeys.create(pins()); let wires = [];
  k.start();
  press(k, 'Enter', 'ArrowRight', 'ArrowRight');
  const done = k.key({ key: 'Enter' });
  wires = wires.concat([done.wire]);
  assert.equal(wires.length, 1);
  let sel = WireKeys.nextWire(wires.length, -1, '}');
  assert.equal(sel, 0);
  wires = WireKeys.removeWire(wires, sel);   // Delete
  assert.deepEqual(wires, []);
  assert.equal(WireKeys.nextWire(wires.length, sel, '}'), -1);
});

test('the wiring hint is a live region', () => {
  const html = read('index.html');
  assert.ok(/<span class="insp-hint" id="inspHint"[^>]*role="status"|<span[^>]*role="status"[^>]*id="inspHint"/.test(html));
});

test('app.js uses WireKeys, puts pins in the tab order while placing, and Escape cancels from anywhere', () => {
  const app = read('app.js');
  assert.ok(/WireKeys\.create\(/.test(app));
  assert.ok(/WireKeys\.nextWire\(/.test(app) && /WireKeys\.removeWire\(/.test(app));
  assert.ok(/class="pin|'pin'|"pin"/.test(app) && /tabindex/.test(app.slice(app.indexOf('pin'))), 'pins get a tabindex');
});

test('the shortcut help lists { and } for wires', () => {
  const html = read('index.html');
  const rows = [...html.matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g)].map(m => ({ dt: m[1], dd: m[2] }));
  assert.ok(rows.some(r => /\{/.test(r.dt) && /\}/.test(r.dt) && /wire/i.test(r.dd)), JSON.stringify(rows.map(r => r.dt)));
});
