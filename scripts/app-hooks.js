'use strict';
// After every commit, in any checkout of this repository (main or an agent's worktree), in the background: the
// master app, /Applications/Schemata.app, is merged and rebuilt (app-master.js, one run at a time). There is one app
// only: no checkout gets an app of its own. It never opens or restarts the app: an open one is updated once it is
// quit (--no-open --when-closed). Output goes to .git/schemata-apps.log.
// The hook is shared by every checkout, since they share one .git, and so are the scripts it runs: they are copied
// to .git/schemata-apps/, so a branch that does not have them yet still gets its app. Run this again after changing
// them. An existing post-commit hook is kept: this only adds (or replaces) its own marked block.
// The main-branch poller (scripts/app-from-main.sh) is copied there too; it runs from that copy.
//   npm run app:hooks          install          npm run app:hooks -- --remove     take it out again
//   npm run app:poller         install, then start the poller in the background (nohup) unless one is running
// --remove keeps .git/schemata-apps/ while the poller runs (its pid is in app-from-main.pid): stop it first.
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
# Rebuild the merged master app after each commit (scripts/app-hooks.js).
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
        SCHEMATA_FROM="$root" node "$tools/app-master.js" --no-open --when-closed ) >> "$common/schemata-apps.log" 2>&1 &
    fi ;;
  esac
fi
${END}`;

let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '#!/bin/sh\n';
const i = text.indexOf(BEGIN), j = text.indexOf(END);
if (i >= 0 && j > i) text = text.slice(0, i).replace(/\n+$/, '\n') + text.slice(j + END.length).replace(/^\n+/, '');
const SCRIPTS = ['app-quick.js', 'app-master.js', 'appinstall.js', 'app-from-main.sh'];
const PIDFILE = path.join(tools, 'app-from-main.pid');
// the live poller's pid, or 0
function pollerPid() {
  let pid = 0;
  try { pid = parseInt(fs.readFileSync(PIDFILE, 'utf8'), 10) || 0; } catch (e) { return 0; }
  try { process.kill(pid, 0); return pid; } catch (e) { return e.code === 'EPERM' ? pid : 0; }
}
// a new file renamed into place: a running poller keeps reading the copy it started with
function install(f) {
  const to = path.join(tools, f), tmp = `${to}.${process.pid}.tmp`;
  fs.copyFileSync(path.join(__dirname, f), tmp);
  if (f.endsWith('.sh')) fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, to);
}

if (process.argv.includes('--remove')) {
  fs.writeFileSync(file, text);
  const pid = pollerPid();
  if (pid) {
    console.log(`app:hooks: removed from ${file}; the main-branch poller is running (pid ${pid}), so ${tools} stays.`
      + `\n  stop it with: kill ${pid}   then run npm run app:hooks -- --remove again`);
  } else {
    fs.rmSync(tools, { recursive: true, force: true });
    console.log(`app:hooks: removed from ${file}`);
  }
} else {
  fs.mkdirSync(hooks, { recursive: true });
  fs.mkdirSync(tools, { recursive: true });
  SCRIPTS.forEach(install);
  fs.writeFileSync(file, text.replace(/\n*$/, '\n\n') + block + '\n');
  fs.chmodSync(file, 0o755);
  console.log(`app:hooks: installed in ${file}, scripts in ${tools}; log: .git/schemata-apps.log`);
  if (process.argv.includes('--poller')) {
    const pid = pollerPid();
    if (pid) console.log(`app:poller: already running (pid ${pid}); stop it with: kill ${pid}`);
    else {
      const log = fs.openSync(path.join(path.dirname(tools), 'schemata-apps.log'), 'a');
      const child = require('child_process').spawn('nohup', ['sh', path.join(tools, 'app-from-main.sh')], { cwd: path.dirname(path.dirname(tools)), detached: true, stdio: ['ignore', log, log] });
      child.unref();
      console.log(`app:poller: started (pid file ${PIDFILE}); stop it with: kill "$(cat ${PIDFILE})"`);
    }
  }
}
