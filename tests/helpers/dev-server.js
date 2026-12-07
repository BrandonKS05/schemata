'use strict';
// Starts scripts/dev.js on a port the OS picks (PORT=0), so parallel test files never collide (#422).
//   const srv = await startDevServer();   // { port, url, stop, kill }
//   ... srv.url, srv.port ...
//   srv.stop();                           // kills the child; safe to call twice
// The port is read from the first stdout line ("schemata dev server on http://127.0.0.1:<port> ..."), then the server must answer GET /.
// Fails with a clear message if the child exits, or prints nothing for 10 s, or does not answer.
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const answers = (port) => new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); q.setTimeout(2000, () => { q.destroy(); res(false); }); });

function startDevServer({ timeout = 10000, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'dev.js')], { cwd: ROOT, env: Object.assign({}, process.env, { PORT: '0' }, env), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', done = false;
    const stop = () => { try { child.kill(); } catch (e) { /* already gone */ } };
    const fail = (msg) => { if (done) return; done = true; clearTimeout(timer); stop(); reject(new Error('dev server: ' + msg + (out || err ? '\n' + (out + err).trim() : ''))); };
    const timer = setTimeout(() => fail(`printed no "schemata dev server on http://..." line within ${timeout / 1000} s`), timeout);
    child.on('error', (e) => fail('could not start: ' + e.message));
    child.on('exit', (code, sig) => fail(`exited before it was ready (${sig || 'code ' + code})`));
    child.stderr.on('data', (d) => { err += d; });
    child.stdout.on('data', async (d) => {
      out += d;
      const m = !done && /schemata dev server on http:\/\/[^\s:]+:(\d+)/.exec(out);
      if (!m) return;
      const port = Number(m[1]);
      done = true; clearTimeout(timer);
      for (let i = 0; i < 100 && !(await answers(port)); i++) await new Promise((r) => setTimeout(r, 100));
      if (!(await answers(port))) { stop(); return reject(new Error(`dev server: printed port ${port} but does not answer`)); }
      child.removeAllListeners('exit');
      resolve({ port, url: `http://127.0.0.1:${port}`, stop, kill: stop });
    });
  });
}

module.exports = { startDevServer };
