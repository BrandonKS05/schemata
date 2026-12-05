# Schemata: how the agent team works

Schemata reads hand-drawn circuit photos into an editable schematic (Electron + web; `public/`, `electron/`, `lib/`, `api/`, `native/`).
`npm test` runs every check. Never launch the app or a visible browser window; test headless.

## Team

| Agent | Session | GitHub App | Colour | Owns |
|---|---|---|---|---|
| ceo | `ceo` | schemata-red | red | Plans, writes issues, assigns, runs reviewers, merges. Never writes feature code. |
| test-writer | started per issue by ceo | schemata-purple | purple | Failing tests from each issue's "Done when", written before the build. |
| ui | `ui` | schemata-green | green | Looks, usability, empty/error states. |
| core | `core` | schemata-orange | orange | Circuit math, scanning, reading accuracy. |
| infra | `infra` | schemata-yellow | yellow | CI, builds, usage tracker, tooling. |
| reviewer-#N | started per PR by ceo | (posts as schemata-red) | gray | Reviews one PR. Temporary. |

Labels: `ui`, `core`, `infra` (area/owner), `tests`, `blocked`, `risk:low`, `risk:high`, `automerge`.
Stay in your area. A change that needs another area gets its own issue.

## Workflow

1. **Issue.** ceo breaks a goal into issues. Each has a `## Done when` list of checkable criteria and an area label.
2. **Tests first.** test-writer turns the criteria into failing tests on the branch `issue-<N>-<slug>` and pushes them. It writes tests only; no app code.
3. **Build.** The owner works on that same branch until the tests pass, then opens a PR with `Fixes #N` and a `risk:low` or `risk:high` label.
   - **Never edit test-writer's tests to make them pass.** If a test looks wrong, comment on the issue with "flag: …" for ceo and wait.
4. **Review.**
   - `risk:low` (chores, docs, CI tweaks): CI only.
   - `risk:high` (features, risky changes): ceo starts a fresh reviewer (Sonnet) that sees only the issue and the diff.
   - The reviewer posts one review that starts `Automated review (independent reviewer agent), round N.` and `Verdict: CLEAN` or `Verdict: ISSUES`, with inline comments. It never fixes anything.
   - The owner fixes the real issues in new commits and replies on each comment.
   - Maximum 3 rounds. After that, the PR gets the `blocked` label and ceo decides.
5. **Merge.** When CI passes and the review is clean, the PR gets the `automerge` label and the automerge workflow squash-merges it and deletes the branch. Nobody bypasses checks.
6. **Identity.** Every agent commits, pushes, comments and opens PRs as its own GitHub App.
   - Use `agent-gh` (not `gh`) for anything that writes. Plain `gh` is fine for reading.
   - Commits get an `Agent: <colour>` trailer automatically.
   - Never print tokens, or read anything under `~/.config/schemata-agents`.

Scripts, not agents, do the bookkeeping:
- the automerge workflow merges
- `agent-dash/sync.js` turns GitHub activity into the dashboards' feed
- the usage watcher stops work at the limits
- the app rebuilds from `main` after each merge

## Limits

- Work continues until weekly usage reaches 80%; at 80%, everyone stops. ceo keeps the queue full until then.
- The Desktop app is built from `main` only, never from branches. Agents don't build, install or open apps.

## Dashboards

- Web: "Agent Team Live" (claude.ai artifact).
- Terminal: `cd ~/school-stuff/agent-dash && npm run dash`.

Both read the same feed. It is derived from GitHub, so they stay accurate only if everyone acts as their own app and follows the branch, label and review formats above.
