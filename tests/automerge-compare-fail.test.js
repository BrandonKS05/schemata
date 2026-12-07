'use strict';
// #339 round 1: a failed freshness compare must skip that one pull request, not stop the queue run for all of them.
// gh prints its error as JSON on stdout and exits 1; `|| echo '{}'` appended a second document, `unmerged` became
// "null\nnull", --argjson refused it, and under set -e the whole run ended. This runs the real merge step under bash with
// a stub `gh` on PATH (the shared harness, #389): #1 (risk:high) gets the compare answer under test, #2 a good one.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runStep, SHA, STUB_TEST } = require('./helpers/automerge-stub');

const run = (compare1) => runStep({ prs: {
  1: { labels: ['core', 'automerge', 'risk:high'], compare: compare1 },
  2: { labels: ['ui', 'automerge', 'risk:low'] },
} });

test('a compare call that fails skips that pull request, and the run goes on to the next one (#339 round 1)', STUB_TEST, () => {
  const r = run(['{"message":"Server Error","documentation_url":"https://docs.github.com","status":"502"}', 1]);
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1: could not compare it with main/);
  assert.match(r.log, /#2 @ bbbbbbb: 0 behind main/, 'the next pull request was looked at');
  assert.doesNotMatch(r.calls, /pulls\/1\/reviews/, '#1 is skipped at the compare, before its review is read');
});

test('a compare answer that is not a comparison (exit 0) is skipped the same way (#339 round 1)', STUB_TEST, () => {
  for (const bad of ['not json', '{"message":"Not Found"}', '']) {
    const r = run([bad, 0]);
    assert.equal(r.code, 0, JSON.stringify(bad) + '\n' + r.log);
    assert.match(r.log, /#1: could not compare it with main/, JSON.stringify(bad));
    assert.match(r.log, /#2 @ bbbbbbb/, JSON.stringify(bad));
  }
});

test('a good compare still goes through (the stub itself works) (#339 round 1)', STUB_TEST, () => {
  const r = run([JSON.stringify({ behind_by: 0, total_commits: 1, commits: [{ sha: SHA[1] }] }), 0]);
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1 @ aaaaaaa: 0 behind main/);
  assert.match(r.log, /#1: risk:high, no CLEAN review/);
  assert.match(r.log, /#2 @ bbbbbbb/);
});
