'use strict';
// Local HTTP server shared by `npm run dev` and the desktop app: static files
// from public/ at the root, api/*.js as request handlers (the same shape Vercel
// gives them: req.body pre-parsed, res.status()/res.json() helpers).
const http = require('http');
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

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
    catch (e) { res.statusCode = 400; res.end('Bad request'); return; }   // a malformed escape ("%E0%A4%A") is the client's mistake
    const handler = API[pathname];
    if (handler) {
      try {
        if (req.method === 'POST') {
          const raw = await readBody(req);
          const ct = req.headers['content-type'] || '';
          if (ct.includes('application/json')) {
            try { req.body = JSON.parse(raw.toString('utf8') || '{}'); }
            catch (e) { res.statusCode = 400; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: 'The request body is not valid JSON.' })); return; }
          } else req.body = raw;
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
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.statusCode = 404; res.end('Not found'); return;
    }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(file).pipe(res);
  });
}

// Start listening; port 0 picks a free port. Resolves with the server, the address it bound (host) and its URL.
// Only this Mac can reach it unless asked: the host is the caller's, else $HOST (HOST=0.0.0.0 opts the dev server
// in to every interface, e.g. to try it from a phone), else 127.0.0.1. The desktop app passes 127.0.0.1 itself.
function listen({ port = 0, host = process.env.HOST || '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const any = addr.address === '0.0.0.0' || addr.address === '::';
      const shownHost = any ? 'localhost' : addr.family === 'IPv6' ? `[${addr.address}]` : addr.address;
      resolve({ server, port: addr.port, host: addr.address, url: `http://${shownHost}:${addr.port}` });
    });
  });
}

module.exports = { createServer, listen, loadEnvFile, ROOT };
