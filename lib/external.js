'use strict';
// Which URLs the desktop app may hand to the system, and which belong to the app itself.
//   isSafeExternal(url): true only for http: and https: links (opened in the user's browser). Anything else,
//     file:, javascript:, custom schemes, mailto: (the app has no mail links), or text that isn't a URL, is false.
//   isAppUrl(url, serverUrl): true when url has the same origin (scheme, host, port) as the app's own local
//     server; the main window may navigate only there.
// Neither throws: bad or missing input is simply false.

function parse(u) {
  if (typeof u !== 'string' || !u) return null;
  try { return new URL(u); } catch { return null; }
}

function isSafeExternal(url) {
  const u = parse(url);
  return !!u && (u.protocol === 'http:' || u.protocol === 'https:');
}

function isAppUrl(url, serverUrl) {
  const u = parse(url), s = parse(serverUrl);
  if (!u || !s || s.origin === 'null') return false;
  return u.origin === s.origin;
}

module.exports = { isSafeExternal, isAppUrl };
