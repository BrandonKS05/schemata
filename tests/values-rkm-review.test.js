'use strict';

// RKM unit-letter cases from the review of #161 (core's tests; test-writer's are in tests/simulate.test.js): a rating
// run into a value whose unit or prefix is not an ASCII letter keeps its value.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../public/schematic');
require('../public/simulate');
const { parseValue } = globalThis.Simulate;
const near = (a, b, msg) => assert.ok(a != null && Math.abs(a - b) <= Math.abs(b) * 1e-9, `${msg}: ${a} is not ${b}`);

test('a rating run into a µF value keeps the value: 16V100µF is 100 µF', () => {
  near(parseValue('16V100µF', 'F'), 1e-4, 'with unit F (micro sign)');
  near(parseValue('16V100μF', 'F'), 1e-4, 'with unit F (Greek mu)');
  near(parseValue('16V100µF'), 1e-4, 'with no unit');
});

test('a rating run into an ohm value keeps the value: 10V47Ω is 47', () => {
  assert.equal(parseValue('10V47Ω'), 47);   // Greek capital omega
  assert.equal(parseValue('10V47Ω'), 47);   // ohm sign
});

test('a space between rating and value still works, and the RKM forms still read', () => {
  near(parseValue('16V 100µF'), 1e-4, '16V 100µF');
  near(parseValue('16V 100µF', 'F'), 1e-4, '16V 100µF, unit F');
  near(parseValue('3V3', 'V'), 3.3, '3V3');
  near(parseValue('5V6'), 5.6, '5V6');
  near(parseValue('2A5', 'A'), 2.5, '2A5');
  near(parseValue('3V3 rail'), 3.3, 'a word after a space is fine');
});

test('the letter is not a decimal point when a unit or degree sign follows its digits', () => {
  assert.notEqual(parseValue('3V3Ω'), 3.3);
  assert.notEqual(parseValue('1V2°'), 1.2);
});
