// The local server refuses cross-site and DNS-rebinding requests (#265): a Host that is not the server's own gets 403, a foreign Origin gets
// 403, and POST /api/analyze needs application/json (415 otherwise, and a Buffer body is never parsed as JSON). Real node http requests with
// forged headers against a real listen() on a free port; nothing leaves the machine.
// Assumed: allowed hosts are 127.0.0.1:<port>, localhost:<port> and [::1]:<port> (the port is the one actually bound); a request with no
// Origin header (curl, same-origin GET) is fine; Origin must equal http://<an allowed host>; Origin "null" is foreign. The HOST=0.0.0.0
// allow-list is NOT tested: the issue names no option for it, so ask the owner to add a test of their own with the name they choose.
'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const { test, before, after } = require('node:test');
const { listen } = require('../lib/server');

let srv;
before(async () => { srv = await listen({ port: 0, host: '127.0.0.1' }); });
after(async () => { if (srv) { srv.server.closeAllConnections?.(); await new Promise((r) => srv.server.close(r)); } });

function req(method, path, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: srv.port, method, path, headers, agent: false, timeout: 3000 }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('timeout', () => { r.destroy(new Error('timed out')); });
    r.on('error', reject);
    if (body != null) r.write(body);
    r.end();
  });
}
const own = () => `127.0.0.1:${srv.port}`;
// a POST whose body is a JSON with a bad image: a handler that is reached answers 400 "image must be a data URL", never 403/415
const post = (headers, body = JSON.stringify({ image: 'x' })) => req('POST', '/api/analyze', Object.assign({ 'Content-Length': Buffer.byteLength(body) }, headers), body);

test('a forged Host gets 403, for a page and for the API (DNS rebinding) (#265)', async () => {
  for (const host of ['rebind.evil.example', `evil.example:${srv.port}`, `127.0.0.1.evil.example:${srv.port}`, 'localhost', '127.0.0.1:1', `[::2]:${srv.port}`]) {
    const page = await req('GET', '/index.html', { Host: host });
    assert.equal(page.status, 403, `GET with Host ${host}`);
    assert.doesNotMatch(page.headers['access-control-allow-origin'] || '', /\*|evil/);
    const api = await post({ Host: host, 'Content-Type': 'application/json' });
    assert.equal(api.status, 403, `POST with Host ${host}`);
  }
});

test('the server\'s own host names are accepted, with the bound port (#265 guard)', async () => {
  for (const host of [own(), `localhost:${srv.port}`, `[::1]:${srv.port}`, `LOCALHOST:${srv.port}`]) {
    const r = await req('GET', '/index.html', { Host: host });
    assert.equal(r.status, 200, 'Host ' + host);
  }
});

test('a foreign Origin gets 403, on a page and on the API (#265)', async () => {
  for (const origin of ['https://evil.example', 'http://evil.example:' + srv.port, 'null', `http://127.0.0.1:${srv.port + 1}`, `https://127.0.0.1:${srv.port}`]) {
    const page = await req('GET', '/index.html', { Origin: origin });
    assert.equal(page.status, 403, 'GET with Origin ' + origin);
    const api = await post({ Origin: origin, 'Content-Type': 'application/json' });
    assert.equal(api.status, 403, 'POST with Origin ' + origin);
  }
});

test('POST /api/analyze that is not application/json gets 415, and its body is never parsed as JSON (#265)', async () => {
  for (const ct of ['text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/octet-stream']) {
    const r = await post({ 'Content-Type': ct });
    assert.equal(r.status, 415, ct + ': ' + r.body);
  }
  const none = await post({});
  assert.equal(none.status, 415, 'no Content-Type: ' + none.body);
});

test('a foreign page\'s "simple" text/plain POST is stopped by the Origin or the type, whichever comes first (#265)', async () => {
  const r = await post({ Origin: 'https://evil.example', 'Content-Type': 'text/plain' });
  assert.ok(r.status === 403 || r.status === 415, 'status ' + r.status);
});

test('the same-origin app flow still works (#265 guard)', async () => {
  const page = await req('GET', '/', { Origin: `http://${own()}` });
  assert.equal(page.status, 200);
  const sent = await post({ Origin: `http://${own()}`, 'Content-Type': 'application/json' });
  assert.equal(sent.status, 400, sent.body);    // the handler was reached and said the image is not a data URL
  assert.match(sent.body, /data URL/);
  const charset = await post({ 'Content-Type': 'application/json; charset=utf-8' });
  assert.equal(charset.status, 400);
  const localhost = await post({ Host: `localhost:${srv.port}`, Origin: `http://localhost:${srv.port}`, 'Content-Type': 'application/json' });
  assert.equal(localhost.status, 400);
});

test('requests with no Origin header (curl, same-origin GET), a missing file and a bad JSON body behave as before (#265 guard)', async () => {
  assert.equal((await req('GET', '/index.html')).status, 200);
  assert.equal((await req('GET', '/nope.html')).status, 404);
  const bad = await post({ 'Content-Type': 'application/json' }, '{nope');
  assert.equal(bad.status, 400);
  assert.match(bad.body, /not valid JSON/);
});
