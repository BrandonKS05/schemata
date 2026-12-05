// Long part ids in the Simulate table are shown whole, so two that differ only at the end can be told apart (#303).
// Assumed: .sim-table .sim-name no longer cuts the id (no max-width, no text-overflow: ellipsis, no nowrap) and wraps it anywhere; the Part
// column is given at least 40% of the table; the row text is the whole id. The rendered check (1280 px, two ids sharing a long prefix) is
// done headless in the PR; here the CSS and the row text are checked.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const SimRows = require('../public/simrows.js');

const block = (sel) => { const m = new RegExp('(?:^|[\\n}])\\s*' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}').exec(css); return m ? m[1] : null; };

test('the id is not cut: no ellipsis, no max-width, no nowrap; it wraps anywhere', () => {
  const b = block('.sim-table .sim-name');
  assert.ok(b, 'a .sim-name rule');
  assert.doesNotMatch(b, /text-overflow\s*:\s*ellipsis/);
  assert.doesNotMatch(b, /max-width/);
  assert.doesNotMatch(b, /white-space\s*:\s*nowrap/);
  assert.match(b, /overflow-wrap\s*:\s*anywhere/);
});

test('the Part column has at least 40% of the table', () => {
  const b = block('.sim-table th:first-child');
  assert.ok(b, 'a width for the Part header');
  const w = /width\s*:\s*(\d+)%/.exec(b);
  assert.ok(w && Number(w[1]) >= 40, b);
});

test('two ids sharing a long prefix: the rows carry each whole, so they differ', () => {
  const comps = [1, 24].map((n) => ({ id: 'R_FEEDBACK_NETWORK_STAGE_' + n, type: 'resistor', value: '1k' }));
  const r = { parts: Object.fromEntries(comps.map((c) => [c.id, { v: 1, i: 0.001, p: 0.001 }])) };
  const rows = SimRows.rows(comps, r);
  assert.deepEqual(rows.map((x) => x.id), comps.map((c) => c.id));
  assert.match(app, /<span class="sim-name"[^>]*>' \+ escapeHtml\(row\.id\) \+ '<\/span>/, 'the whole id is written into the cell');
});
