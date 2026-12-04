'use strict';
// Local HTTP server shared by `npm run dev` and the desktop app: static files
// from public/ at the root, api/*.js as request handlers (the same shape Vercel
// gives them: req.body pre-parsed, res.status()/res.json() helpers).
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const API = { '/api/analyze': require('../api/analyze.js') };
const TYPES = {
  '.woff2': 'font/woff2',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json',
};

// Load KEY=value lines into process.env without overriding values already set.
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return false;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined && m[2] !== '') process.env[m[1]] = m[2].replace(/^"|"$/g, '');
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
    const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const handler = API[pathname];
    if (handler) {
      try {
        if (req.method === 'POST') {
          const raw = await readBody(req);
          const ct = req.headers['content-type'] || '';
          req.body = ct.includes('application/json') ? JSON.parse(raw.toString('utf8') || '{}') : raw;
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
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.statusCode = 404; res.end('Not found'); return;
    }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(file).pipe(res);
  });
}

// Start listening; port 0 picks a free port. Resolves with the server and its URL.
function listen({ port = 0, host } = {}) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const shownHost = host && host !== '0.0.0.0' ? host : 'localhost';
      resolve({ server, port: addr.port, url: `http://${shownHost}:${addr.port}` });
    });
  });
}

module.exports = { createServer, listen, loadEnvFile, ROOT };
