// Desk Alignment view model (public/deskscene-view.js, #151): AlignView.model(alignState) ->
//   { angleText, hint, meter: {now, text}, checklist: [{key, label, ok, text}], outline, badge, hud: [{key, label, text}], ariaLabel }.
// alignState is a hand-made object shaped like DeskVision.createAlign's state() (#148):
//   { checks: {camera, angle, paper}, angle, angleText, hint, angleProgress (0-1), coverage (0-1), distanceCm, locked,
//     paper: {accepted, conf}, light: {mean, level} }   (paper and light are what the HUD needs; assumed to be passed in)
// Assumed: meter.now is angleProgress as a whole percent (0-100) and meter.text is the aria-valuetext, which contains the angle text;
//   checklist keys are camera, angle, paper (labels "Camera", "Screen angle", "Paper placed"); hud keys are angle, distance, paper,
//   coverage, light; the text of each hud row holds its value ("97°", "28 cm", "yes 80%", "85%", "good").
// Assumed: the module is the global AlignView; module.exports is either it or has it as .AlignView.
// morph and mixColor (#152) are not tested here.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const mod = require('../public/deskscene-view.js');
const A = mod.AlignView || mod;

const st = (o) => Object.assign({
  checks: { camera: true, angle: false, paper: false }, angle: 97, angleText: '97°', hint: 'Tilt toward you a little', angleProgress: 0.7,
  coverage: 0.42, distanceCm: 28.4, locked: false, paper: { accepted: false, conf: 0.2 }, light: { mean: 140, level: 'good' },
}, o);
const row = (rows, key) => rows.find(r => r.key === key);

test('model: the angle is shown big as text, and the hint is passed through', () => {
  const m = A.model(st({}));
  assert.equal(m.angleText, '97°');
  assert.equal(m.hint, 'Tilt toward you a little');
});

test('model: the meter carries the progress as a percent and a spoken value with the angle', () => {
  const m = A.model(st({ angleProgress: 0.7 }));
  assert.equal(m.meter.now, 70);
  assert.equal(typeof m.meter.text, 'string');
  assert.ok(m.meter.text.includes('97°'), m.meter.text);
  assert.equal(A.model(st({ angleProgress: 1 })).meter.now, 100);
  assert.equal(A.model(st({ angleProgress: 0 })).meter.now, 0);
});

test('model: an angle out of range keeps the outline dashed and shows no badge', () => {
  const m = A.model(st({ angle: 97, checks: { camera: true, angle: false, paper: false } }));
  assert.equal(m.outline, 'dashed');
  assert.equal(m.badge, '');
});

test('model: in range but not locked is still dashed with no badge', () => {
  const m = A.model(st({ angle: 90, angleText: '90°', hint: 'Good angle', angleProgress: 1, checks: { camera: true, angle: true, paper: false } }));
  assert.equal(m.angleText, '90°');
  assert.equal(m.outline, 'dashed');
  assert.equal(m.badge, '');
});

test('model: locked makes the outline solid and the badge "Locked"', () => {
  const m = A.model(st({ angle: 90, angleText: '90°', angleProgress: 1, locked: true, checks: { camera: true, angle: true, paper: true }, coverage: 0.95, paper: { accepted: true, conf: 0.9 } }));
  assert.equal(m.outline, 'solid');
  assert.equal(m.badge, 'Locked');
});

test('model: a null angle (no lid sensor) gives text with no "null" or "NaN" and still a sentence', () => {
  const m = A.model(st({ angle: null, angleText: '', hint: 'Screen angle unavailable', angleProgress: 1, checks: { camera: true, angle: true, paper: false } }));
  assert.equal(typeof m.angleText, 'string');
  assert.ok(!/null|NaN|undefined/.test(m.angleText + m.meter.text + m.ariaLabel), JSON.stringify(m));
  assert.equal(m.hint, 'Screen angle unavailable');
  assert.ok(m.ariaLabel.length > 10);
});

test('checklist: Camera, Screen angle, Paper placed, with ok mirrored from checks', () => {
  const m = A.model(st({ checks: { camera: true, angle: false, paper: true } }));
  assert.deepEqual(m.checklist.map(x => [x.key, x.label, x.ok]), [['camera', 'Camera', true], ['angle', 'Screen angle', false], ['paper', 'Paper placed', true]]);
});

test('checklist: each item has text, and the text differs between ok and not ok (not colour alone)', () => {
  const on = A.model(st({ checks: { camera: true, angle: true, paper: true } })).checklist;
  const off = A.model(st({ checks: { camera: false, angle: false, paper: false } })).checklist;
  on.forEach((x, i) => {
    assert.equal(typeof x.text, 'string');
    assert.ok(x.text.length > 0, x.key + ' has text');
    assert.notEqual(x.text, off[i].text, x.key + ': ok and not-ok read the same');
  });
});

test('hud: angle, distance, paper, coverage and light, each with its real value', () => {
  const m = A.model(st({ coverage: 0.85, paper: { accepted: true, conf: 0.8 }, distanceCm: 28.4 }));
  assert.deepEqual(m.hud.map(r => r.key), ['angle', 'distance', 'paper', 'coverage', 'light']);
  m.hud.forEach(r => { assert.equal(typeof r.label, 'string'); assert.equal(typeof r.text, 'string'); });
  assert.ok(row(m.hud, 'angle').text.includes('97°'));
  assert.ok(row(m.hud, 'distance').text.includes('28'));
  assert.ok(/yes/i.test(row(m.hud, 'paper').text) && row(m.hud, 'paper').text.includes('80%'), row(m.hud, 'paper').text);
  assert.ok(row(m.hud, 'coverage').text.includes('85%'));
  assert.ok(row(m.hud, 'light').text.includes('good'));
});

test('hud: no paper reads "no"', () => {
  const m = A.model(st({ paper: { accepted: false, conf: 0.1 } }));
  assert.ok(/no/i.test(row(m.hud, 'paper').text) && !/yes/i.test(row(m.hud, 'paper').text), row(m.hud, 'paper').text);
});

test('ariaLabel: a sentence with the angle, mentioning Locked only when locked', () => {
  const open = A.model(st({}));
  assert.ok(open.ariaLabel.includes('97°'), open.ariaLabel);
  assert.ok(/[a-z]{3,} [a-z]{2,}/i.test(open.ariaLabel));
  assert.ok(!/locked/i.test(open.ariaLabel));
  const locked = A.model(st({ locked: true, checks: { camera: true, angle: true, paper: true } }));
  assert.ok(/locked/i.test(locked.ariaLabel), locked.ariaLabel);
});

test('wiring: deskscene-view.js loads before app.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const a = html.indexOf('src="/deskscene-view.js"');
  assert.ok(a > 0 && a < html.indexOf('src="/app.js"'));
});
