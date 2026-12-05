// #265: dev use with HOST=0.0.0.0 works through an explicit allow-list: ALLOWED_HOSTS (comma-separated) or
// listen({ allowedHosts }). A name without a port takes the bound one; a name with a port is that port only. Every
// other Host or Origin still gets 403. Real node http requests against a listen() on a free port.
'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const { test } = require('node:test');
const { listen } = require('../lib/server');

function req(port, method, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: method === 'POST' ? '/api/analyze' : '/index.html', headers, agent: false, timeout: 3000 }, (res) => {
      res.resume(); res.on('end', () => resolve(res.statusCode));
    });
    r.on('timeout', () => r.destroy(new Error('timed out')));
    r.on('error', reject);
    if (body != null) r.write(body);
    r.end();
  });
}
async function withServer(opts, env, fn) {
  const saved = process.env.ALLOWED_HOSTS;
  if (env === undefined) delete process.env.ALLOWED_HOSTS; else process.env.ALLOWED_HOSTS = env;
  const srv = await listen(Object.assign({ port: 0, host: '127.0.0.1' }, opts));
  try { await fn(srv.port); } finally {
    srv.server.closeAllConnections?.(); await new Promise((r) => srv.server.close(r));
    if (saved === undefined) delete process.env.ALLOWED_HOSTS; else process.env.ALLOWED_HOSTS = saved;
  }
}

test('ALLOWED_HOSTS lets the names it lists in, with the bound port or the port given, and nothing else (#265)', async () => {
  await withServer({}, ' 192.168.1.20 , MyMac.local:9999 ,', async (port) => {
    assert.equal(await req(port, 'GET', { Host: `192.168.1.20:${port}` }), 200);
    assert.equal(await req(port, 'GET', { Host: `mymac.local:9999` }), 200, 'a listed name with its own port');
    assert.equal(await req(port, 'GET', { Host: `mymac.local:${port}` }), 403, 'but not on another port');
    assert.equal(await req(port, 'GET', { Host: `192.168.1.21:${port}` }), 403);
    assert.equal(await req(port, 'GET', { Host: `192.168.1.20:${port}`, Origin: `http://192.168.1.20:${port}` }), 200, 'its own page');
    assert.equal(await req(port, 'GET', { Host: `192.168.1.20:${port}`, Origin: 'https://evil.example' }), 403);
    const body = JSON.stringify({ image: 'x' });
    assert.equal(await req(port, 'POST', { Host: `192.168.1.20:${port}`, Origin: `http://192.168.1.20:${port}`, 'Content-Type': 'application/json', 'Content-Length': body.length }, body), 400, 'reaches the handler');
  });
});

test('listen({ allowedHosts }) does the same, and an empty ALLOWED_HOSTS adds nothing (#265)', async () => {
  await withServer({ allowedHosts: ['phone-test.lan'] }, '', async (port) => {
    assert.equal(await req(port, 'GET', { Host: `phone-test.lan:${port}` }), 200);
    assert.equal(await req(port, 'GET', { Host: `other.lan:${port}` }), 403);
    assert.equal(await req(port, 'GET', { Host: `127.0.0.1:${port}` }), 200, 'the local names stay');
  });
});

test('a request with no Host at all is refused (#265)', async () => {
  await withServer({}, undefined, async (port) => {
    const status = await new Promise((resolve, reject) => {
      const s = require('node:net').connect(port, '127.0.0.1', () => s.write('GET /index.html HTTP/1.0\r\n\r\n'));
      let buf = ''; s.on('data', (d) => { buf += d; }); s.on('end', () => resolve(Number(/^HTTP\/1\.\d (\d+)/.exec(buf)[1]))); s.on('error', reject);
    });
    assert.equal(status, 403);
  });
});
