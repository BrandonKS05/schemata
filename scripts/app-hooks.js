'use strict';
// After every commit, in any checkout of this repository (main or an agent's worktree), in the background:
// the committing worktree's own app is updated (scripts/app-quick.js; skipped on main) and then the master app
// is merged and rebuilt (scripts/app-master.js, one run at a time). Output goes to .git/schemata-apps.log.
// The hook is shared by every checkout, since they share one .git. An existing post-commit hook is kept: this only
// adds (or replaces) its own marked block.
//   npm run app:hooks          install          npm run app:hooks -- --remove     take it out again
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const HERE = path.join(__dirname, '..');
const hooks = path.resolve(HERE, execFileSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: HERE }).toString().trim());
const file = path.join(hooks, 'post-commit');
const BEGIN = '# >>> schemata apps >>>', END = '# <<< schemata apps <<<';
const block = `${BEGIN}
# Rebuild this checkout's own app and the merged master app after each commit (scripts/app-hooks.js).
if [ -z "$SCHEMATA_MASTER_RUN" ]; then
  root=$(git rev-parse --show-toplevel)
  common=$(cd "$root" && cd "$(git rev-parse --git-common-dir)" && pwd)
  case "$root" in */.claude/worktrees/_master) ;; *)
    if [ -f "$root/scripts/app-master.js" ]; then
      branch=$(git rev-parse --abbrev-ref HEAD)
      ( cd "$root"
        if [ "$branch" != main ] && [ "$branch" != HEAD ]; then node scripts/app-quick.js --no-open; fi
        node scripts/app-master.js --no-open ) >> "$common/schemata-apps.log" 2>&1 &
    fi ;;
  esac
fi
${END}`;

let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '#!/bin/sh\n';
const i = text.indexOf(BEGIN), j = text.indexOf(END);
if (i >= 0 && j > i) text = text.slice(0, i).replace(/\n+$/, '\n') + text.slice(j + END.length).replace(/^\n+/, '');
if (process.argv.includes('--remove')) {
  fs.writeFileSync(file, text);
  console.log(`app:hooks: removed from ${file}`);
} else {
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(file, text.replace(/\n*$/, '\n\n') + block + '\n');
  fs.chmodSync(file, 0o755);
  console.log(`app:hooks: installed in ${file}; log: .git/schemata-apps.log`);
}
