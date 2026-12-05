'use strict';
// #210 review: the morph's wireframe must land on exactly what the desk scene draws. The scene strokes
// AlignView.sceneLines, and its wireframe (AlignView.wireframeOf / scene.wireframe()) is cut from the same lines, each
// piece carrying its line's style. These tests hold the two together.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const AlignView = require('../public/deskscene-view.js');

const W = 700, H = 620;
const styleOf = (s) => JSON.stringify([s.alpha, s.width, s.dash || []]);

// a 2D context that records each stroke: its style and its path
function recorder() {
  const strokes = []; let path = [], st = {};
  const ctx = new Proxy({}, {
    get(o, k) {
      if (k === 'beginPath') return () => { path = []; };
      if (k === 'moveTo' || k === 'lineTo') return (x, y) => path.push([x, y]);
      if (k === 'setLineDash') return (d) => { st.dash = d.slice(); };
      if (k === 'stroke') return () => strokes.push({ path: path.slice(), alpha: Number(/,([\d.]+)\)$/.exec(String(o.strokeStyle))[1]), width: o.lineWidth, dash: st.dash || [] });
      if (k in o) return o[k];
      return () => {};
    },
    set(o, k, v) { o[k] = v; return true; },
  });
  return { ctx, strokes };
}
function drawOnce(angle, locked) {
  const rec = recorder(), queue = [];
  globalThis.requestAnimationFrame = (cb) => { queue.push(cb); return queue.length; };
  globalThis.cancelAnimationFrame = () => {};
  const canvas = { clientWidth: W, clientHeight: H, width: W, height: H, getContext: () => rec.ctx };
  const scene = AlignView.createScene(canvas, { reducedMotion: true, angle });
  if (locked) scene.set({ locked: true });
  queue.splice(0).forEach((cb) => cb(0));
  return { strokes: rec.strokes, scene };
}

for (const [angle, locked] of [[112, false], [90, false], [90, true]]) {
  test(`the scene strokes exactly its sceneLines, in their styles (${angle}°, ${locked ? 'locked' : 'not locked'})`, () => {
    const { strokes } = drawOnce(angle, locked);
    const drawn = strokes.filter((s) => s.alpha > 0.1);   // the desk grid (0.08) is not one of the lines
    const lines = AlignView.sceneLines(angle, locked);
    assert.equal(drawn.length, lines.length, 'one stroke per line');
    drawn.forEach((s, i) => assert.equal(styleOf(s), styleOf(lines[i]), `line ${i} (${lines[i].key})`));
  });

  test(`every wireframe piece has its line's style, lies on it, and dashes on from the piece before (${angle}°, ${locked ? 'locked' : 'not locked'})`, () => {
    const { scene } = drawOnce(angle, locked);
    const wf = scene.wireframe(), same = AlignView.wireframeOf(angle, locked, W, H);
    assert.deepEqual(wf, same, 'the scene\'s wireframe() is wireframeOf at its angle and size');
    const lines = AlignView.sceneLines(angle, locked);
    assert.ok(wf.edges.length <= 150, 'within the morph\'s 150-segment cap: ' + wf.edges.length);
    const seen = new Set(), lastEnd = {};
    wf.edges.forEach(([i, j, st], n) => {
      assert.ok(st && Number.isInteger(st.line), 'piece ' + n + ' says which line it is part of');
      const ln = lines[st.line];
      assert.equal(st.key, ln.key);
      assert.equal(styleOf(st), styleOf(ln), `piece ${n} is in its line's style (${ln.key})`);
      seen.add(st.line);
      // both ends lie on the line as projected
      const a = wf.points[i], b = wf.points[j];
      assert.ok(onLine(a, st.line, angle, locked) && onLine(b, st.line, angle, locked), `piece ${n} lies on ${ln.key}`);
      if (st.line in lastEnd) assert.ok(Math.abs(st.dashOffset - lastEnd[st.line]) < 1e-6, `piece ${n} dashes on from the one before`);
      else assert.equal(st.dashOffset, 0, 'a line\'s first piece starts its dash');
      lastEnd[st.line] = st.dashOffset + Math.hypot(b.x - a.x, b.y - a.y);
    });
    assert.equal(seen.size, lines.length, 'every line is in the wireframe');
  });
}

// is the point on one of the line's sides, as drawn? (the line's corners are where wireframeOf puts its first pieces' starts)
function onLine(p, idx, angle, locked) {
  const wf = AlignView.wireframeOf(angle, locked, W, H);
  const corners = [];
  wf.edges.forEach(([i, , st]) => { if (st.line === idx) corners.push(wf.points[i]); });
  const ends = wf.edges.filter(([, , st]) => st.line === idx).map(([, j]) => wf.points[j]);
  const all = corners.concat(ends);
  // collinear with some pair of consecutive points of this line
  return all.some((c, k) => all.some((d) => {
    if (c === d) return false;
    const cross = (d.x - c.x) * (p.y - c.y) - (d.y - c.y) * (p.x - c.x);
    return Math.abs(cross) < 1e-6 * (1 + Math.hypot(d.x - c.x, d.y - c.y) ** 2) && p.x >= Math.min(c.x, d.x) - 1e-6 && p.x <= Math.max(c.x, d.x) + 1e-6;
  }));
}

test('the morph hands each wire piece its style, so it is drawn as the scene draws it', () => {
  const to = AlignView.wireframeOf(112, false, W, H);
  const from = { points: to.points.map((p) => ({ x: p.x + 50, y: p.y })), edges: [] };
  const f = AlignView.morphFrame(1, from, to);
  assert.equal(f.wire.length, to.edges.length);
  f.wire.forEach((w, n) => assert.deepEqual(w.style, to.edges[n][2]));
  assert.deepEqual(f.wire.find((w) => w.style.key === 'zone').style.dash, [7, 6], 'the paper zone is dashed, as the scene draws it before Locked');
});
