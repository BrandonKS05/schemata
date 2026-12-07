// The pin picker (mouse targets and the keyboard pin walk, #254) offers every pin a box part has, plus a way to add one (#345). Builds on #328.
// Assumed interface (new pure helper): Schematic.pickerPins(component, wires) -> the pin names the picker offers for that part, in order:
//   a fixed part (resistor, opamp, ...): exactly Object.keys(Schematic.PINS[type]), as today;
//   a box part (an unsupported type, "other"): '1', '2', then every other pin name its wires use, in the order first used (the box's own
//     pin order, #328) -- and, since wiring to a new name adds it, passing a wire list that includes the new name offers it.
// Assumed: WireKeys.pinName('U1.8') -> 'U1 pin 8' (the pin half of wireName, #254 naming) for keyboard and screen-reader names.
// Static (app.js): the keyboard walk's pins come from Schematic.pickerPins, and the app offers a way to type a new pin name for a box.
// Not covered (needs a browser): the focus ring on a pin, the hover targets. Written headless; no playwright needed.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
require('../public/schematic');
const WireKeys = require('../public/wirekeys.js');
const { render, PINS } = globalThis.Schematic;
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

const c = (id, type, x = 20, y = 20) => ({ id, type, x, y, rotation: 0, value: '', notes: '' });
const w = (from, to) => ({ from, to, via: [] });

test('a box offers every pin its wires use, in the box\'s pin order: 1, 2, then in order first used (#345)', () => {
  assert.equal(typeof globalThis.Schematic.pickerPins, 'function', 'Schematic.pickerPins is the shared seam');
  const wires = [w('U1.8', 'R1.1'), w('U1.vcc', 'R1.2'), w('U1.1', 'R1.1')];
  assert.deepEqual(globalThis.Schematic.pickerPins(c('U1', 'ne555'), wires), ['1', '2', '8', 'vcc']);
});

test('a box with no wires yet still offers 1 and 2; wires on other parts do not add pins to it (#345)', () => {
  assert.deepEqual(globalThis.Schematic.pickerPins(c('U1', 'ic'), []), ['1', '2']);
  assert.deepEqual(globalThis.Schematic.pickerPins(c('U1', 'ic'), [w('U2.5', 'R1.1')]), ['1', '2']);
});

test('adding a pin: a wire to a new name makes the picker offer it, and the drawing keeps the wire (#345)', () => {
  const before = [w('U1.8', 'R1.1')], after = before.concat(w('U1.out', 'R1.2'));
  const comps = [c('U1', 'ne555'), c('R1', 'resistor', 50, 20)];
  assert.deepEqual(globalThis.Schematic.pickerPins(comps[0], before), ['1', '2', '8']);
  assert.deepEqual(globalThis.Schematic.pickerPins(comps[0], after), ['1', '2', '8', 'out']);
  const r = render({ components: comps, wires: after });
  assert.equal(r.wireCount, 2);
  assert.ok(!r.problems.some((p) => /unknown pin/.test(p)), JSON.stringify(r.problems));
});

test('fixed parts offer exactly their own pins (#345)', () => {
  for (const type of ['resistor', 'capacitor', 'opamp', 'battery']) {
    assert.equal(typeof globalThis.Schematic.pickerPins, 'function');
    assert.deepEqual(globalThis.Schematic.pickerPins(c('X1', type), [w('X1.9', 'R9.1')]), Object.keys(PINS[type]), type);
  }
});

test('a pin called "constructor" or "__proto__" is offered like any other and pollutes nothing (#345)', () => {
  const names = globalThis.Schematic.pickerPins(c('U1', 'ne555'), [w('U1.constructor', 'R1.1'), w('U1.__proto__', 'R1.2')]);
  assert.deepEqual(names, ['1', '2', 'constructor', '__proto__']);
  assert.equal(({}).polluted, undefined);
});

test('names say the pin: "U1 pin 8", "U1 pin vcc" (#345)', () => {
  assert.equal(typeof WireKeys.pinName, 'function');
  assert.equal(WireKeys.pinName('U1.8'), 'U1 pin 8');
  assert.equal(WireKeys.pinName('U1.vcc'), 'U1 pin vcc');
});

test('app.js: the keyboard walk takes its pins from the picker helper, and a box can be given a new pin by name (#345)', () => {
  const i = app.indexOf('function wiringPins');
  assert.ok(i > 0);
  assert.ok(/Schematic\.pickerPins\(/.test(app.slice(i, app.indexOf('\n  }', i))), 'wiringPins uses Schematic.pickerPins');
  const j = app.indexOf('function pinsOf');
  assert.ok(/Schematic\.pickerPins\(/.test(app.slice(j, app.indexOf('\n  }', j))), 'pinsOf (mouse targets) uses it too');
  assert.ok(/new pin|add (a )?pin|pin name/i.test(app), 'a way to type a new pin name');
});
