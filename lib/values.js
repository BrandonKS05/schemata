'use strict';
// Cleans what the model writes as a part's value. Sometimes it copies the whole label from the drawing, so the
// value of R1 comes back as "R1 68k", "R1: 68k", "r1=68k" or "R1, 68k": the part's own name in front is dropped, leaving "68k". A value
// that is only the name (a net called VCC with the value "VCC") is left as it is.

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function cleanValue(id, value) {
  const v = typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  const name = typeof id === 'string' ? id.trim() : '';
  if (!name || !v) return v;
  const m = v.match(new RegExp('^' + escapeRe(name) + '(?:\\s*[:=,]\\s*|\\s+)(?![:=,\\s])(.+)$', 'i'));
  return m && m[1].trim() ? m[1].trim() : v;
}

// The check for values that cannot be right for their part lives in public/scanmath.js, so the server (here, on what
// the model reads) and the page (on what the user types) share one copy.
const { valueNote } = require('../public/scanmath');

// A copy of the component with its value cleaned and, when its value is clearly wrong for the part and the model
// did not already say what to check, a note saying so (anything that is not a component is passed through).
function cleanComponent(c) {
  if (!c || typeof c !== 'object' || typeof c.value !== 'string') return c;
  const value = cleanValue(c.id, c.value), note = c.unclear ? '' : valueNote(c.type, value);
  if (value === c.value && !note) return c;
  const out = Object.assign({}, c, { value });
  if (note) { out.unclear = note; out.unclearBy = 'value'; }   // our note, not the model's: the page may clear it once fixed
  return out;
}

module.exports = { cleanValue, cleanComponent, valueNote };
