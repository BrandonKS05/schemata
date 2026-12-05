'use strict';
// Local dev server for the web version: loads .env.local, serves public/ and /api.
// Listens on 127.0.0.1 only (this Mac). HOST=0.0.0.0 opts in to every interface: then anyone on the network can
// use /api/analyze with the key from .env.local. It answers only to its own names (#265): list the ones the other
// machine will use in ALLOWED_HOSTS, e.g. HOST=0.0.0.0 ALLOWED_HOSTS=192.168.1.20 npm run dev.
const path = require('path');
const { listen, loadEnvFile, ROOT } = require('../lib/server');

loadEnvFile(path.join(ROOT, '.env.local'));
listen({ port: Number(process.env.PORT || 3457) })
  .then(({ url, host }) => {
    const open = host === '0.0.0.0' || host === '::';
    console.log(`schemata dev server on ${url} (host ${host}${open ? ': every interface, reachable from the network' : ': this Mac only'})`);
  })
  .catch((e) => { console.error(e.message); process.exit(1); });
