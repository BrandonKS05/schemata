'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { test, before, beforeEach, after } = require('node:test');
const { listen } = require('../lib/server');

let srv;
const rejections = [];
const onRejection = (e) => rejections.push(e);

before(async () => {
  // A handler that rejects must show up as a failed assertion, not take the test runner down.
  process.on('unhandledRejection', onRejection);
  srv = await listen({ port: 0, host: '127.0.0.1' });
});

beforeEach(() => { rejections.length = 0; });

after(async () => {
  process.off('unhandledRejection', onRejection);
  if (srv) { srv.server.closeAllConnections?.(); await new Promise((r) => srv.server.close(r)); }
});

// Raw request: the path is sent exactly as given. Resolves { status, headers, body } or { error }.
function raw(method, path, body, headers = {}) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: srv.port, method, path, headers, agent: false, timeout: 1500 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ error: 'timed out' }); });
    req.on('error', (e) => resolve({ error: e.message }));
    if (body != null) req.write(body);
    req.end();
  });
}
const tick = () => new Promise((r) => setTimeout(r, 50));

test('a malformed percent-escape returns 400 and the server keeps answering', async () => {
  const bad = await raw('GET', '/%E0%A4%A');
  await tick();
  assert.deepEqual(rejections.map(String), [], 'the handler must not reject');
  assert.ok(!bad.error, `the request got no answer: ${bad.error}`);
  assert.equal(bad.status, 400);
  const after = await raw('GET', '/');
  assert.equal(after.status, 200, 'the server still answers');
});

test('paths that climb out of public/ return 404', async () => {
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%2flib/server.js']) {
    const r = await raw('GET', p);
    assert.equal(r.status, 404, `${p} -> ${r.status ?? r.error}`);
    assert.ok(!/"name"|use strict/.test(r.body || ''), `${p} leaked a file`);
  }
});

test('GET / is index.html as text/html', async () => {
  const r = await raw('GET', '/');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/html/);
  assert.match(r.body, /<html|<!doctype/i);
});

test('GET /style.css is served', async () => {
  const r = await raw('GET', '/style.css');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/css/);
});

test('a POST to /api/analyze with invalid JSON returns a JSON 400 and the server stays up', async () => {
  const r = await raw('POST', '/api/analyze', '{not json', { 'Content-Type': 'application/json' });
  await tick();
  assert.deepEqual(rejections.map(String), [], 'the handler must not reject');
  assert.ok(!r.error, `the request got no answer: ${r.error}`);
  assert.equal(r.status, 400);
  assert.match(r.headers['content-type'], /application\/json/);
  assert.ok(JSON.parse(r.body).error, 'body carries an error message');
  assert.equal((await raw('GET', '/')).status, 200, 'the server still answers');
});

// ---- #84: the dev server must not listen on every interface unless asked ----
async function closeListener(l) {
  l.server.closeAllConnections?.();
  await new Promise((r) => l.server.close(r));
}

test('listen({ port: 0 }) binds 127.0.0.1 by default', async () => {
  const saved = process.env.HOST;
  delete process.env.HOST;
  let l;
  try {
    l = await listen({ port: 0 });
    assert.equal(l.server.address().address, '127.0.0.1');
  } finally {
    if (saved === undefined) delete process.env.HOST; else process.env.HOST = saved;
    if (l) await closeListener(l);
  }
});

test('HOST=0.0.0.0 is an explicit opt-in to bind every interface', async () => {
  const saved = process.env.HOST;
  process.env.HOST = '0.0.0.0';
  let l;
  try {
    l = await listen({ port: 0 });
    assert.equal(l.server.address().address, '0.0.0.0');
  } finally {
    if (saved === undefined) delete process.env.HOST; else process.env.HOST = saved;
    if (l) await closeListener(l);
  }
});

test('scripts/dev.js prints the host it bound', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'scripts', 'dev.js'), 'utf8');
  const logs = src.split('\n').filter((l) => /console\.log/.test(l)).join('\n');
  assert.match(logs, /host|address|127\.0\.0\.1/i, 'the startup line names the bound host, not only a url');
});
