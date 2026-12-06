#!/usr/bin/env node
'use strict';
// Drafts release notes from the pull requests merged into main since a tag (#367), grouped by area label:
//   node scripts/release-notes.js [--since vX.Y.Z] [--to <tag or ref>]
// --since: default, the newest v* tag before --to. --to: default, main's head (the newest merges).
// It only reads: git (tags and their dates) and plain `gh pr list`. It prints Markdown and writes nothing.
//
// Left out of the groups, and counted on the last line: a pull request reverted by a later one (and that revert), one
// that changes only tests/ or docs/, and anything that is not a merged pull request (an issue in the list).
const { execFileSync } = require('node:child_process');

const AREAS = [['ui', 'Look and feel'], ['core', 'Reading and simulation'], ['infra', 'Build and tooling']];
const OTHER = 'Other';
const GROUPS = [...AREAS.map(([, g]) => g), OTHER];

const names = (p) => (p.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
const paths = (p) => (p.files || []).map((f) => (typeof f === 'string' ? f : f.path));
// A squash-merge title often ends with its issue's number, "(#244)": the line ends with the pull request's alone.
const bare = (title) => String(title).replace(/(\s*\(#\d+\))+\s*$/, '');
const onlyTestsOrDocs = (p) => { const f = paths(p); return f.length > 0 && f.every((x) => /^(tests|docs)\//.test(x)); };

// A revert: a title starting "Revert", naming the pull request it undoes by "#N" (title or body) or by its quoted title.
function revertedBy(prs) {
  const byTitle = new Map(prs.map((p) => [p.title, p.number]));
  const pairs = new Map();   // undone number -> revert number
  for (const p of prs) {
    if (!/^Revert\b/i.test(p.title || '')) continue;
    const quoted = /^Revert\s+"(.*)"\s*$/i.exec(p.title);
    const ref = /(?:#|\/pull\/)(\d+)\b/.exec(`${p.title} ${p.body || ''}`);
    const undone = (quoted && byTitle.get(quoted[1])) || (ref && Number(ref[1]));
    if (undone && undone !== p.number && prs.some((q) => q.number === undone)) pairs.set(undone, p.number);
  }
  return pairs;
}

// Each entry: { number, title, group } or { number, title, left: why }.
function classify(prs) {
  const pairs = revertedBy(prs.filter((p) => !p.isIssue));
  const reverts = new Set(pairs.values());
  return prs.map((p) => {
    const base = { number: p.number, title: p.title };
    if (p.isIssue || !p.mergedAt) return { ...base, left: 'not a pull request' };
    if (pairs.has(p.number) || reverts.has(p.number)) return { ...base, left: 'reverted' };
    if (onlyTestsOrDocs(p)) return { ...base, left: 'tests or docs only' };
    const area = AREAS.find(([label]) => names(p).includes(label));
    return { ...base, group: area ? area[1] : OTHER };
  });
}

function draft(prs, { since, to } = {}) {
  const c = classify(prs);
  const out = [`Changes since ${since || 'the last release'}${to ? ` up to ${to}` : ''}.`, ''];
  const listed = c.filter((x) => x.group);
  if (!listed.length) out.push('No user-facing changes.', '');
  for (const g of GROUPS) {
    const rows = listed.filter((x) => x.group === g).sort((a, b) => a.number - b.number);
    if (!rows.length) continue;
    out.push(`## ${g}`, '', ...rows.map((x) => `- ${bare(x.title)} (#${x.number})`), '');
  }
  const left = c.filter((x) => x.left);
  if (left.length) {
    const n = (why) => left.filter((x) => x.left === why).length;
    const parts = [
      n('reverted') && `${n('reverted')} reverted (a revert and the pull request it undid)`,
      n('tests or docs only') && `${n('tests or docs only')} tests or docs only`,
      n('not a pull request') && `${n('not a pull request')} not a pull request`,
    ].filter(Boolean);
    out.push(`${left.length} left out: ${parts.join(', ')}.`);
  }
  return out.join('\n').trimEnd() + '\n';
}

function parseArgs(argv) {
  const o = { since: null, to: null };
  for (let i = 0; i < argv.length; i++) {
    if ((argv[i] === '--since' || argv[i] === '--to') && argv[i + 1]) o[argv[i].slice(2)] = argv[++i];
    else throw new Error('usage: node scripts/release-notes.js [--since vX.Y.Z] [--to <tag or ref>]');
  }
  return o;
}

// ---- reading (git and gh, read-only) ----
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const dateOf = (ref) => run('git', ['log', '-1', '--format=%cI', ref]);

function previousTag(to) {
  const toSha = run('git', ['rev-parse', `${to}^{commit}`]);
  const tags = run('git', ['tag', '--list', 'v*', '--sort=-creatordate']).split('\n').filter(Boolean);
  for (const t of tags) {
    const sha = run('git', ['rev-parse', `${t}^{commit}`]);
    if (sha === toSha) continue;   // the release being drafted
    // only a tag that is part of `to`'s history
    try { execFileSync('git', ['merge-base', '--is-ancestor', sha, toSha], { stdio: 'ignore' }); return t; } catch (e) { /* not before it */ }
  }
  return null;
}

function mergedBetween(sinceDate, toDate) {
  const search = `merged:>${new Date(sinceDate).toISOString().replace(/\.\d{3}Z$/, 'Z')}`;
  const prs = JSON.parse(run('gh', ['pr', 'list', '--state', 'merged', '--base', 'main', '--search', search, '--limit', '1000',
    '--json', 'number,title,labels,files,mergedAt,body']));
  const lo = Date.parse(sinceDate), hi = toDate ? Date.parse(toDate) : Infinity;
  return prs.filter((p) => { const t = Date.parse(p.mergedAt); return t > lo && t <= hi; });
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  const to = o.to || 'origin/main';
  const since = o.since || previousTag(to);
  if (!since) throw new Error('no earlier v* tag: give --since');
  const prs = mergedBetween(dateOf(since), o.to ? dateOf(o.to) : null);
  process.stdout.write(draft(prs, { since, to: o.to }));
}

module.exports = { classify, draft, parseArgs, revertedBy, GROUPS };

if (require.main === module) {
  try { main(); } catch (e) { console.error(String(e.message || e)); process.exit(1); }
}
