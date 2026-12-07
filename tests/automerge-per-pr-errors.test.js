'use strict';
// #346: an API error while looking at one pull request skips that pull request, with the reason in the log; the queue
// run goes on to the next one and exits 0. Before, under set -euo pipefail, any one of these ended the run for all.
// Runs the real merge step with a stub gh (tests/helpers/automerge-stub.js).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runStep, STUB_TEST } = require('./helpers/automerge-stub');

const HIGH = ['core', 'automerge', 'risk:high'], LOW = ['ui', 'automerge', 'risk:low'];
const A = 'a'.repeat(40);

// each per-pull-request call for #1, and the words the log must use for it
const CALLS = [
  [/^api repos\/o\/r\/pulls\/1$/, 'the pull request'],
  [/pulls\/1\/files/, 'its changed files'],
  [/^pr view 1 /, 'whether it can be merged'],
  [new RegExp(`actions/runs\\?head_sha=${A}&per_page=100`), 'its check runs'],
  [new RegExp(`actions/runs\\?head_sha=${A}&per_page=1 `), 'its check runs'],
  [new RegExp(`commits/${A}/status`), 'its commit status'],
  [/pulls\/1\/reviews/, 'its reviews', 'read after its summary line'],
];

for (const [call, what, late] of CALLS) {
  test(`#1's ${what} cannot be read (${call.source}): #1 is skipped, #2 is still looked at, exit 0 (#346)`, () => {
    const r = runStep({ prs: { 1: { labels: HIGH }, 2: { labels: LOW } }, fail: [{ call }] });
    assert.equal(r.code, 0, r.log);
    assert.match(r.log, new RegExp(`#1: could not read ${what}, skipped`), r.log);
    if (!late) assert.doesNotMatch(r.log, /#1 @ aaaaaaa/, '#1 is not judged on half its data');
    assert.doesNotMatch(r.log, /#1: (every check|branch updated|up to date|started)/, '#1 is not acted on');
    assert.match(r.log, /#2 @ bbbbbbb: 0 behind main/, r.log);
    assert.doesNotMatch(r.log, /invalid JSON|parse error/i, 'no error JSON reached jq');
  });
}

test('with every call working, both are looked at as before (the stub itself works) (#346)', STUB_TEST, () => {
  const r = runStep({ prs: { 1: { labels: HIGH }, 2: { labels: LOW } } });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1 @ aaaaaaa: 0 behind main/);
  assert.match(r.log, /#2 @ bbbbbbb: 0 behind main/);
});

test('a green pull request is merged with every call working (the stub covers the merge path) (#346)', STUB_TEST, () => {
  const r = runStep({ prs: { 1: { labels: LOW, green: true } } });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1: every check is green, merging/);
  assert.match(r.calls, /^pr merge 1 /m);
});

test('the last look before merging fails: not merged, the run ends cleanly (#346)', STUB_TEST, () => {
  // the second read of pulls/1 is the last look before merging
  const r = runStep({ prs: { 1: { labels: LOW, green: true } }, fail: [{ call: /^api repos\/o\/r\/pulls\/1 /, nth: 1 }] });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1: could not read it again before merging, skipped/, r.log);
  assert.doesNotMatch(r.calls, /^pr merge/m, 'not merged on a failed last look');
});

test('mergeable cannot be read before merging: it is retried, then the pull request is skipped (#346)', STUB_TEST, () => {
  const fail = [2, 3, 4, 5, 6, 7].map((nth) => ({ call: /^pr view 1 /, nth }));
  const r = runStep({ prs: { 1: { labels: LOW, green: true } }, fail });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1: mergeable is UNKNOWN, skipped/, r.log);
  assert.doesNotMatch(r.calls, /^pr merge/m);
});

test('a branch update goes through with every call working (the stub covers the update path) (#346)', STUB_TEST, () => {
  const r = runStep({ prs: { 1: { labels: LOW, green: true, behind: 2 } } });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1: branch updated to ccccccc/, r.log);
});

test('after a branch update, failed polls for the new head and its runs are retried, not fatal (#346)', STUB_TEST, () => {
  // pulls/1 with --jq: the look reads it without; with behind main nothing is merged, so these are the polls
  const fail = [{ call: /^api repos\/o\/r\/pulls\/1 /, nth: 1 }, { call: /^api repos\/o\/r\/pulls\/1 /, nth: 2 },
    { call: /event=workflow_dispatch/, nth: 1 }];
  const r = runStep({ prs: { 1: { labels: LOW, green: true, behind: 2 } }, fail });
  assert.equal(r.code, 0, r.log);
  assert.match(r.log, /#1: branch updated to ccccccc/, r.log);
});
