'use strict';
// Parses the text of a .env file (.env.local) into a plain object of strings.
//   KEY=value            plain; a " #" starts a comment, surrounding spaces are trimmed
//   export KEY=value     the shell form, same meaning
//   KEY="a # b"          double or single quotes: the text between them, as is (# kept);
//   KEY='a b' # note     anything after the closing quote is ignored
//   KEY=b=c==            everything after the first = is the value
// Blank lines, # comment lines and lines that aren't KEY=... are skipped; \r\n line ends are fine.
// No escapes or variable expansion: the values are taken literally.

const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

function value(raw) {
  const q = raw[0];
  if (q === '"' || q === "'") {
    const end = raw.indexOf(q, 1);
    return end > 0 ? raw.slice(1, end) : raw.slice(1).trim();   // no closing quote: the rest of the line
  }
  const hash = raw.search(/(^|\s)#/);
  return (hash >= 0 ? raw.slice(0, hash) : raw).trim();
}

function parseEnv(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(LINE);
    if (!m || m[1] === '__proto__') continue;
    out[m[1]] = value(m[2]);
  }
  return out;
}

module.exports = { parseEnv };
