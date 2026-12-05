// Desk setup flow (public/setupflow.js, #149): SetupFlow.create(opts) -> { dispatch(event), state() }.
// Phases 'scan' -> 'align' -> 'locked' -> 'done'; state() is { phase, reason, reducedMotion }.
// Assumed (the issue leaves them open):
//   - events are the plain strings named in the issue: dispatch('skip'), dispatch('camera-ok'), ...
//   - "all checks pass" comes from opts.checksOk, a function returning true/false, read when 'enter' arrives
//   - opts.reducedMotion is reported back in state().reducedMotion
//   - the flow starts in phase 'scan' with reason null; once 'done', further events change nothing
//   - reason after the normal lock-shown is some string other than 'skip', 'anyway' and 'nocamera'
//   - the module is the global SetupFlow; module.exports is either it or has it as .SetupFlow
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const mod = require('../public/setupflow.js');
const SetupFlow = mod.SetupFlow || mod;

const pub = (f) => path.join(__dirname, '..', 'public', f);
const mk = (opts) => SetupFlow.create(Object.assign({ checksOk: () => false }, opts));
const flow = (...events) => { const f = mk(); events.forEach(e => f.dispatch(e)); return f; };
const atAlign = (opts) => { const f = mk(opts); f.dispatch('camera-ok'); f.dispatch('scan-done'); return f; };

test('starts in scan with no reason', () => {
  assert.deepEqual(mk().state(), { phase: 'scan', reason: null, reducedMotion: false });
});

test('reducedMotion is reported', () => {
  assert.equal(mk({ reducedMotion: true }).state().reducedMotion, true);
  assert.equal(mk({ reducedMotion: false }).state().reducedMotion, false);
});

test('camera-ok stays in scan; scan-done moves to align; align-locked to locked; lock-shown to done', () => {
  const f = mk();
  f.dispatch('camera-ok');
  assert.equal(f.state().phase, 'scan');
  f.dispatch('scan-done');
  assert.equal(f.state().phase, 'align');
  f.dispatch('align-locked');
  assert.equal(f.state().phase, 'locked');
  f.dispatch('lock-shown');
  const s = f.state();
  assert.equal(s.phase, 'done');
  assert.ok(s.reason && !['skip', 'anyway', 'nocamera'].includes(s.reason), 'reason ' + s.reason);
});

test('skip from scan, align and locked goes to done with reason skip', () => {
  for (const f of [flow('skip'), flow('camera-ok', 'skip'), flow('camera-ok', 'scan-done', 'skip'), flow('camera-ok', 'scan-done', 'align-locked', 'skip')]) {
    assert.equal(f.state().phase, 'done');
    assert.equal(f.state().reason, 'skip');
  }
});

test('start-anyway from align goes to done with reason anyway', () => {
  const f = atAlign();
  f.dispatch('start-anyway');
  assert.deepEqual([f.state().phase, f.state().reason], ['done', 'anyway']);
});

test('start-anyway does nothing in scan or locked', () => {
  const s = flow('camera-ok');
  s.dispatch('start-anyway');
  assert.deepEqual([s.state().phase, s.state().reason], ['scan', null]);
  const l = flow('camera-ok', 'scan-done', 'align-locked');
  l.dispatch('start-anyway');
  assert.deepEqual([l.state().phase, l.state().reason], ['locked', null]);
});

test('enter in align finishes only when all checks pass', () => {
  let ok = false;
  const f = atAlign({ checksOk: () => ok });
  f.dispatch('enter');
  assert.equal(f.state().phase, 'align', 'checks not passing: Return does nothing');
  ok = true;
  f.dispatch('enter');
  assert.equal(f.state().phase, 'done');
});

test('enter does nothing in scan or locked, even with checks passing', () => {
  const s = mk({ checksOk: () => true });
  s.dispatch('camera-ok'); s.dispatch('enter');
  assert.equal(s.state().phase, 'scan');
  const l = mk({ checksOk: () => true });
  ['camera-ok', 'scan-done', 'align-locked', 'enter'].forEach(e => l.dispatch(e));
  assert.equal(l.state().phase, 'locked');
});

test('camera-fail before the scan or during it goes to done with reason nocamera, whatever the code', () => {
  for (const code of [undefined, 'denied', 'busy', 'NotAllowedError', 7]) {
    const a = mk(); a.dispatch(code === undefined ? 'camera-fail' : { type: 'camera-fail', code });
    assert.deepEqual([a.state().phase, a.state().reason], ['done', 'nocamera'], 'before ' + code);
    const b = mk(); b.dispatch('camera-ok'); b.dispatch(code === undefined ? 'camera-fail' : { type: 'camera-fail', code });
    assert.deepEqual([b.state().phase, b.state().reason], ['done', 'nocamera'], 'during ' + code);
  }
});

test('once done, later events change nothing', () => {
  const f = flow('skip');
  ['camera-ok', 'scan-done', 'align-locked', 'lock-shown', 'start-anyway', 'enter', 'camera-fail'].forEach(e => f.dispatch(e));
  assert.deepEqual([f.state().phase, f.state().reason], ['done', 'skip']);
});

// ---- privacy: no setup module saves, stores or sends an image (checked on the source) ----
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');
test('privacy: setup modules never call toDataURL, toBlob, fetch(, localStorage or indexedDB', () => {
  const files = fs.readdirSync(pub('.')).filter(f => /^(setupflow|deskvision)\.js$|^(roomscan|deskscene).*\.js$/.test(f));
  assert.ok(files.includes('setupflow.js'), 'public/setupflow.js exists');
  for (const f of files) {
    const src = stripComments(fs.readFileSync(pub(f), 'utf8'));
    for (const bad of ['toDataURL', 'toBlob', 'fetch(', 'localStorage', 'indexedDB']) assert.ok(!src.includes(bad), `${f} uses ${bad}`);
  }
});

test('wiring: setupflow.js loads before app.js', () => {
  const html = fs.readFileSync(pub('index.html'), 'utf8');
  const a = html.indexOf('src="/setupflow.js"'), b = html.indexOf('src="/app.js"');
  assert.ok(a > 0, 'index.html has a setupflow.js script tag');
  assert.ok(a < b, 'setupflow.js comes before /app.js');
});
