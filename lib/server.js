'use strict';
// Local HTTP server shared by `npm run dev` and the desktop app: static files
// from public/ at the root, api/*.js as request handlers (the same shape Vercel
// gives them: req.body pre-parsed, res.status()/res.json() helpers).
const http = require('http');
const { pipeline } = require('stream');
const fs = require('fs');
const path = require('path');
const { parseEnv } = require('./envfile');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const API = { '/api/analyze': require('../api/analyze.js') };
const TYPES = {
  '.woff2': 'font/woff2',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json',
};

// Load a .env file (see lib/envfile.js for the format) into process.env without overriding values already set.
// Empty values are skipped, as before.
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return false;
  for (const [k, v] of Object.entries(parseEnv(fs.readFileSync(file, 'utf8')))) {
    if (process.env[k] === undefined && v !== '') process.env[k] = v;
  }
  return true;
}

// Request bodies are capped: a photo is at most a few MB (api/analyze.js allows 5 MB of image), so 16 MB is ample.
// Past the cap, readBody rejects with status 413 and keeps nothing more: the rest is read and dropped as it comes
// (so the client sees the 413 rather than a reset) until the connection is closed.
const MAX_BODY = 16 * 1024 * 1024;
function tooLarge() { const e = new Error(`The request body is larger than ${MAX_BODY / 1048576} MB.`); e.status = 413; return e; }
function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > max) { req.resume(); reject(tooLarge()); return; }
    let chunks = [], size = 0, over = false;
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > max) { over = true; chunks = null; reject(tooLarge()); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}
// Answer 413 and close. The whole reply (with its Content-Length) is written at once, so the client has it, but the
// response is ended, and the socket closed, only once the client stops sending (it hangs up or ends the body) or
// after 1 s: closing a socket that still has incoming data resets it, and the client would lose the reply unread.
function rejectTooLarge(req, res, e) {
  const body = JSON.stringify({ error: e.message });
  res.writeHead(413, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Connection: 'close' });
  res.write(body);
  let closed = false;
  const close = () => { if (closed) return; closed = true; clearTimeout(timer); res.end(); if (req.socket) req.socket.destroySoon ? req.socket.destroySoon() : req.socket.end(); };
  const timer = setTimeout(close, 1000); timer.unref();
  req.on('end', close);
  req.on('close', close);
}

// Cross-site and DNS-rebinding requests are refused (#265). The key in this process pays for every /api/analyze, and
// any web page the user opens can send a request to 127.0.0.1, so:
//   - Host must name this server: 127.0.0.1, localhost or [::1] with the port it is bound to, or a name on the
//     allow-list (ALLOWED_HOSTS=192.168.1.20,mymac.local, or listen({ allowedHosts }); an entry without a port takes
//     the bound one). With HOST=0.0.0.0, list the names the phone or other machine will use. A page on another site
//     that rebinds its own name to 127.0.0.1 still sends its own name as Host, and gets 403.
//   - an Origin, when there is one, must be http:// plus one of those hosts ("null" and every other site get 403);
//     a request with no Origin (curl, a same-origin GET) is fine;
//   - POST /api/analyze must be application/json (415 otherwise): the "simple" text/plain POST a page can send
//     without asking first never reaches the handler, and a body is only ever parsed as JSON.
const LOCAL_NAMES = ['127.0.0.1', 'localhost', '[::1]'];
function allowedHosts(port, extra) {
  const names = LOCAL_NAMES.concat(extra || [], String(process.env.ALLOWED_HOSTS || '').split(','));
  const out = new Set();
  for (let n of names) {
    n = String(n || '').trim().toLowerCase();
    if (!n) continue;
    if (/^\[.*\]$/.test(n) || !/:\d+$/.test(n)) out.add(n + ':' + port);   // no port given: the bound one
    else out.add(n);
  }
  return out;
}
// null when the request may go on, else [status, message]
function refuse(req, port, extra) {
  const ok = allowedHosts(port, extra);
  const host = String(req.headers.host || '').trim().toLowerCase();
  if (!ok.has(host)) return [403, 'This server only answers requests addressed to this computer.'];
  const origin = req.headers.origin;
  if (origin !== undefined) {
    const o = String(origin).trim().toLowerCase();
    if (!o.startsWith('http://') || !ok.has(o.slice('http://'.length))) return [403, 'Requests from other sites are refused.'];
  }
  return null;
}
const isJson = (ct) => String(ct || '').split(';')[0].trim().toLowerCase() === 'application/json';

function createServer({ allowedHosts: extra } = {}) {
  return http.createServer(async (req, res) => {
    const no = refuse(req, req.socket.localPort, extra);
    if (no) {
      res.writeHead(no[0], { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: no[1], code: 'forbidden_origin' }));
      req.resume();
      return;
    }
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
    catch (e) { res.statusCode = 400; res.end('Bad request'); return; }   // a malformed escape ("%E0%A4%A") is the client's mistake
    const handler = API[pathname];
    if (handler) {
      try {
        if (req.method === 'POST') {
          if (!isJson(req.headers['content-type'])) {
            res.writeHead(415, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ error: 'Send the request as application/json.', code: 'unsupported_type' }));
            req.resume();
            return;
          }
          let raw;
          try { raw = await readBody(req); }
          catch (e) { if (e.status === 413) { rejectTooLarge(req, res, e); return; } throw e; }
          try { req.body = JSON.parse(raw.toString('utf8') || '{}'); }
          catch (e) { res.statusCode = 400; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: 'The request body is not valid JSON.' })); return; }
        }
        res.status = (code) => { res.statusCode = code; return res; };
        res.json = (obj) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); return res; };
        await handler(req, res);
      } catch (e) {
        console.error(e);
        if (!res.headersSent) { res.statusCode = 500; res.setHeader('Content-Type', 'application/json'); }
        res.end(JSON.stringify({ error: 'Server error' }));
      }
      return;
    }
    const rel = pathname === '/' ? '/index.html' : pathname;
    const file = path.normalize(path.join(PUBLIC, rel));
    // inside public/ itself: a sibling such as public-old/ also starts with the same letters
    let isFile = false;
    try { isFile = file.startsWith(PUBLIC + path.sep) && fs.statSync(file).isFile(); } catch (e) {}   // gone meanwhile: 404
    if (!isFile) { res.statusCode = 404; res.end('Not found'); return; }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    // A file that cannot be read (no permission, removed after the check) is an answer, never a thrown error: an
    // unhandled stream 'error' would take the whole process down, the desktop app with it (#269).
    // Once the file is open it is sent with stream.pipeline, which closes the file when the client goes away mid-download
    // (pipe would leave it open until garbage collection) and drops the response if the read fails later (#285). An
    // error opening it comes first, while a 404 or 500 can still be sent (pipeline would destroy the response).
    const stream = fs.createReadStream(file);
    const failed = (e) => {
      if (res.headersSent) { res.destroy(e); return; }
      res.statusCode = e.code === 'ENOENT' ? 404 : 500;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end(e.code === 'ENOENT' ? 'Not found' : 'Could not read the file');
    };
    stream.once('error', failed);
    stream.once('ready', () => {
      stream.off('error', failed);
      pipeline(stream, res, (e) => { if (e && e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('static ' + rel + ': ' + e.message); });
    });
    res.once('close', () => { if (!stream.destroyed) stream.destroy(); });   // gone before the file was open
  });
}

// Start listening; port 0 picks a free port. Resolves with the server, the address it bound (host) and its URL.
// Only this Mac can reach it unless asked: the host is the caller's, else $HOST (HOST=0.0.0.0 opts the dev server
// in to every interface, e.g. to try it from a phone), else 127.0.0.1. The desktop app passes 127.0.0.1 itself.
// allowedHosts: more names this server answers to (see refuse() above), as well as $ALLOWED_HOSTS.
function listen({ port = 0, host = process.env.HOST || '127.0.0.1', allowedHosts: extra } = {}) {
  return new Promise((resolve, reject) => {
    const server = createServer({ allowedHosts: extra });
    server.once('error', reject);
    server.listen(port, host, () => {
      // listening: a later 'error' is logged, not thrown (with no listener, an 'error' event kills the process) (#269)
      server.off('error', reject);
      server.on('error', (e) => console.error('server error: ' + (e && e.message)));
      const addr = server.address();
      const any = addr.address === '0.0.0.0' || addr.address === '::';
      const shownHost = any ? 'localhost' : addr.family === 'IPv6' ? `[${addr.address}]` : addr.address;
      resolve({ server, port: addr.port, host: addr.address, url: `http://${shownHost}:${addr.port}` });
    });
  });
}

module.exports = { createServer, listen, loadEnvFile, ROOT };
