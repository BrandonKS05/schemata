// Tab must not reach the hidden result panel in the scan phase (#221). Static checks on public/style.css, index.html and app.js; no DOM.
// Assumed: the fix is either CSS (`main.phase-scan .result` gets `visibility: hidden` or `display: none`) or script (app.js sets `inert` on
// #resultCard while the phase is scan); and a visible control that opens the Recent list sits OUTSIDE the result panel (a <button> whose
// text is or starts with "Recent", not hidden, not in a dialog), so the first screen has a way to it by mouse and keyboard.
// Not covered (needs a browser): that Tab from the shutter lands on the next visible control, and that the panel is tabbable again after a freeze.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const css = read('style.css'), html = read('index.html'), app = read('app.js');
const ruleBody = (sel) => { const m = new RegExp('(?:^|[\\n}])\\s*' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}').exec(css); return m ? m[1] : null; };

test('the scan-phase result panel is taken out of the tab order (CSS or inert)', () => {
  const body = ruleBody('main.phase-scan .result');
  assert.ok(body, 'the scan-phase rule exists');
  const byCss = /visibility:\s*hidden|display:\s*none/.test(body);
  const byInert = /resultCard[^\n;]*inert|inert[^\n;]*resultCard/.test(app);
  assert.ok(byCss || byInert, 'neither visibility:hidden/display:none in the rule nor inert in app.js: ' + body.trim());
});

test('a hidden-by-CSS panel is only hidden in the scan phase', () => {
  for (const m of css.matchAll(/(?:^|[\n}])\s*([^{}@]*\.result[^{}]*)\{([^}]*(?:visibility:\s*hidden|display:\s*none)[^}]*)\}/g)) {
    assert.ok(/phase-scan/.test(m[1]) || /\[hidden\]/.test(m[1]), `${m[1].trim()} hides the result panel outside the scan phase`);
  }
});

test('the result panel is shown again once the phase leaves scan (no rule hides it for the other phases)', () => {
  assert.ok(!/main\.phase-(locked|read)[^{]*\.result[^{]*\{[^}]*visibility:\s*hidden/.test(css));
  assert.ok(!/main\.phase-(locked|read)[^{]*\.result[^{]*\{[^}]*display:\s*none/.test(css));
});

test('a visible Recent button lives outside the result panel', () => {
  const start = html.indexOf('<section class="panel result"');
  assert.ok(start > 0);
  const end = html.indexOf('</section>', start);
  const outside = html.slice(0, start) + html.slice(end);
  const withoutDialogs = outside.replace(/<dialog[\s\S]*?<\/dialog>/g, '').replace(/<div class="sheet"[\s\S]*?<\/div>\s*<\/div>/g, '');
  const btns = [...withoutDialogs.matchAll(/<button([^>]*)>\s*(?:<[^>]+>\s*)*Recent\b/gi)].filter(m => !/\bhidden\b/.test(m[1]));
  assert.ok(btns.length > 0, 'a <button> reading "Recent" outside the result panel');
});

test('app.js opens the Recent list from that control too', () => {
  assert.ok((app.match(/recentDialog\.showModal\(\)/g) || []).length >= 1);
  assert.ok(/recentStartBtn|data-recent|\[data-act=['"]recent['"]\]/.test(app) || (html.match(/id="recent\w*Btn"/g) || []).length >= 2, 'a second Recent control is wired');
});
