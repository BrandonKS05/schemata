// Part ids (public/partid.js, #64): checkId(circuit, oldId, newId) -> { ok, why }, renameId(circuit, oldId, newId).
// Plain circuit objects: { components: [{ id, ... }], wires: [{ from: 'ID.pin', to: 'ID.pin', via }] }.
// Assumed shape (the issue leaves it open): renameId changes `circuit` in place, as renameComp does today; its return value is not used.
// Assumed: renaming a part to its own id, or to a case change of its own id ("r1" for "R1"), is ok (not a duplicate of *another* part).
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { checkId, renameId } = require('../public/partid.js');

const circuit = () => ({
  components: [{ id: 'R1', type: 'resistor', value: '1k' }, { id: 'R10', type: 'resistor', value: '2k' }, { id: 'LED1', type: 'led' }, { id: 'V1', type: 'dc_source' }],
  wires: [
    { from: 'V1.+', to: 'R1.1', via: [] },
    { from: 'R1.2', to: 'LED1.A', via: [{ x: 1, y: 2 }] },
    { from: 'R10.1', to: 'R1.1', via: [] },
    { from: 'LED1.K', to: 'V1.-', via: [] },
  ],
});

test('checkId: a fresh simple id is ok', () => {
  const r = checkId(circuit(), 'R1', 'R2');
  assert.equal(r.ok, true);
});

test('checkId: empty ids are refused, with a reason', () => {
  for (const bad of ['', undefined, null]) {
    const r = checkId(circuit(), 'R1', bad);
    assert.equal(r.ok, false);
    assert.equal(typeof r.why, 'string');
    assert.ok(r.why.length > 0);
  }
});

test('checkId: an id containing "." is refused ("R1.5")', () => {
  const r = checkId(circuit(), 'R1', 'R1.5');
  assert.equal(r.ok, false);
  assert.ok(r.why.length > 0);
});

test('checkId: an id containing whitespace is refused', () => {
  for (const bad of ['R 2', 'R\t2', 'R\n2', 'R 2']) {
    const r = checkId(circuit(), 'R1', bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.ok(r.why.length > 0);
  }
});

test('checkId: another part\'s id is refused, also when only the case differs', () => {
  for (const bad of ['R10', 'r10', 'led1', 'Led1']) {
    const r = checkId(circuit(), 'R1', bad);
    assert.equal(r.ok, false, bad);
    assert.ok(r.why.length > 0);
  }
});

test('checkId: the part\'s own id (or its own id in another case) is not a clash', () => {
  assert.equal(checkId(circuit(), 'R1', 'R1').ok, true);
  assert.equal(checkId(circuit(), 'R1', 'r1').ok, true);
});

test('checkId: an ok result has no need for a reason, a refusal does', () => {
  assert.equal(checkId(circuit(), 'R1', 'R_load').ok, true);
  assert.equal(typeof checkId(circuit(), 'R1', 'R.x').why, 'string');
});

test('renameId: the part gets the new id, other parts keep theirs', () => {
  const c = circuit();
  renameId(c, 'R1', 'Rload');
  assert.deepEqual(c.components.map((p) => p.id), ['Rload', 'R10', 'LED1', 'V1']);
  assert.equal(c.components[0].value, '1k');
});

test('renameId: every wire end of that part is rewritten, both from and to', () => {
  const c = circuit();
  renameId(c, 'R1', 'Rload');
  assert.deepEqual(c.wires.map((w) => [w.from, w.to]), [
    ['V1.+', 'Rload.1'],
    ['Rload.2', 'LED1.A'],
    ['R10.1', 'Rload.1'],
    ['LED1.K', 'V1.-'],
  ]);
});

test('renameId: a part whose id merely starts with the old id ("R10" for "R1") is not touched', () => {
  const c = circuit();
  renameId(c, 'R1', 'R2');
  assert.ok(c.wires.some((w) => w.from === 'R10.1'));
  assert.ok(c.components.some((p) => p.id === 'R10'));
});

test('renameId: a wire end with no pin ("R1") is rewritten too, and via points are kept', () => {
  const c = circuit();
  c.wires.push({ from: 'R1', to: 'V1.+', via: [] });
  renameId(c, 'R1', 'R9');
  assert.equal(c.wires[4].from, 'R9');
  assert.deepEqual(c.wires[1].via, [{ x: 1, y: 2 }]);
});

test('renameId: afterwards every wire end still names a part', () => {
  const c = circuit();
  renameId(c, 'LED1', 'D_status');
  const ids = new Set(c.components.map((p) => p.id));
  for (const w of c.wires) for (const e of [w.from, w.to]) assert.ok(ids.has(e.split('.')[0]), e);
});

test('wiring: renameComp uses partid.js; index.html loads it before app.js', () => {
  const root = path.join(__dirname, '..', 'public');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const at = html.indexOf('src="/partid.js"');
  assert.ok(at >= 0, 'index.html has a script tag for /partid.js');
  assert.ok(at < html.indexOf('src="/app.js"'), 'partid.js loads before app.js');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const fn = app.slice(app.indexOf('function renameComp'), app.indexOf('function rotateSelected'));
  assert.ok(/checkId\(/.test(fn), 'renameComp calls checkId');
  assert.ok(/renameId\(/.test(fn), 'renameComp calls renameId');
  assert.ok(/toast\(/.test(fn), 'renameComp shows the refusal in a toast');
});

// ---- nextId (#112): PartId.nextId(circuit, prefix) -> first prefix+N (N >= 1) not used by any part id, in any case.
const { nextId } = require('../public/partid.js');
const withIds = (...ids) => ({ components: ids.map((id) => ({ id, type: 'resistor' })), wires: [] });

test('nextId: an empty or missing circuit gives prefix + 1', () => {
  assert.equal(nextId(withIds(), 'R'), 'R1');
  assert.equal(nextId({}, 'R'), 'R1');
});

test('nextId: skips ids in use', () => {
  assert.equal(nextId(withIds('R1'), 'R'), 'R2');
  assert.equal(nextId(withIds('R1', 'R2', 'C1'), 'R'), 'R3');
  assert.equal(nextId(withIds('R1', 'R3'), 'R'), 'R2', 'first gap');
});

test('nextId: ids that differ only in case count as used', () => {
  assert.equal(nextId(withIds('r1'), 'R'), 'R2');
  assert.equal(nextId(withIds('R1', 'r2'), 'R'), 'R3');
  assert.equal(nextId(withIds('R1'), 'r'), 'r2');
});

test('nextId: other prefixes do not interfere', () => {
  assert.equal(nextId(withIds('R1', 'R2'), 'C'), 'C1');
  assert.equal(nextId(withIds('LED1'), 'L'), 'L1');
});

test('nextId: the result has no dot or whitespace and passes checkId', () => {
  const c = withIds('r1', 'R2', 'R3');
  const id = nextId(c, 'R');
  assert.equal(id, 'R4');
  assert.ok(!/[.\s]/.test(id));
  const added = { components: c.components.concat([{ id, type: 'resistor' }]), wires: [] };
  assert.equal(checkId(added, id, id).ok, true);
});

test('nextId: app.js nextId calls PartId.nextId', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const i = app.indexOf('function nextId');
  const fn = app.slice(i, app.indexOf('function freeSpot', i));
  assert.ok(/PartId\.nextId\(/.test(fn));
});
