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

// ---- #85: request bodies are capped (16 MB) ----
const CAP = 16 * 1024 * 1024;

// POSTs `total` bytes of a JSON string body in 64 KB chunks, never holding the whole body.
// Stops writing once the server answers or the socket closes. Resolves { status, body, closed, sent } or { error }.
function postStream(total) {
  return new Promise((resolve) => {
    let status, body = '', sent = 0, done = false, answered = false;
    const finish = (extra) => { if (done) return; done = true; clearTimeout(timer); req.destroy(); resolve({ status, body, sent, answered, ...extra }); };
    const req = http.request({ host: '127.0.0.1', port: srv.port, method: 'POST', path: '/api/analyze', agent: false,
      headers: { 'Content-Type': 'application/json' } }, (res) => {
      status = res.statusCode; answered = true;
      res.on('data', (c) => { body += c; });
      res.on('end', () => finish({ closed: false }));
      res.on('error', () => finish({}));
    });
    const timer = setTimeout(() => finish({ error: 'timed out' }), 8000);
    req.on('error', () => { if (answered) return; finish({ error: 'socket closed before an answer' }); });
    req.on('close', () => finish({}));
    const chunk = Buffer.alloc(64 * 1024, 0x61);
    req.write('{"x":"');
    sent += 6;
    const pump = () => {
      while (!done && !answered && sent < total - 2) {
        const n = Math.min(chunk.length, total - 2 - sent);
        sent += n;
        if (!req.write(n === chunk.length ? chunk : chunk.subarray(0, n))) { req.once('drain', pump); return; }
      }
      if (!done && !answered) req.end('"}');
    };
    pump();
  });
}

test('a POST body over the cap gets a JSON 413 and the rest is not read', async () => {
  const total = CAP + 48 * 1024 * 1024;
  const r = await postStream(total);
  await tick();
  assert.deepEqual(rejections.map(String), [], 'the handler must not reject');
  assert.ok(!r.error, `no answer: ${r.error}`);
  assert.equal(r.status, 413);
  assert.ok(JSON.parse(r.body).error, 'the 413 carries a JSON error message');
  assert.ok(r.sent < total, `the client was still allowed to send all ${total} bytes`);
  assert.equal((await raw('GET', '/')).status, 200, 'the server still answers');
});

test('a POST body just under the cap is not rejected with 413', async () => {
  const r = await postStream(CAP - 64 * 1024);
  assert.ok(!r.error, `no answer: ${r.error}`);
  assert.notEqual(r.status, 413);
});

test('a normal analyze POST is not rejected with 413', async () => {
  const r = await raw('POST', '/api/analyze', '{}', { 'Content-Type': 'application/json' });
  assert.ok(!r.error, `no answer: ${r.error}`);
  assert.notEqual(r.status, 413);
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
