'use strict';
// The two halves of npm test on CI (#471): `browser`, every test file that uses the headless browser, itself or through
// a local module it loads (tests/helpers/browser.js, or playwright-core directly), and `rest`, everything else. CI runs
// them as two parallel jobs (.github/workflows/tests.yml), each under the same budgets (scripts/test-budget.js), so a
// growing suite doesn't push one job over the run budget. scripts/test.js runs one with SCHEMATA_TEST_SHARD.
//   node scripts/test-shards.js [browser|rest]   lists a shard's files, or both shards' counts
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SHARDS = ['browser', 'rest'];
const BROWSER_PACKAGES = /^(playwright|playwright-core|puppeteer)(\/|$)/;
// the launcher: it loads playwright-core by a name it computes (PLAYWRIGHT_CORE), so it is named here (with
// path.resolve, so this file, which loads nothing of the browser, isn't counted as loading it)
const BROWSER_HELPER = path.resolve(ROOT, 'tests/helpers/browser.js');

// what a file's source loads, as specifiers relative to its folder: require('x') with a literal, anywhere (lazy ones
// too), and path.join(__dirname | ROOT, 'a', 'b') with literal parts (requires of a built path, and code a test hands to
// a child process). ROOT is taken to be the repository, as every file under tests/ and scripts/ defines it.
function loadsOf(src, file) {
  const out = [...src.matchAll(/\brequire\(\s*(['"`])([^'"`$]+)\1\s*\)/g)].map((m) => m[2]);
  for (const m of src.matchAll(/path\.join\(\s*(__dirname|ROOT)((?:\s*,\s*'[^']+')+)\s*\)/g)) {
    const parts = [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    out.push(path.join(m[1] === 'ROOT' ? ROOT : path.dirname(file), ...parts));
  }
  return out;
}

// whether a file, or a local module it loads (followed through the repository, not node_modules), loads a browser
function usesBrowser(file, seen = new Set()) {
  const f = path.resolve(file);
  if (seen.has(f)) return false;
  seen.add(f);
  let src;
  try { src = fs.readFileSync(f, 'utf8'); } catch { return false; }
  if (f === BROWSER_HELPER) return true;
  for (const spec of loadsOf(src, f)) {
    if (BROWSER_PACKAGES.test(spec)) return true;
    if (!spec.startsWith('.') && !path.isAbsolute(spec)) continue;
    let next;
    try { next = require.resolve(path.resolve(path.dirname(f), spec)); } catch { continue; }
    if (!next.startsWith(ROOT + path.sep) || next.includes(`${path.sep}node_modules${path.sep}`) || !/\.(c?js)$/.test(next)) continue;
    if (usesBrowser(next, seen)) return true;
  }
  return false;
}

const allTests = () => fs.readdirSync(path.join(ROOT, 'tests')).filter((f) => f.endsWith('.test.js')).sort()
  .map((f) => path.join('tests', f));

// a shard's test files, relative to the repository (tests/x.test.js), sorted
function filesFor(shard) {
  if (!SHARDS.includes(shard)) throw new Error(`unknown shard "${shard}": ${SHARDS.join(' or ')}`);
  const wantBrowser = shard === 'browser';
  return allTests().filter((f) => usesBrowser(path.join(ROOT, f)) === wantBrowser);
}

module.exports = { SHARDS, filesFor, usesBrowser, allTests };

if (require.main === module) {
  const shard = process.argv[2];
  if (shard) { try { console.log(filesFor(shard).join('\n')); } catch (e) { console.error(e.message); process.exit(2); } }
  else for (const s of SHARDS) console.log(`${s}: ${filesFor(s).length} files`);
}
