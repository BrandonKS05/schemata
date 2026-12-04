'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cleanValue, cleanComponent } = require('../lib/values');

test('drops the part name the model copied in front of the value', () => {
  assert.strictEqual(cleanValue('R1', 'R1 68k'), '68k');
  assert.strictEqual(cleanValue('RC1', 'RC1 5.6k'), '5.6k');
  assert.strictEqual(cleanValue('R1', 'R1 = 68k'), '68k');
  assert.strictEqual(cleanValue('C2', 'C2: 2.2u'), '2.2u');
  assert.strictEqual(cleanValue('r1', 'R1 68 kΩ'), '68 kΩ');
  assert.strictEqual(cleanValue('R1', 'R1: 68k'), '68k');
  assert.strictEqual(cleanValue('R1', 'r1=68k'), '68k');
});

test('never leaves the value empty', () => {
  assert.strictEqual(cleanValue('R1', 'R1'), 'R1');
  assert.strictEqual(cleanValue('R1', 'R1:'), 'R1:');
  assert.strictEqual(cleanValue('R1', 'R1 ='), 'R1 =');
});

test('only space, ":", "=" or "," after the name count', () => {
  assert.strictEqual(cleanValue('R1', 'R1, 68k'), '68k');
  assert.strictEqual(cleanValue('R1', 'R1,'), 'R1,');
  assert.strictEqual(cleanValue('R1', 'R1-68k'), 'R1-68k');
});

test('leaves values that are not prefixed by the part name', () => {
  assert.strictEqual(cleanValue('R1', '68k'), '68k');
  assert.strictEqual(cleanValue('R1', 'R10 is 68k'), 'R10 is 68k');   // another part's name, not this one
  assert.strictEqual(cleanValue('R1', 'R1k'), 'R1k');                 // no separator: not the name
  assert.strictEqual(cleanValue('VCC', 'VCC'), 'VCC');                // only the name: a net label, kept
  assert.strictEqual(cleanValue('', 'R1 68k'), 'R1 68k');
  assert.strictEqual(cleanValue('R1', ''), '');
  assert.strictEqual(cleanValue('R1', '  68k '), '68k');
});

test('ids with regex characters are matched literally', () => {
  assert.strictEqual(cleanValue('R(1)', 'R(1) 10k'), '10k');
  assert.strictEqual(cleanValue('R.1', 'Rx1 10k'), 'Rx1 10k');
});

test('cleanComponent copies only when something changed', () => {
  const a = { id: 'R2', value: '12k' };
  assert.strictEqual(cleanComponent(a), a);
  const b = { id: 'R2', value: 'R2 12k', type: 'resistor' };
  assert.deepStrictEqual(cleanComponent(b), { id: 'R2', value: '12k', type: 'resistor' });
  assert.strictEqual(b.value, 'R2 12k');
  assert.strictEqual(cleanComponent(null), null);
});
