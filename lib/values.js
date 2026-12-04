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

// A copy of the component with its value cleaned (anything that is not a component is passed through).
function cleanComponent(c) {
  if (!c || typeof c !== 'object' || typeof c.value !== 'string') return c;
  const value = cleanValue(c.id, c.value);
  return value === c.value ? c : Object.assign({}, c, { value });
}

module.exports = { cleanValue, cleanComponent };
