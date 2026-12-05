'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// Flatten the stylesheet into rules: { selectors, body, media } where media lists the enclosing @media/@supports conditions.
function parse(text, media) {
  const rules = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const prelude = text.slice(i, open).trim();
    let depth = 1, j = open + 1;
    while (j < text.length && depth) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; j++; }
    const inner = text.slice(open + 1, j - 1);
    if (/^@(media|supports|layer|container)\b/i.test(prelude)) {
      rules.push(...parse(inner, media.concat(prelude.replace(/\s+/g, ' '))));
    } else if (!prelude.startsWith('@')) {   // skips @keyframes, @font-face, etc.
      rules.push({
        selectors: prelude.split(',').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean),
        body: inner,
        media,
      });
    }
    i = j;
  }
  return rules;
}

const rules = parse(css, []);
const reduce = (r) => r.media.some((m) => /prefers-reduced-motion\s*:\s*reduce/i.test(m));
const noPref = (r) => r.media.some((m) => /prefers-reduced-motion\s*:\s*no-preference/i.test(m));
const decl = (body, prop) => {
  const out = [];
  body.replace(new RegExp('(?:^|[;\\s])' + prop + '\\s*:\\s*([^;]+)', 'gi'), (_, v) => { out.push(v.trim()); return ''; });
  return out;
};
const loops = (r) => decl(r.body, 'animation').concat(decl(r.body, 'animation-iteration-count')).some((v) => /\binfinite\b/.test(v));
const stops = (r) => decl(r.body, 'animation').some((v) => /^none\b/.test(v) || /\b0s\b/.test(v) && /\b1\b/.test(v))
  || decl(r.body, 'animation-name').some((v) => /^none\b/.test(v))
  || decl(r.body, 'animation-iteration-count').some((v) => /^1\b/.test(v))
  || decl(r.body, 'animation-duration').some((v) => /^0(\.0+)?m?s\b/.test(v));

const overrides = rules.filter((r) => reduce(r) && stops(r));
const blanket = (s) => /^\*(::before|::after)?$/.test(s) || /^\*,?\s*\*::(before|after)$/.test(s);
const covered = (sel) => overrides.some((r) => r.selectors.some((s) => s === sel || blanket(s)));

test('motion: the parser sees the stylesheet (sanity)', () => {
  assert.ok(rules.length > 100, 'parsed ' + rules.length + ' rules');
  assert.ok(rules.some((r) => reduce(r)), 'at least one reduced-motion block is found');
});

test('motion: every infinite animation is switched off under prefers-reduced-motion: reduce', () => {
  const uncovered = [];
  for (const r of rules) {
    if (!loops(r) || reduce(r) || noPref(r)) continue;
    for (const s of r.selectors) if (!covered(s)) uncovered.push(s);
  }
  assert.deepEqual(uncovered, [], 'no reduced-motion override (animation: none) for: ' + uncovered.join(' | '));
});

test('motion: the loops named in the issue are covered', () => {
  const named = ['.chip.busy .dot', '.hud-status.busy .hud-dot', '.spin', '.paper-ghost', '.paper g.free.ghost'];
  const missing = named.filter((s) => !covered(s));
  assert.deepEqual(missing, [], 'not overridden: ' + missing.join(' | '));
});
