'use strict';
// Issue #52: the packaged app must contain every file the page and the main process load.
// Parses index.html with a regex and reads package.json; needs no browser and no electron binary.
// These checks may already pass today: they are guards against a future rename or a missing file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');

function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; }
    else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}
function packaged(rel) {
  const globs = (pkg.build && pkg.build.files) || [];
  let ok = false;
  for (const g of globs) {
    const neg = g[0] === '!';
    if (globToRegExp(neg ? g.slice(1) : g).test(rel)) ok = !neg;
  }
  return ok;
}
function localRefs() {
  const out = [];
  const re = /<(?:script|link|img|source|audio|video)\b[^>]*?\b(src|href)\s*=\s*(["'])(.*?)\2/gis;
  let m;
  while ((m = re.exec(html))) {
    const url = m[3].trim();
    if (!url || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url)) continue;   // data:, http(s):, //cdn, #anchor
    out.push(url.split(/[?#]/)[0]);
  }
  return out;
}

test('index.html has local scripts and stylesheets to check', () => {
  const refs = localRefs();
  assert.ok(refs.filter((r) => r.endsWith('.js')).length >= 10, 'expected the page scripts, found ' + refs.join(', '));
  assert.ok(refs.filter((r) => r.endsWith('.css')).length >= 2, 'expected the page stylesheets, found ' + refs.join(', '));
});

test('every local src and href in index.html resolves to a file under public/', () => {
  for (const ref of localRefs()) {
    const file = path.join(PUBLIC, ref.replace(/^\//, ''));
    assert.ok(file.startsWith(PUBLIC + path.sep), `index.html references ${ref}, which is outside public/`);
    assert.ok(fs.existsSync(file) && fs.statSync(file).isFile(), `index.html loads ${ref} but public/${ref.replace(/^\//, '')} is missing`);
  }
});

test('build.files covers public/, electron/, lib/, api/ and package.json', () => {
  for (const rel of ['public/index.html', 'electron/main.js', 'lib/server.js', 'api/analyze.js', 'package.json']) {
    assert.ok(packaged(rel), `build.files in package.json does not include ${rel}`);
  }
});

test('every relative require in electron/, lib/ and api/ resolves to a file matched by build.files', () => {
  let found = 0;
  for (const dir of ['electron', 'lib', 'api']) {
    for (const name of fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.js'))) {
      const src = path.join(ROOT, dir, name);
      const code = fs.readFileSync(src, 'utf8');
      const re = /\brequire\(\s*(['"])(\.{1,2}\/[^'"]*)\1\s*\)/g;
      let m;
      while ((m = re.exec(code))) {
        found++;
        const base = path.resolve(path.dirname(src), m[2]);
        const candidates = [base, base + '.js', base + '.json', path.join(base, 'index.js')];
        const hit = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
        const where = `${dir}/${name} requires '${m[2]}'`;
        assert.ok(hit, `${where} but no such file exists (tried ${candidates.map((c) => path.relative(ROOT, c)).join(', ')})`);
        const rel = path.relative(ROOT, hit).split(path.sep).join('/');
        assert.ok(packaged(rel), `${where}: ${rel} is not matched by build.files in package.json, so the packaged app would miss it`);
      }
    }
  }
  assert.ok(found >= 5, 'expected to find the relative requires, found ' + found);
});

test('no test needs the electron binary', () => {
  const testsDir = __dirname;
  for (const name of fs.readdirSync(testsDir).filter((f) => f.endsWith('.test.js') && f !== 'packaging.test.js')) {
    const code = fs.readFileSync(path.join(testsDir, name), 'utf8');
    assert.ok(!/require\(\s*['"]electron['"]\s*\)/.test(code), `tests/${name} requires the electron binary`);
  }
});
