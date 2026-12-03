'use strict';
// Local dev server for the web version: loads .env.local, serves public/ and /api.
const path = require('path');
const { listen, loadEnvFile, ROOT } = require('../lib/server');

loadEnvFile(path.join(ROOT, '.env.local'));
listen({ port: Number(process.env.PORT || 3457) })
  .then(({ url }) => console.log(`schemata dev server on ${url}`))
  .catch((e) => { console.error(e.message); process.exit(1); });
