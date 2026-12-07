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
//   npm run app:poller         copy the scripts and start the poller in the background (nohup) unless one is running;
//                              it installs no post-commit hook (#391): the app is built from main only, and the hook
//                              rebuilds it after a commit on any branch. Only npm run app:hooks installs the hook.
// --remove keeps .git/schemata-apps/ while the poller runs (it holds app-from-main.lock): stop it first.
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
// Whether a poller runs is decided by its lock, the same flock app-from-main.sh holds for its whole life (perl, since
// macOS has no flock(1)): taken = running. The pid file is only information. A pid is named in a kill command only when
// the lock is held and that process's command is exactly `/bin/sh <tools>/app-from-main.sh` (not an editor or a tail
// that has the script open).
const LOCK = path.join(tools, 'app-from-main.lock');
const { spawnSync } = require('child_process');
function lockHeld() {
  if (!fs.existsSync(LOCK)) return false;
  const r = spawnSync('perl', ['-MFcntl=:flock', '-e', 'open(my $f, ">>", shift) or exit 2; exit(flock($f, LOCK_EX | LOCK_NB) ? 0 : 1)', LOCK]);
  return r.status === 1;
}
function pidFilePid() {
  try { return parseInt(fs.readFileSync(PIDFILE, 'utf8'), 10) || 0; } catch (e) { return 0; }
}
function isPollerProcess(pid) {
  if (!pid) return false;
  const r = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
  const cmd = (r.stdout || '').trim();
  const dirs = [tools]; try { dirs.push(fs.realpathSync(tools)); } catch (e) {}
  return dirs.some((d) => cmd === `/bin/sh ${path.join(d, 'app-from-main.sh')}` || cmd.startsWith(`/bin/sh ${path.join(d, 'app-from-main.sh')} `));
}
const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// { running, pid }: pid only when it is verified as the poller
function poller() {
  const running = lockHeld(), pid = pidFilePid();
  return { running, pid: running && isPollerProcess(pid) ? pid : 0 };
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
  const pl = poller(), other = pidFilePid();
  if (pl.running) {
    console.log(`app:hooks: removed from ${file}; the main-branch poller is running, so ${tools} stays.`
      + (pl.pid ? `\n  stop it with: kill ${pl.pid}   then run npm run app:hooks -- --remove again`
        : `\n  find it with: pgrep -fl app-from-main.sh   stop it, then run npm run app:hooks -- --remove again`));
  } else if (alive(other)) {
    // no poller holds the lock, but the pid file names a live process: keep the scripts rather than guess, and name no kill
    console.log(`app:hooks: removed from ${file}; ${tools} stays: no poller holds its lock, but app-from-main.pid names pid ${other},`
      + ` which is running. If no poller runs (pgrep -fl app-from-main.sh), delete ${PIDFILE} and run this again.`);
  } else {
    fs.rmSync(tools, { recursive: true, force: true });
    console.log(`app:hooks: removed from ${file}`);
  }
} else {
  const pollerOnly = process.argv.includes('--poller');
  fs.mkdirSync(tools, { recursive: true });
  SCRIPTS.forEach(install);
  if (pollerOnly) {
    console.log(`app:poller: scripts in ${tools}; no post-commit hook installed (the app is built from main only); log: .git/schemata-apps.log`);
    if (i >= 0 && j > i) console.log(`app:poller: note: the post-commit hook is installed in ${file}; it rebuilds the app after a commit on any branch. Remove it with: npm run app:hooks -- --remove`);
  } else {
    fs.mkdirSync(hooks, { recursive: true });
    fs.writeFileSync(file, text.replace(/\n*$/, '\n\n') + block + '\n');
    fs.chmodSync(file, 0o755);
    console.log(`app:hooks: installed in ${file}, scripts in ${tools}; log: .git/schemata-apps.log`);
  }
  if (pollerOnly) {
    const pl = poller();
    if (pl.running) console.log(`app:poller: already running${pl.pid ? ` (pid ${pl.pid}); stop it with: kill ${pl.pid}` : '; find it with: pgrep -fl app-from-main.sh'}`);
    else {
      const log = fs.openSync(path.join(path.dirname(tools), 'schemata-apps.log'), 'a');
      const child = require('child_process').spawn('nohup', ['sh', path.join(tools, 'app-from-main.sh')], { cwd: path.dirname(path.dirname(tools)), detached: true, stdio: ['ignore', log, log] });
      child.unref();
      console.log(`app:poller: started (pid file ${PIDFILE}); stop it with: kill "$(cat ${PIDFILE})"`);
    }
  }
}
