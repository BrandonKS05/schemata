// #228 round 1: the Id field's width is its whole box (padding and border included), so 11ch showed about 9 characters.
// Static: #popId is at least 10ch of text plus its padding and border (calc(Nch + Mpx) with N >= 10 and M >= 16, or a
// content-box width of 10ch or more). The headless check (10 digits fit, scrollWidth <= clientWidth) is in the PR.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');

test('#popId leaves room for 10 characters inside its padding and border', () => {
  const m = /(?:^|\n)#popId\s*\{([^}]*)\}/.exec(css);
  assert.ok(m, 'a #popId rule');
  const body = m[1];
  const calc = /width:\s*calc\(\s*([\d.]+)ch\s*\+\s*([\d.]+)px\s*\)/.exec(body);
  const content = /box-sizing:\s*content-box/.test(body) && /(?:^|[;\s])width:\s*([\d.]+)ch/.exec(body);
  assert.ok((calc && Number(calc[1]) >= 10 && Number(calc[2]) >= 16) || (content && Number(content[1]) >= 10), body.trim());
});
