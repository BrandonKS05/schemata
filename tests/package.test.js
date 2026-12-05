'use strict';
// Issue #51: dependency specs must be pinned (exact, ^ or ~), never "latest", "*" or "x",
// and each spec must be satisfied by the version in package-lock.json.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));

const SPEC = /^([\^~]?)(\d+)\.(\d+)\.(\d+)$/;
function parseSpec(spec) {
  const m = SPEC.exec(spec);
  return m && { op: m[1], v: [+m[2], +m[3], +m[4]] };
}
function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
  return m && [+m[1], +m[2], +m[3]];
}
function cmp(a, b) { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; }
// Exact, ^ and ~ only (no semver dependency).
function satisfies(version, spec) {
  const s = parseSpec(spec), v = parseVersion(version);
  if (!s || !v) return false;
  if (s.op === '') return cmp(v, s.v) === 0;
  if (cmp(v, s.v) < 0) return false;
  if (s.op === '~') return v[0] === s.v[0] && v[1] === s.v[1];
  if (s.v[0] > 0) return v[0] === s.v[0];
  if (s.v[1] > 0) return v[0] === 0 && v[1] === s.v[1];
  return v[0] === 0 && v[1] === 0 && v[2] === s.v[2];
}
const specs = [];
for (const group of ['dependencies', 'devDependencies']) {
  for (const [name, spec] of Object.entries(pkg[group] || {})) specs.push({ group, name, spec });
}

test('the range check itself: exact, ^ and ~ only', () => {
  assert.ok(satisfies('1.16.0', '1.16.0'));
  assert.ok(!satisfies('1.16.1', '1.16.0'));
  assert.ok(satisfies('1.20.3', '^1.16.0'));
  assert.ok(!satisfies('2.0.0', '^1.16.0'));
  assert.ok(!satisfies('1.15.9', '^1.16.0'));
  assert.ok(satisfies('1.16.9', '~1.16.0'));
  assert.ok(!satisfies('1.17.0', '~1.16.0'));
  assert.ok(!satisfies('1.16.0', 'latest'));
  assert.ok(!satisfies('1.16.0', '*'));
  assert.ok(!satisfies('1.16.0', 'x'));
});

test('there are dependencies to check', () => {
  assert.ok(specs.length > 0);
});

test('every dependency and devDependency spec is an exact version or a ^/~ range', () => {
  for (const { group, name, spec } of specs) {
    assert.ok(parseSpec(spec), `${group}["${name}"] is "${spec}": use an exact version or a ^/~ range, not latest, * or x`);
  }
});

test('each spec is satisfied by the version in package-lock.json', () => {
  for (const { name, spec } of specs) {
    const entry = lock.packages && lock.packages['node_modules/' + name];
    assert.ok(entry && entry.version, `package-lock.json has no node_modules/${name}`);
    assert.ok(satisfies(entry.version, spec), `${name}: locked ${entry.version} does not satisfy "${spec}"`);
  }
});

test('the Anthropic SDK spec is set to the locked version', () => {
  const locked = lock.packages['node_modules/@anthropic-ai/sdk'].version;
  const spec = pkg.dependencies['@anthropic-ai/sdk'];
  assert.ok(spec === locked || spec === '^' + locked || spec === '~' + locked,
    `@anthropic-ai/sdk is "${spec}", expected the locked version ${locked} (optionally with ^ or ~)`);
});

test('the root entry of package-lock.json lists the same specs as package.json', () => {
  // keeps `npm ci` happy: it fails when package.json and the lockfile disagree
  const root = lock.packages[''];
  assert.deepStrictEqual(root.dependencies || {}, pkg.dependencies || {});
  assert.deepStrictEqual(root.devDependencies || {}, pkg.devDependencies || {});
});
