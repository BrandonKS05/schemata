'use strict';
// Guard: every shipped *.js must at least parse. Nothing is executed (#83).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const ROOT = path.join(__dirname, '..');
const DIRS = ['public', 'electron', 'lib', 'api', 'scripts', 'build'];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor' && e.name !== 'node_modules') walk(p, out); }
    else if (e.name.endsWith('.js') && !(dir === path.join(ROOT, 'public') && e.name === 'latex-export.js')) out.push(p);
  }
  return out;
}

const isModule = (src) => /^\s*(import\s[\w{*'"]|export\s)/m.test(src);

// Returns null when src parses, else { file, line, message }.
function checkSource(src, filename) {
  if (isModule(src)) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syntax-'));
    const tmp = path.join(dir, 'check.mjs');
    try {
      fs.writeFileSync(tmp, src);
      const r = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
      if (r.status === 0) return null;
      const m = (r.stderr || '').match(/check\.mjs:(\d+)/);
      const msg = (r.stderr || '').split('\n').find((l) => /Error/.test(l)) || 'syntax error';
      return { file: filename, line: m ? Number(m[1]) : 0, message: msg };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  try { new vm.Script(src, { filename }); return null; }
  catch (e) {
    const m = String(e.stack || '').match(/:(\d+)\n/);
    return { file: filename, line: m ? Number(m[1]) : 0, message: e.message };
  }
}

test('the checker names the file and line of a syntax error', () => {
  const bad = checkSource('const a = 1;\nconst b = ;\n', 'fake/broken.js');
  assert.ok(bad, 'a broken source must be reported');
  assert.equal(bad.file, 'fake/broken.js');
  assert.equal(bad.line, 2);
  assert.equal(checkSource('const a = 1;\n', 'fake/ok.js'), null);
});

test('the checker also handles ES module sources', () => {
  assert.equal(checkSource("import x from 'y';\nexport default x;\n", 'm.js'), null);
  const bad = checkSource("import x from 'y';\nexport const = 1;\n", 'm.js');
  assert.ok(bad);
  assert.equal(bad.line, 2);
});

test('every js file under public/, electron/, lib/, api/, scripts/, build/ parses', () => {
  const files = DIRS.flatMap((d) => walk(path.join(ROOT, d)));
  assert.ok(files.length > 20, `found only ${files.length} files`);
  for (const must of ['public/app.js', 'electron/main.js', 'electron/preload.js', 'scripts/dev.js']) {
    assert.ok(files.includes(path.join(ROOT, must)), `${must} must be covered`);
  }
  const failures = [];
  for (const f of files) {
    const bad = checkSource(fs.readFileSync(f, 'utf8'), path.relative(ROOT, f));
    if (bad) failures.push(`${bad.file}:${bad.line}: ${bad.message}`);
  }
  assert.deepEqual(failures, []);
});
