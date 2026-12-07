// The shared dev-server helper (#422): servers start on ports the OS picks, so parallel test files cannot collide.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const http = require('node:http');
const { startDevServer } = require('./helpers/dev-server.js');

const get = (port) => new Promise((res, rej) => { http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode); }).on('error', rej); });

test('8 servers started at once get 8 distinct ports and each answers', { timeout: 60000 }, async () => {
  const servers = await Promise.all(Array.from({ length: 8 }, () => startDevServer()));
  try {
    assert.equal(new Set(servers.map((s) => s.port)).size, 8, 'ports: ' + servers.map((s) => s.port));
    for (const s of servers) {
      assert.ok(s.port > 0 && s.url === `http://127.0.0.1:${s.port}`, s.url);
      assert.equal(await get(s.port), 200, 'port ' + s.port);
    }
  } finally { servers.forEach((s) => s.stop()); }
  await new Promise((r) => setTimeout(r, 300));
  await assert.rejects(get(servers[0].port), 'stop() ends the server');
});
