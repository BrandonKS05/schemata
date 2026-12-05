// #285: a static download the client aborts closes its file. With src.pipe(res) the read stream is only unpiped when
// the response closes, and its file descriptor stays open until garbage collection; stream.pipeline destroys it.
// A large sparse temp file is made in public/ (removed after); fs.createReadStream is wrapped in this process to see
// the server's read stream. Real http requests to a listen() on a free port.
'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { test, before, after } = require('node:test');

const PUBLIC = path.join(__dirname, '..', 'public');
const BIG = path.join(PUBLIC, `__big_${process.pid}.bin`);
const realCreate = fs.createReadStream;
const opened = [];
let srv;

before(async () => {
  fs.writeFileSync(BIG, ''); fs.truncateSync(BIG, 64 * 1024 * 1024);   // 64 MB, sparse: more than any socket buffer
  fs.createReadStream = function (p, ...rest) { const s = realCreate.call(this, p, ...rest); if (String(p).startsWith(PUBLIC + path.sep + '__')) opened.push(s); return s; };
  const { listen } = require('../lib/server');
  srv = await listen({ port: 0, host: '127.0.0.1' });
});
after(async () => {
  fs.createReadStream = realCreate;
  try { fs.unlinkSync(BIG); } catch {}
  if (srv) { srv.server.closeAllConnections?.(); await new Promise((r) => srv.server.close(r)); }
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(25); } return fn(); }

test('a download aborted after its first bytes destroys the file stream (#285)', async () => {
  opened.length = 0;
  await new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: srv.port, path: '/' + path.basename(BIG), agent: false }, (res) => {
      assert.equal(res.statusCode, 200);
      res.once('data', () => { req.destroy(); resolve(); });
    });
    req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
  });
  assert.equal(opened.length, 1, 'the server opened the file once');
  const s = opened[0];
  assert.ok(await until(() => s.destroyed), 'the read stream was left open after the client went away');
  assert.ok(await until(() => s.closed), 'and its file descriptor closed');
});

test('a whole download still arrives, and its stream ends closed (#285 guard)', async () => {
  opened.length = 0;
  const small = path.join(PUBLIC, `__small_${process.pid}.txt`);
  fs.writeFileSync(small, 'hello static\n');
  try {
    const body = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: srv.port, path: '/' + path.basename(small), agent: false }, (res) => {
        let b = ''; res.setEncoding('utf8'); res.on('data', (d) => { b += d; }); res.on('end', () => resolve([res.statusCode, b]));
      }).on('error', reject);
    });
    assert.deepEqual(body, [200, 'hello static\n']);
    assert.ok(await until(() => opened.length === 1 && opened[0].closed), 'its file is closed once sent');
  } finally { fs.unlinkSync(small); }
});

test('#269 behaviour is kept: an unreadable file is a 500 before any header, and the server goes on (#285 guard)', { skip: typeof process.getuid === 'function' && process.getuid() === 0 }, async () => {
  const locked = path.join(PUBLIC, `__locked_${process.pid}.txt`);
  fs.writeFileSync(locked, 'x'); fs.chmodSync(locked, 0o000);
  try {
    const status = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: srv.port, path: '/' + path.basename(locked), agent: false }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    assert.equal(status, 500);
  } finally { fs.chmodSync(locked, 0o600); fs.unlinkSync(locked); }
  const next = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: srv.port, path: '/index.html', agent: false }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
  assert.equal(next, 200);
});
