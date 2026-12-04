'use strict';
// After every commit, in any checkout of this repository (main or an agent's worktree), in the background:
// the committing worktree's own app is updated (app-quick.js; skipped on main) and then the master app is merged
// and rebuilt (app-master.js, one run at a time). Output goes to .git/schemata-apps.log.
// The hook is shared by every checkout, since they share one .git, and so are the scripts it runs: they are copied
// to .git/schemata-apps/, so a branch that does not have them yet still gets its app. Run this again after changing
// them. An existing post-commit hook is kept: this only adds (or replaces) its own marked block.
//   npm run app:hooks          install          npm run app:hooks -- --remove     take it out again
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const HERE = path.join(__dirname, '..');
const gitPath = (a) => path.resolve(HERE, execFileSync('git', ['rev-parse'].concat(a), { cwd: HERE }).toString().trim());
const hooks = gitPath(['--git-path', 'hooks']);
const tools = path.join(gitPath(['--git-common-dir']), 'schemata-apps');
const file = path.join(hooks, 'post-commit');
const BEGIN = '# >>> schemata apps >>>', END = '# <<< schemata apps <<<';
const block = `${BEGIN}
# Rebuild this checkout's own app and the merged master app after each commit (scripts/app-hooks.js).
if [ -z "$SCHEMATA_MASTER_RUN" ]; then
  root=$(git rev-parse --show-toplevel)
  common=$(cd "$root" && cd "$(git rev-parse --git-common-dir)" && pwd)
  tools="$common/schemata-apps"
  case "$root" in */.claude/worktrees/_master) ;; *)
    if [ -f "$tools/app-master.js" ]; then
      branch=$(git rev-parse --abbrev-ref HEAD)
      ( cd "$root"
        # git gives hooks GIT_DIR, GIT_INDEX_FILE...: the builds must find their own repositories, never this checkout's
        for v in $(env | sed -n 's/^\\(GIT_[A-Z_]*\\)=.*/\\1/p'); do unset "$v"; done
        echo "== $(date '+%H:%M:%S') commit on $branch"
        # never restarts an open app (that would bring it in front of the user): an open one is updated once it is quit
        if [ "$branch" != main ] && [ "$branch" != HEAD ]; then SCHEMATA_ROOT="$root" node "$tools/app-quick.js" --no-open --when-closed & fi
        SCHEMATA_FROM="$root" node "$tools/app-master.js" --no-open --when-closed ) >> "$common/schemata-apps.log" 2>&1 &
    fi ;;
  esac
fi
${END}`;

let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '#!/bin/sh\n';
const i = text.indexOf(BEGIN), j = text.indexOf(END);
if (i >= 0 && j > i) text = text.slice(0, i).replace(/\n+$/, '\n') + text.slice(j + END.length).replace(/^\n+/, '');
if (process.argv.includes('--remove')) {
  fs.writeFileSync(file, text);
  fs.rmSync(tools, { recursive: true, force: true });
  console.log(`app:hooks: removed from ${file}`);
} else {
  fs.mkdirSync(hooks, { recursive: true });
  fs.mkdirSync(tools, { recursive: true });
  ['app-quick.js', 'app-master.js'].forEach((f) => fs.copyFileSync(path.join(__dirname, f), path.join(tools, f)));
  fs.writeFileSync(file, text.replace(/\n*$/, '\n\n') + block + '\n');
  fs.chmodSync(file, 0o755);
  console.log(`app:hooks: installed in ${file}, scripts in ${tools}; log: .git/schemata-apps.log`);
}
