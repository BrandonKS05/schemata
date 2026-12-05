// A static file that cannot be read must not kill the server process, and the server must survive errors after it is listening (#269).
// A temporary file is created inside public/ for the test (and removed again, mode restored first); the repo's own files are never touched.
// Assumed: an unreadable file answers 500 (or 404), the next request is served, and a post-listen 'error' on the server is logged, not thrown.
'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { test, before, after } = require('node:test');
const { listen } = require('../lib/server');

const PUBLIC = path.join(__dirname, '..', 'public');
const TMP = path.join(PUBLIC, `__unreadable_${process.pid}.txt`);
const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;   // root reads anything: the case cannot be made
let srv;
const uncaught = [];
const onUncaught = (e) => uncaught.push(e);

before(async () => {
  process.on('uncaughtException', onUncaught);
  srv = await listen({ port: 0, host: '127.0.0.1' });
});
after(async () => {
  process.off('uncaughtException', onUncaught);
  try { fs.chmodSync(TMP, 0o600); } catch {}
  try { fs.unlinkSync(TMP); } catch {}
  if (srv) { srv.server.closeAllConnections?.(); await new Promise((r) => srv.server.close(r)); }
});

function get(p) {
  return new Promise((resolve) => {
    const r = http.get({ host: '127.0.0.1', port: srv.port, path: p, agent: false, timeout: 2000 }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
      res.on('error', () => resolve({ status: res.statusCode, body: '', aborted: true }));
    });
    r.on('timeout', () => { r.destroy(); resolve({ error: 'timed out' }); });
    r.on('error', (e) => resolve({ error: e.message }));
  });
}
const tick = (ms = 100) => new Promise((r) => setTimeout(r, ms));

test('an unreadable file answers a 5xx, nothing is thrown in the server process, and the next request is served (#269)', { skip: asRoot && 'running as root' }, async () => {
  fs.writeFileSync(TMP, 'secret');
  fs.chmodSync(TMP, 0o000);
  const r = await get('/' + path.basename(TMP));
  await tick();
  assert.deepEqual(uncaught.map((e) => e.code || String(e)), [], 'an uncaught error would have killed the main process');
  assert.ok(r.status >= 500 && r.status < 600, 'status ' + r.status + JSON.stringify(r));
  const next = await get('/index.html');
  assert.equal(next.status, 200);
  assert.match(next.body, /<html|<!doctype/i);
});

test('the same file, readable again, is served (#269 guard)', async () => {
  fs.chmodSync(TMP, 0o644);
  const r = await get('/' + path.basename(TMP));
  assert.equal(r.status, 200);
  assert.equal(r.body, 'secret');
});

test('a file removed between the existence check and the open does not crash the server either (#269)', async () => {
  uncaught.length = 0;
  // many requests for a file that is being deleted and re-created underneath them
  fs.writeFileSync(TMP, 'x');
  const flip = setInterval(() => { try { fs.unlinkSync(TMP); } catch {} try { fs.writeFileSync(TMP, 'x'); } catch {} }, 1);
  const results = [];
  for (let i = 0; i < 60; i++) results.push(await get('/' + path.basename(TMP)));
  clearInterval(flip);
  await tick();
  assert.deepEqual(uncaught.map((e) => e.code || String(e)), []);
  assert.equal((await get('/index.html')).status, 200);
});

test('a server error after listening is logged, not thrown, however often it happens (#269)', () => {
  const logged = [];
  const origErr = console.error, origWarn = console.warn, origLog = console.log;
  console.error = console.warn = console.log = (...a) => { logged.push(a.join(' ')); };
  try {
    for (let i = 0; i < 3; i++) assert.doesNotThrow(() => srv.server.emit('error', new Error('socket trouble ' + i)), 'emit #' + (i + 1));
  } finally { console.error = origErr; console.warn = origWarn; console.log = origLog; }
  assert.ok(logged.some((l) => /socket trouble/.test(l)), 'the error is logged: ' + JSON.stringify(logged));
});

test('a failed listen still rejects with the error, as before (#269 guard)', async () => {
  await assert.rejects(listen({ port: srv.port, host: '127.0.0.1' }), /EADDRINUSE/);
});
