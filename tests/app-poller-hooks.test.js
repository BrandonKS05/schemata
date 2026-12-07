// #391: `npm run app:poller` starts the main-only poller and installs no post-commit hook (that hook rebuilds the app
// after a commit on any branch, which the app-from-main rule forbids). The hook is installed only by asking for it:
// `npm run app:hooks`. Runs in a temp repository; the poller app-hooks.js starts is killed by its process group.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { sandbox, until, alive } = require('./helpers/poller-sandbox');

const ROOT = path.join(__dirname, '..');
const posix = process.platform !== 'win32';
const OPTS = { skip: !posix, timeout: 60000 };
const BEGIN = '# >>> schemata apps >>>';
const hookText = (s) => { try { return fs.readFileSync(path.join(s.git, 'hooks', 'post-commit'), 'utf8'); } catch (e) { return ''; } };

test('npm run app:poller is app-hooks.js --poller (#391)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['app:poller'], 'node scripts/app-hooks.js --poller');
  assert.equal(pkg.scripts['app:hooks'], 'node scripts/app-hooks.js');
});

test('app:poller copies the scripts and starts the poller, and installs no post-commit hook (#391)', OPTS, async () => {
  const s = sandbox();
  try {
    fs.rmSync(s.tools, { recursive: true, force: true });
    const r = s.node([path.join(s.dir, 'scripts', 'app-hooks.js'), '--poller']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    for (const f of ['app-quick.js', 'app-master.js', 'appinstall.js', 'app-from-main.sh']) assert.ok(fs.existsSync(path.join(s.tools, f)), f);
    assert.ok(await until(() => fs.existsSync(s.pidfile), 10000), r.stdout);
    const pid = Number(fs.readFileSync(s.pidfile, 'utf8').trim());
    s.adopt(pid);   // its detached child leads its own process group
    assert.ok(alive(pid));
    assert.doesNotMatch(hookText(s), new RegExp(BEGIN.replace(/[>]/g, '\\>')), 'no post-commit block');
    assert.match(r.stdout, /app:poller: started/);
    assert.doesNotMatch(r.stdout, /installed in .*post-commit/);
  } finally { await s.done(); }
});

test('app:poller leaves an already installed hook as it is, and says how to remove it (#391)', OPTS, async () => {
  const s = sandbox();
  try {
    const h = s.node([path.join(s.dir, 'scripts', 'app-hooks.js')]);
    assert.equal(h.status, 0, h.stdout + h.stderr);
    assert.ok(hookText(s).includes(BEGIN), 'app:hooks installs the block, as before');
    const before = hookText(s);
    const r = s.node([path.join(s.dir, 'scripts', 'app-hooks.js'), '--poller']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(await until(() => fs.existsSync(s.pidfile), 10000));
    s.adopt(Number(fs.readFileSync(s.pidfile, 'utf8').trim()));
    assert.equal(hookText(s), before, 'unchanged');
    assert.match(r.stdout, /post-commit hook is installed/);
    assert.match(r.stdout, /app:hooks -- --remove/);
  } finally { await s.done(); }
});
