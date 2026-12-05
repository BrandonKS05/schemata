// Empty and no-photo states (#228). Pure helpers plus static checks; no DOM.
// Assumed interface:
//   States.askBar({ hasPhoto }) -> { hidden, disabled, reason }: with no photo, hidden true, or disabled true with a non-empty reason
//     (shown beside the bar); with a photo, { hidden: false, disabled: false, reason: '' }.
//   SimRows.emptyNote(components, result) -> string | null, for the Simulate table when there is nothing useful to show:
//     no parts -> "Nothing to simulate"; parts but no source (no battery, supply, voltage/current source) -> "No source: add a battery or
//     supply to simulate"; otherwise null.
// Static: app.js uses both, scrolls the inspector into view in renderInspector, and `.insp-tools input` can't shrink below 10 characters.
// Not covered (needs a browser): the 1024x700 layout itself, and Simulate turning off when the drawing is emptied.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
require('../public/schematic');
require('../public/simulate');
const States = require('../public/states.js');
const SimRows = require('../public/simrows.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

const c = (id, type, x, y, value = '', rotation = 0) => ({ id, type, x, y, rotation, value, notes: '' });
const w = (from, to) => ({ from, to, via: [] });
const run = (circuit) => ({ circuit, r: globalThis.Simulate.solve(globalThis.Schematic.render(circuit)) });

test('askBar: with no photo the bar is hidden, or disabled with a visible reason', () => {
  const v = States.askBar({ hasPhoto: false });
  assert.ok(v.hidden === true || (v.disabled === true && typeof v.reason === 'string' && v.reason.length > 5), JSON.stringify(v));
});

test('askBar: with a photo the bar is on, with no reason', () => {
  assert.deepEqual(States.askBar({ hasPhoto: true }), { hidden: false, disabled: false, reason: '' });
});

test('emptyNote: two resistors and no source say so instead of showing zeros', () => {
  const d = run({ components: [c('R1', 'resistor', 30, 10, '1k'), c('R2', 'resistor', 50, 30, '2k', 90), c('G', 'ground', 30, 50)], wires: [w('R1.2', 'R2.1'), w('R2.2', 'G.1'), w('R1.1', 'G.1')] });
  assert.match(SimRows.emptyNote(d.circuit.components, d.r), /^No source: add a battery or supply to simulate/);
});

test('emptyNote: a circuit with a battery gets no note', () => {
  const d = run({ components: [c('V1', 'battery', 10, 30, '12 V', 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 30, 50)], wires: [w('V1.1', 'R1.1'), w('R1.2', 'G.1'), w('V1.2', 'G.1')] });
  assert.equal(SimRows.emptyNote(d.circuit.components, d.r), null);
});

test('emptyNote: a current source counts as a source', () => {
  const d = run({ components: [c('I1', 'current_source', 10, 30, '1mA', 90), c('R1', 'resistor', 30, 10, '1k'), c('G', 'ground', 30, 50)], wires: [w('I1.1', 'R1.1'), w('R1.2', 'G.1'), w('I1.2', 'G.1')] });
  assert.equal(SimRows.emptyNote(d.circuit.components, d.r), null);
});

test('emptyNote: an emptied drawing says there is nothing to simulate', () => {
  assert.match(SimRows.emptyNote([], { ok: true, parts: {}, warnings: [] }), /^Nothing to simulate/);
  assert.match(SimRows.emptyNote([], null), /^Nothing to simulate/);
});

test('app.js uses askBar and emptyNote', () => {
  const app = read('app.js');
  assert.ok(/States\.askBar\(/.test(app));
  assert.ok(/SimRows\.emptyNote\(/.test(app));
  assert.ok(/Nothing to simulate/.test(app + read('simrows.js')));
});

test('selecting a part scrolls its inspector into view', () => {
  const app = read('app.js'), i = app.indexOf('function renderInspector');
  assert.ok(i >= 0);
  const body = app.slice(i, app.indexOf('\n  function ', i + 30));
  assert.ok(/inspector[^\n]*scrollIntoView|scrollIntoView[^\n]*inspector|els\.inspector\.scrollIntoView/.test(body), 'renderInspector scrolls #inspector into view');
});

test('the inspector inputs keep room for 10 characters', () => {
  const css = read('style.css');
  const m = /(?:^|\n)\.insp-tools input\s*\{([^}]*)\}/.exec(css);
  assert.ok(m);
  const minw = /min-width:\s*([\d.]+)(px|ch|em)/.exec(m[1]);
  assert.ok(minw, 'a min-width on .insp-tools input: ' + m[1].trim());
  const px = minw[2] === 'px' ? Number(minw[1]) : Number(minw[1]) * (minw[2] === 'ch' ? 7.5 : 12.5);
  assert.ok(px >= 75, `min-width ${minw[0]} is under 10 characters`);
});
