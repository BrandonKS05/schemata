'use strict';

// Review of #375 (#357; core's tests, test-writer's are in tests/far-coordinates.test.js): far coordinates are pulled in once by
// normalize(), so the stored circuit is sane; far parts each get their own slot; far wire bend points and net labels are handled.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalize } = require('../lib/normalize');
require('../public/schematic');
const { render } = globalThis.Schematic;

const R = (id, x, y) => ({ id, type: 'resistor', x, y, rotation: 0, value: '1k' });
const scan = (circuit) => normalize({ kind: 'schematic', circuit });

test('normalize() stores the pulled-in coordinates, says so, and render() then has nothing left to move', () => {
  const r = scan({ components: [R('R1', 20, 20), R('R2', 1e9, 20), R('R3', 60, 20)], wires: [{ from: 'R1.2', to: 'R3.1' }] });
  const r2 = r.circuit.components.find((c) => c.id === 'R2');
  assert.ok(r2.x >= -100 && r2.x <= 160, 'stored R2.x ' + r2.x);
  assert.match(r2.unclear, /far outside the page/);
  assert.ok(r.analysis.warnings.some((w) => /R2/.test(w) && /moved/i.test(w)), JSON.stringify(r.analysis.warnings));
  // a 10-unit drag from the stored position stays next to the rest (the app moves from the stored numbers)
  const dragged = Object.assign({}, r2, { x: r2.x + 10 });
  const d = render({ components: r.circuit.components.map((c) => (c.id === 'R2' ? dragged : c)), wires: r.circuit.wires });
  assert.equal(d.parts.find((p) => p.id === 'R2').x, r2.x + 10);
  assert.ok(!d.problems.some((l) => /far outside/.test(l)), JSON.stringify(d.problems));
});

test('25 parts far out in one direction each get their own slot along the edge', () => {
  const comps = [R('R1', 20, 20), R('R2', 60, 20)];
  for (let i = 0; i < 25; i++) comps.push(R('F' + i, 1e9, 20));
  const r = scan({ components: comps, wires: [] }).circuit.components;
  const spots = r.filter((c) => c.id.startsWith('F')).map((c) => c.x + ',' + c.y);
  assert.equal(new Set(spots).size, 25, spots.join(' '));
  for (const c of r) assert.ok(c.x >= -100 && c.x <= 1000 && c.y >= -100 && c.y <= 1000, c.id + ' at ' + c.x + ',' + c.y);
  // and no two closer than 8 units on both axes, the in-range parts included
  for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
    assert.ok(Math.abs(r[i].x - r[j].x) >= 8 || Math.abs(r[i].y - r[j].y) >= 8, `${r[i].id} and ${r[j].id} overlap`);
  }
});

test('pulled-in parts land where the editor can hold them (Schematic.EDIT_BOUNDS), so the first nudge moves them one step', () => {
  const B = globalThis.Schematic.EDIT_BOUNDS;
  const clamp = (v) => Math.max(B.lo, Math.min(B.hi, v));   // app.js moveSelected / drag
  for (const comps of [[R('R1', 4, 20), R('R2', -1e9, 20)], [R('R1', 4, 4), R('R2', -1e9, -1e9)], [R('R1', 300, 20), R('R2', 1e9, 20)], [R('R1', 20, 300), R('R2', 20, 1e9)]]) {
    const c = scan({ components: comps, wires: [] }).circuit.components;
    for (const p of c) {
      assert.ok(p.x >= B.lo && p.x <= B.hi && p.y >= B.lo && p.y <= B.hi, `${p.id} at ${p.x},${p.y}`);
      assert.equal(p.x % 2, 0, 'even, as drags snap: ' + p.x);
    }
    const moved = c.find((p) => p.id === 'R2');
    assert.equal(clamp(moved.x + 2), moved.x + 2 > B.hi ? B.hi : moved.x + 2, 'a nudge right moves at most one step');
    assert.ok(Math.abs(clamp(moved.x - 2) - moved.x) <= 2, 'a nudge left moves at most one step');
    assert.ok(c.filter((p) => p.id !== 'R2').every((p) => Math.abs(p.x - moved.x) >= 8 || Math.abs(p.y - moved.y) >= 8), 'not on top of R1');
  }
});

test('the editor reads its drag and nudge bounds from Schematic.EDIT_BOUNDS, not its own numbers', () => {
  const app = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/app.js'), 'utf8');
  assert.match(app, /GRID_MAX = Schematic\.EDIT_BOUNDS\.hi/);
  assert.ok(!/clamp\([^)]*, [24], GRID_MAX\)/.test(app), 'no literal lower bound left in a clamp');
});

test('a far wire bend point is dropped and a far net label pulled in, both said', () => {
  const r = scan({ components: [R('R1', 20, 20), R('R2', 60, 20)], wires: [{ from: 'R1.2', to: 'R2.1', via: [{ x: 5e9, y: 3 }, { x: 40, y: 30 }] }], labels: [{ text: 'VCC', x: -1e7, y: 10 }] });
  assert.deepEqual(r.circuit.wires[0].via, [{ x: 40, y: 30 }]);
  const l = r.circuit.labels[0];
  assert.ok(l.x >= -100 && l.x <= 1000, 'label at ' + l.x);
  assert.ok(r.analysis.warnings.some((w) => /VCC/.test(w) && /bend point/.test(w)), JSON.stringify(r.analysis.warnings));
  // render() does the same for a circuit that did not come through normalize()
  const d = render({ components: [R('R1', 20, 20), R('R2', 60, 20)], wires: [{ from: 'R1.2', to: 'R2.1', via: [{ x: 5e9, y: 3 }] }], labels: [{ text: 'VCC', x: -1e7, y: 10 }] });
  assert.ok(d.width < 5000, 'width ' + d.width);
  assert.ok(d.problems.some((p) => /bend point/.test(p) && /VCC/.test(p)), JSON.stringify(d.problems));
});

// Round 3: a drawing reopened from the Recent list is pulled in the way a scan is. It gets the "check" note and the
// problems line, and the moved positions are saved back, so a second open moves nothing and says nothing. This runs
// app.js's own openRecent, recentList, recentWrite and problems line (extracted from the source) on a fake
// localStorage, headless.
test('reopening a saved far-out drawing notes the move once and saves it; a second open says nothing (review of #375)', () => {
  const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
  require('../public/recent');
  require('../public/scanmath');
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const grab = (re) => { const m = re.exec(app); assert.ok(m, 'app.js has ' + re); return m[0]; };
  const src = [grab(/function copy\(o\) \{[^\n]*\}/), grab(/function recentList\(\) \{[^\n]*\}/), grab(/function recentWrite\(list\) \{[^\n]*\}/),
    grab(/function openRecent\(item\) \{[\s\S]*?\n  \}(?=\n  function renderRecent)/), 'function problemsNow(d) { ' + grab(/var problems = \(d \? d\.problems[^\n]*/) + ' return problems; }'].join('\n');
  const store = new Map(), noop = () => {};
  const els = new Proxy({}, { get: (t, k) => (t[k] = t[k] || { hidden: false, innerHTML: '', close: noop, replaceChildren: noop }) });
  const ctx = {
    Schematic: globalThis.Schematic, ScanMath: globalThis.ScanMath, Recent: globalThis.Recent, JSON,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    state: {}, CAM: {}, LV: {}, PHASE: { now: 'locked' }, els,
  };
  for (const f of ['saveRecent', 'retake', 'renderChat', 'clearDesc', 'histReset', 'liveStop', 'setEditable', 'setChip', 'renderPaper', 'renderMeta', 'renderDesc', 'renderHud', 'setPhase', 'renderCam', 'toast']) ctx[f] = noop;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const saved = { id: 'd1', title: 'Old drawing', at: 1000, circuit: { components: [R('R1', 20, 20), R('R2', -1e9, 20)], wires: [{ from: 'R1.2', to: 'R2.1' }], labels: [] } };
  globalThis.Recent.write(ctx.localStorage, [saved]);

  vm.runInContext('openRecent(recentList()[0])', ctx);
  const r2 = ctx.state.circuit.components.find((c) => c.id === 'R2');
  assert.ok(r2.x >= 4 && r2.x <= 300, 'R2 pulled in: ' + r2.x);
  assert.match(r2.unclear, /far outside the page; moved to/, 'the moved part is marked to check');
  const line = vm.runInContext('problemsNow({ problems: [] })', ctx);
  assert.equal(line.length, 1); assert.match(line[0], /^Moved R2 next to the rest of the drawing/);
  const stored = globalThis.Recent.read(ctx.localStorage);
  assert.equal(stored.length, 1); assert.equal(stored[0].at, 1000, 'saved back in place, not moved to the top as new');
  assert.deepEqual([stored[0].circuit.components[1].x, stored[0].circuit.components[1].y], [r2.x, r2.y], 'the pulled-in positions are saved');

  vm.runInContext('openRecent(recentList()[0])', ctx);
  const again = ctx.state.circuit.components.find((c) => c.id === 'R2');
  assert.deepEqual([again.x, again.y], [r2.x, r2.y], 'nothing moves on the second open');
  assert.equal((again.unclear.match(/far outside the page/g) || []).length, 1, 'no second note: ' + again.unclear);
  assert.equal(vm.runInContext('problemsNow({ problems: [] })', ctx).length, 0, 'no problems line on the second open');
});
